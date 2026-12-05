/**
 * @file test_st_object_text.js
 * @description The ST view of a TwinCAT XML object (src/git/stObjectText.js) and the Git
 * textconv script that uses it: a header names the object, only Declaration/Implementation/
 * method/property/action text reaches the diff, metadata changes produce identical text, code
 * changes do not, SFC bodies and transitions stay visible, and a file that is no TwinCAT object
 * falls back to the raw text with a marker.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { absentSideText, extractSt, objectXmlAt, renameSourceAt, repoRoot, repoRootFor, stTextAt } = require('../src/git/stObjectText');

const ROOT = path.join(__dirname, '..');
const POU = path.join(ROOT, 'sample/TcToolkitSample/TcToolkitSample_PLC/POUs/MAIN.TcPOU');
const GVL = path.join(ROOT, 'sample/TcToolkitSample/TcToolkitSample_PLC/GVLs/GVL_System.TcGVL');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}

const pouXml = fs.readFileSync(POU, 'utf8');
const gvlXml = fs.readFileSync(GVL, 'utf8');

// 1. A POU's ST: header, declaration and implementation; no XML metadata.
const pou = extractSt(pouXml, 'MAIN.TcPOU');
assert(pou.parsed === true, 'a TcPOU parses');
assert(/^\/\/ POU MAIN\n/.test(pou.text), `the header names the object: ${pou.text.split('\n')[0]}`);
assert(/^PROGRAM MAIN$/m.test(pou.text), 'the declaration ST is present');
assert(!/<Declaration>|<\/Declaration>|<Implementation>|<LineIds>|<Id>|\bGuid\b/.test(pou.text),
    'no XML tags or metadata reach the text');
ok('extracts the ST of a POU without XML wrappers');

// TwinCAT spellings survive verbatim (REFERENCE TO, REF=; no clean conversion)
const refPou = path.join(ROOT, 'sample/TcToolkitSample/TcToolkitSample_PLC/POUs/Actuators/FB_Cylinder.TcPOU');
const refText = extractSt(fs.readFileSync(refPou, 'utf8'), 'FB_Cylinder.TcPOU').text;
assert(refText.includes('REFERENCE TO BOOL'), 'REFERENCE TO is kept as TwinCAT spells it');
assert(refText.includes('REF='), 'REF= is kept');
ok('keeps TwinCAT spellings intact');

// 2. Metadata-only changes (Id, GUID, LineIds, ProductVersion, timestamp) do not change the text.
const metadataOnly = pouXml
    .replace(/Id="[^"]*"/g, 'Id="{99999999-9999-9999-9999-999999999999}"')
    .replace(/<LineIds\b[^>]*>[\s\S]*?<\/LineIds>/g, '<LineIds Name="MAIN"></LineIds>')
    .replace(/ProductVersion="[^"]*"/g, 'ProductVersion="9.9.9.9"');
assert(metadataOnly !== pouXml, 'the metadata fixture actually changes the XML');
const same = extractSt(metadataOnly, 'MAIN.TcPOU');
assert(same.text === pou.text, 'metadata-only changes produce identical ST');
ok('ignores Id, LineIds, ProductVersion and GUID changes in the wrapper');

// A rename is visible: the header carries the object name.
const renamed = extractSt(pouXml.replace('POU Name="MAIN"', 'POU Name="MAIN_RENAMED"'), 'MAIN.TcPOU');
assert(renamed.text !== pou.text, 'a rename changes the text');
assert(renamed.text.startsWith('// POU MAIN_RENAMED\n'), 'the header carries the new name');
ok('shows a rename in the header');

// 3. Declaration and implementation changes reach the text.
const declaration = pouXml.replace(/(<Declaration><!\[CDATA\[)([\s\S]*?)(\]\]><\/Declaration>)/,
    (_m, open, body, close) => `${open}${body}\n// a new declaration line${close}`);
const declarationText = extractSt(declaration, 'MAIN.TcPOU');
assert(declarationText.text.includes('// a new declaration line'), 'a declaration change is present');

const implementation = pouXml.replace('nCycleCount := nCycleCount + 1;',
    'nCycleCount := nCycleCount + 2;');
const implementationText = extractSt(implementation, 'MAIN.TcPOU');
assert(implementationText.text.includes('nCycleCount + 2'), 'an implementation change is present');
ok('shows declaration and implementation changes');

// A Property and an Action reach the text.
const memberPou = `<?xml version="1.0"?>
<TcPlcObject Version="1.1.0.1"><POU Name="P" Id="{1}">
<Declaration><![CDATA[FUNCTION_BLOCK P]]></Declaration>
<Implementation><ST><![CDATA[]]></ST></Implementation>
<Property Name="Value" Id="{2}"><Declaration><![CDATA[PROPERTY Value : INT]]></Declaration>
<Get><Implementation><ST><![CDATA[Value := 1;]]></ST></Implementation></Get></Property>
<Action Name="Reset" Id="{3}"><Implementation><ST><![CDATA[Value := 0;]]></ST></Implementation></Action>
</POU></TcPlcObject>`;
const memberText = extractSt(memberPou, 'P.TcPOU').text;
assert(memberText.includes('PROPERTY Value : INT'), 'a property signature is present');
assert(memberText.includes('GET') && memberText.includes('Value := 1;'), 'a property getter is present');
assert(memberText.includes('ACTION Reset') && memberText.includes('Value := 0;'), 'an action is present');
ok('shows properties and actions');

// 4. A GVL has a declaration and no implementation.
const gvl = extractSt(gvlXml, 'GVL_System.TcGVL');
assert(gvl.parsed === true, 'a TcGVL parses');
assert(/^\/\/ GVL GVL_System\n/.test(gvl.text), 'the GVL header names it');
assert(gvl.text.includes('VAR_GLOBAL') || gvl.text.includes('VAR'), 'the GVL declaration is present');
ok('extracts a GVL declaration');

// 5. An SFC body is marked and a Transition's ST is shown; a change in either is visible.
const sfcXml = `<?xml version="1.0"?>
<TcPlcObject Version="1.1.0.1"><POU Name="SFC" Id="{1}">
<Declaration><![CDATA[PROGRAM SFC
VAR bGo : BOOL; END_VAR]]></Declaration>
<Implementation><SFC><![CDATA[chart body]]></SFC></Implementation>
<Transition Name="T1" Id="{2}"><Implementation><ST><![CDATA[bGo := TRUE;]]></ST></Implementation></Transition>
</POU></TcPlcObject>`;
const sfc = extractSt(sfcXml, 'SFC.TcPOU');
assert(sfc.text.includes('// [Implementation: SFC — not shown as ST]'), 'a non-ST body is marked');
assert(!sfc.text.includes('chart body'), 'the SFC chart text is not pretended to be ST');
assert(sfc.text.includes('// Transition T1 (ST)'), 'a transition heading is present');
assert(sfc.text.includes('bGo := TRUE;'), 'the transition ST is shown');
const changedTransition = extractSt(sfcXml.replace('bGo := TRUE;', 'bGo := FALSE;'), 'SFC.TcPOU');
assert(changedTransition.text !== sfc.text, 'a transition change is visible');
ok('marks non-ST bodies and shows transition ST');

// 6. A file that is no TwinCAT object falls back to raw text with a marker.
const raw = extractSt('not xml at all', 'x.TcPOU');
assert(raw.parsed === false, 'a non-TwinCAT file is unparsed');
assert(raw.text.includes('[raw XML — not a parsed TwinCAT object]'), 'the fallback is marked');
assert(raw.text.includes('not xml at all'), 'the raw text is kept');
ok('falls back to raw text for a file that is no TwinCAT object');

// 7. CRLF and LF produce the same text.
const lfXml = pouXml.replace(/\r\n/g, '\n');
assert(extractSt(lfXml.replace(/\n/g, '\r\n'), 'MAIN.TcPOU').text === extractSt(lfXml, 'MAIN.TcPOU').text,
    'CRLF and LF produce identical text');
ok('normalises line endings');

// 8. objectXmlAt: the working file and a missing side (untracked/deleted) read as expected.
const root = repoRoot(ROOT);
assert(root !== undefined, 'the repository root is found');
assert(objectXmlAt(root, undefined, POU) === pouXml, 'the working side is the file');
assert(objectXmlAt(root, 'HEAD', 'does/not/exist.TcPOU') === undefined,
    'a missing revision side is undefined');
let badRefThrew = false;
try {
    objectXmlAt(root, 'not-a-real-revision', POU);
} catch {
    badRefThrew = true;
}
assert(badRefThrew, 'a read failure is reported, not shown as an empty side');
ok('reads the working side, tolerates absence and reports failures');

// 9. The textconv script prints the same ST.
const script = path.join(ROOT, 'scripts/st-textconv.js');
const out = childProcess.execFileSync(process.execPath, [script, POU], { encoding: 'utf8' });
assert(out === pou.text, 'the textconv script returns the same ST');
const versioned = childProcess.execFileSync(
    process.execPath, [script, '--tc-version=0.0.0', POU], { encoding: 'utf8' });
assert(versioned === pou.text, 'the version argument is not mistaken for the file');
ok('the textconv script uses the same extraction');

// 10. Genuinely absent sides read as undefined: a staged deletion and an unborn HEAD.
const runGit = (dir, args) => childProcess.execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
});
const repo = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tc-st-absent-'));
const unborn = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tc-st-unborn-'));
try {
    runGit(repo, ['init', '-q']);
    runGit(repo, ['config', 'user.email', 'test@example.com']);
    runGit(repo, ['config', 'user.name', 'Test']);
    const staged = path.join(repo, 'A.TcPOU');
    fs.writeFileSync(staged, pouXml, 'utf8');
    runGit(repo, ['add', '.']);
    runGit(repo, ['commit', '-qm', 'object']);
    runGit(repo, ['rm', '-q', 'A.TcPOU']);
    assert(objectXmlAt(repo, ':', staged) === undefined, 'a staged deletion has an empty index side');
    assert(repoRootFor(path.join(repo, 'gone', 'Deleted.TcPOU')) === repo,
        'a deleted directory still resolves its repository');

    runGit(unborn, ['init', '-q']);
    const untracked = path.join(unborn, 'New.TcPOU');
    fs.writeFileSync(untracked, pouXml, 'utf8');
    assert(objectXmlAt(unborn, 'HEAD', untracked) === undefined, 'an unborn HEAD has no side');
    ok('reads genuinely absent sides as empty');
} finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(unborn, { recursive: true, force: true });
}

// 11. R20: a renamed object (`git mv`) compares with its old path, so only the header line differs.
const renameRepo = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tc-st-rename-'));
try {
    runGit(renameRepo, ['init', '-q']);
    runGit(renameRepo, ['config', 'user.email', 'test@example.com']);
    runGit(renameRepo, ['config', 'user.name', 'Test']);
    fs.mkdirSync(path.join(renameRepo, 'POUs'));
    fs.writeFileSync(path.join(renameRepo, 'POUs', 'MAIN.TcPOU'), pouXml, 'utf8');
    runGit(renameRepo, ['add', '.']);
    runGit(renameRepo, ['commit', '-qm', 'object']);
    runGit(renameRepo, ['mv', 'POUs/MAIN.TcPOU', 'POUs/MAIN_NEW.TcPOU']);
    const moved = path.join(renameRepo, 'POUs', 'MAIN_NEW.TcPOU');
    fs.writeFileSync(moved, pouXml.replace('POU Name="MAIN"', 'POU Name="MAIN_NEW"'), 'utf8');
    assert(objectXmlAt(renameRepo, 'HEAD', moved) === undefined, 'the new path is absent at HEAD');
    const source = renameSourceAt(renameRepo, 'HEAD', moved);
    assert(source === path.join(renameRepo, 'POUs', 'MAIN.TcPOU'), `the rename source is the old path (${source})`);
    const before = extractSt(objectXmlAt(renameRepo, 'HEAD', source), 'MAIN.TcPOU').text.split('\n');
    const after = extractSt(fs.readFileSync(moved, 'utf8'), 'MAIN_NEW.TcPOU').text.split('\n');
    const differing = before.filter((line, i) => line !== after[i]);
    assert(before.length === after.length && differing.length === 1 && /MAIN$/.test(differing[0]),
        `only the header line differs (${JSON.stringify(differing)})`);
    assert(renameSourceAt(renameRepo, ':', moved) === undefined, 'the index side has no rename source');
    assert(renameSourceAt(renameRepo, 'HEAD', path.join(renameRepo, 'POUs', 'Other.TcPOU')) === undefined,
        'a path that is not a rename target has none');
    ok('a renamed object diffs against its old path (header change only)');
} finally {
    fs.rmSync(renameRepo, { recursive: true, force: true });
}

// 13. R20: an absent side says why it is empty; stTextAt caches by blob and by (size, mtime).
assert(absentSideText('HEAD') === '// (not in HEAD)\n' && absentSideText(':') === '// (not in the index)\n'
    && absentSideText(undefined) === '// (not in the working tree)\n', 'an absent side is one header line');
const cacheRepo = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tc-st-cache-'));
try {
    runGit(cacheRepo, ['init', '-q']);
    runGit(cacheRepo, ['config', 'user.email', 'test@example.com']);
    runGit(cacheRepo, ['config', 'user.name', 'Test']);
    const file = path.join(cacheRepo, 'MAIN.TcPOU');
    fs.writeFileSync(file, pouXml, 'utf8');
    runGit(cacheRepo, ['add', '.']);
    runGit(cacheRepo, ['commit', '-qm', 'object']);
    const head = stTextAt(cacheRepo, 'HEAD', file);
    assert(head && head.text === extractSt(pouXml).text && stTextAt(cacheRepo, 'HEAD', file).text === head.text,
        'the HEAD side reads the same through the cache');
    const edited = pouXml.replace('POU Name="MAIN"', 'POU Name="MAIN_EDITED"');
    fs.writeFileSync(file, edited, 'utf8');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    assert(stTextAt(cacheRepo, undefined, file).text === extractSt(edited).text, 'an edited working file is read anew');
    assert(stTextAt(cacheRepo, 'HEAD', file).text === head.text, 'the HEAD side is unchanged');
    runGit(cacheRepo, ['add', '.']);
    assert(stTextAt(cacheRepo, ':', file).text === extractSt(edited).text, 'a newly staged blob is read anew');
    fs.writeFileSync(path.join(cacheRepo, 'NEW.TcPOU'), pouXml, 'utf8');
    assert(stTextAt(cacheRepo, 'HEAD', path.join(cacheRepo, 'NEW.TcPOU')) === undefined, 'an untracked object is absent at HEAD');
    fs.rmSync(file);
    assert(stTextAt(cacheRepo, undefined, file) === undefined, 'a deleted working file is absent, not cached');
    let refused = false;
    try {
        stTextAt(cacheRepo, 'no-such-rev', path.join(cacheRepo, 'NEW.TcPOU'));
    } catch {
        refused = true;
    }
    assert(refused, 'a bad revision is still reported, not shown as absent');
    ok('absent sides carry a header line; the ST cache follows edits, staging and deletes');
} finally {
    fs.rmSync(cacheRepo, { recursive: true, force: true });
}

// 12. The root keeps the caller's spelling of the path. Git prints its canonical path (long names on
// Windows, symlinks resolved), and CI's temp dir is an 8.3 short name (`RUNNER~1`): relativeTo then
// made `../../RUNNER~1/...`. A directory link reproduces the same mismatch on every OS.
const linkBase = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tc-st-link-'));
try {
    const real = path.join(linkBase, 'real');
    const link = path.join(linkBase, 'link');
    fs.mkdirSync(real);
    runGit(real, ['init', '-q']);
    let linked = true;
    try {
        fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
        linked = false;
    }
    if (linked) {
        const file = path.join(link, 'POUs', 'MAIN.TcPOU');
        fs.mkdirSync(path.dirname(file));
        fs.writeFileSync(file, pouXml, 'utf8');
        assert(repoRootFor(file) === link, `the root is spelled like the file (${repoRootFor(file)})`);
        assert(repoRoot(path.join(link, 'POUs')) === link, 'repoRoot of a subdirectory keeps the link');
        assert(objectXmlAt(link, undefined, file) !== undefined, 'the working side reads through the link');
        ok('a linked or short-named path keeps its spelling for the repository root');
    } else {
        ok('a linked path: skipped (no directory link here)');
    }
    assert(repoRoot(linkBase) === undefined, 'a directory outside any repository has no root');
} finally {
    fs.rmSync(linkBase, { recursive: true, force: true });
}

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll ST object-text assertions passed.');
