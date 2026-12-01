/**
 * @file xaeBuild.js
 * @description One "Build through XAE" run, VS Code-free (roadmap R16, phase 1): spawn the driver
 * (resources/xae/build-plc-project.ps1 `-Json`), follow it to its end (progress, cancel file, grace
 * period, force stop, timeout, stall watchdog), and reduce what it reported to placed problems and the
 * run's verdict. ONE implementation, used by src/commands/xaeBuildCommands.js and later by the MCP
 * server.
 *
 * The protocol, the run state and every text are the pure src/xaeBuild.js; the placement of XAE's
 * messages on files, components and panes is src/xaeErrorPlacement.js. What this module adds is the
 * orchestration around them. It shows nothing and reads no setting: whatever a run needs to ask or
 * say goes through the `DriverEnv` callbacks (`log`, `warn`, `askStall`), and the settings (window
 * mode, configuration, platform, timeouts, TcAdsDll.dll folder) are parameters.
 *
 * Rules kept here (DEVELOPMENT.md "XAE build (R14)"): a cancel writes the cancel file first and waits
 * the grace period for the driver's exit 4, then force-stops PowerShell's tree and, only when the
 * driver reported `ours: true`, the XAE Shell's PID; never once activation has begun. A timeout in an
 * uninterruptible phase waits 5 more minutes once, then only warns. The stall offer is made once (again
 * after "keep waiting").
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { runChild, killProcessTree } = require('../compileCheck');
const {
    EXIT, buildDriverArgs, createLineSplitter, parseLine, createRunState, reduce, describeExit, describeBootProject, describeUiMode,
    canCancel, isStalled, reachedBuildResult, noErrorDetails, needsCompileFallback, unknownRuntimesText
} = require('../xaeBuild');
const { placeXaeErrors, placementSummary } = require('../xaeErrorPlacement');

/** What a force stop during launch says: a DCOM-launched shell is not in PowerShell's tree. */
const LAUNCH_STOP_TEXT = 'An XAE Shell may have been started and left running (the run was stopped before it was identified); close TcXaeShell in Task Manager.';
/** What a cancel during activation says. */
const CANCEL_REFUSED_TEXT = 'The XAE build is activating the target; cancelling now could leave the runtime in CONFIG. It will finish on its own.';
/** What a second timeout during activation says (the run is not stopped). */
const ACTIVATION_TIMEOUT_TEXT = 'The XAE build timed out during activation; check the target. It was not stopped.';

/**
 * @typedef {Object} DriverRun What one driver run ended with.
 * @property {number|null} code
 * @property {'exit'|'timeout'|'spawn-error'|'killed'} outcome
 * @property {import('../xaeBuild').RunState} state
 * @property {string} error
 * @property {string[]} stderr PowerShell's error lines.
 * @property {boolean} rerunVisible The user asked (stall offer) to re-run with the window shown, and
 *   the stop was not refused.
 * @property {boolean} shellKilled The XAE Shell this run started was force-stopped.
 * @property {boolean} activationTimedOut The timeout fired during activation (nothing was killed).
 */

/**
 * @typedef {Object} DriverEnv Where and how runs happen, and how they talk to the caller.
 * @property {Function} spawn child_process.spawn or a fake.
 * @property {Function} execFile child_process.execFile or a fake (taskkill).
 * @property {string} platform process.platform or a stand-in.
 * @property {string} scriptPath The driver (resources/xae/build-plc-project.ps1).
 * @property {string} tmpDir Where cancel files are created.
 * @property {number} minuteMs A minute (tests shrink it).
 * @property {number} graceMs How long a cancel waits for exit 4 before the force stop.
 * @property {number} stallCheckMs How often the stall watchdog looks.
 * @property {() => string} adsDllDir The TcAdsDll.dll folder ('' = the driver searches), read at each run.
 * @property {(line: string) => void} log A line for the run's log (the output channel).
 * @property {(text: string) => void} warn Something the user must be told now (a refused cancel, an
 *   activation timeout).
 * @property {(message: string) => Promise<boolean>} askStall The stall offer: true = stop and re-run
 *   with the window shown, false = keep waiting.
 * @property {() => string} [stamp] The log's time stamp (default `[ISO time]`).
 */

