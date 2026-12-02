/**
 * @file test_plcproj_register.js
 * @description The `.plcproj` register / unregister edits (src/plcProjText.js
 * `registerPlcProjEntry`, `unregisterPlcProjEntries`), as pure functions.
 *
 * Pinned (user ruling 2026-12-01: a `.plcproj` must stay valid and correct, not byte-identical): the
 * entry lands in the ItemGroup of its kind; a project with no entry of that kind (no anchor) gets a new
 * ItemGroup, in the file's line ending; with no ItemGroup at all, before `</Project>`; paths are
 * XML-encoded (`&` in a folder name) and found case-insensitively; registering twice adds nothing;
 * unregistering a folder removes its own entry and everything below it but not a sibling that merely
 * shares a name prefix; entries outside the edit keep their children (`<LinkAlways>`). Both committed
 * sample projects are round-tripped too.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { registerPlcProjEntry, unregisterPlcProjEntries, hasPlcProjEntry } = require('../src/plcProjText');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

/** Decoded Include values per tag. */
function entries(text, tag) {
    const dec = (v) => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    return Array.from(text.matchAll(new RegExp(`<${tag}\\s+Include="([^"]*)"`, 'g')), m => dec(m[1]));
}
/** Balanced tags and no bare `&`: null when well-formed. */
function wellFormedProblem(text) {
    const body = text.replace(/^<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    const TAG = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+="[^"<]*")*)\s*(\/?)>/g;
    let last = 0;
    let m;
    while ((m = TAG.exec(body))) {
        if (body.slice(last, m.index).includes('<') || /&(?!(amp|lt|gt|quot|apos);)/.test(body.slice(last, m.index) + m[3])) return `bad text near <${m[2]}>`;
        last = TAG.lastIndex;
        if (m[1]) { if (stack.pop() !== m[2]) return `unbalanced </${m[2]}>`; } else if (!m[4]) stack.push(m[2]);
    }
    return stack.length ? `unclosed <${stack.pop()}>` : null;
}

const CRLF = '\r\n';
const PROJ = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Project DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
    '  <ItemGroup>',
    '    <Compile Include="My POUs\\FB_A.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '    <Compile Include="My POUs\\Sub\\FB_B.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '    <Compile Include="My POUs\\SubOther\\FB_C.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '    <Compile Include="GVLs\\GVL_Main.TcGVL">',
    '      <SubType>Code</SubType>',
    '      <LinkAlways>true</LinkAlways>',
    '    </Compile>',
    '  </ItemGroup>',
    '  <ItemGroup>',
    '    <Folder Include="My POUs" />',
    '    <Folder Include="My POUs\\Sub" />',
    '    <Folder Include="My POUs\\SubOther" />',
    '    <Folder Include="GVLs" />',
    '  </ItemGroup>',
    '</Project>',
    ''
].join(CRLF);

// ── Register with anchors ────────────────────────────────────────────────────────────────────────
{
    const r = registerPlcProjEntry(PROJ, 'My POUs\\Sub\\FB_New.TcPOU', false);
    assert(r.changed && entries(r.text, 'Compile').includes('My POUs\\Sub\\FB_New.TcPOU'), 'register file: <Compile> added');
    assert(!wellFormedProblem(r.text), 'register file: well-formed');
    const firstGroupEnd = r.text.indexOf('</ItemGroup>');
    assert(r.text.indexOf('FB_New.TcPOU') < firstGroupEnd, 'register file: in the Compile ItemGroup');
    assert(/<Compile Include="My POUs\\Sub\\FB_New\.TcPOU">\s*<SubType>Code<\/SubType>\s*<\/Compile>/.test(r.text), 'register file: with <SubType>Code</SubType>');
    assert(r.text.includes('<LinkAlways>true</LinkAlways>'), 'register file: other entries keep their children');
    const again = registerPlcProjEntry(r.text, 'my pous\\sub\\fb_new.tcpou', false);
    assert(!again.changed && again.reason === 'exists' && again.text === r.text, 'register file twice (other case): nothing added');
}
{
    const r = registerPlcProjEntry(PROJ, 'My POUs\\New Folder', true);
    assert(r.changed && entries(r.text, 'Folder').includes('My POUs\\New Folder') && !wellFormedProblem(r.text), 'register folder (space in the name): <Folder> added, well-formed');
    assert(r.text.indexOf('New Folder') > r.text.indexOf('<Folder Include="My POUs" />'), 'register folder: in the Folder ItemGroup');
}
{
    // A CRLF file stays CRLF, and each entry sits on its own line, indented like its neighbours.
    const file = registerPlcProjEntry(PROJ, 'My POUs\\FB_Eol.TcPOU', false).text;
    const both = registerPlcProjEntry(file, 'My POUs\\EolDir', true).text;
    assert(PROJ.includes(CRLF) && !/[^\r]\n/.test(both), 'register: a CRLF .plcproj gets CRLF entries (no mixed line endings)');
    assert(/\r\n(\s*)<Compile Include="My POUs\\FB_Eol\.TcPOU">\r\n\1 {2}<SubType>Code<\/SubType>\r\n\1<\/Compile>\r\n[ \t]*<\/ItemGroup>/.test(both)
        && /\r\n([ \t]+)<Folder Include="My POUs\\EolDir" \/>\r\n[ \t]*<\/ItemGroup>/.test(both), 'register: entries on their own lines before </ItemGroup>');
    const lf = registerPlcProjEntry(PROJ.split(CRLF).join('\n'), 'My POUs\\FB_Eol.TcPOU', false).text;
    assert(!lf.includes('\r'), 'register: an LF .plcproj stays LF');
}
{
    const r = registerPlcProjEntry(PROJ, 'Motion & Drives', true);
    assert(r.text.includes('<Folder Include="Motion &amp; Drives" />') && !wellFormedProblem(r.text), 'register "Motion & Drives": XML-encoded');
    assert(hasPlcProjEntry(r.text, 'Folder', 'motion & drives'), 'hasPlcProjEntry: decoded, case-insensitive');
    const back = unregisterPlcProjEntries(r.text, 'Motion & Drives', true);
    assert(back.count === 1 && !back.text.includes('Motion'), 'unregister "Motion & Drives": removed');
}
{
    const r = registerPlcProjEntry(PROJ, 'POUs/Fwd/FB_X.TcPOU', false);
    assert(entries(r.text, 'Compile').includes('POUs\\Fwd\\FB_X.TcPOU'), 'register: forward slashes written as backslashes');
}

