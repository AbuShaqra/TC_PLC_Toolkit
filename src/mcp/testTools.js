/**
 * @file mcp/testTools.js
 * @description R18's MCP tools: `write_test` (sidecar editor), `list_tests` (read-only) and
 * `run_tests` (gated, default off).
 *
 * `list_tests` scans sidecar `*.test.st` files with the same lexer-equivalent scanner the Test
 * Explorer uses; it needs no compiler, no Node 22 and no g++.
 *
 * `run_tests` exports a project's objects as compiler-check units, runs the bundled compiler with
 * `--test --json`, and reports the version 2 result. It builds and executes generated code with g++,
 * so it is off unless the user turned on `tcToolkit.mcp.allowTestRun` in their user settings
 * (a workspace or the server environment cannot turn it on while `config.json` exists), the same
 * reasoning and scope as `xae_build`.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { discoverTestFiles, reportSummary, runProjectTests: runTestsInProject } = require('../core/testRunner');
const { testsInSource } = require('../core/testFiles');
const { checkCompileSetup } = require('../core/compile');
const { resolveGpp, thisMachine } = require('../gpp');
const { readServerSettings, ALLOW_TEST_RUN } = require('./settings');
const { mcpDir, readMcpConfig } = require('../core/mcpConfig');
const { selectProjects, displayPath, resolveInRoot } = require('./scope');
const { readLiveStates, findUnsaved, stateDir } = require('../core/unsavedEdits');
const { writeFileAtomic } = require('../core/fsio');
const { refuseLinks } = require('./writeTools');
const { CoreError } = require('../core/errors');

/** The extension's root (this file is `src/mcp/testTools.js`). */
const EXTENSION_ROOT = path.join(__dirname, '..', '..');

/** The refusal text when `run_tests` is off (the agent must not change the setting). */
const TEST_RUN_OFF = `Refused: ${ALLOW_TEST_RUN} is off (the default). Unit tests build and run generated code with g++ on this machine, so the user must allow it: `
    + 'they can turn it on in VS Code\'s user settings. Do not change that setting yourself; offer to, and let them decide.';

/**
 * Formats one project's tests from the scanner.
 * @param {string} root
 * @param {import('./scope').ProjectInfo} project
 * @returns {string[]}
 */
function listProjectTests(root, project) {
    const files = discoverTestFiles(project.dir);
    if (files.length === 0) return [`${project.name}: no *.test.st files.`];
    const lines = [`${project.name}:`];
    for (const file of files) {
        let text;
        try {
            text = fs.readFileSync(file, 'utf8');
        } catch (error) {
            lines.push(`- ${displayPath(root, file)}: unreadable (${error instanceof Error ? error.message : String(error)})`);
            continue;
        }
        const tests = testsInSource(text);
        lines.push(`- ${displayPath(root, file)} (${tests.length} test${tests.length === 1 ? '' : 's'})`);
        for (const test of tests) lines.push(`    ${test.line + 1}: ${test.name}`);
    }
    return lines;
}

/**
 * The scanner's listing of one project in the compiler's `--list-tests --json` shape.
 * @param {string} root
 * @param {import('./scope').ProjectInfo} project
 * @param {string[]} files
 */
function scannedListing(root, project, files) {
    const out = [];
    for (const file of files) {
        let text = '';
        try {
            text = fs.readFileSync(file, 'utf8');
        } catch {
            // An unreadable file lists no tests.
        }
        out.push({
            path: displayPath(root, file),
            tests: testsInSource(text).map((test) => ({ name: test.name, line: test.line + 1 }))
        });
    }
    return { version: 2, files: out, summary: { files: out.length, tests: out.reduce((n, f) => n + f.tests.length, 0) } };
}

/**
 * One project's tests as the compiler lists them (`--list-tests --json`: analysis only, no g++,
 * no run); the scanner's listing, with the reason, when the compiler cannot run.
 * @param {string} root
 * @param {import('./scope').ProjectInfo} project
 * @param {ReturnType<typeof readServerSettings>} settings
 * @param {Object} env
 * @param {import('./protocol').ToolContext} ctx
 * @returns {Promise<Object>}
 */