/** `[ISO time]`, the run log's stamp. */
const defaultStamp = () => `[${new Date().toISOString()}]`;

/**
 * The project's TwinCAT build number, from the system project the solution references: a `.tsproj`,
 * or a `.tspproj` (a TwinCAT project saved as separate files).
 * @param {string} slnPath
 * @param {{readFileSync: (p: string, enc: 'utf8') => string}} fsx
 * @returns {string|null} e.g. '4026'.
 */
function projectTcBuild(slnPath, fsx) {
    try {
        const sln = fsx.readFileSync(slnPath, 'utf8');
        const m = /"([^"]+\.tsp?proj)"/i.exec(sln);
        if (!m) return null;
        const tsproj = path.join(path.dirname(slnPath), ...m[1].split(/[\\/]/));
        const v = /TcVersion="3\.1\.(\d+)\.\d+"/.exec(fsx.readFileSync(tsproj, 'utf8'));
        return v ? v[1] : null;
    } catch (e) {
        return null;
    }
}

/**
 * Spawns the driver and follows it to its end: progress, cancel, timeout, stall.
 * @param {{mode: 'build'|'activate'|'listTargets', slnPath?: string, showWindow?: boolean, configuration?: string,
 *   platform?: string, targetNetId?: string, shellOverride?: string, timeoutMs: number, stallMs?: number,
 *   token?: {isCancellationRequested: boolean, onCancellationRequested: (fn: () => void) => any},
 *   progress?: {report: (v: {message?: string}) => void}}} o
 * @param {DriverEnv} env
 * @param {number} seq This run's number (unique per caller), for the cancel file's name.
 * @returns {Promise<DriverRun>}
 */
