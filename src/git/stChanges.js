/**
 * @file git/stChanges.js
 * @description R19's Source Control input: the changed TwinCAT objects of a repository, read with
 * `git status --porcelain -z --untracked-files=all`. vscode-free, so paths with spaces, untracked
 * directories and renames are covered by a test instead of only by hand.
 */

'use strict';

const path = require('path');
const { git, OBJECT_EXTENSIONS } = require('./git');

const EXTENSIONS = new Set(OBJECT_EXTENSIONS.map((extension) => extension.toLowerCase()));

/** `file` is a TwinCAT XML object (extension case-insensitive). */
function isObjectFile(file) {
    return typeof file === 'string' && EXTENSIONS.has(path.extname(file).toLowerCase());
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

/**
 * A Git URI's ref (VS Code's git extension: `''` the index, `'~'` the index or HEAD when nothing is
 * staged — the same text either way — `'~N'` merge stage N, anything else a revision) in the form
 * src/git/stObjectText.js reads: `':'` the index, `':N'` a stage, or the revision.
 * @param {string} ref
 */
function refOfGitUriRef(ref) {
    if (ref === '' || ref === '~') return ':';
    if (/^~\d$/.test(ref)) return `:${ref[1]}`;
    return ref;
}

/**
 * One side of a diff as a TwinCAT object at a ref: a `file:` object is the working tree (ref
 * undefined); a `git:` URI carries `{path, ref}` as JSON in its query.
 * @param {{scheme: string, fsPath: string, query?: string}|undefined} uri
 * @returns {{file: string, ref: string|undefined}|undefined}
 */
function objectSideOf(uri) {
    if (!uri) return undefined;
    if (uri.scheme === 'file') return isObjectFile(uri.fsPath) ? { file: uri.fsPath, ref: undefined } : undefined;
    if (uri.scheme !== 'git') return undefined;
    let params;
    try {
        params = JSON.parse(uri.query || '');
    } catch {
        return undefined;
    }
    if (!params || typeof params.path !== 'string' || typeof params.ref !== 'string') return undefined;
    // A submodule's file is left to VS Code: its ref names the submodule's own history.
    if (params.submoduleOf !== undefined) return undefined;
    return isObjectFile(params.path) ? { file: params.path, ref: refOfGitUriRef(params.ref) } : undefined;
}

/**
 * The ST diff to show instead of a diff tab VS Code's git extension opened on a TwinCAT object
 * (Source Control, Timeline, …): both sides as objects at refs, at least one of them from Git.
 * @param {{original?: any, modified?: any}|undefined} input A TabInputTextDiff.
 * @returns {{left: {file: string, ref: string|undefined}, right: {file: string, ref: string|undefined}}|undefined}
 */
function scmDiffOfTabInput(input) {
    if (!input || !input.original || !input.modified) return undefined;
    if (input.original.scheme !== 'git' && input.modified.scheme !== 'git') return undefined;
    const left = objectSideOf(input.original);
    const right = objectSideOf(input.modified);
    return left && right ? { left, right } : undefined;
}

module.exports = { isObjectFile, changedObjectsOf, objectFileOfTabInput, refOfGitUriRef, scmDiffOfTabInput };
