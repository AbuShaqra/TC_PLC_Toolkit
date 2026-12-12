/**
 * @file core/tcpkg.js
 * @description R25 phase 2: Beckhoff's package manager (`tcpkg`), for installing a library a PLC
 * project needs but this machine does not have yet.
 *
 * The only process this module starts itself is the READ-ONLY, non-elevated
 * `tcpkg list <term> --as-json` (to find the package for a library whose docs name none). Everything
 * else is pure: locating the tool, validating the arguments, building the exact command, writing the
 * PowerShell script that runs it elevated in a visible terminal, and reading the result marker — so it
 * can be unit-tested without Windows, a real `tcpkg`, or elevation.
 *
 * Only confirmed facts are encoded. `tcpkg`'s path was confirmed on the user's laptop (2026-12-11:
 * `C:\Program Files\Beckhoff\TcPkg\TcPkg.exe`), and its CLI on that machine (TcPkg 2.6.37:
 * `tcpkg install <packages>...`; `-y` / `--bypass` / `--bypass-confirmation` / `--no-prompt` suppress
 * its own confirmation; `tcpkg list [<package>]` searches; `--as-json` prints the list as JSON). The
 * base command is always `tcpkg install <package>`; the confirmed `-y` default and any other flags come
 * only from the user's `tcToolkit.libraries.tcpkgInstallArgs` setting. Nothing is invented.
 *
 * The MCP server never runs `tcpkg`, not even the read-only lookup; it only prints the install command
 * (`src/mcp/libraryTools.js`). Only the VS Code command runs it, after an explicit modal confirmation,
 * elevated, with TwinCAT XAE closed.
 *
 * vscode-free: the extension side is `src/commands/libraryInstallCommands.js`, and
 * `test/test_tcpkg.js` runs this module under plain Node.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { CoreError } = require('./errors');

/**
 * The path confirmed on the user's laptop (2026-12-11). It is tried when no path is configured; the
 * `path.win32` form keeps it correct on any test host.
 */
const DEFAULT_TCPKG_PATH = path.win32.join('C:\\Program Files', 'Beckhoff', 'TcPkg', 'TcPkg.exe');
/** The executable names looked for on PATH, in order. */
const TCPKG_NAMES = Object.freeze(['TcPkg.exe', 'tcpkg.exe']);
/** The longest an elevated install may take before the command stops waiting. */
const INSTALL_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * @typedef {Object} TcpkgLocation
 * @property {string} path The executable to run; '' when none was found.
 * @property {'setting'|'default'|'path'|'none'} source Where the path came from.
 * @property {string[]} tried The paths and PATH candidates examined.
 * @property {string} [problem] Why no path is usable (only when `source` is `none`).
 */

/**
 * @typedef {Object} TcpkgCommand The exact command, as argv and as a copyable line.
 * @property {'install'|'list'} kind
 * @property {string[]} argv The executable, the verb and its arguments.
 * @property {string} text A display/copy line: a token is double-quoted only when it holds whitespace.
 */

/**
 * @typedef {Object} TerminalScript What `vscode.window.createTerminal` runs.
 * @property {string} shellPath
 * @property {string[]} shellArgs
 * @property {string} script The PowerShell program the shell runs.
 */

/**
 * @typedef {Object} MarkerState The outcome the terminal script wrote for the command to read.
 * @property {'pending'|'exit'|'error'} status `pending` while the file is absent.
 * @property {number} [exitCode] The exit code tcpkg reported (`exit`).
 * @property {string} [message] Why tcpkg did not run (`error`).
 */

/**
 * @typedef {Object} TcpkgPackage One package `tcpkg list <term> --as-json` returned.
 * @property {string} id The package id to install (`TwinCAT.XAE.PLC.Lib.Tc2_TcpIp`).
 * @property {string} version
 * @property {string} source The feed it came from.
 * @property {boolean} preview
 * @property {string} title
 * @property {string} description
 */

/**
 * @typedef {Object} TcpkgListResult
 * @property {TcpkgPackage[]} packages The usable matches (empty when the search failed or found none).
 * @property {string} note Why there are no packages ('' when the search itself succeeded).
 */