async function runDriver(o, env, seq) {
    const { spawn, execFile, platform, minuteMs, graceMs } = env;
    const stamp = env.stamp || defaultStamp;
    const state = createRunState({ expectedNetId: o.targetNetId });
    const cancelFile = o.mode === 'listTargets' ? '' : path.join(env.tmpDir, `tc-toolkit-xae-cancel-${process.pid}-${Date.now()}-${seq}`);
    if (cancelFile) { try { fs.unlinkSync(cancelFile); } catch (e) { /* not there: good */ } }
    const args = buildDriverArgs({
        scriptPath: env.scriptPath, slnPath: o.slnPath, mode: o.mode, showWindow: o.showWindow, configuration: o.configuration,
        platform: o.platform, targetNetId: o.targetNetId, shellOverride: o.shellOverride, cancelFile, adsDllDir: env.adsDllDir()
    });
    const log = env.log;
    /** @type {any} */
    let child = null;
    const spawnCapture = (/** @type {string} */ c, /** @type {string[]} */ a, /** @type {Object} */ opt) => { child = spawn(c, a, opt); return child; };
    let lastPhase = '';
    const splitter = createLineSplitter((line) => {
        const item = parseLine(line);
        reduce(state, item, Date.now());
        if (item.kind === 'log') {
            if (item.text.trim()) log(item.text);
        } else if (item.event.t === 'phase' && state.phase !== lastPhase) {
            lastPhase = state.phase || '';
            if (o.progress) o.progress.report({ message: lastPhase });
        }
    });
    /** @type {(() => void)|null} */
    let forceResolve = null;
    let exited = false;
    let stopping = false;
    let timedOut = false;
    let shellKilled = false;
    let rerunVisible = false;
    /** The user pressed Cancel: no stall re-run follows, whichever came first. */
    let userCancelled = false;
    let activationTimedOut = false;
    let extended = false;
    /** @type {string[]} */
    const stderrLines = [];
    // Decoded across chunk boundaries like stdout: a UTF-8 character or a line split between two
    // chunks stays whole.
    const stderrSplitter = createLineSplitter((line) => {
        if (!line.trim()) return;
        stderrLines.push(line);
        log(line);
    });
    /** @type {any[]} */
    const timers = [];
    const finished = runChild(/** @type {any} */ (spawnCapture), 'powershell.exe', args, {
        // The real timeout is handled below (graceful first); this is only a backstop.
        timeoutMs: 2147483647,
        onStdout: (chunk) => splitter.push(chunk),
        onStderr: (chunk) => stderrSplitter.push(chunk),
        onCancel: (cancel) => { forceResolve = cancel; }
    }).then((r) => { exited = true; return r; });

    const delay = (/** @type {number} */ ms) => new Promise((resolve) => { timers.push(setTimeout(resolve, ms)); });
    function forceStop() {
        if (child) killProcessTree(child, { platform, execFile: /** @type {any} */ (execFile) });
        const sh = state.shell;
        if (sh && sh.ours && sh.pid) {
            shellKilled = true;
            // The PID was reported long ago and may have been reused: the image filter makes
            // taskkill touch it only while it is still an XAE Shell.
            execFile('taskkill', ['/PID', String(sh.pid), '/FI', 'IMAGENAME eq TcXaeShell*', '/T', '/F'], { windowsHide: true },
                () => { /* gone or already gone */ });
            log(`${stamp()} Force-stopped the XAE Shell this run started (PID ${sh.pid}).`);
        } else if (sh && sh.pid === null) {
            log(`${stamp()} The XAE Shell could not be identified as this run's, so it was left running; close it yourself.`);
        } else if (!sh && state.phase === 'launch') {
            log(`${stamp()} ${LAUNCH_STOP_TEXT}`);
        }
        if (forceResolve) forceResolve();
    }
    /**
     * Cancel file, grace period, then the force stop — never once activation has begun.
     * @returns {Promise<'stopped'|'refused'>}
     */
    async function requestStop() {
        if (stopping || exited) return 'stopped';
        if (!canCancel(state)) return 'refused';
        stopping = true;
        if (cancelFile) {
            try { fs.writeFileSync(cancelFile, 'cancel'); } catch (e) { log(`${stamp()} Could not write the cancel file: ${e}`); }
            log(`${stamp()} Cancel requested; waiting up to ${Math.round(graceMs / 1000)} s for the driver to close the XAE Shell.`);
            await Promise.race([finished, delay(graceMs)]);
        }
        // The grace timer fires before pending output is read: let the driver's last lines (an
        // 'activate' phase, say) reach the state before deciding on a force stop.
        await new Promise((resolve) => setImmediate(resolve));
        if (exited) return 'stopped';
        if (!canCancel(state)) {
            // It entered activation during the grace period: let it finish.
            stopping = false;
            log(`${stamp()} ${CANCEL_REFUSED_TEXT}`);
            return 'refused';
        }
        forceStop();
        return 'stopped';
    }
    if (o.token) {
        o.token.onCancellationRequested(() => {
            // A Cancel withdraws a stall re-run chosen before it, and blocks one chosen after it.
            userCancelled = true;
            rerunVisible = false;
            requestStop().then((r) => {
                if (r === 'refused') env.warn(CANCEL_REFUSED_TEXT);
            });
        });
    }
    /** The timeout fell in a phase that is never stopped: wait 5 more minutes once, then only warn. */
    const onActivationTimeout = () => {
        if (exited) return;
        if (!extended) {
            extended = true;
            log(`${stamp()} The timeout fell during activation; waiting 5 more minutes.`);
            timers.push(setTimeout(onTimeout, 5 * minuteMs));
        } else {
            activationTimedOut = true;
            log(`${stamp()} Timed out during activation; check the target. The run was not stopped.`);
            env.warn(ACTIVATION_TIMEOUT_TEXT);
        }
    };
    function onTimeout() {
        if (exited) return;
        if (!canCancel(state)) { onActivationTimeout(); return; }
        // Set before the stop so a run that honours the cancel file (exit 4) is judged a timeout.
        timedOut = true;
        log(`${stamp()} The run timed out; stopping it.`);
        requestStop().then((r) => {
            if (r !== 'refused') return;
            // It entered activation during the grace period: not a timeout (yet), and still watched.
            timedOut = false;
            onActivationTimeout();
        });
    }
    timers.push(setTimeout(onTimeout, o.timeoutMs));
    if (o.stallMs && o.mode !== 'listTargets') {
        let offered = false;
        const watch = setInterval(() => {
            // Not while a stop is under way (a Cancel, a timeout, an earlier re-run): it is ending anyway.
            if (offered || exited || stopping || userCancelled
                || !isStalled(state, Date.now(), { showWindow: o.showWindow, stallMs: /** @type {number} */ (o.stallMs) })) return;
            offered = true;
            const minutes = Math.round(/** @type {number} */ (o.stallMs) / minuteMs);
            log(`${stamp()} No output from the headless XAE build for ${minutes} minute(s) (phase: ${state.phase || 'starting'}).`);
            Promise.resolve(env.askStall(
                `The headless XAE build has shown no progress for ${minutes} minute(s); it may be waiting on a dialog nobody can see.`)).then((rerun) => {
                if (rerun) {
                    // The offer stayed on screen while the user pressed Cancel: that Cancel wins.
                    if (userCancelled || (o.token && o.token.isCancellationRequested)) return;
                    // Tentative: withdrawn when the stop is refused (activation began meanwhile).
                    rerunVisible = true;
                    requestStop().then((r) => { if (r === 'refused') rerunVisible = false; });
                } else {
                    state.lastEventAt = Date.now();
                    offered = false;
                }
            });
        }, env.stallCheckMs);
        timers.push({ interval: watch });
    }

    const r = await finished;
    splitter.end();
    stderrSplitter.end();
    for (const t of timers) { if (t && t.interval) clearInterval(t.interval); else clearTimeout(t); }
    if (cancelFile) { try { fs.unlinkSync(cancelFile); } catch (e) { /* never written */ } }
    // runChild's 'cancelled' is this module's force stop: a timeout's, or a user's.
    /** @type {DriverRun['outcome']} */
    let outcome = r.outcome === 'cancelled' ? (timedOut ? 'timeout' : 'killed') : r.outcome;
    // A timeout that the driver honoured through the cancel file (exit 4) is still a timeout.
    if (timedOut && r.outcome === 'exit' && r.code === EXIT.CANCELLED) outcome = 'timeout';
    // A re-run only follows a run that really stopped (not one that finished on its own meanwhile).
    const stopped = outcome !== 'exit' || r.code === EXIT.CANCELLED;
    return {
        code: r.code, outcome, state, error: r.error, stderr: stderrLines,
        rerunVisible: rerunVisible && stopped && !userCancelled, shellKilled, activationTimedOut
    };
}

