/**
 * @file test_core_xae_build.js
 * @description src/core/xaeBuild.js, one "Build through XAE" run without VS Code (roadmap R16, phase 1),
 * against the scripted driver of test/_fakeXaeDriver.js: the driver's arguments, a clean build and its
 * verdict, a failed build with no error details (the compile fallback is called for, and its loop stops
 * at a reason that holds for every project), a cancel through the cancel file, the stall offer going
 * through the caller's callback, the target listing, and the project's TwinCAT build number.
 * test_xae_build_commands.js pins the extension's adapter on top of it.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFakeXaeSpawn } = require('./_fakeXaeDriver');
const { runDriver, assessRun, runCompileFallback, targetListLines, projectTcBuild, CANCEL_REFUSED_TEXT } = require('../src/core/xaeBuild');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_core_xae_'));
const SLN = path.join(TMP, 'Sample.sln');
fs.writeFileSync(SLN, 'Project("{B1E792BE-AA5F-4E3C-8C82-674BF9C0715B}") = "Sample", "Sample\\Sample.tsproj", "{x}"\r\n');
fs.mkdirSync(path.join(TMP, 'Sample'));
fs.writeFileSync(path.join(TMP, 'Sample', 'Sample.tsproj'), '<TcSmProject TcVersion="3.1.4026.12"></TcSmProject>');

let script = (/** @type {any} */ _call) => ({ fixture: 'build-ok-headless' });
const fake = createFakeXaeSpawn((call) => script(call));
const logged = [];
const warned = [];
const stalls = [];
let stallAnswer = false;
const env = {
    spawn: fake.spawn, execFile: fake.execFile, platform: 'win32', scriptPath: 'C:\\x\\build-plc-project.ps1', tmpDir: TMP,
    minuteMs: 10, graceMs: 40, stallCheckMs: 5, adsDllDir: () => '',
    log: (/** @type {string} */ l) => logged.push(l), warn: (/** @type {string} */ t) => warned.push(t),
    askStall: async (/** @type {string} */ m) => { stalls.push(m); return stallAnswer; },
    stamp: () => '[T]'
};
let seq = 0;
const build = (over = {}) => runDriver({ mode: 'build', slnPath: SLN, showWindow: false, configuration: 'Release', platform: 'TwinCAT OS (x64)', timeoutMs: 100000, ...over }, env, ++seq);

