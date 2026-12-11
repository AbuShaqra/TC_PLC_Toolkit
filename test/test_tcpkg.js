/**
 * @file test_tcpkg.js
 * @description R25 phase 2's pure `tcpkg` pieces (src/core/tcpkg.js) and the *Install Library…*
 * command's helpers, under plain Node: locating the tool (configured path wins and never falls back,
 * the confirmed default, PATH with `Path` casing, non-Windows), argument validation, the exact
 * install/list command and its copyable text, the PowerShell script that runs it elevated (quote
 * escaping, argument list, marker path, RunAs/Wait/PassThru), reading and consuming the result
 * marker (missing, exit, error, BOM), the read-only `tcpkg list --as-json` lookup (real element shape,
 * invalid or unsafe entries, every failure path, and its picker rows), the post-install store check,
 * and the command's pure catalogue helpers. No network, no real tcpkg, no elevation, no Windows.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    DEFAULT_TCPKG_PATH, TF_LICENCE_NOTE, locateTcpkg, validateCommandArg, validateSearchTerm,
    suggestCommand, terminalScript, markerPath, readMarker, installedAfter, parseTcpkgList,
    runTcpkgList, packageChoices, isTfPackage, licenceNote
} = require('../src/core/tcpkg');
const { CoreError } = require('../src/core/errors');

// The command's pure helpers live beside its vscode glue; load them under a stub.
const Module = require('module');
const realLoad = Module._load;
const vscodeStub = {};
Module._load = function (request) {
    if (request === 'vscode') return vscodeStub;
    return realLoad.apply(this, arguments);
};
const { candidateLibraries, installedNameSet, packageOf, installPlan } = require('../src/commands/libraryInstallCommands');
Module._load = realLoad;

let errors = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`[PASS] ${msg}`);
        return;
    }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

/** Whether `fn` throws a `bad-argument` CoreError. */
function refuses(fn) {
    try {
        fn();
        return false;
    } catch (error) {
        return error instanceof CoreError && error.code === 'bad-argument';
    }
}

async function locateTests() {
    assert(DEFAULT_TCPKG_PATH === 'C:\\Program Files\\Beckhoff\\TcPkg\\TcPkg.exe',
        `the confirmed default path is host-independent (${DEFAULT_TCPKG_PATH})`);

    const settingPath = 'C:\\Tools\\TcPkg\\TcPkg.exe';
    const setting = await locateTcpkg({
        configuredPath: settingPath,
        platform: 'win32',
        // The default exists too: the setting must still win.
        isFile: (candidate) => candidate === settingPath || candidate === DEFAULT_TCPKG_PATH
    });
    assert(setting.source === 'setting' && setting.path === settingPath && setting.tried[0] === settingPath && !setting.problem,
        `a configured path wins (${JSON.stringify(setting)})`);

    const missing = await locateTcpkg({
        configuredPath: 'D:\\Nope\\TcPkg.exe',
        platform: 'win32',
        // The default exists: a bad configured path must still not fall back to it.
        isFile: (candidate) => candidate === DEFAULT_TCPKG_PATH
    });
    assert(missing.source === 'none' && missing.path === '' && /D:\\Nope/.test(missing.problem || '')
        && missing.tried.length === 1 && missing.tried[0] === 'D:\\Nope\\TcPkg.exe',
        'a configured path that does not exist is a problem naming it, with no fallback');

    const quotedPath = 'C:\\Tools\\TcPkg.exe';
    const quotedSetting = await locateTcpkg({
        configuredPath: `"${quotedPath}"`,
        platform: 'win32',
        isFile: (candidate) => candidate === quotedPath
    });
    assert(quotedSetting.source === 'setting' && quotedSetting.path === quotedPath,
        `a configured path copied with surrounding quotes works (${JSON.stringify(quotedSetting)})`);

    const relative = await locateTcpkg({ configuredPath: 'tools\\TcPkg.exe', platform: 'win32', isFile: () => true });
    assert(relative.source === 'none' && /absolute Windows path/.test(relative.problem || ''),
        'a relative configured path is refused, never resolved');

    const byDefault = await locateTcpkg({ platform: 'win32', env: {}, isFile: (candidate) => candidate === DEFAULT_TCPKG_PATH });
    assert(byDefault.source === 'default' && byDefault.path === DEFAULT_TCPKG_PATH,
        'the confirmed default path is found when nothing is configured');

    const expected = path.win32.join('D:\\Bin', 'TcPkg.exe');
    const onPath = await locateTcpkg({ platform: 'win32', env: { Path: 'C:\\Empty;D:\\Bin' }, isFile: (candidate) => candidate === expected });
    assert(path.win32.delimiter === ';' && onPath.source === 'path' && onPath.path === expected,
        `PATH entries are split with path.win32.delimiter and Path is read as well as PATH (${JSON.stringify(onPath)})`);

    const lowerName = path.win32.join('D:\\Bin', 'tcpkg.exe');
    const lower = await locateTcpkg({ platform: 'win32', env: { PATH: 'D:\\Bin' }, isFile: (candidate) => candidate === lowerName });
    assert(lower.source === 'path' && lower.path === lowerName, 'tcpkg.exe on PATH is found as well as TcPkg.exe');

    const promised = await locateTcpkg({ platform: 'win32', env: {}, isFile: async (candidate) => candidate === DEFAULT_TCPKG_PATH });
    assert(promised.source === 'default', 'an asynchronous isFile is awaited');

    const linux = await locateTcpkg({ platform: 'linux', env: { PATH: '/usr/bin' }, isFile: () => true });
    assert(linux.source === 'none' && linux.path === '' && linux.tried.length === 0 && /Windows tool/.test(linux.problem || ''),
        'a non-Windows platform finds nothing and says tcpkg is a Windows tool');
}

