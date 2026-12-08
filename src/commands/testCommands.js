/**
 * @file commands/testCommands.js
 * @description R18 in VS Code: a Test Explorer entry per project test file and TEST case, run
 * through the compiler's `--test --json` against the project's exported objects. Test files are
 * sidecars (`*.test.st`); they are never added to a `.plcproj` and XAE never sees them.
 */

'use strict';

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { discoverTestFiles, runProjectTests } = require('../core/testRunner');
const { resolveGpp, thisMachine, gppTooOldText } = require('../gpp');
const { checkSetup } = require('../compileCheck');
const { testsInSource } = require('../core/testFiles');

/** Every project of the host's project map. */
function projectsOf(projectMap) {
    return projectMap?.projects instanceof Map ? [...projectMap.projects.values()] : [];
}

/** The project whose directory contains `file`, by the project map's own longest-prefix rule. */
function projectOf(projectMap, file) {
    if (projectMap?.projects instanceof Map && typeof projectMap.projectFor === 'function') {
        const key = projectMap.projectFor(file);
        return projectMap.projects.get(key);
    }
    return undefined;
}

/** The children of an item as TestItems (TestItemCollection yields [id, item] pairs). */
function childrenOf(item) {
    const out = [];
    item.children.forEach((child) => out.push(child));
    return out;
}

const LAST_RUN_KEY = 'tcToolkit.tests.lastRun';
const { COUNTED, runOutputText, resultLine, summaryLine } = require('../core/testRunOutput');

/**
 * Register the test controller, its run/refresh commands and the sidecar watcher.
 * @param {vscode.ExtensionContext} context
 * @param {{getProjectMap?: () => any, onRunFinished?: () => void}} [options] `onRunFinished` after
 *   every run (the start page re-reads the last counts).
 * @returns {{lastRun: () => ({passed: number, failed: number, errored: number, skipped: number, at: string}|undefined)}}
 */
