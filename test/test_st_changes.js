/**
 * @file test_st_changes.js
 * @description R19's changed-object scan (src/git/stChanges.js): `git status --porcelain -z
 * --untracked-files=all` keeps paths with spaces, expands untracked directories, reports only the
 * new path of a rename, and ignores files that are not TwinCAT objects.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { isObjectFile, changedObjectsOf, objectFileOfTabInput, refOfGitUriRef, scmDiffOfTabInput } = require('../src/git/stChanges');
const { repoRootFor } = require('../src/git/stObjectText');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}
function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

assert(isObjectFile('MAIN.TcPOU') && isObjectFile('x.tcpou'), 'object extensions are case-insensitive');
assert(!isObjectFile('MAIN.st') && !isObjectFile('notes.txt'), 'other files are not objects');
ok('recognises TwinCAT object names');

const customTab = { uri: { scheme: 'file', fsPath: '/p/MAIN.TcPOU' } };
assert(objectFileOfTabInput(customTab) === '/p/MAIN.TcPOU', 'a custom-editor tab resolves its object');
assert(objectFileOfTabInput({ original: { scheme: 'file', fsPath: '/p/A.TcGVL' } }) === '/p/A.TcGVL',
    'a diff tab resolves its original side');
assert(objectFileOfTabInput({ uri: { scheme: 'untitled', fsPath: '/p/A.TcPOU' } }) === undefined,
    'a non-file tab is ignored');
assert(objectFileOfTabInput(undefined) === undefined, 'no tab resolves to no object');

// Source Control diffs (VS Code's git extension URIs: `{path, ref}` as JSON in the query).
const gitUri = (p, ref, extra = {}) => ({ scheme: 'git', fsPath: p, query: JSON.stringify({ path: p, ref, ...extra }) });
const fileUri = (p) => ({ scheme: 'file', fsPath: p });
assert(refOfGitUriRef('') === ':' && refOfGitUriRef('~') === ':', "'' and '~' read the index");
assert(refOfGitUriRef('~2') === ':2', "'~N' reads merge stage N");
assert(refOfGitUriRef('HEAD') === 'HEAD' && refOfGitUriRef('abc123') === 'abc123', 'a revision is kept');
const changes = scmDiffOfTabInput({ original: gitUri('/p/MAIN.TcPOU', '~'), modified: fileUri('/p/MAIN.TcPOU') });
assert(changes && changes.left.ref === ':' && changes.right.ref === undefined && changes.right.file === '/p/MAIN.TcPOU',
    'Changes: the index against the working tree');
const staged = scmDiffOfTabInput({ original: gitUri('/p/MAIN.TcPOU', 'HEAD'), modified: gitUri('/p/MAIN.TcPOU', '') });
assert(staged && staged.left.ref === 'HEAD' && staged.right.ref === ':', 'Staged Changes: HEAD against the index');
const renamed = scmDiffOfTabInput({ original: gitUri('/p/Old.TcPOU', 'HEAD'), modified: gitUri('/p/New.TcPOU', '') });
assert(renamed && renamed.left.file === '/p/Old.TcPOU' && renamed.right.file === '/p/New.TcPOU', 'a staged rename keeps both paths');
assert(scmDiffOfTabInput({ original: fileUri('/p/A.TcPOU'), modified: fileUri('/p/B.TcPOU') }) === undefined,
    'a diff of two working files is not a Git diff');
assert(scmDiffOfTabInput({ original: gitUri('/p/a.txt', 'HEAD'), modified: fileUri('/p/a.txt') }) === undefined,
    'a non-object file is left to VS Code');
assert(scmDiffOfTabInput({ original: gitUri('/p/M.TcPOU', 'HEAD', { submoduleOf: '/p' }), modified: fileUri('/p/M.TcPOU') }) === undefined,
    'a submodule file is left to VS Code');
assert(scmDiffOfTabInput({ original: { scheme: 'git', fsPath: '/p/M.TcPOU', query: 'not json' }, modified: fileUri('/p/M.TcPOU') }) === undefined,
    'an unreadable Git URI is left to VS Code');
assert(scmDiffOfTabInput({ uri: fileUri('/p/M.TcPOU') }) === undefined, 'a non-diff tab is not replaced');
ok('resolves the object of a tab input');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-st-changes-'));
try {
    git(root, ['init', '-q']);
    git(root, ['config', 'user.email', 'test@example.com']);
    git(root, ['config', 'user.name', 'Test']);
    assert(repoRootFor(path.join(root, 'gone', 'Deleted.TcPOU')) === root,
        'a file in a deleted directory still finds its repository');
    const tracked = path.join(root, 'Tracked.TcPOU');
    fs.writeFileSync(tracked, '<TcPlcObject><POU Name="A"/></TcPlcObject>', 'utf8');
    git(root, ['add', '.']);
    git(root, ['commit', '-qm', 'object']);

    // Untracked directory, a name with a space, a rename and a non-object change.
    fs.mkdirSync(path.join(root, 'NewFolder'));
    fs.writeFileSync(path.join(root, 'NewFolder', 'N.TcGVL'), '<TcPlcObject/>', 'utf8');
    fs.writeFileSync(path.join(root, 'has space.TcPOU'), '<TcPlcObject/>', 'utf8');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'x', 'utf8');
    git(root, ['mv', 'Tracked.TcPOU', 'Renamed.TcPOU']);

    const changed = changedObjectsOf(root).map((c) => path.relative(root, c.file)).sort();
    assert(changed.includes(path.join('NewFolder', 'N.TcGVL')),
        `an untracked directory is expanded (${changed.join(', ')})`);
    assert(changed.includes('has space.TcPOU'), 'a path with a space is kept');
    assert(changed.includes('Renamed.TcPOU'), 'a rename reports its new path');
    assert(!changed.some((f) => f.endsWith('notes.txt')), 'a non-object file is ignored');
    assert(!changed.some((f) => f === 'Tracked.TcPOU'), 'a rename does not also report the old path');
    ok('scans changed objects through git -z');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll ST changed-object assertions passed.');
