/**
 * @file test_test_run_output.js
 * @description R21: the Test Results panel shows only what a run records through
 * `TestRun.appendOutput`, which needs CRLF line endings. Pins the text src/core/testRunOutput.js
 * builds: CRLF conversion, one line per result, and the closing summary.
 */

'use strict';

const { runOutputText, resultLine, summaryLine } = require('../src/core/testRunOutput');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

assert(runOutputText('a\nb\r\nc') === 'a\r\nb\r\nc\r\n', 'LF and CRLF become CRLF, with a final CRLF');
assert(!/[^\r]\n/.test(runOutputText('x\ny\nz')), 'no bare LF reaches the run');

const item = { label: 'maps the middle of a range' };
assert(resultLine('passed', item, 12) === 'PASSED  maps the middle of a range (12 ms)', 'a pass shows its duration');
assert(
    resultLine('failed', item, { message: 'expected 1\ngot 2' }, 3) === 'FAILED  maps the middle of a range (3 ms) — expected 1',
    'a failure shows its duration and the first line of its message'
);
assert(
    resultLine('errored', item, [{ message: { value: 'g++ failed' } }]) === 'ERRORED maps the middle of a range — g++ failed',
    'an error reads a MarkdownString message from an array'
);
assert(resultLine('skipped', item) === 'SKIPPED maps the middle of a range', 'a skip has no detail');
assert(resultLine('passed', undefined, undefined) === 'PASSED  ?', 'a missing item or duration does not throw');

assert(summaryLine({ passed: 17, failed: 1, errored: 0, skipped: 0 }) === '17 passed, 1 failed, 0 skipped',
    'the summary omits errored when none');
assert(summaryLine({ passed: 0, failed: 0, errored: 2, skipped: 0 }) === '0 passed, 0 failed, 2 errored, 0 skipped',
    'the summary lists errored when any');

if (errors > 0) {
    console.error(`\n${errors} test-run output assertion(s) failed.`);
    process.exit(1);
}
console.log('\nAll test-run output assertions passed.');