/**
 * @typedef {Object} RunAssessment What a finished build or activation run means.
 * @property {string[]} lines The run log's lines, in order (stamped where the log stamps them).
 * @property {boolean} built The run reached a build result: its problems replace the previous ones.
 * @property {ReturnType<typeof placeXaeErrors>} placement XAE's messages placed on files, components, panes.
 * @property {ReturnType<typeof describeExit>} exit The verdict (`ok`, `title`, `severity`, `detail`).
 * @property {string} title The verdict's title, with a target mismatch or an activation timeout in front.
 * @property {'error'|'warning'|'info'|string} severity
 * @property {string} errorsLine The placement summary, or why there are no error details.
 * @property {ReturnType<typeof noErrorDetails>} missingDetails
 * @property {boolean} runFallback A confirmed compile failure placed nothing: TC Toolkit's own check
 *   should stand in.
 * @property {ReturnType<typeof describeBootProject>} boot
 * @property {string|null} errorRoute How the error details were read ('typed', 'late-bound', 'none').
 * @property {string} uiMode
 */

/**
 * Reduces a finished build or activation run to its verdict, its placed problems and its log lines.
 * @param {DriverRun} run
 * @param {string} slnPath
 * @param {{adsDllConfigured: boolean, retargetProblem?: string, channelName: string, stamp?: () => string,
 *   logRef?: string, placedIn?: string,
 *   fsx?: {readFile: (p: string) => string, exists: (p: string) => boolean, canonical: (p: string) => string}}} o
 *   `channelName`: where the full log is, for the texts that point at it. A caller with no output
 *   channel or Problems panel (the MCP server) names its own: `logRef` (default `'<channelName>'`) and
 *   `placedIn` (default `Problems`).
 * @returns {RunAssessment}
 */