// ── Register without an anchor (user decision 2026-12-01) ────────────────────────────────────────
{
    const noCompile = PROJ.replace(/ {2}<ItemGroup>\r\n {4}<Compile[\s\S]*?<\/ItemGroup>\r\n/, '');
    assert(entries(noCompile, 'Compile').length === 0, 'fixture: no <Compile> anchor');
    const r = registerPlcProjEntry(noCompile, 'POUs\\MAIN.TcPOU', false);
    assert(r.changed && entries(r.text, 'Compile').includes('POUs\\MAIN.TcPOU') && !wellFormedProblem(r.text), 'no Compile anchor: added in a new ItemGroup, well-formed');
    assert(r.text.includes('  </ItemGroup>\r\n  <ItemGroup>\r\n    <Compile Include="POUs\\MAIN.TcPOU">\r\n      <SubType>Code</SubType>\r\n    </Compile>\r\n  </ItemGroup>\r\n</Project>'),
        'no Compile anchor: the new ItemGroup follows the last one, CRLF and two-space indentation');
}
{
    const noFolder = PROJ.replace(/ {2}<ItemGroup>\r\n {4}<Folder[\s\S]*?<\/ItemGroup>\r\n/, '');
    const r = registerPlcProjEntry(noFolder, 'POUs', true);
    assert(r.changed && entries(r.text, 'Folder').includes('POUs') && !wellFormedProblem(r.text) && !/[^\r]\n/.test(r.text), 'no Folder anchor: added in a new ItemGroup, CRLF only');
}
{
    const bare = '<?xml version="1.0" encoding="utf-8"?>\n<Project>\n  <PropertyGroup>\n    <Name>P</Name>\n  </PropertyGroup>\n</Project>\n';
    const r = registerPlcProjEntry(bare, 'POUs\\MAIN.TcPOU', false);
    assert(r.text.endsWith('  </PropertyGroup>\n  <ItemGroup>\n    <Compile Include="POUs\\MAIN.TcPOU">\n      <SubType>Code</SubType>\n    </Compile>\n  </ItemGroup>\n</Project>\n') && !wellFormedProblem(r.text),
        'no ItemGroup at all: a new one before </Project>, LF kept');
    let threw = false;
    try { registerPlcProjEntry('<NotAProject/>', 'X.TcPOU', false); } catch (_) { threw = true; }
    assert(threw, 'not a .plcproj: refused');
}