/**
 * Validates one command argument. Package names (`TF6310.TcpIp.XAE`), flags (`--yes`), dotted paths
 * and versions pass; anything that would need quoting by a shell, or that could chain a command, is
 * refused. The executable path itself is *not* validated here: it legitimately holds spaces, and it
 * is PowerShell-escaped separately by {@link terminalScript}.
 * @param {unknown} value
 * @returns {string} The argument, unchanged.
 * @throws {CoreError} `bad-argument`.
 */
function validateCommandArg(value) {
    const text = typeof value === 'string' ? value : String(value ?? '');
    if (text.trim() === '') {
        throw new CoreError('bad-argument', 'An argument for tcpkg must not be empty.');
    }
    // Whitespace, quotes, a shell's metacharacters and control characters: none belongs in a package
    // name or a flag, and each could change what the command line means.
    // eslint-disable-next-line no-control-regex
    if (/[\s"'`$;|&<>]/.test(text) || /[\u0000-\u001f\u007f]/.test(text)) {
        throw new CoreError('bad-argument', `"${text}" cannot be passed to tcpkg: an argument may not contain whitespace, quotes, $, ;, |, &, <, > or control characters.`);
    }
    return text;
}

/**
 * Validates a search term for `tcpkg list`. Unlike an install argument, a term may contain spaces
 * (a library title); it must not be empty, hold a control character, or start with `-` (a term is not
 * a flag, and a catalog/docs value must never be read as one). The trimmed term is returned.
 * @param {unknown} value
 * @returns {string}
 * @throws {CoreError} `bad-argument`.
 */
function validateSearchTerm(value) {
    const raw = typeof value === 'string' ? value : String(value ?? '');
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(raw)) {
        throw new CoreError('bad-argument', 'A tcpkg search term may not contain control characters.');
    }
    // Spaces are allowed (a library title), but the copyable command line must never show a shell
    // metacharacter, even though the term is passed to execFile as one argument and never to a shell.
    if (/["'`$;|&<>]/.test(raw)) {
        throw new CoreError('bad-argument', 'A tcpkg search term may not contain quotes, $, ;, |, &, < or >.');
    }
    const text = raw.trim();
    if (!text) throw new CoreError('bad-argument', 'A tcpkg search term must not be empty.');
    if (text.startsWith('-')) {
        throw new CoreError('bad-argument', `"${text}" looks like a tcpkg option; a search term may not start with "-".`);
    }
    return text;
}

/**
 * Whether a path exists and is a file. The injectable form lets a test answer without the disk.
 * @param {string} candidate
 * @returns {Promise<boolean>}
 */
async function isExistingFile(candidate) {
    try {
        return (await fs.promises.stat(candidate)).isFile();
    } catch {
        return false;
    }
}

/**
 * Finds `tcpkg`: the configured path when it is set (and a problem — never a silent fallback — when
 * it is not usable), else the confirmed default path, else `TcPkg.exe` / `tcpkg.exe` in a PATH entry.
 * Windows only; never searches further than that.
 * @param {{configuredPath?: string, platform?: string, env?: Object<string, string|undefined>,
 *   isFile?: (p: string) => boolean|Promise<boolean>}} [options]
 * @returns {Promise<TcpkgLocation>}
 */
async function locateTcpkg(options = {}) {
    const platform = options.platform || process.platform;
    const env = options.env || process.env;
    const isFile = options.isFile || isExistingFile;
    const tried = [];
    // Explorer's "Copy as path" wraps the path in quotes; strip them before the checks.
    const configured = String(options.configuredPath || '').trim().replace(/^"(.*)"$/, '$1').trim();
    if (platform !== 'win32') {
        return { path: '', source: 'none', tried, problem: 'tcpkg is a Windows tool; it cannot be run on this platform.' };
    }
    if (configured) {
        tried.push(configured);
        if (!path.win32.isAbsolute(configured)) {
            return {
                path: '', source: 'none', tried,
                problem: `tcToolkit.libraries.tcpkgPath must be an absolute Windows path; "${configured}" is not.`
            };
        }
        if (!(await isFile(configured))) {
            return {
                path: '', source: 'none', tried,
                problem: `tcToolkit.libraries.tcpkgPath points at "${configured}", which does not exist.`
            };
        }
        return { path: configured, source: 'setting', tried };
    }
    tried.push(DEFAULT_TCPKG_PATH);
    if (await isFile(DEFAULT_TCPKG_PATH)) return { path: DEFAULT_TCPKG_PATH, source: 'default', tried };
    // Windows environment variables are case-insensitive; a test (and some hosts) use `Path`.
    const pathValue = env.PATH || env.Path || env.path || '';
    for (const entry of String(pathValue).split(path.win32.delimiter)) {
        const folder = entry.trim().replace(/^"(.*)"$/, '$1');
        if (!folder) continue;
        for (const name of TCPKG_NAMES) {
            const candidate = path.win32.join(folder, name);
            tried.push(candidate);
            if (await isFile(candidate)) return { path: candidate, source: 'path', tried };
        }
    }
    return { path: '', source: 'none', tried, problem: 'tcpkg was not found at its default path or on PATH.' };
}

/**
 * One token of {@link TcpkgCommand.text}: double-quoted only when it holds whitespace, with an
 * embedded `"` escaped.
 * @param {string} token
 * @returns {string}
 */
function displayToken(token) {
    return /\s/.test(token) ? `"${token.replace(/"/g, '\\"')}"` : token;
}

/**
 * The exact `tcpkg` command. With a package name it is `tcpkg install <package>` (plus the user's
 * install arguments); without one it is `tcpkg list <library>`, the term the user searches to find
 * the package themselves.
 * @param {{tcpkgPath?: string, packageName?: string, libraryName?: string, installArgs?: string[]}} options
 * @returns {TcpkgCommand}
 * @throws {CoreError} `bad-argument` when the executable is missing or an argument is unsafe.
 */
function suggestCommand(options = {}) {
    const tcpkgPath = String(options.tcpkgPath || '').trim();
    if (!tcpkgPath) throw new CoreError('bad-argument', 'tcpkg could not be located.');
    const packageName = typeof options.packageName === 'string' ? options.packageName.trim() : '';
    /** @type {TcpkgCommand} */
    let command;
    if (packageName) {
        // A package is not a flag: `installArgs` carries the flags, never the package name.
        if (packageName.startsWith('-')) {
            throw new CoreError('bad-argument', `"${packageName}" looks like a tcpkg option; a package name may not start with "-".`);
        }
        validateCommandArg(packageName);
        const args = (Array.isArray(options.installArgs) ? options.installArgs : []).map(validateCommandArg);
        command = { kind: 'install', argv: [tcpkgPath, 'install', packageName, ...args], text: '' };
    } else {
        const libraryName = validateSearchTerm(options.libraryName);
        command = { kind: 'list', argv: [tcpkgPath, 'list', libraryName], text: '' };
    }
    command.text = command.argv.map(displayToken).join(' ');
    return command;
}

/** One PowerShell single-quoted literal: `'` is written `''`. */
function psQuote(value) {
    return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * The PowerShell script that runs `tcpkg` elevated in a visible console and records its outcome in a
 * marker file, so the VS Code terminal that starts it can report the result. Every argument is
 * validated first; the executable and the marker path are single-quote escaped.
 * @param {{tcpkgPath?: string, argv?: string[], markerFile?: string}} options `argv` excludes the
 *   executable (it is `TcpkgCommand.argv.slice(1)`).
 * @returns {TerminalScript}
 * @throws {CoreError} `bad-argument`.
 */
function terminalScript(options = {}) {
    const tcpkgPath = String(options.tcpkgPath || '').trim();
    if (!tcpkgPath) throw new CoreError('bad-argument', 'tcpkg could not be located.');
    const argv = (Array.isArray(options.argv) ? options.argv : []).map(validateCommandArg);
    const markerFile = String(options.markerFile || '').trim();
    if (!markerFile) throw new CoreError('bad-argument', 'A marker file is required.');
    // The marker is written to a sibling `.tmp` and renamed into place: the poll can then only
    // ever read nothing (pending) or the complete outcome, never a half-written line.
    const script = [
        "$ErrorActionPreference = 'Stop'",
        `$marker = ${psQuote(markerFile)}`,
        "$markerTmp = $marker + '.tmp'",
        'try {',
        `  $p = Start-Process -FilePath ${psQuote(tcpkgPath)} -ArgumentList @(${argv.map(psQuote).join(', ')}) -Verb RunAs -Wait -PassThru`,
        "  Write-Host ('TcPkg exit code: ' + $p.ExitCode)",
        "  Set-Content -LiteralPath $markerTmp -Value ('exit=' + $p.ExitCode) -Encoding UTF8",
        '  Move-Item -LiteralPath $markerTmp -Destination $marker -Force',
        '} catch {',
        "  Write-Host ('TcPkg did not run: ' + $_.Exception.Message)",
        "  Set-Content -LiteralPath $markerTmp -Value ('error=' + $_.Exception.Message) -Encoding UTF8",
        '  Move-Item -LiteralPath $markerTmp -Destination $marker -Force',
        '}'
    ].join('\n');
    return {
        shellPath: 'powershell.exe',
        shellArgs: ['-NoProfile', '-NoLogo', '-Command', script],
        script
    };
}

/**
 * A unique marker path under the temporary folder. The terminal script writes it; the command polls
 * it.
 * @returns {string}
 */
function markerPath() {
    return path.join(os.tmpdir(), `tc-toolkit-tcpkg-${process.pid}-${Date.now().toString(36)}.txt`);
}

/**
 * Reads (and consumes) the marker the terminal script wrote. A missing or empty file is `pending`
 * (tcpkg is still running, or PowerShell has not written yet); `exit=N` is the exit code; `error=…`
 * is a message. A recognized marker is deleted, swallowing a deletion failure.
 * @param {string} file
 * @returns {Promise<MarkerState>}
 */
async function readMarker(file) {
    let text;
    try {
        text = await fs.promises.readFile(file, 'utf8');
    } catch {
        return { status: 'pending' };
    }
    const clean = String(text).replace(/^\uFEFF/, '').trim();
    /** @type {MarkerState} */
    let state;
    if (clean === '') {
        return { status: 'pending' };
    } else if (/^exit=-?\d+$/.test(clean)) {
        state = { status: 'exit', exitCode: Number(clean.slice('exit='.length)) };
    } else if (clean.startsWith('error=')) {
        state = { status: 'error', message: clean.slice('error='.length) };
    } else {
        // A partial or garbled marker is an error, never the exit code 0.
        state = { status: 'error', message: `the marker held "${clean}"` };
    }
    try {
        await fs.promises.unlink(file);
    } catch {
        // the marker is already gone, or the temp folder is not writable: the outcome is known
    }
    return state;
}

/** A JSON field as trimmed text; a non-string is ''. */
function textOf(value) {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * The packages in `tcpkg list <term> --as-json` output. Only an entry with a non-empty, safe `Id` is
 * kept (it becomes an argument of `tcpkg install`, so it is validated like one); invalid JSON or a
 * non-array yields no packages.
 * @param {unknown} stdout
 * @returns {TcpkgPackage[]}
 */
function parseTcpkgList(stdout) {
    let data;
    try {
        data = JSON.parse(String(stdout || ''));
    } catch {
        return [];
    }
    if (!Array.isArray(data)) return [];
    /** @type {TcpkgPackage[]} */
    const packages = [];
    for (const entry of data) {
        if (!entry || typeof entry !== 'object') continue;
        const raw = /** @type {any} */ (entry);
        const id = textOf(raw.Id);
        if (!id) continue;
        try {
            validateCommandArg(id);
        } catch {
            continue;
        }
        packages.push({
            id,
            version: textOf(raw.Version),
            source: textOf(raw.Source),
            preview: raw.IsPreview === true,
            title: textOf(raw.Title),
            description: textOf(raw.Description)
        });
    }
    return packages;
}

/**
 * Searches the user's `tcpkg` feeds with the READ-ONLY, non-elevated `tcpkg list <term> --as-json`
 * (the one spawn this module performs). A failed lookup never throws: it returns no packages and a
 * note (tcpkg's first stderr line when it printed one), so the command can fall back to asking.
 * @param {{tcpkgPath?: string, term?: string, execFile?: Function, timeoutMs?: number, platform?: string}} [options]
 * @returns {Promise<TcpkgListResult>}
 * @throws {CoreError} `bad-argument` when the search term is not a safe argument.
 */
async function runTcpkgList(options = {}) {
    const tcpkgPath = String(options.tcpkgPath || '').trim();
    const term = validateSearchTerm(options.term);
    const platform = options.platform || process.platform;
    if (platform !== 'win32') {
        return { packages: [], note: 'tcpkg is a Windows tool; it cannot be run on this platform.' };
    }
    if (!tcpkgPath) return { packages: [], note: 'tcpkg could not be located.' };
    const execFile = options.execFile || childProcess.execFile;
    const timeoutMs = options.timeoutMs ?? 60000;
    return new Promise((resolve) => {
        let settled = false;
        const done = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        try {
            execFile(tcpkgPath, ['list', term, '--as-json'], {
                encoding: 'utf8',
                timeout: timeoutMs,
                windowsHide: true,
                maxBuffer: 4 * 1024 * 1024
            }, (error, stdout, stderr) => {
                if (error) {
                    const firstLine = String(stderr || '').split(/\r?\n/)
                        .map((line) => line.trim()).filter(Boolean)[0] || '';
                    const timedOut = error.killed === true || /timed?\s*out/i.test(String(error.message || ''));
                    const note = firstLine || (timedOut
                        ? 'tcpkg list timed out.'
                        : `tcpkg list failed (${error.code !== undefined ? `exit ${error.code}` : String(error.message || 'unknown error')}).`);
                    done({ packages: [], note });
                    return;
                }
                const output = String(stdout || '').trim();
                if (!output) {
                    done({ packages: [], note: 'tcpkg list returned no output.' });
                    return;
                }
                let data;
                try {
                    data = JSON.parse(output);
                } catch {
                    done({ packages: [], note: 'tcpkg list returned output that could not be read.' });
                    return;
                }
                if (!Array.isArray(data)) {
                    done({ packages: [], note: 'tcpkg list returned output that could not be read.' });
                    return;
                }
                done({ packages: parseTcpkgList(output), note: '' });
            });
        } catch (e) {
            done({ packages: [], note: e instanceof Error ? e.message : String(e) });
        }
    });
}

/**
 * The licence sentence for a TF product package: engineering installs are licence-free, but running
 * the product on a target may need one.
 */
const TF_LICENCE_NOTE = 'Engineering installs work without a licence; running the product on a target may need one.';

/**
 * Whether a package id is a Beckhoff TF product (`TF6310.TcpIp.XAE`).
 * @param {unknown} packageId
 * @returns {boolean}
 */
function isTfPackage(packageId) {
    return /^TF\d/i.test(String(packageId || '').trim());
}

/**
 * The licence sentence for a package id ('' when it is not a TF product).
 * @param {unknown} packageId
 * @returns {string}
 */
function licenceNote(packageId) {
    return isTfPackage(packageId) ? TF_LICENCE_NOTE : '';
}

/**
 * QuickPick rows for a lookup: the id, the version/source/preview line, and the title (or
 * description) as the detail. A TF package's detail also carries the licence sentence. Pure, so the
 * harness can drive it.
 * @param {TcpkgPackage[]} packages
 * @returns {Array<{label: string, description: string, detail: string, id: string}>}
 */
function packageChoices(packages) {
    return (Array.isArray(packages) ? packages : []).map((pkg) => {
        let description = pkg.version || '';
        if (pkg.source) description += `${description ? ' — ' : '— '}${pkg.source}`;
        if (pkg.preview) description += ' (preview)';
        const detail = pkg.title || pkg.description || '';
        const note = licenceNote(pkg.id);
        return {
            label: pkg.id,
            description: description.trim(),
            detail: note ? `${detail ? `${detail} · ` : ''}${note}` : detail,
            id: pkg.id
        };
    });
}

/**
 * Whether the store now holds a library whose title, placeholder or namespace matches (case-insensitive, trimmed).
 * An empty name matches nothing.
 * @param {{libraries?: Array<{title?: string, placeholder?: string, namespace?: string}>}|null} discovery
 * @param {{title?: string, namespace?: string}} [wanted]
 * @returns {boolean}
 */
function installedAfter(discovery, wanted = {}) {
    const targets = [wanted.title, wanted.namespace]
        .map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
    if (targets.length === 0) return false;
    const libraries = discovery && Array.isArray(discovery.libraries) ? discovery.libraries : [];
    return libraries.some((library) => [library.title, library.placeholder, library.namespace]
        .some((value) => targets.includes(String(value || '').trim().toLowerCase())));
}

module.exports = {
    DEFAULT_TCPKG_PATH,
    INSTALL_TIMEOUT_MS,
    TF_LICENCE_NOTE,
    locateTcpkg,
    validateCommandArg,
    validateSearchTerm,
    suggestCommand,
    terminalScript,
    markerPath,
    readMarker,
    parseTcpkgList,
    runTcpkgList,
    packageChoices,
    isTfPackage,
    licenceNote,
    installedAfter
};
