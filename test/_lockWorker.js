/**
 * @file _lockWorker.js
 * @description One contender of test_mcp_connect.js's multi-process XAE-lock race: waits until the
 * agreed start time, tries to take the lock, prints WON or lost, holds a win briefly, releases.
 *     node _lockWorker.js <lockDir> <slnPath> <startAtMs> <holdMs>
 */

'use strict';

const { acquireXaeLock } = require('../src/core/xaeLock');

const [dir, sln, startAt, hold] = process.argv.slice(2);
while (Date.now() < Number(startAt)) { /* spin, so every contender starts together */ }
const r = acquireXaeLock(dir, { slnPath: sln, owner: 'mcp' });
const won = Date.now();
if (!r.ok) { process.stdout.write('lost\n'); process.exit(0); }
setTimeout(() => {
    // Released only after the end is stamped: two holders' [won, end] spans must never overlap.
    process.stdout.write(`WON ${won} ${Date.now()}\n`);
    /** @type {any} */ (r).release();
    process.exit(0);
}, Number(hold));
