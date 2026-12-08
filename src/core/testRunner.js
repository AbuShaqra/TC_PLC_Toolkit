/**
 * @file core/testRunner.js
 * @description R18's vscode-free half: find a project's sidecar test files, export the project's
 * objects as ST into a temporary directory, and run the bundled compiler's `--test --json` or
 * `--list-tests --json`. Test files are never added to the `.plcproj`; XAE never compiles them.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { parseTwinCatXml } = require('../xmlParser');
const { buildCheckUnit } = require('../checkUnit');
const os = require('os');
const { runChild } = require('../compileCheck');
const { projectDefineArgs, fileDefineArgs } = require('../compilerDefines');
const { stubPackDirs } = require('./stubPacks');

const TEST_FILE = /\.test\.st$/i;

/** Test files under `projectDir`, outside generated output and node_modules. */
function discoverTestFiles(projectDir) {
    const found = [];
    const walk = (dir) => {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === 'node_modules' || entry.name === 'ST_Files' || entry.name === '.git') continue;
                walk(full);
            } else if (TEST_FILE.test(entry.name)) {
                found.push(full);
            }
        }
    };
    walk(projectDir);
    return found.sort();
}

/**
 * Check units by object file, guarded by `(size, mtime)` like the other parse caches: a test run
 * or listing re-exports only the objects that changed since the last one.
 * @type {Map<string, {size: number, mtimeMs: number, unit: any}>}
 */
const unitCache = new Map();
const UNIT_CACHE_LIMIT = 5000;

/**
 * The compiler-check unit of one object file (members before the body, the layout the compiler
 * parses), or undefined when the file is missing, unreadable or holds no object.
 * @param {string} filePath
 */
async function checkUnitOf(filePath) {
    let stat;
    try {
        stat = await fs.promises.stat(filePath);
    } catch {
        unitCache.delete(filePath);
        return undefined; // A missing object cannot be tested; the compiler reports what remains.
    }
    const cached = unitCache.get(filePath);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.unit ?? undefined;
    let unit;
    try {
        const parsed = parseTwinCatXml(await fs.promises.readFile(filePath, 'utf8'));
        unit = (parsed && buildCheckUnit(parsed)) || null;
    } catch {
        unit = null; // An unreadable or unparsable object is skipped until it changes.
    }
    if (unitCache.size >= UNIT_CACHE_LIMIT) unitCache.clear();
    unitCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, unit });
    return unit ?? undefined;
}

/**
 * Write every object of `project` as ST into `tempDir`; returns the source files to compile.
 * `project.objectFiles` maps normalized keys to the real file paths.
 */
async function exportProjectSources(project, tempDir) {
    const entries = [];
    for (const filePath of project.objectFiles.values()) {
        const unit = await checkUnitOf(filePath);
        if (unit !== undefined) entries.push({ filePath, unit });
    }
    const sources = [];
    const globalLists = [];
    /** The exported unit → the project object it came from, for per-object defines. */
    const inputs = [];
    let index = 0;
    const seen = new Set();
    for (const { filePath, unit } of entries) {
        const safe = String(unit.rootName).replace(/[^A-Za-z0-9_]/g, '_');
        // A GVL's file stem is its global list name, which the compiler reads by default.
        let out = path.join(
            tempDir,
            unit.rootType === 'GVL'
                ? `${safe}.st`
                : `${String(++index).padStart(3, '0')}_${safe}.st`
        );
        while (seen.has(out)) out = out.replace(/\.st$/, `_${++index}.st`);
        seen.add(out);
        await fs.promises.writeFile(out, unit.stText, 'utf8');
        sources.push(out);
        inputs.push({ filePath, name: out });
        // `--global-list` names must be identifiers; an unusual name is left to the file stem.
        if (unit.rootType === 'GVL' && typeof unit.globalListName === 'string'
            && /^[A-Za-z_][A-Za-z0-9_]*$/.test(unit.globalListName)) {
            globalLists.push({ file: out, name: unit.globalListName });
        }
    }
    return { sources, globalLists, inputs };
}

/**
 * One compiler run. Resolves `{exitCode, report, stderr, outcome}`; `signal` cancels and
 * `timeoutMs` stops a hung run. `runChild` stops the whole process tree (the compiler's g++,
 * cc1plus and as included) and resolves immediately, so cleanup cannot race an orphan.
 */