function registerTestCommands(context, options = {}) {
    const lastRun = () => context.workspaceState.get(LAST_RUN_KEY);
    if (!vscode.tests?.createTestController) return { lastRun };
    const getProjectMap = options.getProjectMap || (() => undefined);
    const output = vscode.window.createOutputChannel('TC Toolkit Tests');
    const diagnostics = vscode.languages.createDiagnosticCollection('tcToolkitTests');
    const controller = vscode.tests.createTestController('tcToolkitTests', 'TC Toolkit tests');
    context.subscriptions.push(controller, output, diagnostics);
    const fileItems = new Map();

    let generation = 0;
    const discover = () => {
        const current = ++generation;
        controller.items.replace([]);
        fileItems.clear();
        if (vscode.workspace.getConfiguration('tcToolkit.tests').get('enabled') === false) return;
        const seen = new Set();
        const addFile = (file, outside) => {
            const absolute = path.resolve(file);
            if (seen.has(absolute)) return;
            seen.add(absolute);
            const uri = vscode.Uri.file(absolute);
            const item = controller.createTestItem(`file:${absolute}`, path.basename(file), uri);
            let text = '';
            try {
                text = fs.readFileSync(file, 'utf8');
            } catch {
                // An unreadable test file is listed; the run reports it
            }
            for (const test of testsInSource(text)) {
                const child = controller.createTestItem(
                    `${absolute}:${test.line}:${test.name}`,
                    test.name,
                    uri
                );
                child.range = new vscode.Range(test.line, 0, test.line, 400);
                item.children.add(child);
            }
            // The spec lists a test file outside every project but it cannot run (no objects to test).
            if (outside) item.description = 'not in a PLC project';
            controller.items.add(item);
            fileItems.set(absolute, item);
        };
        for (const project of projectsOf(getProjectMap())) {
            for (const file of discoverTestFiles(project.dir)) addFile(file, false);
        }
        Promise.resolve(vscode.workspace.findFiles('**/*.test.st', '**/{node_modules,ST_Files,.git}/**')).then((uris) => {
            if (current !== generation) return;
            for (const uri of uris || []) {
                if (uri.scheme === 'file' && projectOf(getProjectMap(), uri.fsPath) === undefined) addFile(uri.fsPath, true);
            }
        }, () => {});
    };

    /**
     * Put diagnostics on real files (test files and other project sources); a diagnostic on an
     * exported temporary unit is only shown in the output channel, since that path disappears.
     */
    const publishDiagnostics = (report, exported) => {
        const temporary = new Set((exported || []).map((input) => path.resolve(input.name)));
        const byFile = new Map();
        for (const diagnostic of report.diagnostics ?? []) {
            if (!diagnostic || !diagnostic.file) continue;
            const file = path.resolve(diagnostic.file);
            if (temporary.has(file)) continue;
            const line = Number(diagnostic.line) > 0 ? Number(diagnostic.line) - 1 : 0;
            const list = byFile.get(file) ?? [];
            list.push(new vscode.Diagnostic(
                new vscode.Range(line, 0, line, 1000),
                String(diagnostic.message ?? ''),
                diagnostic.severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Error
            ));
            byFile.set(file, list);
        }
        for (const [file, list] of byFile) diagnostics.set(vscode.Uri.file(file), list);
    };

    const runHandler = async (request) => {
        const counts = { passed: 0, failed: 0, errored: 0, skipped: 0 };
        const rawRun = controller.createTestRun(request);
        // Every result goes through the run; counting there keeps the tally in step with what is shown.
        // The Test Results panel shows only what the run itself records (CRLF line endings), so
        // every line goes to the run as well as to the output channel.
        const log = (text) => {
            output.appendLine(text);
            rawRun.appendOutput(runOutputText(text));
        };
        const run = new Proxy(rawRun, {
            get(target, key) {
                const value = target[key];
                if (typeof value !== 'function') return value;
                if (COUNTED.includes(String(key))) {
                    return (...args) => {
                        counts[key]++;
                        const [item] = args;
                        target.appendOutput(runOutputText(resultLine(String(key), item, args[1], args[2])), undefined, item);
                        return value.apply(target, args);
                    };
                }
                return value.bind(target);
            }
        });
        diagnostics.clear();
        try {
            const include = Array.isArray(request.include) ? request.include : [];
            const selected = include.length > 0
                ? [...fileItems.entries()].filter(([, item]) =>
                      include.includes(item) ||
                      childrenOf(item).some((child) => include.includes(child)))
                : [...fileItems.entries()];
            const config = vscode.workspace.getConfiguration('tcToolkit.compiler');
            const testConfig = vscode.workspace.getConfiguration('tcToolkit.tests');
            if (testConfig.get('enabled') === false) return;
            const timeoutMs = Math.max(1000, Number(testConfig.get('timeoutMs', 30000)) || 30000);
            const configured = String(config.get('path', '') || '');
            // The compiler needs Node 22+: reuse Compile Project's discovery (PATH, Windows install
            // dirs, and the editor's own runtime only with ELECTRON_RUN_AS_NODE), never a raw
            // process.execPath from the extension host.
            const setup = await checkSetup(
                { compilerPath: configured, nodePath: String(config.get('nodePath', '') || '') },
                { extensionRoot: context.extensionPath }
            );
            if (setup.ok !== true) {
                const message = setup.problems.map((problem) => problem.message).join('\n')
                    || 'The compiler is not available to run the tests.';
                log(message);
                output.show(true);
                for (const [, item] of selected) {
                    for (const child of childrenOf(item)) run.errored(child, new vscode.TestMessage(message));
                }
                return;
            }
            const gppSetting = String(testConfig.get('gppPath', '') || config.get('gppPath', '') || '');
            const gpp = resolveGpp({ configured: gppSetting, ...thisMachine() });
            if (gpp.ok !== true || gpp.tooOld === true) {
                const message = gpp.ok === true && gpp.tooOld === true
                    ? gppTooOldText(gpp.version || '?')
                    : 'No usable g++ found for the tests; set tcToolkit.tests.gppPath.';
                log(message);
                output.show(true);
                for (const [, item] of selected) {
                    for (const child of childrenOf(item)) run.errored(child, new vscode.TestMessage(message));
                }
                return;
            }
            const byProject = new Map();
            for (const [file, item] of selected) {
                const project = projectOf(getProjectMap(), file);
                if (project === undefined) {
                    for (const child of childrenOf(item)) {
                        run.errored(child, new vscode.TestMessage('No PLC project contains this test file.'));
                    }
                    continue;
                }
                const list = byProject.get(project) ?? [];
                list.push({ file, item });
                byProject.set(project, list);
            }
            const abort = new AbortController();
            const cancelListener = run.token.onCancellationRequested(() => {
                abort.abort();
                cancelListener.dispose();
            });
            for (const [project, entries] of byProject) {
                if (abort.signal.aborted) break;
                try {
                    const { result, inputs, notes } = await runProjectTests(project, entries.map((e) => e.file), {
                        extensionRoot: context.extensionPath,
                        compilerPath: setup.compilerPath,
                        nodePath: setup.nodeCommand,
                        nodeEnv: setup.nodeEnv,
                        gppPath: gpp.path,
                        signal: abort.signal,
                        timeoutMs,
                        libraryStubs: {
                            mode: String(testConfig.get('libraryStubs', 'download') || 'download'),
                            folder: String(testConfig.get('libraryStubsFolder', '') || '')
                        }
                    });
                    for (const note of notes) log(note);
                    const report = result.report;
                    const reportDiagnostics = (report && Array.isArray(report.diagnostics)) ? report.diagnostics : [];
                    if (report) publishDiagnostics(report, inputs);
                    for (const d of reportDiagnostics) {
                        log(`${d.file ?? ''}:${d.line ?? 0}: ${d.message}`);
                    }
                    // Compiler warnings (ignored pragmas etc.) arrive on stderr, also on success.
                    const stderrText = result.stderr.trim();
                    if (stderrText !== '') log(stderrText);
                    // No test report at all, or only diagnostics (a compile/parse error): every
                    // selected test failed to run for a reason the output now shows.
                    if (!report || !Array.isArray(report.files)
                        || (report.files.length === 0 && reportDiagnostics.length > 0)) {
                        const first = reportDiagnostics[0];
                        const detail = stderrText || `exit ${result.exitCode}`;
                        if (stderrText === '') log(detail);
                        output.show(true);
                        const message = first && first.message
                            ? `${first.file ?? ''}:${first.line ?? 0}: ${first.message}`
                            : `The test run produced no report: ${detail.split('\n')[0]}`;
                        for (const { item } of entries) {
                            for (const child of childrenOf(item)) {
                                run.errored(child, new vscode.TestMessage(message));
                            }
                        }
                        continue;
                    }
                    const byFile = new Map((report.files ?? []).map((f) => [path.resolve(f.path), f]));
                    for (const { file, item } of entries) {
                        const entry = byFile.get(path.resolve(file));
                        let testLineCount = 0;
                        try {
                            testLineCount = fs.readFileSync(file, 'utf8').split(/\r\n|\r|\n/).length;
                        } catch {
                            // An unreadable test file still maps its report by name.
                        }
                        const byName = new Map();
                        for (const test of entry?.tests ?? []) {
                            if (!byName.has(test.name)) byName.set(test.name, []);
                            byName.get(test.name).push(test);
                        }
                        for (const child of childrenOf(item)) {
                            const list = byName.get(child.label) ?? [];
                            const test = list.shift();
                            if (test === undefined) {
                                if (entry === undefined && reportDiagnostics.length > 0) {
                                    run.errored(child, new vscode.TestMessage(reportDiagnostics[0].message));
                                } else {
                                    // The compiler did not list it: a TEST inside a false {IF …}
                                    // branch, which the scanner cannot evaluate at discovery.
                                    run.skipped(child);
                                }
                            } else if (test.status === 'passed') {
                                run.passed(child, test.durationMs ?? 0);
                            } else if (test.status === 'skipped') {
                                run.skipped(child);
                            } else {
                                const failures = test.failures ?? [];
                                const message = failures.map((f) => f.message).join('\n') || test.status;
                                const failure = new vscode.TestMessage(message);
                                // An EXCEPTION's line is the fault site in the compiled POU; an
                                // assertion's line is in the test file.
                                const line = failures.find((f) => f.assertion !== 'EXCEPTION'
                                    && Number(f.line) > 0
                                    && (testLineCount === 0 || Number(f.line) <= testLineCount))?.line;
                                if (line !== undefined) {
                                    failure.location = new vscode.Location(
                                        vscode.Uri.file(file),
                                        new vscode.Position(Number(line) - 1, 0)
                                    );
                                }
                                run.failed(child, failure, test.durationMs ?? 0);
                            }
                        }
                    }
                } catch (e) {
                    const message = e instanceof Error ? e.message : String(e);
                    log(message);
                    output.show(true);
                    for (const { item } of entries) {
                        for (const child of childrenOf(item)) run.errored(child, new vscode.TestMessage(message));
                    }
                }
            }
        } finally {
            if (COUNTED.some((key) => counts[key] > 0)) rawRun.appendOutput(runOutputText(summaryLine(counts)));
            run.end();
            if (COUNTED.some((key) => counts[key] > 0)) {
                await context.workspaceState.update(LAST_RUN_KEY, { ...counts, at: new Date().toISOString() });
                if (options.onRunFinished) options.onRunFinished();
            }
        }
    };
    const profile = controller.createRunProfile('Run', vscode.TestRunProfileKind.Run, runHandler, true);
    /** The sidecar file a command was given, or the active editor's. */
    const testFileOf = (uri) => {
        const file = uri && uri.fsPath ? uri.fsPath
            : vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.fsPath;
        return file && /\.test\.st$/i.test(file) ? path.resolve(file) : undefined;
    };
    const sidecars = vscode.workspace.createFileSystemWatcher('**/*.test.st');
    const projects = vscode.workspace.createFileSystemWatcher('**/*.plcproj');
    const refresh = () => discover();
    sidecars.onDidCreate(refresh);
    sidecars.onDidDelete(refresh);
    projects.onDidCreate(refresh);
    projects.onDidDelete(refresh);
    context.subscriptions.push(
        sidecars,
        projects,
        vscode.commands.registerCommand('tcToolkit.tests.refresh', discover),
        vscode.commands.registerCommand('tcToolkit.tests.runAll', async () => {
            discover();
            if (fileItems.size === 0) {
                vscode.window.showInformationMessage('TC Toolkit: no *.test.st files in the PLC projects.');
                return;
            }
            await runHandler(new vscode.TestRunRequest(undefined, undefined, profile));
        }),
        vscode.commands.registerCommand('tcToolkit.tests.runFile', async (uri) => {
            const file = testFileOf(uri);
            if (file === undefined) {
                vscode.window.showInformationMessage('TC Toolkit: open or select a *.test.st file first.');
                return;
            }
            discover();
            const item = fileItems.get(file);
            if (item === undefined) {
                vscode.window.showInformationMessage('TC Toolkit: this test file is not inside a PLC project.');
                return;
            }
            await runHandler(new vscode.TestRunRequest([item], undefined, profile));
        }),
        vscode.commands.registerCommand('tcToolkit.tests.open', async () => {
            discover();
            await vscode.commands.executeCommand('workbench.view.testing.focus');
        }),
        vscode.workspace.onDidSaveTextDocument((doc) => {
            if (/\.test\.st$/i.test(doc.uri.fsPath)) discover();
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('tcToolkit.tests')) discover();
        })
    );
    discover();
    return { lastRun };
}

module.exports = { registerTestCommands };
