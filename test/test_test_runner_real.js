/**
 * @file test_test_runner_real.js
 * @description R18 end to end through the bundled compiler and g++: export the sample project as
 * compiler-check units, run two TEST cases, and read the version 2 report — a pass, a failure at
 * its assertion line, and exit 1. Then every assertion, ADVANCE_TIME and the mocks the user guide lists. Skips cleanly when the sample or g++ is absent (CI).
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

        // Every assertion (with its message), ADVANCE_TIME and the mocks, as the user guide documents them.
        const statements = path.join(temp, 'STATEMENTS.test.st');
        fs.writeFileSync(statements, `TEST 'all assertions with messages'
	ASSERT_TRUE(TRUE, 'true');
	ASSERT_FALSE(FALSE, 'false');
	ASSERT_EQ(2, 2, 'eq');
	ASSERT_NEQ(2, 3, 'neq');
	ASSERT_GT(3, 2, 'gt');
	ASSERT_GE(3, 3, 'ge');
	ASSERT_LT(2, 3, 'lt');
	ASSERT_LE(3, 3, 'le');
	ASSERT_NEAR(0.1 + 0.2, 0.3, 0.0001, 'near');
END_TEST

TEST 'time advances for a TON'
	VAR
		t : TON;
	END_VAR
	t(IN := TRUE, PT := T#100MS);
	ASSERT_FALSE(t.Q);
	ADVANCE_TIME(T#150MS);
	t(IN := TRUE, PT := T#100MS);
	ASSERT_TRUE(t.Q);
END_TEST

TEST 'a mocked FB does not run its body and counts calls'
	VAR
		cyl : FB_Cylinder;
	END_VAR
	MOCK cyl;
	cyl();
	cyl();
	MOCK_VERIFY_CALLED(cyl);
	MOCK_VERIFY_CALL_COUNT(cyl, 2);
END_TEST

TEST 'a mocked function returns the given value'
	MOCK_FUNCTION F_Scale RETURNS 0.25;
	ASSERT_NEAR(F_Scale(5.0, 0.0, 10.0), 0.25, 0.0001);
END_TEST

TEST 'a failing assertion shows its message'
	ASSERT_GT(1, 2, 'one is not more than two');
END_TEST
`, 'utf8');
        const run2 = await runCompiler(
            {
                compilerPath: COMPILER,
                nodePath: process.execPath,
                dialectFile: DIALECT,
                cxxFlags: `-I "${INCLUDE}"`,
                gppPath: gpp.path,
                sources,
                globalLists,
                testFiles: [statements]
            },
            [],
            { timeoutMs: 120000 }
        );
        const file2 = run2.report && (run2.report.files ?? []).find((f) => path.resolve(f.path) === path.resolve(statements));
        const status = (name) => file2 && file2.tests.find((t) => t.name === name)?.status;
        for (const name of ['all assertions with messages', 'time advances for a TON',
            'a mocked FB does not run its body and counts calls', 'a mocked function returns the given value']) {
            assert(status(name) === 'passed', `'${name}' passes (got ${status(name)}; ${JSON.stringify(run2.report?.diagnostics ?? [])})`);
        }
        const failing = file2 && file2.tests.find((t) => t.name === 'a failing assertion shows its message');
        assert(failing && failing.status === 'failed' && failing.failures.length === 1
            && failing.failures[0].assertion === 'ASSERT_GT' && /one is not more than two/.test(failing.failures[0].message),
        `a failing assertion reports its kind and message (got ${JSON.stringify(failing)})`);
        ok('every documented assertion, ADVANCE_TIME and the mocks run through the toolkit\'s pipeline');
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
