/**
 * @file test_st_textconv_git.js
 * @description R19 end to end in a temporary Git repository, through the real command: the
 * configuration "Enable ST diffs in Git" writes makes `git diff` show ST, a metadata-only change
 * produces no diff, declaration and implementation changes appear without XML tags, and "Disable"
 * puts `.git/info/attributes` and the local config back.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const config = require('../src/git/stTextconvConfig');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/st-textconv.js');
const SAMPLE = path.join(
    ROOT,
    'sample/TcToolkitSample/TcToolkitSample_PLC/POUs/MAIN.TcPOU'
);

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}
function git(cwd, args) {
    return childProcess.execFileSync('git', ['-C', cwd, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-st-textconv-'));
try {
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 'test@example.com']);
    git(dir, ['config', 'user.name', 'Test']);
    const file = path.join(dir, 'MAIN.TcPOU');
    const original = fs.readFileSync(SAMPLE, 'utf8');
    fs.writeFileSync(file, original, 'utf8');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-qm', 'object']);

    config.enable(dir, {
        execPath: process.execPath,
        script: SCRIPT,
        version: 'test',
        electron: false
    });

    // Metadata only: no ST diff
    const metadata = original
        .replace(/Id="[^"]*"/g, 'Id="{99999999-9999-9999-9999-999999999999}"')
        .replace(/<LineIds\b[^>]*>[\s\S]*?<\/LineIds>/g, '<LineIds Name="MAIN"></LineIds>')
        .replace(/ProductVersion="[^"]*"/g, 'ProductVersion="9.9.9.9"');
    assert(metadata !== original, 'the metadata fixture actually changes the file');
    fs.writeFileSync(file, metadata, 'utf8');
    assert(git(dir, ['diff', '--', 'MAIN.TcPOU']) === '', 'a metadata-only change shows no diff');
    ok('a metadata-only change is invisible');

    // A declaration change: ST only, no XML
    const declaration = metadata.replace(
        /(<Declaration><!\[CDATA\[)([\s\S]*?)(\]\]><\/Declaration>)/,
        (_m, open, body, close) => `${open}${body}\n// changed${close}`
    );
    fs.writeFileSync(file, declaration, 'utf8');
    const diff = git(dir, ['diff', '--', 'MAIN.TcPOU']);
    assert(diff.includes('// changed'), 'a declaration change appears in the diff');
    assert(!/<Declaration>|<\/Declaration>|<LineIds>|<Id>/.test(diff), 'the diff has no XML tags');
    assert(/^\+.*\/\/ changed/m.test(diff), 'the change is an added ST line');
    ok('a declaration change is shown as ST');

    // An implementation change: also ST only.
    const implementation = declaration.replace(
        'nCycleCount := nCycleCount + 1;',
        'nCycleCount := nCycleCount + 2;'
    );
    fs.writeFileSync(file, implementation, 'utf8');
    const implementationDiff = git(dir, ['diff', '--', 'MAIN.TcPOU']);
    assert(implementationDiff.includes('nCycleCount + 2'), 'an implementation change appears');
    assert(!/<\/?ST>|<Implementation>/.test(implementationDiff), 'the body diff has no XML tags');
    ok('an implementation change is shown as ST');

    // Disable puts the repository back.
    const infoAttributes = config.infoAttributesPath(dir);
    config.disable(dir);
    assert(!fs.existsSync(infoAttributes), 'disable removes an info/attributes that enable created');
    assert(!fs.existsSync(path.join(dir, '.gitattributes')), 'no .gitattributes was ever written');
    let textconv;
    try {
        textconv = git(dir, ['config', '--get', 'diff.tcst.textconv']);
    } catch {
        textconv = undefined;
    }
    assert(textconv === undefined, 'disable unsets the textconv command');
    ok('disable reverses the configuration');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll ST textconv git assertions passed.');