function argumentTests() {
    for (const value of ['TF6310.TcpIp.XAE', '--yes', 'Tc2_MC2', '1.2.3', 'a-b_c']) {
        assert(validateCommandArg(value) === value, `"${value}" is a valid tcpkg argument`);
    }
    for (const value of ['', '   ', 'a b', 'a"b', "a'b", 'a`b', 'a$b', 'a;b', 'a|b', 'a&b', 'a<b', 'a>b', 'a\u0001b']) {
        assert(refuses(() => validateCommandArg(value)), `${JSON.stringify(value)} is refused as a tcpkg argument`);
    }
    assert(validateSearchTerm('Acme Library') === 'Acme Library' && validateSearchTerm('  Tc2_MC2  ') === 'Tc2_MC2',
        'a search term may contain spaces, and is trimmed');
    for (const value of ['', '   ', '-y', '--as-json', 'a\u0001b', '\ttab',
        'a"b', "a'b", 'a`b', 'a$b', 'a;b', 'a|b', 'a&b', 'a<b', 'a>b']) {
        assert(refuses(() => validateSearchTerm(value)), `${JSON.stringify(value)} is refused as a tcpkg search term`);
    }
}

function commandTests() {
    const install = suggestCommand({
        tcpkgPath: DEFAULT_TCPKG_PATH,
        packageName: 'TF6310.TcpIp.XAE',
        installArgs: ['--yes']
    });
    assert(install.kind === 'install'
        && JSON.stringify(install.argv) === JSON.stringify([DEFAULT_TCPKG_PATH, 'install', 'TF6310.TcpIp.XAE', '--yes']),
        `an install command appends the package and the configured arguments (${JSON.stringify(install.argv)})`);
    assert(install.text === `"${DEFAULT_TCPKG_PATH}" install TF6310.TcpIp.XAE --yes`,
        `only a token with whitespace is quoted (${install.text})`);

    const list = suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', libraryName: 'Tc2_MC2' });
    assert(list.kind === 'list' && JSON.stringify(list.argv) === JSON.stringify(['C:\\TcPkg.exe', 'list', 'Tc2_MC2']),
        'without a package the command is tcpkg list <library>');
    assert(list.text === 'C:\\TcPkg.exe list Tc2_MC2', 'a path without whitespace needs no quotes');

    const quoted = suggestCommand({ tcpkgPath: 'C:\\A B\\TcPkg.exe', libraryName: 'X' });
    assert(quoted.text.startsWith('"C:\\A B\\TcPkg.exe" list X'), 'a path with a space is quoted in the text');

    const spaced = suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', libraryName: 'Acme Library' });
    assert(spaced.kind === 'list'
        && JSON.stringify(spaced.argv) === JSON.stringify(['C:\\TcPkg.exe', 'list', 'Acme Library'])
        && spaced.text === 'C:\\TcPkg.exe list "Acme Library"',
        `a search term with spaces stays one argument and is quoted in the text (${spaced.text})`);

    assert(refuses(() => suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', packageName: '-y' })),
        'a package name that looks like a tcpkg option is refused');
    assert(refuses(() => suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', libraryName: '-y' })),
        'a search term that looks like a tcpkg option is refused');

    assert(refuses(() => suggestCommand({ tcpkgPath: '', packageName: 'P' })), 'a command without tcpkg is refused');
    assert(refuses(() => suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe' })), 'a command without a package or library is refused');
    assert(refuses(() => suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', packageName: 'A B' })), 'an unsafe package name is refused');
    assert(refuses(() => suggestCommand({ tcpkgPath: 'C:\\TcPkg.exe', packageName: 'P', installArgs: ['a;b'] })),
        'an unsafe install argument is refused');
}

function terminalTests() {
    const marker = 'C:\\Temp\\tc-marker.txt';
    const script = terminalScript({
        tcpkgPath: "C:\\It's\\TcPkg.exe",
        argv: ['install', 'TF6310.TcpIp.XAE'],
        markerFile: marker
    });
    assert(script.shellPath === 'powershell.exe'
        && JSON.stringify(script.shellArgs) === JSON.stringify(['-NoProfile', '-NoLogo', '-Command', script.script]),
        'the terminal runs powershell.exe with -NoProfile -NoLogo -Command');
    assert(script.script.includes("Start-Process -FilePath 'C:\\It''s\\TcPkg.exe'"),
        'a single quote in the executable path is doubled for PowerShell');
    assert(script.script.includes("-ArgumentList @('install', 'TF6310.TcpIp.XAE') -Verb RunAs -Wait -PassThru"),
        `the arguments are quoted and the process is elevated and awaited (${script.script.split('\n')[2]})`);
    assert(script.script.includes(`$marker = '${marker}'`)
        && script.script.includes("$markerTmp = $marker + '.tmp'")
        && script.script.includes('Set-Content -LiteralPath $markerTmp')
        && script.script.includes('Move-Item -LiteralPath $markerTmp -Destination $marker -Force')
        && script.script.includes("'exit=' + $p.ExitCode"),
        'the outcome is written to a temporary marker and atomically renamed into place');
    assert(script.script.includes("$ErrorActionPreference = 'Stop'")
        && script.script.includes("Write-Host ('TcPkg exit code: ' + $p.ExitCode)")
        && script.script.includes("'error=' + $_.Exception.Message"),
        'the script writes the exit code, and an error message when tcpkg did not run');
    assert(refuses(() => terminalScript({ tcpkgPath: 'C:\\TcPkg.exe', argv: ['a;b'], markerFile: marker })),
        'an unsafe argument is refused before the script is built');
    assert(refuses(() => terminalScript({ tcpkgPath: 'C:\\TcPkg.exe', argv: [], markerFile: '' })),
        'a script without a marker path is refused');

    const generated = markerPath();
    assert(path.isAbsolute(generated) && /tc-toolkit-tcpkg-\d+-[0-9a-z]+\.txt$/.test(generated),
        `the marker path is unique under the temporary folder (${generated})`);
}

async function markerTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-tcpkg-marker-'));
    try {
        const file = path.join(temp, 'marker.txt');
        assert(JSON.stringify(await readMarker(file)) === JSON.stringify({ status: 'pending' }),
            'a missing marker is pending');

        fs.writeFileSync(file, 'exit=0', 'ascii');
        const exit = await readMarker(file);
        assert(exit.status === 'exit' && exit.exitCode === 0 && !fs.existsSync(file),
            'an exit marker gives its code and is deleted');

        fs.writeFileSync(file, 'exit=-3', 'ascii');
        const negative = await readMarker(file);
        assert(negative.status === 'exit' && negative.exitCode === -3, 'a negative exit code is read');

        for (const partial of ['exit=', 'exit=12abc', 'exit=3 4']) {
            fs.writeFileSync(file, partial, 'ascii');
            const broken = await readMarker(file);
            assert(broken.status === 'error' && (broken.message || '').includes(`marker held "${partial}"`) && !fs.existsSync(file),
                `a partial or garbled marker ${JSON.stringify(partial)} is an error, never exit 0`);
        }

        fs.writeFileSync(file, '\uFEFFexit=3', 'utf8');
        const bom = await readMarker(file);
        assert(bom.status === 'exit' && bom.exitCode === 3, 'a UTF-8 BOM before the marker is tolerated');

        fs.writeFileSync(file, 'error=The user cancelled the UAC prompt.', 'ascii');
        const failure = await readMarker(file);
        assert(failure.status === 'error' && failure.message === 'The user cancelled the UAC prompt.' && !fs.existsSync(file),
            'an error marker gives its message and is deleted');

        fs.writeFileSync(file, '', 'ascii');
        assert((await readMarker(file)).status === 'pending' && fs.existsSync(file),
            'an empty marker (still being written) is pending and kept');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

// Captured from the real tool on the user's laptop (TcPkg 2.6.37, 2026-12-11):
//   "C:\Program Files\Beckhoff\TcPkg\TcPkg.exe" list Tc2_TcpIp --as-json
// returned this element (the JSON option after the positional term works). Only fields the test does
// not assert are left out here.
const LIST_JSON = JSON.stringify([{
    Id: 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp',
    Version: '3.4.6',
    Source: 'Beckhoff Stable Feed',
    IsPreview: false,
    Workload: false,
    Variant: null,
    Category: null,
    Title: 'Beckhoff TwinCAT XAE PLC Library Tc2_TcpIp',
    Description: 'Content: PLC library Tc2_TcpIp v3.4.6.0',
    ProjectUrl: 'https://example.invalid/project'
}]);

function listParseTests() {
    const packages = parseTcpkgList(LIST_JSON);
    assert(packages.length === 1 && packages[0].id === 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp'
        && packages[0].version === '3.4.6' && packages[0].source === 'Beckhoff Stable Feed'
        && packages[0].preview === false && packages[0].title === 'Beckhoff TwinCAT XAE PLC Library Tc2_TcpIp'
        && packages[0].description === 'Content: PLC library Tc2_TcpIp v3.4.6.0',
        `tcpkg's list JSON is read into id/version/source/preview/title/description (${JSON.stringify(packages)})`);
    const mixed = parseTcpkgList(JSON.stringify([
        { Id: 'Good.Package', IsPreview: true, Version: ' 1.0 ' },
        { Version: '2.0' },
        { Id: '   ' },
        { Id: 'Bad Package' },
        { Id: 42 },
        null
    ]));
    assert(mixed.length === 1 && mixed[0].id === 'Good.Package' && mixed[0].preview === true && mixed[0].version === '1.0',
        'an entry without a safe, non-empty Id is skipped; preview is read as a boolean');
    assert(parseTcpkgList('not json').length === 0 && parseTcpkgList('{"Id":"X"}').length === 0
        && parseTcpkgList('').length === 0,
        'invalid JSON, a non-array and empty output yield no packages');
}

async function listRunTests() {
    let call = null;
    const success = (command, args, options, callback) => {
        call = { command, args, options };
        callback(null, LIST_JSON, '');
    };
    const found = await runTcpkgList({ tcpkgPath: 'C:\\TcPkg.exe', term: 'Tc2_TcpIp', execFile: success, platform: 'win32' });
    assert(found.packages.length === 1 && found.note === '' && found.packages[0].id === 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp',
        'a successful read-only lookup returns the packages');
    assert(call && call.command === 'C:\\TcPkg.exe'
        && JSON.stringify(call.args) === JSON.stringify(['list', 'Tc2_TcpIp', '--as-json'])
        && call.options.encoding === 'utf8' && call.options.timeout === 60000 && call.options.windowsHide === true
        && call.options.maxBuffer === 4 * 1024 * 1024,
        `the lookup runs the list command read-only, non-elevated, with a 60 s timeout (${JSON.stringify(call)})`);

    const failed = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: (c, a, o, callback) => callback(Object.assign(new Error('Command failed'), { code: 2 }), '', 'Error: feed not found\nsecond line')
    });
    assert(failed.packages.length === 0 && failed.note === 'Error: feed not found',
        'a non-zero exit returns no packages and tcpkg\'s first stderr line');

    const timedOut = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: (c, a, o, callback) => callback(Object.assign(new Error('Command failed'), { killed: true }), '', '')
    });
    assert(timedOut.packages.length === 0 && /timed out/.test(timedOut.note),
        'a killed lookup says it timed out');

    const unreadable = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: (c, a, o, callback) => callback(null, 'not json', '')
    });
    assert(unreadable.packages.length === 0 && /could not be read/.test(unreadable.note),
        'unparseable output returns no packages and a note');

    const notAnArray = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: (c, a, o, callback) => callback(null, '{"Id":"X"}', '')
    });
    assert(notAnArray.packages.length === 0 && /could not be read/.test(notAnArray.note), 'a non-array JSON result is a failed lookup');

    const empty = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: (c, a, o, callback) => callback(null, '', '')
    });
    assert(empty.packages.length === 0 && /no output/.test(empty.note), 'empty output is a failed lookup');

    const threw = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'win32',
        execFile: () => { throw new Error('spawn failed'); }
    });
    assert(threw.packages.length === 0 && /spawn failed/.test(threw.note), 'a synchronous spawn failure is a note, not a throw');

    let linuxCalled = false;
    const linux = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'X', platform: 'linux',
        execFile: () => { linuxCalled = true; }
    });
    assert(!linuxCalled && linux.packages.length === 0 && /Windows tool/.test(linux.note),
        'a non-Windows platform runs nothing and says tcpkg is a Windows tool');

    for (const term of ['', '   ', '-y', '--as-json', 'a\u0001b']) {
        let refused = false;
        try {
            await runTcpkgList({ tcpkgPath: 'C:\\TcPkg.exe', term, execFile: success, platform: 'win32' });
        } catch (error) {
            refused = error instanceof CoreError && error.code === 'bad-argument';
        }
        assert(refused, `an invalid search term ${JSON.stringify(term)} is refused`);
    }

    let spacedArgs = null;
    const spaced = await runTcpkgList({
        tcpkgPath: 'C:\\TcPkg.exe', term: 'Tc2 TcpIp', platform: 'win32',
        execFile: (command, args, options, callback) => {
            spacedArgs = args;
            callback(null, '[]', '');
        }
    });
    assert(JSON.stringify(spacedArgs) === JSON.stringify(['list', 'Tc2 TcpIp', '--as-json'])
        && spaced.packages.length === 0 && spaced.note === '',
        'a search term with spaces reaches tcpkg as one argument');
}