async function listProjectTestsJson(root, project, settings, env, ctx) {
    const files = discoverTestFiles(project.dir);
    const fallback = (reason) => ({ project: project.name, source: 'scanner', note: reason, ...scannedListing(root, project, files) });
    if (files.length === 0) return { project: project.name, source: 'scanner', ...scannedListing(root, project, files) };
    const problems = settings.problems(['tcToolkit.compiler.path', 'tcToolkit.compiler.nodePath']);
    if (problems.length > 0) return fallback(problems.join(' '));
    const setup = await checkCompileSetup(
        { compilerPath: String(settings.get('tcToolkit.compiler.path')), nodePath: String(settings.get('tcToolkit.compiler.nodePath')) },
        { extensionRoot: env.extensionRoot || EXTENSION_ROOT, spawn: env.spawn, nodeDiscovery: env.nodeDiscovery }
    );
    if (setup.ok !== true) return fallback(setup.problems.map((problem) => problem.message).join(' '));
    const abort = new AbortController();
    ctx.onCancelled(() => abort.abort());
    const { result } = await runTestsInProject(
        { dir: project.dir, plcprojPath: project.plcprojPath, objectFiles: new Map(project.objectFiles.map((file) => [file, file])) },
        files,
        {
            extensionRoot: env.extensionRoot || EXTENSION_ROOT,
            compilerPath: setup.compilerPath,
            nodePath: setup.nodeCommand,
            nodeEnv: setup.nodeEnv,
            signal: abort.signal,
            timeoutMs: Math.max(1000, Number(settings.get('tcToolkit.tests.timeoutMs')) || 30000),
            tempPrefix: 'tctoolkit-mcp-list-',
            mode: ['--list-tests']
        }
    );
    const report = result.report;
    if (result.outcome === 'cancelled') return fallback('The listing was cancelled.');
    if (!report || !Array.isArray(report.files)
        || (report.files.length === 0 && (report.diagnostics ?? []).length > 0)) {
        const reason = [...(report?.diagnostics ?? []).map((d) => `${d.file ?? ''}:${d.line ?? 0}: ${d.message}`), result.stderr.trim()]
            .filter(Boolean).join('\n');
        return fallback(`The compiler could not list the tests: ${reason || `exit code ${result.exitCode}`}`);
    }
    return {
        project: project.name,
        source: 'compiler',
        ...report,
        files: report.files.map((entry) => ({ ...entry, path: displayPath(root, path.resolve(entry.path)) }))
    };
}

/**
 * One project's tests: export, compile, build and run.
 * @param {string} root
 * @param {import('./scope').ProjectInfo} project
 * @param {ReturnType<typeof readServerSettings>} settings
 * @param {Object} env Tool environment (spawn, nodeDiscovery, extensionRoot, gpp).
 * @param {import('./protocol').ToolContext} ctx
 * @returns {Promise<string[]>}
 */
async function runProjectTests(root, project, settings, env, ctx) {
    const files = discoverTestFiles(project.dir);
    if (files.length === 0) return [`${project.name}: no *.test.st files.`];
    const problems = settings.problems([
        'tcToolkit.compiler.path', 'tcToolkit.compiler.nodePath', 'tcToolkit.tests.gppPath', 'tcToolkit.compiler.gppPath'
    ]);
    if (problems.length > 0) return [`${project.name}: cannot run tests.`, ...problems.map((problem) => `- ${problem}`)];
    const setup = await checkCompileSetup(
        { compilerPath: String(settings.get('tcToolkit.compiler.path')), nodePath: String(settings.get('tcToolkit.compiler.nodePath')) },
        { extensionRoot: env.extensionRoot || EXTENSION_ROOT, spawn: env.spawn, nodeDiscovery: env.nodeDiscovery }
    );
    if (setup.ok !== true) {
        return [`${project.name}: cannot run tests.`, ...setup.problems.map((problem) => `- ${problem.message}`)];
    }
    // Same fallback as the Test Explorer: the tests' g++ path, else the compiler's.
    const gppSetting = String(settings.get('tcToolkit.tests.gppPath') || settings.get('tcToolkit.compiler.gppPath'));
    const gpp = env.gpp ? env.gpp(gppSetting) : resolveGpp({ configured: gppSetting, ...thisMachine() });
    if (gpp.ok !== true || gpp.tooOld === true) {
        return [`${project.name}: no usable g++ for the tests. Set tcToolkit.tests.gppPath or tcToolkit.compiler.gppPath.`];
    }
    const timeoutMs = Math.max(1000, Number(settings.get('tcToolkit.tests.timeoutMs')) || 30000);
    const objectFiles = new Map(project.objectFiles.map((file) => [file, file]));
    const abort = new AbortController();
    ctx.onCancelled(() => abort.abort());
    const { result } = await runTestsInProject(
        { dir: project.dir, plcprojPath: project.plcprojPath, objectFiles },
        files,
        {
            extensionRoot: env.extensionRoot || EXTENSION_ROOT,
            compilerPath: setup.compilerPath,
            nodePath: setup.nodeCommand,
            nodeEnv: setup.nodeEnv,
            gppPath: gpp.path,
            signal: abort.signal,
            timeoutMs,
            tempPrefix: 'tctoolkit-mcp-tests-',
            libraryStubs: {
                mode: String(settings.get('tcToolkit.tests.libraryStubs') || 'download'),
                folder: String(settings.get('tcToolkit.tests.libraryStubsFolder') || '')
            }
        }
    );
    const lines = [];
    const report = result.report;
    if (result.outcome === 'cancelled') return [`${project.name}: cancelled.`];
    if (!report || !Array.isArray(report.files)
        || (report.files.length === 0 && (report.diagnostics ?? []).length > 0)) {
        lines.push(`${project.name}: could not run the tests.`);
        for (const diagnostic of report?.diagnostics ?? []) {
            lines.push(`- ${diagnostic.file ?? ''}:${diagnostic.line ?? 0}: ${diagnostic.message}`);
        }
        const stderr = result.stderr.trim();
        if (stderr !== '') lines.push(...stderr.split(/\r?\n/).slice(0, 20));
        return lines;
    }
    const summary = reportSummary(report);
    lines.push(`${project.name}: ${summary.passed} passed, ${summary.failed} failed, `
        + `${summary.faulted} faulted, ${summary.skipped} skipped.`);
    lines.push(`Test files: ${files.map((file) => displayPath(root, file)).join(', ')}`);
    for (const entry of report.files) {
        lines.push(`- ${displayPath(root, path.resolve(entry.path))}`);
        for (const test of entry.tests ?? []) {
            lines.push(`    ${test.status.toUpperCase()} ${test.name}${test.line ? ` (line ${test.line})` : ''}`);
            for (const failure of test.failures ?? []) {
                lines.push(`        ${failure.assertion || 'FAIL'}: ${failure.message}${failure.line ? ` (line ${failure.line})` : ''}`);
            }
        }
    }
    for (const diagnostic of report.diagnostics ?? []) {
        lines.push(`Diagnostic: ${diagnostic.file ?? ''}:${diagnostic.line ?? 0}: ${diagnostic.message}`);
    }
    lines.push(`JSON report (${project.name}):`, JSON.stringify(reportWithPaths(root, report)));
    return lines;
}