(async () => {
    // ── A clean headless build ──────────────────────────────────────────────────────────────────
    const phases = [];
    let run = await build({ progress: { report: (v) => phases.push(v.message) } });
    const args = fake.calls[fake.calls.length - 1].args;
    assert(fake.calls[fake.calls.length - 1].command === 'powershell.exe' && args.includes('-Json') && args.includes('-STA') &&
        !args.includes('-ShowWindow') && args.includes('-CancelFile') && args.includes(SLN), 'ARGS: headless, -Json, a cancel file, the solution');
    assert(run.outcome === 'exit' && run.code === 0 && phases.length > 0, `RUN: exit 0, the phases reported as progress (${phases.join(', ')})`);
    let a = assessRun(run, SLN, { adsDllConfigured: false, channelName: 'CH', stamp: () => '[T]' });
    assert(a.exit.ok === true && a.built === true && a.runFallback === false && a.placement.total === 0 && a.lines.some(l => l.startsWith('[T] ')),
        `VERDICT: a clean build is ok, nothing placed, the log lines stamped (${a.title})`);
    assert(!fs.readdirSync(TMP).some(f => f.startsWith('tc-toolkit-xae-cancel-')), 'RUN: the cancel file is gone after the run');

    // ── A failed build with no error details ────────────────────────────────────────────────────
    script = () => ({ fixture: 'errors-no-details-headless' });
    run = await build();
    a = assessRun(run, SLN, { adsDllConfigured: false, channelName: 'CH' });
    assert(run.code === 1 && a.built && !!a.missingDetails && a.runFallback === true && /See 'CH'\./.test(a.errorsLine),
        `FALLBACK: a confirmed failure with nothing placed asks for TC Toolkit's own check (${a.errorsLine})`);
    const checked = [];
    let fb = await runCompileFallback(['a', 'b', 'c'], {
        displayName: (k) => k.toUpperCase(),
        check: async (k, append) => { checked.push([k, append]); return k === 'b' ? { ok: false, reason: 'setup', message: 'no compiler' } : { ok: true, errors: 1, warnings: 0 }; }
    });
    assert(JSON.stringify(checked) === JSON.stringify([['a', false], ['b', true]]) && fb.length === 2 && fb[0].name === 'A' && fb[0].ok && fb[1].reason === 'setup',
        'FALLBACK: one check per project, appending after the first success, stopping at "setup"');
    fb = await runCompileFallback(['a'], { displayName: (k) => k, check: async () => { throw new Error('boom'); } });
    assert(fb.length === 1 && fb[0].ok === false && fb[0].reason === 'failed' && fb[0].message === 'boom', 'FALLBACK: a check that throws is a failed result, not a throw');

    // ── Cancel through the cancel file ──────────────────────────────────────────────────────────
    script = () => ({ lines: [{ v: 1, t: 'phase', name: 'build' }], hang: true, onCancelFile: {} });
    /** @type {Array<() => void>} */
    const cancelListeners = [];
    const token = { isCancellationRequested: false, onCancellationRequested: (fn) => { cancelListeners.push(fn); } };
    const pending = build({ token });
    setTimeout(() => { token.isCancellationRequested = true; cancelListeners.forEach(fn => fn()); }, 30);
    run = await pending;
    const last = fake.calls[fake.calls.length - 1];
    assert(run.outcome === 'exit' && run.code === 4 && last.cancelFileSeen && !last.killed && logged.some(l => /\[T\] Cancel requested; waiting up to/.test(l)),
        'CANCEL: the cancel file is written, the driver exits 4, nothing is killed');
    assert(warned.every(w => w !== CANCEL_REFUSED_TEXT), 'CANCEL: no refusal outside activation');

    // ── The stall offer goes through the caller ─────────────────────────────────────────────────
    script = () => ({ lines: [{ v: 1, t: 'hello', mode: 'build', showWindow: false }, { v: 1, t: 'phase', name: 'open' }], hang: true, onCancelFile: {} });
    stallAnswer = true;
    run = await build({ stallMs: 20 });
    assert(stalls.length === 1 && /no progress for 2 minute\(s\)/.test(stalls[0]) && run.rerunVisible === true && run.code === 4,
        `STALL: the offer is asked through askStall; yes stops the run for a re-run with the window shown (${stalls[0]})`);

    // ── Targets, and the project's build number ─────────────────────────────────────────────────
    script = () => ({ fixture: 'list-targets' });
    run = await runDriver({ mode: 'listTargets', timeoutMs: 100000 }, env, ++seq);
    const lines = targetListLines(run, { adsDllConfigured: false });
    assert(!fake.calls[fake.calls.length - 1].args.includes('-CancelFile') && lines.length > 0 && run.state.targets &&
        run.state.targets.local.every(t => lines.some(l => l.includes(t.netId))), `TARGETS: no cancel file; each runtime listed (${lines.length} line(s))`);
    assert(projectTcBuild(SLN, fs) === '4026' && projectTcBuild(path.join(TMP, 'none.sln'), fs) === null, 'BUILD NUMBER: read from the .tsproj the .sln references');

    fs.rmSync(TMP, { recursive: true, force: true });
    if (errors > 0) { console.error(`\n${errors} core XAE build assertion(s) failed.`); process.exit(1); }
    console.log('\nAll core XAE build assertions passed.');
})().catch((e) => { console.error(e); process.exit(1); });
