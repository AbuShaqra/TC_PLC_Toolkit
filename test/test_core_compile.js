/**
 * @file test_core_compile.js
 * @description src/core/compile.js, the VS Code-free compile check (roadmap R16, phase 1), under plain
 * Node with a fake compiler process (test/_fakeChild.js): the setup refusal, a clean run, a run with an
 * error and a warning placed on file / component / pane / pane line, the caller's text reaching the
 * compiler (the extension folds unsaved edits into it), the `.plcproj` defines read through the
 * caller, an unreadable file noted, an empty project, a cancel while reading, and the summary notes.
 * test_compile_commands.js pins the extension's adapter on top of it.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFakeSpawn } = require('./_fakeChild');
const { buildCheckUnit } = require('../src/checkUnit');
const { parseTwinCatXml } = require('../src/xmlParser');
const { compileProject, runProjectCheck, checkCompileSetup, checkNotes, needsLibraryDumpHint, LIBRARY_DUMP_HINT } = require('../src/core/compile');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const REPO = path.join(__dirname, '..');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_core_compile_'));
const CRLF = '\r\n';
const cdata = (text) => `<![CDATA[${text}]]>`;
const fbXml = (body) => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TcPlcObject Version="1.1.0.1">',
    '  <POU Name="FB_A" Id="{a}" SpecialFunc="None">',
    `    <Declaration>${cdata(`FUNCTION_BLOCK FB_A${CRLF}VAR${CRLF}\tn : INT;${CRLF}END_VAR`)}</Declaration>`,
    `    <Implementation><ST>${cdata('n := n + 1;')}</ST></Implementation>`,
    '    <Method Name="Run" Id="{b}">',
    `      <Declaration>${cdata('METHOD Run : BOOL')}</Declaration>`,
    `      <Implementation><ST>${cdata(body)}</ST></Implementation>`,
    '    </Method>',
    '  </POU>',
    '</TcPlcObject>'
].join(CRLF);
const fbPath = path.join(ROOT, 'PLC', 'POUs', 'FB_A.TcPOU');
const gonePath = path.join(ROOT, 'PLC', 'POUs', 'FB_Gone.TcPOU');
const plcprojPath = path.join(ROOT, 'PLC', 'PLC.plcproj');
fs.mkdirSync(path.dirname(fbPath), { recursive: true });
const onDisk = fbXml(`n := 0;${CRLF}nNope := 5;`);
fs.writeFileSync(fbPath, onDisk);
const bundlePath = path.join(ROOT, 'bundle.cjs');
fs.writeFileSync(bundlePath, '// stand-in');
const plcprojText = '<Project><PropertyGroup><CompilerDefines>SIM</CompilerDefines></PropertyGroup></Project>';

let compilerAnswer = () => ({ stdout: JSON.stringify({ dialect: 'twincat3', files: [], diagnostics: [], summary: {} }), code: 0 });
const seenUnits = [];
const fake = createFakeSpawn((call) => {
    if (call.args[0] === '--version') return { stdout: 'v22.5.0\n', code: 0 };
    const units = {};
    for (const f of fs.readdirSync(call.options.cwd)) units[f] = fs.readFileSync(path.join(call.options.cwd, f), 'utf8');
    seenUnits.push(units);
    return compilerAnswer(call, units);
});
const nodeDiscovery = { platform: 'linux', env: {}, runtime: null };
const project = (files) => ({ dir: path.join(ROOT, 'PLC'), plcprojPath, objectFiles: new Map(files.map(f => [f.toLowerCase(), f])) });
const base = (over = {}) => ({
    project: project([fbPath]), projectName: 'PLC', settings: { compilerPath: bundlePath, nodePath: '' }, extensionRoot: REPO,
    roots: [ROOT], readText: (p) => fs.promises.readFile(p, 'utf8'), readPlcproj: () => plcprojText,
    spawn: fake.spawn, nodeDiscovery, ...over
});
const unitLineOf = (xml, text) => buildCheckUnit(parseTwinCatXml(xml)).lines.indexOf(text) + 1;

(async () => {
    // ── Setup ───────────────────────────────────────────────────────────────────────────────────
    let r = await compileProject(base({ settings: { compilerPath: path.join(ROOT, 'gone.cjs'), nodePath: '' } }));
    assert(r.ok === false && r.reason === 'setup' && /gone\.cjs/.test(r.message || '') && /tcToolkit\.compiler\.path/.test(r.message || ''),
        `SETUP: a missing compiler is refused with the setting that fixes it (${r.message})`);
    const setup = await checkCompileSetup({ compilerPath: bundlePath, nodePath: '' }, { extensionRoot: REPO, spawn: fake.spawn, nodeDiscovery });
    assert(setup.ok === true && setup.compilerPath === bundlePath && setup.nodeCommand === 'node', 'SETUP: the settings are parameters (override compiler, Node from PATH)');

    // ── A clean run ─────────────────────────────────────────────────────────────────────────────
    r = await compileProject(base());
    const call = fake.calls[fake.calls.length - 1];
    assert(r.ok === true && r.errors === 0 && r.warnings === 0 && r.summary === 'PLC: no errors.' && Array.isArray(r.problems) && r.problems.length === 0,
        `CLEAN: no errors (${r.summary})`);
    assert(call.command === 'node' && call.args[0] === bundlePath && call.args.includes('--check') &&
        call.args[call.args.indexOf('--dialect-file') + 1] === path.join(REPO, 'resources', 'dialects', 'twincat3.json'),
        'CLEAN: the compiler runs with the vendored dialect profile from the extension root');
    assert(call.args.join(' ').includes('SIM') && r.defines && r.defines.args.join(' ').includes('SIM'),
        'DEFINES: the .plcproj text comes from the caller and its defines reach the compiler');

    // ── Errors, placed ──────────────────────────────────────────────────────────────────────────
    compilerAnswer = () => ({
        stdout: JSON.stringify({ dialect: 'twincat3', files: ['1.st'], summary: {}, diagnostics: [
            { file: '1.st', line: unitLineOf(onDisk, 'nNope := 5;'), column: 1, severity: 'error', message: "Undeclared variable 'NNOPE'" },
            { file: '1.st', line: 3, column: 2, severity: 'warning', message: 'Unused variable' }
        ] }), code: 1
    });
    r = await compileProject(base());
    const err = (r.problems || []).find(p => p.severity === 'error');
    assert(r.ok === true && r.errors === 1 && r.warnings === 1 && r.summary === 'PLC: 1 error, 1 warning.', `ERRORS: counted (${r.summary})`);
    assert(!!err && err.filePath === fbPath && err.componentId === 'method_Run' && err.pane === 'impl' && err.line === 2 && err.column === 1,
        `ERRORS: the problem is on its file, component, pane and pane line (${JSON.stringify(err)})`);

    // ── The caller's text, not the disk ─────────────────────────────────────────────────────────
    compilerAnswer = () => ({ stdout: JSON.stringify({ dialect: 'twincat3', files: [], diagnostics: [], summary: {} }), code: 0 });
    seenUnits.length = 0;
    r = await compileProject(base({ readText: async () => fbXml('nEdited := 1;') }));
    assert(r.ok === true && seenUnits.length === 1 && Object.values(seenUnits[0]).some(t => t.includes('nEdited := 1;')) &&
        !Object.values(seenUnits[0]).some(t => t.includes('nNope')), 'TEXT: the compiler sees the text readText gives (unsaved edits)');

    // ── Unreadable, empty, cancelled ────────────────────────────────────────────────────────────
    r = await compileProject(base({ project: project([fbPath, gonePath]) }));
    assert(r.ok === true && (r.notes || []).some(n => /1 file\(s\) could not be read/.test(n)), 'NOTES: an unreadable file is named in the notes, not dropped');
    r = await compileProject(base({ project: project([gonePath]) }));
    assert(r.ok === false && r.reason === 'empty', 'EMPTY: a project with nothing to check says so');
    const before = fake.calls.length;
    r = await compileProject(base({ isCancelled: () => true }));
    assert(r.ok === false && r.reason === 'cancelled' && fake.calls.slice(before).every(c => c.args[0] === '--version'), 'CANCEL: cancelled while reading, the compiler never starts');

    // ── runProjectCheck's hooks, and the notes ──────────────────────────────────────────────────
    const seen = [];
    const outcome = await runProjectCheck({ ...base(), setup, onDefines: (d) => seen.push(d.args.slice()) });
    assert(!!outcome && outcome.result.status === 'done' && seen.length === 1 && seen[0].join(' ').includes('SIM') && !!outcome.compilerRun &&
        outcome.compilerRun.inputs.length === 1, 'HOOKS: the defines are told before the run; the compiler run is returned for the C++ step');
    const notes = checkNotes({
        result: { general: [{ message: 'g1' }], filteredLibraryDiagnostics: 2, libraryMessages: [] },
        built: { unparsed: [], skipped: ['t'] }, unreadable: [], defines: { notes: ['n'] }
    }, { definesWhere: 'the "X" output', dumpHint: true });
    assert(JSON.stringify(notes) === JSON.stringify([
        '1 message(s) not tied to an object: g1.', '1 SFC transition(s) were not compiled.',
        '2 error(s) on library symbols with no declaration available were not shown.',
        '1 note(s) on the project\'s compiler defines: see the "X" output.', LIBRARY_DUMP_HINT
    ]), `NOTES: in the summary's order (${JSON.stringify(notes)})`);
    assert(needsLibraryDumpHint(/** @type {any} */ ({ hasSignatures: false, referencesLibraries: true })) === true &&
        needsLibraryDumpHint(/** @type {any} */ ({ hasSignatures: true, referencesLibraries: true })) === false && needsLibraryDumpHint(null) === false,
        'NOTES: the library-definitions hint only when libraries are referenced and no signatures exist');

    fs.rmSync(ROOT, { recursive: true, force: true });
    if (errors > 0) { console.error(`\n${errors} core compile assertion(s) failed.`); process.exit(1); }
    console.log('\nAll core compile assertions passed.');
})().catch((e) => { console.error(e); process.exit(1); });