function packageChoiceTests() {
    const rows = packageChoices([{
        id: 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp', version: '3.4.6', source: 'Beckhoff Stable Feed', preview: false,
        title: 'Beckhoff TwinCAT XAE PLC Library Tc2_TcpIp', description: 'Content: PLC library Tc2_TcpIp v3.4.6.0'
    }]);
    assert(rows.length === 1 && rows[0].label === 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp'
        && rows[0].description === '3.4.6 — Beckhoff Stable Feed'
        && rows[0].detail === 'Beckhoff TwinCAT XAE PLC Library Tc2_TcpIp' && rows[0].id === 'TwinCAT.XAE.PLC.Lib.Tc2_TcpIp',
        'a picker row shows the id, version/source and title');
    const preview = packageChoices([{ id: 'P', version: '1.0', source: '', preview: true, title: '', description: 'A package.' }]);
    assert(preview[0].description === '1.0 (preview)' && preview[0].detail === 'A package.',
        'preview is marked, and the description is the detail when there is no title');
    const bare = packageChoices([{ id: 'P', version: '', source: '', preview: false, title: '', description: '' }]);
    assert(bare[0].description === '', 'an entry with nothing else has an empty description');

    assert(isTfPackage('TF6310.TcpIp.XAE') && isTfPackage('tf1234') && !isTfPackage('Tc2_MC2') && !isTfPackage(''),
        'a Beckhoff TF product id is recognized, case-insensitively');
    assert(licenceNote('TF6310.TcpIp.XAE') === TF_LICENCE_NOTE && licenceNote('Tc2_MC2') === '',
        'only a TF package gets the licence sentence');
    const tfRow = packageChoices([{
        id: 'TF6310.TcpIp.XAE', version: '1.0', source: 'Feed', preview: false, title: 'TcpIp', description: ''
    }]);
    assert(tfRow[0].detail.includes(TF_LICENCE_NOTE), 'a TF package row carries the licence sentence in its detail');
}