function assessRun(run, slnPath, o) {
    const stamp = o.stamp || defaultStamp;
    const fsx = o.fsx || { readFile: (p) => fs.readFileSync(p, 'utf8'), exists: (p) => fs.existsSync(p), canonical: (p) => fs.realpathSync.native(p) };
    /** @type {string[]} */
    const lines = [];
    const { state } = run;
    const uiMode = describeUiMode(state);
    if (state.mode) lines.push(`${stamp()} ${uiMode}`);
    if (state.protocolWarnings > 0) lines.push(`${stamp()} ${state.protocolWarnings} driver line(s) were not readable events of this version.`);
    // A run that did not get to a build result says nothing about the code: the previous problems stay.
    const built = reachedBuildResult(run.code, run.outcome, state);
    const placement = placeXaeErrors(state.errorItems, state.panes, {
        readFile: fsx.readFile, exists: fsx.exists, slnDir: path.dirname(slnPath), canonical: fsx.canonical
    });
    const d = describeExit(run.code, run.outcome, state, {
        error: run.error, stderr: run.stderr, solutionName: path.basename(slnPath, path.extname(slnPath)),
        errorCount: placement.errors, retargetProblem: o.retargetProblem || '', adsDllConfigured: o.adsDllConfigured
    });
    for (const g of placement.general) lines.push(`  ${g.severity} (not placed): ${g.description}${g.file ? ` [${g.file}${g.line ? `:${g.line}` : ''}]` : ''}`);
    // A file-less "build ... failed" item is XAE's summary: one line, never a problem or a count.
    for (const n of placement.notes) lines.push(`  XAE: ${n.description}`);
    // Nothing to place and nothing to read: say why (the driver's per-step reasons), never guess.
    const missingDetails = built ? noErrorDetails(run.code, run.outcome, state) : null;
    // A confirmed compile failure with nothing placed in Problems: TC Toolkit's own check stands in.
    const runFallback = built && needsCompileFallback(run.code, run.outcome, state, placement.placed);
    const logRef = o.logRef || `'${o.channelName}'`;
    const errorsLine = missingDetails ? `${missingDetails.text} See ${logRef}.`
        : (built ? placementSummary(placement, run.code === null ? -1 : run.code, o.channelName, { logRef, placedIn: o.placedIn }) : '');
    let title = d.title;
    let severity = d.severity;
    if (state.targetMismatch) {
        title = `The driver activated ${state.target ? state.target.netId : 'another target'}, not the confirmed ${state.expectedNetId}. ${title}`;
        severity = 'error';
    }
    if (run.activationTimedOut) title = `Timed out during activation; check the target. ${title}`;
    lines.push(`${stamp()} ${title}${errorsLine ? ' ' + errorsLine : ''}`);
    if (d.detail) lines.push(`  ${d.detail}`);
    // The boot project of an activation, per PLC project, and each PLC's state after the restart.
    const boot = describeBootProject(state);
    if (boot) for (const line of boot.lines) lines.push(`  ${line}`);
    if (state.shell && !state.shell.ours && run.outcome !== 'exit') {
        lines.push('  The XAE Shell was not started by this run (or could not be identified), so it was left running.');
    }
    const errorRoute = state.errorDetails ? state.errorDetails.route : null;
    if (built && errorRoute) {
        lines.push(`  Error details read: ${errorRoute === 'typed' ? 'through the typed EnvDTE reader'
            : (errorRoute === 'late-bound' ? 'through the late-bound COM reads' : 'by no route')}.`);
    }
    return { lines, built, placement, exit: d, title, severity, errorsLine, missingDetails, runFallback, boot, errorRoute, uiMode };
}