async function runCompiler(options, mode, control = {}) {
    const args = [
        ...mode,
        '--dialect-file', options.dialectFile,
        ...(options.cxxFlags ? ['--cxx-flags', options.cxxFlags] : []),
        ...(options.defineArgs ?? []),
        ...(options.gppPath ? ['--gpp', options.gppPath] : []),
        ...(options.globalLists ?? []).flatMap((g) => ['--global-list', `${g.file}=${g.name}`]),
        ...(options.libraryDirs ?? []).flatMap((d) => ['-L', d]),
        ...options.sources,
        ...options.testFiles.flatMap((f) => ['--test', f]),
        '--json'
    ];
    const signal = control.signal;
    const run = await runChild(
        childProcess.spawn,
        options.nodePath || process.execPath,
        [options.compilerPath, ...args],
        {
            timeoutMs: control.timeoutMs ?? 300000,
            killTree: true,
            env: { ...process.env, ...(options.nodeEnv ?? {}) },
            onCancel: signal === undefined
                ? undefined
                : (cancel) => {
                    if (signal.aborted) cancel();
                    else signal.addEventListener('abort', cancel, { once: true });
                }
        }
    );
    let report;
    try {
        report = JSON.parse(run.stdout || '{}');
    } catch {
        report = undefined;
    }
    const note = run.outcome === 'timeout'
        ? 'The test run timed out.'
        : run.outcome === 'cancelled' ? 'The test run was cancelled.' : run.error;
    const stderr = [run.stderr, note].filter(Boolean).join('\n');
    const exitCode = run.outcome === 'exit' ? (run.code ?? -1) : -1;
    return { exitCode, report, stderr, outcome: run.outcome };
}

const SUMMARY_KEYS = ['passed', 'failed', 'faulted', 'skipped'];

/**
 * The run's counts: the report's own `summary` when it has all four numbers, else counted from each
 * test's `status` (a report can come without a summary, and reading it then threw).
 * @param {{summary?: Object, files?: Array<{tests?: Array<{status?: string}>}>}|undefined} report
 * @returns {{passed: number, failed: number, faulted: number, skipped: number}}
 */
function reportSummary(report) {
    const summary = report && report.summary;
    if (summary && SUMMARY_KEYS.every((key) => Number.isFinite(summary[key]))) {
        return { passed: summary.passed, failed: summary.failed, faulted: summary.faulted, skipped: summary.skipped };
    }
    const counts = { passed: 0, failed: 0, faulted: 0, skipped: 0 };
    for (const file of (report && Array.isArray(report.files)) ? report.files : []) {
        for (const test of Array.isArray(file.tests) ? file.tests : []) {
            const status = typeof test.status === 'string' ? test.status : '';
            if (SUMMARY_KEYS.includes(status)) counts[/** @type {'passed'} */ (status)]++;
        }
    }
    return counts;
}

/**
 * One project's test run, shared by the Test Explorer and MCP `run_tests`: export the project's
 * objects to a temporary directory, pass the project's and each object's conditional-pragma
 * defines (as Compile Project does), run the compiler's `--test --json`, and delete the directory.
 * @param {{dir: string, plcprojPath: string, objectFiles: Map<string, string>}} project
 * @param {string[]} testFiles Absolute sidecar paths of this project.
 * @param {{extensionRoot: string, compilerPath: string, nodePath?: string, nodeEnv?: Object,
 *   gppPath?: string, signal?: AbortSignal, timeoutMs?: number, tempPrefix?: string,
 *   mode?: string[], libraryStubs?: Parameters<typeof stubPackDirs>[1]}} options `mode: ['--list-tests']` lists
 *   the cases (no g++, no run). `libraryStubs`: the stub packs of the libraries the `.plcproj` references are
 *   passed with `-L` (core/stubPacks.js); omitted or `{mode: 'off'}` passes none.
 * @returns {Promise<{result: {exitCode: number, report: any, stderr: string, outcome: string},
 *   inputs: {filePath: string, name: string}[], notes: string[]}>} `inputs` name the exported
 *   (temporary, already deleted) files, so their diagnostics can be told apart.
 */
async function runProjectTests(project, testFiles, options) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), options.tempPrefix || 'tctoolkit-tests-'));
    try {
        const { sources, globalLists, inputs } = await exportProjectSources(project, temp);
        // Callers opt in (the Test Explorer and MCP pass the user's setting); a bare call passes no stubs.
        const stubs = await stubPackDirs(project.plcprojPath, options.libraryStubs ?? { mode: 'off' });
        const projectDefines = projectDefineArgs(project.plcprojPath);
        const objectDefines = fileDefineArgs(projectDefines.objects, inputs, project.plcprojPath);
        const result = await runCompiler(
            {
                compilerPath: options.compilerPath,
                nodePath: options.nodePath,
                nodeEnv: options.nodeEnv,
                dialectFile: path.join(options.extensionRoot, 'resources', 'dialects', 'twincat3.json'),
                cxxFlags: `-I "${path.join(options.extensionRoot, 'resources', 'compiler', 'include')}"`,
                defineArgs: [...projectDefines.args, ...objectDefines.args],
                gppPath: options.gppPath,
                sources,
                globalLists,
                libraryDirs: stubs.dirs,
                testFiles
            },
            options.mode ?? [],
            { signal: options.signal, timeoutMs: options.timeoutMs }
        );
        const stubNote = stubs.used.length ? [`Library stubs: ${stubs.used.join(', ')}.`] : [];
        return { result, inputs, notes: [...stubs.notes, ...stubNote, ...projectDefines.notes, ...objectDefines.notes] };
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

module.exports = { discoverTestFiles, exportProjectSources, reportSummary, runCompiler, runProjectTests, TEST_FILE };
