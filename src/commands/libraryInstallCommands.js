/**
 * @file commands/libraryInstallCommands.js
 * @description R25 phase 2's *Install Library…* command (`tcToolkit.libraries.installLibrary`):
 * when a library a project needs is not installed on this machine, offer Beckhoff's package manager
 * (`tcpkg`) to install it.
 *
 * The command is deliberately cautious. It first shows the exact command; only an explicit modal
 * confirmation runs it. TwinCAT XAE must be closed first (it is checked, and the user is asked to
 * close it). The VS Code terminal runs a NON-elevated PowerShell that starts `tcpkg` elevated through
 * `Start-Process -Verb RunAs`, in its own visible console — the Windows admin prompt and the output are
 * the user's to see and accept. Credentials and package feeds stay in the user's own
 * `tcpkg` setup: the toolkit never asks for or stores them.
 *
 * Agents never reach this command: the MCP server only prints the `tcpkg` command in
 * `suggest_libraries`. Nothing here is called from `src/mcp/`.
 *
 * The base command is `tcpkg install <package>`; extra flags come only from
 * `tcToolkit.libraries.tcpkgInstallArgs`. The path is found by `core/tcpkg` (the configured
 * `tcToolkit.libraries.tcpkgPath`, the confirmed default, then PATH).
 */

'use strict';

const fs = require('fs');
const vscode = require('vscode');
const {
    locateTcpkg, validateCommandArg, suggestCommand, terminalScript, markerPath, readMarker,
    installedAfter, runTcpkgList, packageChoices, licenceNote, INSTALL_TIMEOUT_MS
} = require('../core/tcpkg');
const { discoverInstalledLibraries, describeStore, xaeIsRunning } = require('../core/libraryReferences');
const { loadCatalog } = require('../core/stubLibrary');
const { defaultCacheDir, DEFAULT_INDEX_URL } = require('../core/stubPacks');

/** The command id. */
const COMMAND = 'tcToolkit.libraries.installLibrary';
/** How often the command looks for the terminal script's marker. */
const POLL_INTERVAL_MS = 1000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The command's settings: the two `tcToolkit.libraries` keys it acts on and the pack settings the
 * R24 catalogue reads (the same ones `extension.js` hands the Libraries view).
 * @returns {{tcpkgPath: string, installArgs: string[], problem: string, mode: string, folder: string,
 *   managedLibrariesPath: string, repositoryFolders: string[]|string}}
 */
function settingsFromVscode() {
    const libraries = vscode.workspace.getConfiguration('tcToolkit.libraries');
    const tests = vscode.workspace.getConfiguration('tcToolkit.tests');
    const tcpkgPath = String(libraries.get('tcpkgPath', '') || '').trim();
    const rawArgs = libraries.get('tcpkgInstallArgs', []);
    const installArgs = (Array.isArray(rawArgs) ? rawArgs : [])
        .map((value) => String(value || '').trim()).filter(Boolean);
    const invalid = [];
    for (const arg of installArgs) {
        try {
            validateCommandArg(arg);
        } catch {
            invalid.push(arg);
        }
    }
    return {
        tcpkgPath,
        // An unsafe argument blocks the command: it is not passed on, and the problem names it.
        installArgs: invalid.length > 0 ? [] : installArgs,
        problem: invalid.length > 0
            ? `tcToolkit.libraries.tcpkgInstallArgs: ${invalid.map((arg) => `"${arg}"`).join(', ')} cannot be passed to tcpkg (no whitespace, quotes, $, ;, |, &, <, > or control characters).`
            : '',
        mode: String(tests.get('libraryStubs', 'download') || 'download').toLowerCase() === 'off' ? 'off' : 'download',
        folder: String(tests.get('libraryStubsFolder', '') || '').trim(),
        managedLibrariesPath: String(libraries.get('managedLibrariesPath', '') || '').trim(),
        repositoryFolders: libraries.get('repositoryFolders', [])
    };
}

/**
 * The catalog entries not installed on this machine: name, upper-cased name and category only, in a
 * stable case-insensitive name order. Pure, so the harness can drive it.
 * @param {Array<import('../core/stubLibrary').Library>} libraries
 * @param {Set<string>|null} installedNames Upper-cased installed titles and namespaces.
 * @returns {Array<{name: string, upper: string, category?: import('../core/stubLibrary').LibraryCategory}>}
 */