function installedTests() {    const store = { libraries: [{ title: 'Tc2_MC2', namespace: 'Tc2_MC2' }, { title: 'Other', namespace: 'Other.NS' }] };
    assert(installedAfter(store, { title: ' tc2_mc2 ' }), 'a title match is case-insensitive and trimmed');
    assert(installedAfter(store, { namespace: 'other.ns' }), 'a namespace match counts too');
    assert(!installedAfter(store, { title: 'Missing' }) && !installedAfter(store, { title: 'Missing', namespace: 'Nope' }),
        'an absent library does not match');
    assert(!installedAfter(store, {}) && !installedAfter(null, { title: 'Tc2_MC2' }),
        'an empty name and a missing store match nothing');
}

function helperTests() {
    const libraries = [
        { name: 'Zeta', upper: 'ZETA', category: { id: 'system', label: 'System' }, dependencies: [] },
        { name: 'alpha', upper: 'ALPHA', dependencies: [] },
        { name: 'Beta', upper: 'BETA', dependencies: [] }
    ];
    const candidates = candidateLibraries(libraries, new Set(['BETA']));
    assert(JSON.stringify(candidates.map((entry) => entry.name)) === JSON.stringify(['alpha', 'Zeta']),
        `an installed library is hidden and the rest sort by name (${JSON.stringify(candidates.map((entry) => entry.name))})`);
    assert(candidates.every((entry) => Object.keys(entry).every((key) => ['name', 'upper', 'category'].includes(key))),
        'a candidate carries only its name, upper name and category');
    assert(candidateLibraries(libraries, null).length === 3, 'without a store every library is a candidate');
    assert(candidateLibraries(null, new Set()).length === 0, 'no catalogue is no candidates');

    const names = installedNameSet({ libraries: [{ title: 'Tc2_MC2', namespace: 'Ns.Deep' }, { title: '', namespace: 'x' }] });
    assert(names.has('TC2_MC2') && names.has('NS.DEEP') && names.has('X') && names.size === 3,
        'the installed name set holds every upper-cased title and namespace');

    assert(packageOf({ package: ' TF6310.TcpIp.XAE ' }) === 'TF6310.TcpIp.XAE', 'the docs package is trimmed');
    assert(packageOf({}) === '' && packageOf(null) === '' && packageOf(/** @type {any} */ ({ package: 42 })) === '',
        'an absent or non-string package is empty');

    const install = installPlan({ tcpkgPath: 'C:\\TcPkg.exe', libraryName: 'Lib', packageName: 'TF6310.TcpIp.XAE', installArgs: ['--yes'] });
    assert(install.kind === 'install'
        && JSON.stringify(install.argv) === JSON.stringify(['C:\\TcPkg.exe', 'install', 'TF6310.TcpIp.XAE', '--yes']),
        'installPlan builds the install command');
    const list = installPlan({ tcpkgPath: 'C:\\TcPkg.exe', libraryName: 'Lib' });
    assert(list.kind === 'list' && JSON.stringify(list.argv) === JSON.stringify(['C:\\TcPkg.exe', 'list', 'Lib']),
        'installPlan falls back to the list command without a package');
}

(async () => {
    await locateTests();
    argumentTests();
    commandTests();
    terminalTests();
    await markerTests();
    listParseTests();
    await listRunTests();
    packageChoiceTests();
    installedTests();
    helperTests();
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll tcpkg checks passed.');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
