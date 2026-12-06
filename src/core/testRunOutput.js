/**
 * @file core/testRunOutput.js
 * @description The text a Test Explorer run records for the Test Results panel: VS Code shows only
 * what `TestRun.appendOutput` received, with CRLF line endings. vscode-free so it is unit-tested.
 */

'use strict';

/** The result kinds a run reports, in summary order. */
const COUNTED = ['passed', 'failed', 'errored', 'skipped'];

/** Text for `TestRun.appendOutput`, which needs CRLF line endings and a final newline. */
function runOutputText(text) {
    return `${String(text).replace(/\r?\n/g, '\r\n')}\r\n`;
}

/** The first line of a TestMessage (or an array of them). */
function messageText(message) {
    const first = Array.isArray(message) ? message[0] : message;
    if (!first || first.message === undefined) return '';
    const text = typeof first.message === 'string' ? first.message : String(first.message.value ?? '');
    return text.split(/\r?\n/)[0];
}

/**
 * One result as a line of the run's output: status, test name, and the duration (passed/failed) or
 * the first line of the message (failed/errored).
 * @param {string} status One of COUNTED.
 * @param {{label?: string}|undefined} item
 * @param {any} second `run.passed`'s duration, or `run.failed`/`run.errored`'s message.
 * @param {number|undefined} third `run.failed`'s duration.
 */
function resultLine(status, item, second, third) {
    const name = (item && item.label) || '?';
    const duration = status === 'passed' ? second : status === 'failed' ? third : undefined;
    const time = Number.isFinite(duration) ? ` (${duration} ms)` : '';
    const detail = status === 'failed' || status === 'errored' ? messageText(second) : '';
    return `${status.toUpperCase().padEnd(7)} ${name}${time}${detail ? ` — ${detail}` : ''}`;
}

/** The run's closing line. */
function summaryLine(counts) {
    return COUNTED.filter((key) => counts[key] > 0 || key !== 'errored')
        .map((key) => `${counts[key]} ${key}`).join(', ');
}

module.exports = { COUNTED, runOutputText, resultLine, summaryLine };
