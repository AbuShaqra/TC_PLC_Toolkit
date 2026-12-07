/**
 * @file git/git.js
 * @description The one way the R19 modules run git: `git -C <root> …`, stdout as text, a throw on a
 * non-zero exit with git's stderr on the error (callers read it to tell an absent path from a
 * failure). And the TwinCAT object extensions R19 diffs, in TwinCAT's casing.
 */

'use strict';

const childProcess = require('child_process');

/** The TwinCAT XML object extensions R19 reads, in TwinCAT's casing (matched case-insensitively). */
const OBJECT_EXTENSIONS = Object.freeze(['.TcPOU', '.TcGVL', '.TcDUT', '.TcIO', '.TcTLEO', '.TcPRG']);

/**
 * Run git in `root`.
 * @param {string} root Directory for `git -C`.
 * @param {string[]} args Git arguments, never through a shell.
 * @returns {string} stdout.
 * @throws When git exits non-zero; `error.stderr` holds git's message.
 */
function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

module.exports = { git, OBJECT_EXTENSIONS };