// ── Unregister ──────────────────────────────────────────────────────────────────────────────────
{
    const r = unregisterPlcProjEntries(PROJ, 'GVLs\\GVL_Main.TcGVL', false);
    assert(r.count === 1 && r.text === PROJ.replace('\r\n    <Compile Include="GVLs\\GVL_Main.TcGVL">\r\n      <SubType>Code</SubType>\r\n      <LinkAlways>true</LinkAlways>\r\n    </Compile>', ''),
        'unregister file: exactly its entry and the line break before it');
    const lower = unregisterPlcProjEntries(PROJ, 'gvls\\gvl_main.tcgvl', false);
    assert(lower.count === 1, 'unregister file: case-insensitive');
    const folderAsFile = unregisterPlcProjEntries(PROJ, 'GVLs', false);
    assert(folderAsFile.count === 0, 'unregister file: a folder entry of the same name is not a file');
}
{
    const r = unregisterPlcProjEntries(PROJ, 'My POUs\\Sub', true);
    assert(r.count === 2, 'unregister folder: own <Folder> + nested <Compile>');
    assert(entries(r.text, 'Compile').includes('My POUs\\SubOther\\FB_C.TcPOU') && entries(r.text, 'Folder').includes('My POUs\\SubOther'),
        'unregister folder: a sibling sharing the name prefix is kept');
    assert(!wellFormedProblem(r.text), 'unregister folder: well-formed');
    const selfClosing = PROJ.replace('<Compile Include="My POUs\\Sub\\FB_B.TcPOU">\r\n      <SubType>Code</SubType>\r\n    </Compile>', '<Compile Include="My POUs\\Sub\\FB_B.TcPOU" />');
    assert(unregisterPlcProjEntries(selfClosing, 'My POUs\\Sub', true).count === 2, 'unregister folder: a self-closing <Compile /> below it is removed too');
}

// ── Other attributes and comments (review of PR #55) ───────────────────────────────────────────
{
    const withCondition = PROJ.replace('<Compile Include="GVLs\\GVL_Main.TcGVL">', '<Compile Include="GVLs\\GVL_Main.TcGVL" Condition="\'$(Cfg)\' == \'A\'">');
    assert(hasPlcProjEntry(withCondition, 'Compile', 'GVLs\\GVL_Main.TcGVL'), 'an entry with a Condition counts as existing');
    const r = unregisterPlcProjEntries(withCondition, 'GVLs\\GVL_Main.TcGVL', false);
    assert(r.count === 1 && !r.text.includes('GVL_Main') && !wellFormedProblem(r.text), 'an entry with a Condition is removed');
    const attrFirst = PROJ.replace('<Folder Include="GVLs" />', '<Folder Condition="true" Include="GVLs" />');
    assert(unregisterPlcProjEntries(attrFirst, 'GVLs', true).count === 2, 'an entry whose Include is not the first attribute is removed');
}
{
    const commented = PROJ.replace('  </ItemGroup>\r\n  <ItemGroup>', '    <!-- <Compile Include="Old\\FB_Old.TcPOU"><SubType>Code</SubType></Compile> -->\r\n  </ItemGroup>\r\n  <ItemGroup>');
    assert(!hasPlcProjEntry(commented, 'Compile', 'Old\\FB_Old.TcPOU'), 'a commented-out entry does not count as existing');
    const reg = registerPlcProjEntry(commented, 'Old\\FB_Old.TcPOU', false);
    assert(reg.changed && entries(reg.text.replace(/<!--[\s\S]*?-->/g, ''), 'Compile').includes('Old\\FB_Old.TcPOU'), 'registering next to a commented-out copy adds a live entry');
    const un = unregisterPlcProjEntries(commented, 'Old', true);
    assert(un.count === 0 && un.text === commented, 'unregister leaves a commented-out entry alone');
    const onlyCommented = '<Project>\n  <!-- <ItemGroup><Folder Include="X" /></ItemGroup> -->\n</Project>\n';
    const r2 = registerPlcProjEntry(onlyCommented, 'Y', true);
    assert(r2.text === '<Project>\n  <!-- <ItemGroup><Folder Include="X" /></ItemGroup> -->\n  <ItemGroup>\n    <Folder Include="Y" />\n  </ItemGroup>\n</Project>\n',
        'an anchor inside a comment is not used: a new ItemGroup before </Project>');
    assert(r2.text.includes('<!-- <ItemGroup><Folder Include="X" /></ItemGroup> -->'), 'the comment itself is untouched');
}

// ── Round trip on the committed samples ─────────────────────────────────────────────────────────
for (const rel of ['sample/TcToolkitSample/TcToolkitSample_PLC/TcToolkitSample_PLC.plcproj',
    'sample/TcToolkitSample2/TcToolkitSample2/TcToolkitSample2_PLC/TcToolkitSample2_PLC.plcproj']) {
    const file = path.join(__dirname, '..', rel);
    if (!fs.existsSync(file)) { console.log(`[SKIP] ${rel} missing`); continue; }
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const added = registerPlcProjEntry(registerPlcProjEntry(text, 'New Dir', true).text, 'New Dir\\FB_Z.TcPOU', false).text;
    assert(!wellFormedProblem(added), `${path.basename(rel)}: well-formed after two registrations`);
    const removed = unregisterPlcProjEntries(added, 'New Dir', true);
    assert(removed.count === 2 && entries(removed.text, 'Compile').join() === entries(text, 'Compile').join()
        && entries(removed.text, 'Folder').join() === entries(text, 'Folder').join(), `${path.basename(rel)}: unregistering the folder restores the entries`);
}

console.log(errors === 0 ? '\nAll .plcproj register checks passed.' : `\n${errors} .plcproj register check(s) FAILED.`);
process.exit(errors === 0 ? 0 : 1);