/**
 * TC Toolkit's own check on a solution's PLC projects, standing in when XAE returned no error details:
 * one check per project, in order, stopping at the first that cannot run for a reason that holds for
 * the rest too (no compiler, a check already running, the user's cancel).
 * @param {string[]} projectKeys
 * @param {{displayName: (key: string) => string, check: (projectKey: string, append: boolean) => Promise<any>}} o
 *   `check` runs one project's check (`append`: keep the problems of the projects already checked).
 * @returns {Promise<import('../xaeBuild').FallbackResult[]>}
 */
async function runCompileFallback(projectKeys, o) {
    /** @type {import('../xaeBuild').FallbackResult[]} */
    const results = [];
    for (const projectKey of projectKeys) {
        const name = o.displayName(projectKey);
        /** @type {any} */
        let r;
        try {
            r = await o.check(projectKey, results.some(x => x.ok));
        } catch (err) {
            r = { ok: false, reason: 'failed', message: err && /** @type {any} */ (err).message ? /** @type {any} */ (err).message : String(err) };
        }
        const one = r && typeof r === 'object' ? r : { ok: false, reason: 'failed' };
        results.push({ name, ok: one.ok === true, reason: one.reason, message: one.message, errors: one.errors, warnings: one.warnings });
        // No compiler, a run already in progress, or the user's cancel: the same for every project
        // after this one, so it is said once.
        if (one.reason === 'setup' || one.reason === 'running' || one.reason === 'cancelled') break;
    }
    return results;
}

/**
 * The log lines of a `-ListTargets` run: each runtime of this machine, those left out and why, and a
 * project target that is not on this machine.
 * @param {DriverRun} run
 * @param {{adsDllConfigured: boolean}} o
 * @returns {string[]}
 */
function targetListLines(run, o) {
    /** @type {string[]} */
    const lines = [];
    const t = run.state.targets;
    if (t && (t.local.length > 0 || t.unknown.length > 0)) {
        for (const r of t.local) {
            lines.push(`  ${r.netId.padEnd(20)} ${r.kind.padEnd(10)} ${r.name}  ${r.platform || 'platform unknown'}${t.projectNetId === r.netId ? '  (project)' : ''}` +
                (r.netIdSource === 'ads' ? '  AmsNetId confirmed over ADS' : (r.netIdSource === 'file-time' ? '  AmsNetId from its configuration, instance running' : '')));
        }
        for (const u of t.unknown) {
            lines.push(`  ${'AmsNetId unknown'.padEnd(20)} ${u.kind.padEnd(10)} ${u.name}  not offered: ${u.reason}` +
                (u.fileNetId ? ` (its configuration file names ${u.fileNetId})` : ''));
        }
        if (t.unknown.length > 0) lines.push(`  ${unknownRuntimesText(t.unknown, { adsDllConfigured: o.adsDllConfigured })}`);
    } else {
        lines.push(`  none found. ${describeExit(run.code, run.outcome, run.state).title}`);
    }
    if (t && t.projectNetId && !t.local.some(r => r.netId === t.projectNetId)) {
        lines.push(`  The project names ${t.projectNetId}, which is not a runtime of this machine: activation onto it is refused.`);
    }
    return lines;
}

module.exports = {
    runDriver, assessRun, runCompileFallback, targetListLines, projectTcBuild,
    LAUNCH_STOP_TEXT, CANCEL_REFUSED_TEXT, ACTIVATION_TIMEOUT_TEXT
};
