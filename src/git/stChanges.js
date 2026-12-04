/**
 * @file git/stChanges.js
 * @description R19's Source Control input: the changed TwinCAT objects of a repository, read with
 * `git status --porcelain -z --untracked-files=all`. vscode-free, so paths with spaces, untracked
 * directories and renames are covered by a test instead of only by hand.
 */

'use strict';

const path = require('path');
const childProcess = require('child_process');

const EXTENSIONS = new Set(['.tcpou', '.tcgvl', '.tcdut', '.tcio', '.tctleo', '.tcprg']);

/** `file` is a TwinCAT XML object (extension case-insensitive). */
function isObjectFile(file) {
    return typeof file === 'string' && EXTENSIONS.has(path.extname(file).toLowerCase());
}

/** Run git in `root`; returns stdout. Throws on a non-zero exit. */
function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore']
    });
}

/**
 * The changed TwinCAT objects of one repository. `--porcelain -z` keeps paths with spaces intact
 * and expands untracked directories; a rename/copy record is followed by the old path, which is
 * skipped (the new path is the change).
 * @param {string} root Repository root.
 * @returns {{root: string, file: string, status: string}[]}
 */
function changedObjectsOf(root) {
    const out = git(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
    const records = out.split('\0');
    const changed = [];
    for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (record.length < 4) continue;
        const status = record.slice(0, 2);
        const file = path.join(root, record.slice(3));
        if (status[0] === 'R' || status[0] === 'C') i++;
        if (isObjectFile(file)) changed.push({ root, file, status: status.trim() });
    }
    return changed;
}

/**
 * The TwinCAT object a VS Code tab input points at: a custom editor's `uri`, a text editor's
 * `uri`, or either side of a diff tab. Pure, so the active-tab rule is testable.
 * @param {{uri?: {scheme: string, fsPath: string}, original?: {scheme: string, fsPath: string},
 *   modified?: {scheme: string, fsPath: string}}|undefined} input
 * @returns {string|undefined} The absolute path.
 */
function objectFileOfTabInput(input) {
    if (!input) return undefined;
    for (const uri of [input.uri, input.original, input.modified]) {
        if (uri && uri.scheme === 'file' && isObjectFile(uri.fsPath)) return uri.fsPath;
    }
    return undefined;
}

module.exports = { isObjectFile, changedObjectsOf, objectFileOfTabInput };
