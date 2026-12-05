/**
 * @file test_test_runner_real.js
 * @description R18 end to end through the bundled compiler and g++: export the sample project as
 * compiler-check units, run two TEST cases, and read the version 2 report — a pass, a failure at
 * its assertion line, and exit 1. Skips cleanly when the sample or g++ is absent (CI).
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportProjectSources, runCompiler, runProjectTests } = require('../src/core/testRunner');
const { resolveGpp, thisMachine } = require('../src/gpp');

const ROOT = path.join(__dirname, '..');
const PROJECT = path.join(ROOT, 'sample/TcToolkitSample/TcToolkitSample_PLC');
const COMPILER = path.join(ROOT, 'resources/compiler/compiler.cjs');
const DIALECT = path.join(ROOT, 'resources/dialects/twincat3.json');
const INCLUDE = path.join(ROOT, 'resources/compiler/include');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}

async function main() {
    if (!fs.existsSync(PROJECT)) {
        console.log('[SKIP] the sample project is absent (CI checkout); the real run is a local gate');
        return;
    }
    const objectFiles = new Map();
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(TcPOU|TcGVL|TcDUT|TcIO|TcTLEO|TcPRG)$/i.test(entry.name)) objectFiles.set(full, full);
        }
    };
    walk(PROJECT);

    // --list-tests needs the compiler only (no g++): the MCP list_tests path.
    const listDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-list-'));
    try {
        const listed = path.join(listDir, 'LIST.test.st');
        fs.writeFileSync(listed, "TEST 'one'\n\tASSERT_TRUE(TRUE);\nEND_TEST\n\nTEST 'two'\nEND_TEST\n", 'utf8');
        const { result } = await runProjectTests(
            { dir: PROJECT, plcprojPath: path.join(PROJECT, 'TcToolkitSample_PLC.plcproj'), objectFiles },
            [listed],
            { extensionRoot: ROOT, compilerPath: COMPILER, nodePath: process.execPath, mode: ['--list-tests'], timeoutMs: 120000 }
        );
        const entry = (result.report?.files ?? []).find((f) => path.resolve(f.path) === path.resolve(listed));
        assert(result.exitCode === 0 && entry !== undefined
            && JSON.stringify(entry.tests) === JSON.stringify([{ name: 'one', line: 1 }, { name: 'two', line: 5 }])
            && result.report.summary.tests === 2,
        `--list-tests lists the cases with their lines (${result.exitCode}; ${JSON.stringify(result.report)}; ${result.stderr.slice(0, 300)})`);
        ok('lists a sidecar\'s cases through the bundled compiler, without g++');
    } finally {
        fs.rmSync(listDir, { recursive: true, force: true });
    }

    const gpp = resolveGpp({ configured: '', ...thisMachine() });
    if (gpp.ok !== true) {
        console.log('[SKIP] no usable g++ on this machine');
        return;
    }

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-real-'));
    try {
        const testFile = path.join(temp, 'MAIN.test.st');
        fs.writeFileSync(
            testFile,
            "TEST 'passes'\n\tASSERT_TRUE(TRUE);\nEND_TEST\n\nTEST 'fails'\n\tASSERT_EQ(1, 2);\nEND_TEST\n",
            'utf8'
        );
        const { sources, globalLists } = await exportProjectSources({ dir: PROJECT, objectFiles }, temp);
        const result = await runCompiler(
            {
                compilerPath: COMPILER,
                nodePath: process.execPath,
                dialectFile: DIALECT,
                cxxFlags: `-I "${INCLUDE}"`,
                gppPath: gpp.path,
                sources,
                globalLists,
                testFiles: [testFile]
            },
            [],
            { timeoutMs: 120000 }
        );
        const report = result.report;
        assert(report && report.version === 2, 'the compiler prints the version 2 report');
        assert(result.exitCode === 1, `a failing suite exits 1 (got ${result.exitCode})`);
        const entry = report && (report.files ?? []).find((f) => path.resolve(f.path) === path.resolve(testFile));
        assert(entry !== undefined, `the report names the test file (${JSON.stringify(report?.diagnostics ?? [])})`);
        if (entry === undefined) return;
        const passed = entry.tests.find((t) => t.name === 'passes');
        const failed = entry.tests.find((t) => t.name === 'fails');
        assert(passed && passed.status === 'passed', 'a passing test is reported passed');
        assert(failed && failed.status === 'failed', 'a failing test is reported failed');
        assert(failed && failed.failures.length === 1 && failed.failures[0].line === 6,
            `the failure names the assertion line (got ${JSON.stringify(failed && failed.failures)})`);
        ok('runs exported objects through the bundled compiler and g++');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

main().then(
    () => {
        if (errors) {
            console.error(`\n${errors} assertion(s) failed`);
            process.exit(1);
        }
        console.log('\nAll real test-run assertions passed.');
    },
    (e) => {
        console.error(e);
        process.exit(1);
    }
);