function candidateLibraries(libraries, installedNames) {
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Array<{name: string, upper: string, category?: import('../core/stubLibrary').LibraryCategory}>} */
    const rows = [];
    for (const library of Array.isArray(libraries) ? libraries : []) {
        const name = String(library && library.name || '').trim();
        if (!name) continue;
        const upper = String(library.upper || name).trim().toUpperCase();
        if (!upper || (installedNames && installedNames.has(upper)) || seen.has(upper)) continue;
        seen.add(upper);
        rows.push({ name, upper, ...(library.category ? { category: library.category } : {}) });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/**
 * The upper-cased names the installed store answers to: every library's title, placeholder and namespace.
 * @param {{libraries?: Array<{title?: string, placeholder?: string, namespace?: string}>}|null} discovery
 * @returns {Set<string>}
 */
function installedNameSet(discovery) {
    /** @type {Set<string>} */
    const names = new Set();
    const libraries = discovery && Array.isArray(discovery.libraries) ? discovery.libraries : [];
    for (const library of libraries) {
        for (const value of [library.title, library.placeholder, library.namespace]) {
            const name = String(value || '').trim().toUpperCase();
            if (name) names.add(name);
        }
    }
    return names;
}

/**
 * The package a library's docs name, or ''. The field is display-only in R24's docs and is validated
 * only when the command is built.
 * @param {import('../core/stubLibrary').LibraryDocs|null} docs
 * @returns {string}
 */
function packageOf(docs) {
    return docs && typeof docs.package === 'string' ? docs.package.trim() : '';
}

/**
 * The install command for a library and package: a thin named wrapper over {@link suggestCommand},
 * so the command and the harness build it one way.
 * @param {{tcpkgPath?: string, libraryName?: string, packageName?: string, installArgs?: string[]}} options
 * @returns {import('../core/tcpkg').TcpkgCommand}
 */
function installPlan(options = {}) {
    return suggestCommand({
        tcpkgPath: options.tcpkgPath,
        libraryName: options.libraryName,
        packageName: options.packageName,
        installArgs: options.installArgs
    });
}

/**
 * The installed-library store this command read, for the "is it installed now?" check.
 * @param {ReturnType<typeof settingsFromVscode>} settings
 * @returns {Promise<import('../core/libraryReferences').LibraryDiscovery>}
 */
async function readStore(settings) {
    return discoverInstalledLibraries({
        managedLibrariesPath: settings.managedLibrariesPath,
        repositoryFolders: settings.repositoryFolders,
        platform: process.platform,
        env: process.env
    });
}

/**
 * Asks the user to close TwinCAT XAE and re-checks until it is closed or they cancel.
 * @returns {Promise<boolean>} Whether it is closed.
 */
async function waitForXaeClosed() {
    for (;;) {
        if (!(await xaeIsRunning())) return true;
        const answer = await vscode.window.showWarningMessage(
            'Close TwinCAT XAE first; tcpkg must not run while it is open.',
            { modal: true },
            'Retry',
            'Cancel'
        );
        if (answer !== 'Retry') return false;
    }
}

/**
 * Runs *Install Library…*.
 * @returns {Promise<void>}
 */
async function installLibrary() {
    const settings = settingsFromVscode();
    if (settings.problem) {
        vscode.window.showWarningMessage(settings.problem);
        return;
    }
    const tcpkg = await locateTcpkg({ configuredPath: settings.tcpkgPath, platform: process.platform, env: process.env });
    if (tcpkg.source === 'none') {
        const tried = tcpkg.tried.length > 0 ? `\nTried: ${tcpkg.tried.join(', ')}` : '';
        vscode.window.showWarningMessage(
            `Beckhoff's TcPkg (tcpkg) could not be found. ${tcpkg.problem || ''}${tried}`
            + '\nSet tcToolkit.libraries.tcpkgPath to its path.'
        );
        return;
    }
    let catalog;
    try {
        catalog = await loadCatalog({
            mode: settings.mode,
            folder: settings.folder,
            cacheDir: defaultCacheDir(),
            indexUrl: DEFAULT_INDEX_URL,
            fetchImpl: globalThis.fetch
        });
    } catch (e) {
        vscode.window.showWarningMessage(`The library catalogue could not be read: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    if (catalog.libraries.length === 0) {
        const notes = catalog.notes.filter(Boolean);
        vscode.window.showInformationMessage([
            settings.mode === 'off' && !settings.folder
                ? 'No library packs are cached (only cached packs are used; set tcToolkit.tests.libraryStubs to download).'
                : 'No library stub packs are available.',
            ...notes
        ].join('\n'));
        return;
    }
    let discovery = null;
    let installedUnknown = true;
    try {
        discovery = await readStore(settings);
        // A partial walk can hide an installed library (and would then offer it), so it counts as
        // unknown, exactly as suggest_libraries treats it.
        installedUnknown = !!discovery.unknown || !!discovery.partial;
    } catch (e) {
        vscode.window.showInformationMessage(`Installed libraries cannot be read on this machine (${e instanceof Error ? e.message : String(e)}); the installed state is unknown.`);
    }
    if (discovery && (discovery.unknown || discovery.partial)) {
        const report = describeStore(discovery);
        const reason = discovery.unknown
            ? 'cannot be read'
            : 'could not be walked completely';
        vscode.window.showInformationMessage([
            `Installed libraries ${reason} on this machine; the installed state is unknown, so every pack is offered.`,
            ...report
        ].join('\n'));
    }
    const installedNames = installedUnknown ? new Set() : installedNameSet(discovery);
    const candidates = candidateLibraries(catalog.libraries, installedNames);
    if (candidates.length === 0) {
        vscode.window.showInformationMessage('Every library in the pack catalogue is already installed.');
        return;
    }
    const picked = await vscode.window.showQuickPick(candidates.map((candidate) => {
        const library = catalog.find(candidate.name);
        const dependencies = library && library.dependencies.length > 0 ? `depends on: ${library.dependencies.join(', ')}` : '';
        return {
            label: candidate.name,
            description: candidate.category ? String(candidate.category.label || candidate.category.id || '') : '',
            detail: dependencies,
            candidate
        };
    }), { placeHolder: 'Library to install with tcpkg' });
    if (!picked) return;
    const chosen = catalog.find(picked.candidate.name);
    if (!chosen) return;
    let docs = null;
    try {
        const docsResult = await catalog.docsOf(chosen);
        docs = docsResult.docs;
    } catch {
        // no docs: the user supplies the package name, or is shown the list command
    }
    let packageName = packageOf(docs);
    if (!packageName) {
        let listPlan;
        try {
            listPlan = suggestCommand({ tcpkgPath: tcpkg.path, libraryName: chosen.name });
        } catch (e) {
            vscode.window.showWarningMessage(e instanceof Error ? e.message : String(e));
            return;
        }
        // Read-only and non-elevated: search the user's feeds for the package, and offer what it found.
        /** @type {import('../core/tcpkg').TcpkgListResult} */
        let matches;
        try {
            matches = await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Looking up ${chosen.name} in tcpkg…`
            }, async () => runTcpkgList({ tcpkgPath: tcpkg.path, term: chosen.name, platform: process.platform }));
        } catch (e) {
            matches = { packages: [], note: e instanceof Error ? e.message : String(e) };
        }
        if (matches.packages.length > 0) {
            const pickedPackage = await vscode.window.showQuickPick(packageChoices(matches.packages), {
                placeHolder: `Package for ${chosen.name}`
            });
            if (!pickedPackage) return;
            packageName = pickedPackage.id;
        } else {
            const answer = await vscode.window.showInputBox({
                prompt: `Package name for ${chosen.name} (see ${listPlan.text})${matches.note ? ` ${matches.note}` : ''}`,
                placeHolder: 'For example TF6310.TcpIp.XAE',
                validateInput: (value) => {
                    try {
                        validateCommandArg(String(value || '').trim());
                        return '';
                    } catch (e) {
                        return e instanceof Error ? e.message : String(e);
                    }
                }
            });
            if (answer === undefined || String(answer).trim() === '') {
                vscode.window.showInformationMessage(`The package that installs ${chosen.name} is unknown. Find it with: ${listPlan.text}`);
                return;
            }
            packageName = String(answer).trim();
        }
    }
    let plan;
    try {
        plan = installPlan({
            tcpkgPath: tcpkg.path,
            libraryName: chosen.name,
            packageName,
            installArgs: settings.installArgs
        });
    } catch (e) {
        vscode.window.showWarningMessage(e instanceof Error ? e.message : String(e));
        return;
    }
    if (!(await waitForXaeClosed())) return;
    const confirmation = await vscode.window.showWarningMessage(
        `Install ${chosen.name} with tcpkg?`,
        {
            modal: true,
            detail: [
                plan.text,
                '',
                'It runs elevated: accept the Windows prompt to let it install.',
                ...(licenceNote(packageName) ? [licenceNote(packageName)] : []),
                'Your credentials and package feeds stay in your own tcpkg setup.'
            ].join('\n')
        },
        'Run',
        'Cancel'
    );
    if (confirmation !== 'Run') return;
    const marker = markerPath();
    const script = terminalScript({ tcpkgPath: tcpkg.path, argv: plan.argv.slice(1), markerFile: marker });
    const terminal = vscode.window.createTerminal({ name: 'tcpkg', shellPath: script.shellPath, shellArgs: script.shellArgs });
    terminal.show();
    const outcome = await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Installing ${chosen.name} with tcpkg…`,
        cancellable: true
    }, async (progress, token) => {
        const deadline = Date.now() + INSTALL_TIMEOUT_MS;
        for (;;) {
            if (token.isCancellationRequested) return /** @type {{status: 'cancelled'}} */ ({ status: 'cancelled' });
            const state = await readMarker(marker);
            if (state.status !== 'pending') return state;
            if (Date.now() > deadline) return /** @type {{status: 'timeout'}} */ ({ status: 'timeout' });
            await delay(POLL_INTERVAL_MS);
        }
    });
    if (outcome.status === 'cancelled') {
        await removeMarker(marker);
        vscode.window.showInformationMessage('Stopped waiting; tcpkg keeps running in its terminal.');
        return;
    }
    if (outcome.status === 'timeout') {
        await removeMarker(marker);
        vscode.window.showWarningMessage(`tcpkg did not report an outcome within ${Math.round(INSTALL_TIMEOUT_MS / 60000)} minutes; check its terminal.`);
        return;
    }
    if (outcome.status === 'error') {
        vscode.window.showWarningMessage(`tcpkg did not run: ${outcome.message || 'the terminal script reported an error.'}`);
        return;
    }
    const exitCode = outcome.exitCode;
    let after = null;
    try {
        after = await readStore(settings);
    } catch {
        // an unreadable store leaves the library unconfirmed
    }
    if (after && installedAfter(after, { title: chosen.name })) {
        const choice = await vscode.window.showInformationMessage(`${chosen.name} is installed.`, 'Add Reference…');
        if (choice === 'Add Reference…') await vscode.commands.executeCommand('tcToolkit.libraries.addReference');
    } else {
        vscode.window.showWarningMessage(
            `tcpkg exited with code ${exitCode}, but ${chosen.name} was not found in the installed-library store (re-read).`
            + ' If XAE is open, refresh it, then use Add Library Reference….'
        );
    }
}

/**
 * Removes a marker the command stopped waiting on; a missing file is fine.
 * @param {string} file
 * @returns {Promise<void>}
 */
async function removeMarker(file) {
    try {
        await fs.promises.unlink(file);
    } catch {
        // already consumed, or never written
    }
}

/**
 * Registers the command.
 * @param {import('vscode').ExtensionContext} context
 * @param {{getProjectMap?: () => Object|null, libraryProvider?: Object}} deps
 */
function registerLibraryInstallCommands(context, deps) {
    context.subscriptions.push(vscode.commands.registerCommand(COMMAND, () => installLibrary()));
}

module.exports = {
    COMMAND,
    registerLibraryInstallCommands,
    installLibrary,
    candidateLibraries,
    installedNameSet,
    packageOf,
    installPlan
};
