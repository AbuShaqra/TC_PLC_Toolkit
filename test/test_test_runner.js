/**
 * @file test_test_runner.js
 * @description R18's vscode-free half: discovery of sidecar `*.test.st` files, and exporting a
 * project's objects as compiler-input ST — members before the body, a GVL named by its list so
 * the compiler resolves it, and every source file distinct.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    discoverTestFiles,
    exportProjectSources,
    reportSummary,
    TEST_FILE
} = require('../src/core/testRunner');
const { isTestFile, testsInSource } = require('../src/core/testFiles');

const ROOT = path.join(__dirname, '..');

const PROJECT = path.join(ROOT, 'sample/TcToolkitSample/TcToolkitSample_PLC');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}

// R20: a report without `summary` made MCP run_tests throw reading `summary.passed`.
{
    const files = [{ tests: [{ status: 'passed' }, { status: 'failed' }, { status: 'passed' }, { status: 'faulted' }] },
        { tests: [{ status: 'skipped' }, { status: 'odd' }, {}] }, {}];
    assert(JSON.stringify(reportSummary({ files })) === JSON.stringify({ passed: 2, failed: 1, faulted: 1, skipped: 1 }),
        'counts come from the statuses when there is no summary');
    assert(reportSummary({ summary: { passed: 9, failed: 0, faulted: 0, skipped: 1 }, files }).passed === 9,
        'a complete summary is used as given');
    assert(reportSummary({ summary: { passed: 9 }, files }).passed === 2, 'a partial summary is counted instead');
    const none = reportSummary(undefined);
    assert(none.passed === 0 && none.skipped === 0, 'no report counts zero');
    ok('reportSummary: the summary when complete, else counted from statuses');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-runner-'));
try {
    // A sidecar test is discovered; a regular source is not.
    const test = path.join(dir, 'MAIN.test.st');
    fs.writeFileSync(test, "TEST 'x'\nEND_TEST\n", 'utf8');
    fs.writeFileSync(path.join(dir, 'MAIN.st'), 'PROGRAM M\nEND_PROGRAM\n', 'utf8');
    const found = discoverTestFiles(dir);
    assert(found.length === 1 && TEST_FILE.test(found[0]), `only *.test.st is discovered: ${found.length}`);
    assert(isTestFile('A.test.st') && !isTestFile('A.st'), 'the sidecar naming rule');
    ok('discovers sidecar test files only');

    // TEST names: both quote styles, `$` escapes decoded, comments/END_TEST ignored.
    const source = [
        "TEST 'one'",
        'END_TEST',
        'TEST "two words"',
        'END_TEST',
        "// TEST 'commented out'",
        "TEST 'it$'s'",
        'END_TEST'
    ].join('\n');
    const cases = testsInSource(source);
    assert(cases.length === 3, `three TEST cases are found: ${cases.length}`);
    assert(cases[0].name === 'one' && cases[0].line === 0, 'a single-quoted name');
    assert(cases[1].name === 'two words' && cases[1].line === 2, 'a double-quoted name');
    assert(cases[2].name === "it's" && cases[2].line === 5, 'an escaped quote decodes to the report name');
    assert(testsInSource("TEST 'a$$b$Lc'")[0].name === 'a$b\nc', 'dollar and control escapes decode');
    // The lexer reads 2 hex digits in '…' and 4 in "…" (verified against the bundled compiler).
    assert(testsInSource("TEST 'A$41B'")[0].name === 'AAB', 'two hex digits decode in single quotes');
    assert(testsInSource('TEST "a$0009b"')[0].name === 'a\tb', 'four hex digits decode in double quotes');
    assert(testsInSource("TEST 'a$0009b'")[0].name === 'a\u000009b',
        'four digits are not one escape in single quotes');
    assert(testsInSource("TEST 'unterminated").length === 0, 'an unterminated name is ignored');
    assert(testsInSource("TEST 'it''s'")[0].name === "it's", 'a doubled quote decodes as the lexer does');
    assert(testsInSource("(*\nTEST 'ghost'\n*)\nTEST 'real'").map((t) => t.name).join() === 'real',
        'a block-commented TEST is ignored');
    assert(testsInSource("(* outer (* inner *) TEST 'ghost' *)\nTEST 'real'").map((t) => t.name).join() === 'real',
        'nested comments are skipped to their depth');
    assert(testsInSource("TEST 'x'\nVAR s : STRING := '(*';\nTEST 'y'").map((t) => t.name).join() === 'x,y',
        'a comment opener inside a string does not hide later tests');
    assert(testsInSource("// see (* note\nTEST 'real'").map((t) => t.name).join() === 'real',
        'a comment opener inside a line comment does not hide later tests');
    assert(testsInSource("TEST\n  'wrapped'\nEND_TEST")[0].name === 'wrapped',
        'the name may sit on the line after TEST');
    assert(testsInSource("TEST (* note *) 'x'\nEND_TEST")[0].name === 'x',
        'a comment between TEST and the name is skipped');
    assert(testsInSource("TEST // note\n'x'\nEND_TEST")[0].name === 'x',
        'a line comment between TEST and the name is skipped');
    assert(testsInSource("TEST {attribute 'x'} 'n'\nEND_TEST")[0].name === 'n',
        'a pragma between TEST and the name is skipped');
    assert(testsInSource("{attribute TEST 'x'}\nTEST 'real'").map((t) => t.name).join() === 'real',
        'a pragma body does not yield a phantom test');
    const bareCr = testsInSource("TEST 'a'\rEND_TEST\rTEST 'b'\rEND_TEST\r");
    assert(bareCr.map((t) => `${t.line}:${t.name}`).join() === '0:a,2:b',
        `a lone CR is a line break (${JSON.stringify(bareCr)})`);
    assert(testsInSource("// note\rTEST 'y'\rEND_TEST\r").map((t) => t.name).join() === 'y',
        'a line comment ends at a lone CR');
    const multilineName = testsInSource("TEST 'a\r\nb'\r\nEND_TEST\r\nTEST 'c'");
    assert(multilineName.map((t) => t.name).join('|') === 'a\r\nb|c',
        `a name keeps its raw newline (${JSON.stringify(multilineName)})`);
    assert(multilineName[1].line === 3, `the next test's line is counted (${multilineName[1].line})`);
    const multilinePragma = testsInSource("{\nattribute 'x'\n}\nTEST 'a'\nEND_TEST\nTEST 'b'");
    assert(multilinePragma.map((t) => `${t.line}:${t.name}`).join() === '3:a,5:b',
        `a multi-line pragma advances the line counter (${JSON.stringify(multilinePragma)})`);
    ok('lists TEST cases with lexer-equivalent decoding');

    // Export the sample project: every object becomes one source, GVLs named by their list.
    const objectFiles = new Map();
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (/\.(TcPOU|TcGVL|TcDUT|TcIO|TcTLEO|TcPRG)$/i.test(e.name)) objectFiles.set(p, p);
        }
    };
    walk(PROJECT);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-export-'));
    const sourcesPromise = exportProjectSources({ dir: PROJECT, objectFiles }, temp);
    sourcesPromise.then(({ sources, globalLists }) => {
        assert(sources.length === objectFiles.size, `one source per object: ${sources.length}/${objectFiles.size}`);
        assert(new Set(sources).size === sources.length, 'every source path is distinct');
        assert(
            sources.some((s) => path.basename(s) === 'GVL_System.st'),
            'a GVL is named by its global list'
        );
        assert(
            globalLists.some((g) => g.name === 'GVL_System'),
            'a GVL records its global list name'
        );
        const fb = sources.find((s) => fs.readFileSync(s, 'utf8').includes('FUNCTION_BLOCK FB_Cylinder'));
        assert(fb !== undefined, 'an FB source is exported');
        const text = fs.readFileSync(fb, 'utf8');
        assert(
            text.indexOf('METHOD') < text.indexOf('Cyclic();'),
            'members are written before the POU body'
        );
        ok('exports members-first sources and a named GVL');
    }).then(async () => {
        // The export cache: an edited object is exported anew, an unchanged one from the cache.
        const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-test-cache-'));
        try {
            const original = [...objectFiles.values()].find((f) => /FB_Cylinder\.TcPOU$/i.test(f));
            const copy = path.join(copyDir, 'FB_Cylinder.TcPOU');
            fs.copyFileSync(original, copy);
            const one = new Map([[copy, copy]]);
            const exportOnce = async () => {
                const out = fs.mkdtempSync(path.join(copyDir, 'out-'));
                const { sources } = await exportProjectSources({ dir: copyDir, objectFiles: one }, out);
                return sources.map((f) => fs.readFileSync(f, 'utf8')).join('');
            };
            const first = await exportOnce();
            assert(first.includes('FUNCTION_BLOCK FB_Cylinder') && (await exportOnce()) === first, 'an unchanged object exports the same text');
            fs.writeFileSync(copy, fs.readFileSync(copy, 'utf8').replace('Cyclic();', 'Cyclic(); (* edited *)'), 'utf8');
            const later = new Date(Date.now() + 5000);
            fs.utimesSync(copy, later, later);
            assert((await exportOnce()).includes('(* edited *)'), 'an edited object is exported anew, not from the cache');
            fs.rmSync(copy);
            assert((await exportOnce()) === '', 'a deleted object is not exported from the cache');
            ok('the export cache follows edits and deletes');
        } finally {
            fs.rmSync(copyDir, { recursive: true, force: true });
        }
    }).then(
        () => {
            fs.rmSync(temp, { recursive: true, force: true });
            if (errors) {
                console.error(`\n${errors} assertion(s) failed`);
                process.exit(1);
            }
            console.log('\nAll test-runner assertions passed.');
        },
        (e) => {
            console.error(e);
            process.exit(1);
        }
    );
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