/** The compiler's report with test-file paths relative to the workspace root. */
function reportWithPaths(root, report) {
    return {
        ...report,
        files: report.files.map((entry) => ({ ...entry, path: displayPath(root, path.resolve(entry.path)) }))
    };
}

/**
 * The test tools.
 * @param {{root: () => Promise<string>, projects: () => Promise<import('./scope').Discovery>,
 *   settingsEnv?: Object, configDir?: () => string, spawn?: Function, nodeDiscovery?: Object,
 *   extensionRoot?: string, track?: (run: Promise<unknown>) => void, unsavedDir?: () => string,
 *   gpp?: (configured: string) => {ok: boolean, tooOld?: boolean, path?: string}}} env
 */
function createTestTools(env) {
    const configDir = env.configDir || (() => mcpDir());
    const settingsOf = () => {
        const { config, problem } = readMcpConfig(configDir());
        return readServerSettings(env.settingsEnv || process.env, { config, configProblem: problem });
    };
    return [
        {
            name: 'list_tests',
            description: 'Lists the TEST cases of a PLC project\'s sidecar *.test.st files as JSON: the compiler\'s --list-tests report per project '
                + '(files[].tests[] with name and 1-based line, summary). Analysis only: no g++, no run. When the compiler cannot run, the '
                + 'files are scanned instead (source "scanner", with a note).',
            inputSchema: {
                type: 'object',
                properties: { project: { type: 'string', description: 'Project name from list_projects, or its .plcproj path. Default: every project.' } },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                const root = await env.root();
                const selected = selectProjects(root, (await env.projects()).projects, args.project);
                if (selected.length === 0) return `No PLC project (.plcproj) under ${root}.`;
                const settings = settingsOf();
                const projects = [];
                for (const project of selected) {
                    if (ctx.cancelled()) break;
                    projects.push(await listProjectTestsJson(root, project, settings, env, ctx));
                }
                return JSON.stringify({ projects }, null, 2);
            }
        },
        {
            name: 'write_test',
            description: 'Creates a sidecar *.test.st file (or replaces one with overwrite: true) with the complete Structured Text you give it. '
                + 'It must contain at least one TEST block, live under a PLC project and never enter the .plcproj. List or run with list_tests/run_tests.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'The *.test.st file, relative to the project root (for example Tests/FB_Counter.test.st).' },
                    content: { type: 'string', description: 'The whole file: optional SETUP/TEARDOWN and one or more TEST … END_TEST blocks with ASSERT_* calls.' },
                    overwrite: { type: 'boolean', description: 'Replace an existing file. Default false, which refuses.' }
                },
                required: ['path', 'content'],
                additionalProperties: false
            },
            run: async (args) => {
                if (typeof args.content !== 'string') throw new CoreError('bad-argument', '`content` is required.');
                if (args.content.includes('\u0000')) throw new CoreError('bad-argument', '`content` contains a NUL character.');
                const root = await env.root();
                const abs = resolveInRoot(root, args.path);
                // Never write through a symbolic link (the write tools' rule): it could replace a
                // .plcproj or project object while claiming to write a test.
                try {
                    if (fs.lstatSync(abs).isSymbolicLink()) {
                        throw new CoreError('bad-path', `"${args.path}" is a symbolic link; give its real path.`, abs);
                    }
                } catch (error) {
                    if (error instanceof CoreError) throw error;
                }
                let probe = abs;
                while (!fs.existsSync(probe)) {
                    const parent = path.dirname(probe);
                    if (parent === probe) break;
                    probe = parent;
                }
                refuseLinks(root, probe);
                if (!/\.test\.st$/i.test(abs)) {
                    throw new CoreError('not-a-test', `"${args.path}" must end in .test.st.`);
                }
                const parts = path.relative(root, abs).split(path.sep).map((part) => part.toLowerCase());
                if (parts.includes('st_files') || parts.includes('node_modules') || parts.includes('.git')) {
                    throw new CoreError('not-a-test-location', 'Tests under ST_Files, node_modules or .git are not discovered; put the file under the project.');
                }
                const projects = (await env.projects()).projects;
                const inside = projects.some((project) => {
                    const rel = path.relative(project.dir, abs);
                    return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
                });
                if (!inside) throw new CoreError('outside-project', `"${args.path}" is not inside a PLC project directory, so no test run would find it.`);
                const tests = testsInSource(args.content);
                if (tests.length === 0 || !/\bEND_TEST\b/i.test(args.content)) {
                    throw new CoreError('no-tests', 'The file has no complete TEST … END_TEST case. Add at least one, or write a project object another way.');
                }
                const exists = fs.existsSync(abs);
                if (exists && args.overwrite !== true) {
                    throw new CoreError('exists', `"${args.path}" exists. Pass overwrite: true to replace it (its current text is lost).`, abs);
                }
                if (exists) {
                    const dir = env.unsavedDir ? env.unsavedDir() : stateDir();
                    const hits = findUnsaved(readLiveStates(dir).entries, [{ path: abs }]);
                    if (hits.length > 0) {
                        throw new CoreError('unsaved-edits', `"${displayPath(root, abs)}" has unsaved changes in a VS Code window. `
                            + 'Ask the user to save or discard them, then try again. Nothing was changed.', abs);
                    }
                }
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                writeFileAtomic(abs, args.content);
                return `Wrote ${displayPath(root, abs)} (${tests.length} test${tests.length === 1 ? '' : 's'}). `
                    + 'It is a sidecar file: not in the .plcproj, never compiled by XAE. Run with run_tests (needs tcToolkit.mcp.allowTestRun).';
            }
        },
        {
            name: 'run_tests',
            description: 'Exports and compiles a PLC project\'s objects and runs its sidecar *.test.st cases with the bundled compiler and g++, then reports every test and failure. '
                + 'Ends each project with its JSON report (the compiler\'s --test --json, paths relative to the workspace). '
                + 'Runs generated code locally; off unless the user enabled tcToolkit.mcp.allowTestRun in their VS Code user settings. Use list_tests first to see what will run.',
            inputSchema: {
                type: 'object',
                properties: {
                    project: { type: 'string', description: 'Project name from list_projects, or its .plcproj path. Default: every project with test files.' }
                },
                additionalProperties: false
            },
            run: (args, ctx) => {
                const work = (async () => {
                    const settings = settingsOf();
                    if (settings.get(ALLOW_TEST_RUN) !== true) return TEST_RUN_OFF;
                    const root = await env.root();
                    const selected = selectProjects(root, (await env.projects()).projects, args.project);
                    if (selected.length === 0) throw new CoreError('no-project', `No PLC project under ${root} matched.`);
                    const lines = [];
                    for (const project of selected) {
                        if (ctx.cancelled()) return [...lines, 'Cancelled.'].join('\n');
                        lines.push(...await runProjectTests(root, project, settings, env, ctx), '');
                    }
                    return lines.join('\n').trimEnd();
                })();
                // The server waits for tracked runs before exiting (temp cleanup runs in its finally).
                if (env.track) env.track(work);
                return work;
            }
        }
    ];
}

module.exports = { createTestTools, listProjectTests, listProjectTestsJson, runProjectTests, TEST_RUN_OFF };
