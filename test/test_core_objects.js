/**
 * @file test_core_objects.js
 * @description The VS Code-free core (src/core/) under plain Node with the Node io
 * (src/core/fsio.js `createNodeIo`): the path the MCP server will use.
 *
 * Pinned: fsio's read → modify → compare → atomic write keeps a BOM + CRLF file byte-identical outside
 * the edit and refuses a file that changed in between; project location (nearest `.plcproj`, the
 * relative path TwinCAT writes) and path confinement (`..`, absolute paths, a symlink out of the root);
 * object/folder create, delete (permanent with this io) and move with the `.plcproj` in step, in folders
 * whose names contain spaces; members and virtual folders; and the transaction: a failing `.plcproj`
 * write rolls back the created file, a failing delete restores the `.plcproj`, a failing move moves
 * back, a file changed after our write is reported rather than clobbered, and a missing `.plcproj` is a
 * warning, not a failure.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const fsio = require('../src/core/fsio');
const project = require('../src/core/project');
const objects = require('../src/core/objects');
const { createStructureEdit } = require('../src/core/structureEdit');
const { parseTwinCatXml, replaceComponentCdata } = require('../src/xmlParser');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}
async function rejects(fn, code, msg) {
    try { await fn(); } catch (err) { assert(err.code === code, `${msg} (${err.code}: ${err.message})`); return err; }
    assert(false, `${msg}: did not throw`);
    return null;
}

const BOM = '\uFEFF';
const CRLF = '\r\n';
const TMP = fs.mkdtempSync(path.join(process.env.TC_TEST_TMPDIR || os.tmpdir(), 'tc_core_objects_'));
const ROOT = path.join(TMP, 'Repo Root');
const PROJ_DIR = path.join(ROOT, 'Solution Dir', 'My PLC');
const PLCPROJ = path.join(PROJ_DIR, 'My PLC.plcproj');
const POUS = path.join(PROJ_DIR, 'My POUs');
const MOTOR = path.join(POUS, 'FB_Motor.TcPOU');

const PLCPROJ_TEXT = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Project DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
    '  <ItemGroup>',
    '    <Compile Include="My POUs\\FB_Motor.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '  </ItemGroup>',
    '  <ItemGroup>',
    '    <Folder Include="My POUs" />',
    '  </ItemGroup>',
    '</Project>',
    ''
].join(CRLF);
const MOTOR_TEXT = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4024.12">',
    '  <POU Name="FB_Motor" Id="{11111111-1111-1111-1111-111111111111}" SpecialFunc="None">',
    '    <Declaration><![CDATA[FUNCTION_BLOCK FB_Motor',
    'VAR',
    '\tn : INT;',
    'END_VAR',
    ']]></Declaration>',
    '    <Implementation>',
    '      <ST><![CDATA[n := n + 1;]]></ST>',
    '    </Implementation>',
    '    <Property Name="P_Value" Id="{44444444-4444-4444-4444-444444444444}">',
    '      <Declaration><![CDATA[PROPERTY P_Value : INT',
    ']]></Declaration>',
    '      <Get Name="Get" Id="{55555555-5555-5555-5555-555555555555}">',
    '        <Declaration><![CDATA[VAR',
    'END_VAR',
    ']]></Declaration>',
    '        <Implementation>',
    '          <ST><![CDATA[P_Value := n;]]></ST>',
    '        </Implementation>',
    '      </Get>',
    '    </Property>',
    '  </POU>',
    '</TcPlcObject>'
].join(CRLF);

function fresh() {
    fs.rmSync(ROOT, { recursive: true, force: true });
    fs.mkdirSync(POUS, { recursive: true });
    fs.writeFileSync(PLCPROJ, BOM + PLCPROJ_TEXT);
    fs.writeFileSync(MOTOR, BOM + MOTOR_TEXT);
}
const read = (p) => fs.readFileSync(p, 'utf8');
const includes = (tag) => Array.from(read(PLCPROJ).matchAll(new RegExp(`<${tag}\\s+Include="([^"]*)"`, 'g')), m => m[1]);

/** The Node io with injectable faults. */
function faultyIo(faults) {
    const io = fsio.createNodeIo();
    return Object.assign({}, io, {
        writeText: async (file, text) => {
            if (faults.writeText && faults.writeText(file)) throw new Error(`EACCES: injected write failure on ${path.basename(file)}`);
            return io.writeText(file, text);
        },
        remove: async (file, opts) => {
            if (faults.remove) throw new Error('EBUSY: injected remove failure');
            return io.remove(file, opts);
        },
        createFile: async (file, text) => {
            await io.createFile(file, text);
            if (faults.afterCreate) faults.afterCreate(file);
        }
    });
}

(async () => {
    const io = fsio.createNodeIo();

    // ── fsio ────────────────────────────────────────────────────────────────────────────────────
    fresh();
    {
        const parsed = parseTwinCatXml(MOTOR_TEXT);
        const root = parsed.components.find(c => c.id === 'root');
        const r = fsio.editTextFile(MOTOR, (text) => replaceComponentCdata(text, root.xmlContext, 'implementation', 'n := n + 2;'));
        const expected = BOM + MOTOR_TEXT.replace('n := n + 1;', 'n := n + 2;');
        assert(r.changed && read(MOTOR) === expected, 'editTextFile: BOM + CRLF file identical outside the edited CDATA');
        assert(fs.readdirSync(POUS).every(n => !n.endsWith('.tmp')), 'editTextFile: no temporary file left behind');
        assert(!fsio.editTextFile(MOTOR, (t) => t).changed, 'editTextFile: an unchanged result writes nothing');
        await rejects(async () => fsio.editTextFile(MOTOR, (t) => { fs.writeFileSync(MOTOR, BOM + 'changed underneath'); return t + ' '; }),
            'changed-on-disk', 'editTextFile: a file changed between read and write is refused');
        assert(read(MOTOR) === BOM + 'changed underneath', 'editTextFile: the other change is kept');
    }
    fresh();
    {
        const noBom = path.join(POUS, 'plain.txt');
        fs.writeFileSync(noBom, 'a\r\nb');
        await io.writeText(noBom, 'a\r\nc');
        assert(read(noBom) === 'a\r\nc', 'node io writeText: no BOM added to a file without one');
        await io.writeText(MOTOR, 'x');
        assert(read(MOTOR) === BOM + 'x', 'node io writeText: the BOM a file has is kept');
        assert(await io.readText(MOTOR) === 'x', 'node io readText: BOM stripped, as the document layer does');
    }

    // ── project ─────────────────────────────────────────────────────────────────────────────────
    fresh();
    fs.mkdirSync(path.join(POUS, 'Deep Sub', 'Deeper'), { recursive: true });
    assert(await project.findOwningPlcProj(path.join(POUS, 'Deep Sub', 'Deeper'), io) === PLCPROJ, 'findOwningPlcProj: found from a nested folder with spaces');
    assert(await project.findOwningPlcProj(path.join(POUS, 'gone'), io) === PLCPROJ, 'findOwningPlcProj: a missing folder is walked past');
    assert(await project.findOwningPlcProj(ROOT, io) === null, 'findOwningPlcProj: none above the solution folder');
    assert(project.plcProjRelative(PLCPROJ, path.join(POUS, 'Deep Sub', 'FB.TcPOU')) === 'My POUs\\Deep Sub\\FB.TcPOU', 'plcProjRelative: backslashes');
    assert(project.listPlcProjects(ROOT).length === 1 && project.listPlcProjects(ROOT)[0] === PLCPROJ, 'listPlcProjects: the solution in a subfolder is found');
    assert(project.confineToRoot(ROOT, 'Solution Dir/My PLC') === PROJ_DIR, 'confineToRoot: a relative path inside');
    assert(project.confineToRoot(ROOT, path.join(ROOT, 'new', 'file.TcPOU')) === path.join(ROOT, 'new', 'file.TcPOU'), 'confineToRoot: a not-yet-existing path inside');
    await rejects(async () => project.confineToRoot(ROOT, '../outside'), 'outside-root', 'confineToRoot: ".." out of the root refused');
    await rejects(async () => project.confineToRoot(ROOT, TMP), 'outside-root', 'confineToRoot: an absolute path outside refused');
    await rejects(async () => project.confineToRoot(ROOT, ROOT + '-sibling'), 'outside-root', 'confineToRoot: a sibling sharing the prefix refused');
    // A junction needs no elevation on Windows; realpathSync resolves it as it does a symlink.
    fs.symlinkSync(TMP, path.join(ROOT, 'link-out'), process.platform === 'win32' ? 'junction' : 'dir');
    await rejects(async () => project.confineToRoot(ROOT, 'link-out/x'), 'outside-root', 'confineToRoot: a symlink leading out refused');

    // ── objects: create / delete / move ─────────────────────────────────────────────────────────
    fresh();
    {
        const r = await objects.createObject(io, { dir: POUS, kind: 'FB', name: 'FB_New' });
        assert(fs.existsSync(path.join(POUS, 'FB_New.TcPOU')) && r.plcproj === PLCPROJ && r.warnings.length === 0, 'createObject: file written, project found');
        assert(includes('Compile').includes('My POUs\\FB_New.TcPOU'), 'createObject: <Compile> registered');
        assert(read(PLCPROJ).startsWith(BOM), 'createObject: the .plcproj keeps its BOM');
        assert(parseTwinCatXml(read(path.join(POUS, 'FB_New.TcPOU'))).rootName === 'FB_New', 'createObject: the new file parses');
        await rejects(() => objects.createObject(io, { dir: POUS, kind: 'FB', name: 'FB_New' }), 'exists', 'createObject: an existing file refused');
        await rejects(() => objects.createObject(io, { dir: POUS, kind: 'FB', name: '1bad' }), 'bad-name', 'createObject: an invalid identifier refused');
    }
    {
        const r = await objects.createFolder(io, { parentDir: POUS, name: 'Axis Group' });
        assert(fs.statSync(r.dir).isDirectory() && includes('Folder').includes('My POUs\\Axis Group'), 'createFolder: made and registered (space in the name)');
        await objects.createObject(io, { dir: r.dir, kind: 'GVL', name: 'GVL_Axis' });
        await objects.movePath(io, { source: r.dir, targetDir: PROJ_DIR, isDirectory: true });
        assert(fs.existsSync(path.join(PROJ_DIR, 'Axis Group', 'GVL_Axis.TcGVL')), 'movePath directory: moved on disk');
        assert(includes('Folder').includes('Axis Group') && !includes('Folder').includes('My POUs\\Axis Group'), 'movePath directory: <Folder> re-registered');
        assert(includes('Compile').includes('Axis Group\\GVL_Axis.TcGVL') && !includes('Compile').some(c => c.startsWith('My POUs\\Axis Group')), 'movePath directory: nested <Compile> re-registered');
        await objects.deletePath(io, { target: path.join(PROJ_DIR, 'Axis Group'), isFolder: true });
        assert(!fs.existsSync(path.join(PROJ_DIR, 'Axis Group')) && !/Axis Group/.test(read(PLCPROJ)), 'deletePath folder: removed with all its entries');
    }
    {
        await objects.deletePath(io, { target: path.join(POUS, 'FB_New.TcPOU'), isFolder: false });
        assert(!fs.existsSync(path.join(POUS, 'FB_New.TcPOU')) && !includes('Compile').includes('My POUs\\FB_New.TcPOU'), 'deletePath file: removed and unregistered');
        assert(includes('Compile').join() === 'My POUs\\FB_Motor.TcPOU' && includes('Folder').join() === 'My POUs',
            'create, move, delete: the .plcproj is back to its original entries (not bytes: user ruling 2026-12-01)');
    }
    {
        fs.mkdirSync(path.join(ROOT, 'Loose'));
        const r = await objects.createObject(io, { dir: path.join(ROOT, 'Loose'), kind: 'PRG', name: 'PRG_Loose' });
        assert(r.plcproj === null && r.warnings.length === 1 && /No \.plcproj/.test(r.warnings[0]), 'no .plcproj: created with a warning');
    }

    // ── objects: members ────────────────────────────────────────────────────────────────────────
    fresh();
    {
        await objects.createMember(io, { file: MOTOR, type: 'Method', name: 'M_Run', newFolder: { parentPath: '', name: 'Internal' } });
        let parsed = parseTwinCatXml(read(MOTOR).slice(1));
        const m = parsed.components.find(c => c.type === 'Method');
        assert(m && m.folderPath === 'Internal\\' && read(MOTOR).startsWith(BOM), 'createMember: method in a new virtual folder, BOM kept');
        await objects.addAccessor(io, { file: MOTOR, componentId: 'prop_P_Value', accessorType: 'Set' });
        parsed = parseTwinCatXml(read(MOTOR).slice(1));
        assert(parsed.components.some(c => c.id === 'prop_P_Value_set'), 'addAccessor: Set added');
        await objects.deleteVirtualFolder(io, { file: MOTOR, folderPath: 'Internal\\' });
        parsed = parseTwinCatXml(read(MOTOR).slice(1));
        assert(!parsed.components.some(c => c.type === 'Method') && !/Internal/.test(read(MOTOR)), 'deleteVirtualFolder: members and tag removed');
        await objects.deleteMember(io, { file: MOTOR, componentId: 'prop_P_Value_set' });
        await objects.deleteMember(io, { file: MOTOR, componentId: 'prop_P_Value_get' });
        assert(!/<Get|<Set/.test(read(MOTOR)), 'deleteMember: accessors removed');
        assert(objects.propertyRefusal(objects.objectTemplate('FUN', 'F_X')) && !objects.propertyRefusal(MOTOR_TEXT), 'propertyRefusal: FUNCTION refused, FUNCTION_BLOCK not');
        await rejects(() => objects.createMember(io, { file: MOTOR, type: 'Method', name: 'bad name' }), 'bad-name', 'createMember: invalid identifier refused');
        // R16 phase 3: the accessors kept, keywords, the object's own name, XML-forbidden characters.
        const xml = read(MOTOR).slice(1);
        const ids = (x) => parseTwinCatXml(x).components.map(c => c.id).filter(id => /^prop_Q/.test(id)).sort().join(',');
        assert(ids(objects.insertMemberXml(xml, MOTOR, { type: 'Property', name: 'Q', accessors: ['Get'] })) === 'prop_Q,prop_Q_get', 'insertMemberXml: a get-only property has no Set');
        assert(ids(objects.insertMemberXml(xml, MOTOR, { type: 'Property', name: 'Q', accessors: ['Set'] })) === 'prop_Q,prop_Q_set', 'insertMemberXml: a set-only property has no Get');
        assert(ids(objects.insertMemberXml(xml, MOTOR, { type: 'Property', name: 'Q' })) === 'prop_Q,prop_Q_get,prop_Q_set', 'insertMemberXml: both accessors by default');
        await rejects(async () => objects.insertMemberXml(xml, MOTOR, { type: 'Property', name: 'Q', accessors: [] }), 'bad-argument', 'insertMemberXml: a property with no accessor refused');
        await rejects(async () => objects.insertMemberXml(xml, MOTOR, { type: 'Method', name: 'fb_motor' }), 'bad-name', 'insertMemberXml: a member named like its own object refused');
        await rejects(async () => objects.insertMemberXml(xml, MOTOR, { type: 'Method', name: 'END_IF' }), 'bad-name', 'insertMemberXml: a keyword refused');
        assert(/keyword/.test(objects.identifierProblem('Int', true) || '') && objects.identifierProblem('FB_Int', true) === null, 'identifierProblem: elementary type names refused, other names not');
        for (const ok of ['GVL', 'Get', 'Set', 'Action', 'Method', 'Bit', 'Any', 'Property', 'Execute']) {
            assert(objects.identifierProblem(ok, true) === null, `identifierProblem: "${ok}" is accepted (TwinCAT allows it; GVL is its default list name)`);
        }
        for (const bad of ['END_IF', 'INT', 'TIME', 'ANY_NUM', 'VAR_GLOBAL', 'wstring']) {
            assert(/keyword/.test(objects.identifierProblem(bad, true) || ''), `identifierProblem: "${bad}" is refused (reserved word or type)`);
        }
        assert(!!objects.virtualFolderNameProblem('a\u0001b') && !!objects.folderNameProblem('a\uFFFEb') && objects.xmlCharProblem('a\uD83D\uDE00b') === null
            && !!objects.xmlCharProblem('a\uD83Db'), 'XML-forbidden characters refused in folder names; a surrogate pair is fine, a lone one is not');
    }

    // ── objects: duplicates refused, names checked like create ───────────────────────────────────
    fresh();
    {
        const before = read(MOTOR);
        let err = await rejects(() => objects.createMember(io, { file: MOTOR, type: 'Method', name: 'p_value' }), 'exists',
            'createMember: a method named like an existing property (any case) refused');
        assert(!!err && /already has a property named "P_Value"/.test(err.message) && read(MOTOR) === before, 'createMember: the error names the member; the file is unchanged');
        await objects.createMember(io, { file: MOTOR, type: 'Action', name: 'A_Go' });
        await rejects(() => objects.createMember(io, { file: MOTOR, type: 'Method', name: 'A_GO' }), 'exists', 'createMember: a method named like an action refused (no overloads in ST)');
        await rejects(() => objects.createMember(io, { file: MOTOR, type: 'Action', name: 'A_Go' }), 'exists', 'createMember: a second action of the same name refused');
        assert(objects.existingMember(read(MOTOR).slice(1), 'FB_Motor') === null, 'existingMember: the object\'s own name is not a member');
        await objects.createVirtualFolder(io, { file: MOTOR, name: 'Internal' });
        const withFolder = read(MOTOR);
        await rejects(() => objects.createVirtualFolder(io, { file: MOTOR, name: 'internal' }), 'exists', 'createVirtualFolder: an existing folder (any case) refused');
        await rejects(() => objects.createMember(io, { file: MOTOR, type: 'Method', name: 'M_New', newFolder: { parentPath: '', name: 'Internal' } }), 'exists',
            'createMember: a new folder that already exists refused');
        assert(read(MOTOR) === withFolder, 'refused duplicates change nothing');
        await objects.createVirtualFolder(io, { file: MOTOR, parentPath: 'Internal\\', name: 'Internal' });
        assert(/Internal/.test(read(MOTOR)) && read(MOTOR) !== withFolder, 'createVirtualFolder: the same name under another parent is allowed');
        await rejects(() => objects.createVirtualFolder(io, { file: MOTOR, name: 'A/B' }), 'bad-name', 'createVirtualFolder: a slash refused');
        assert(objects.virtualFolderNameProblem('') === 'Folder name cannot be empty' && objects.virtualFolderNameProblem('ok') === null,
            'virtualFolderNameProblem: the create prompt\'s rule');
        await rejects(() => objects.addObjectFile(io, { file: path.join(POUS, 'CON.TcPOU'), text: '<x/>' }), 'bad-name', 'addObjectFile (paste): a device name refused');
        await rejects(() => objects.addObjectFile(io, { file: path.join(POUS, '1st.TcPOU'), text: '<x/>' }), 'bad-name', 'addObjectFile (paste): an invalid identifier refused');
        assert(!fs.existsSync(path.join(POUS, 'CON.TcPOU')) && !fs.existsSync(path.join(POUS, '1st.TcPOU')), 'addObjectFile: nothing written for a refused name');
        assert(objects.mustChange('a', 'b', MOTOR, 'x') === 'a', 'mustChange: a changed text passes');
        try { objects.mustChange('a', 'a', MOTOR, 'nothing pasted'); assert(false, 'mustChange: unchanged must throw'); } catch (e) {
            assert(e.code === 'no-anchor' && /nothing pasted/.test(e.message), 'mustChange: an unchanged text is a no-anchor error (the paste guard)');
        }
    }

    // ── transaction: rollback ───────────────────────────────────────────────────────────────────
    fresh();
    {
        const bad = faultyIo({ writeText: (f) => f === PLCPROJ });
        const err = await rejects(() => objects.createObject(bad, { dir: POUS, kind: 'FB', name: 'FB_Rollback' }), 'text-failed', 'failing .plcproj write: the create fails');
        assert(err && err.message.includes('My PLC.plcproj') && /EACCES/.test(err.message) && /Nothing was changed/.test(err.message), 'failing .plcproj write: the message names the .plcproj, the cause and the outcome');
        assert(!fs.existsSync(path.join(POUS, 'FB_Rollback.TcPOU')), 'failing .plcproj write: the created file is rolled back');
        assert(read(PLCPROJ) === BOM + PLCPROJ_TEXT, 'failing .plcproj write: .plcproj untouched');
    }
    {
        const bad = faultyIo({ writeText: (f) => f === PLCPROJ });
        await rejects(() => objects.createFolder(bad, { parentDir: POUS, name: 'Doomed' }), 'text-failed', 'failing .plcproj write: folder create fails');
        assert(!fs.existsSync(path.join(POUS, 'Doomed')), 'failing .plcproj write: the created folder is rolled back');
    }
    {
        const bad = faultyIo({ remove: true });
        await rejects(() => objects.deletePath(bad, { target: MOTOR, isFolder: false }), 'remove-failed', 'failing remove: the delete fails');
        assert(fs.existsSync(MOTOR) && read(PLCPROJ) === BOM + PLCPROJ_TEXT, 'failing remove: the .plcproj is restored, the file kept');
    }
    {
        const bad = faultyIo({ writeText: (f) => f === PLCPROJ });
        await rejects(() => objects.movePath(bad, { source: MOTOR, targetDir: PROJ_DIR, isDirectory: false }), 'text-failed', 'failing .plcproj write: the move fails');
        assert(fs.existsSync(MOTOR) && !fs.existsSync(path.join(PROJ_DIR, 'FB_Motor.TcPOU')), 'failing .plcproj write: the file is moved back');
        fs.writeFileSync(path.join(PROJ_DIR, 'FB_Motor.TcPOU'), 'occupied');
        await rejects(() => objects.movePath(io, { source: MOTOR, targetDir: PROJ_DIR, isDirectory: false }), 'exists', 'movePath: an occupied destination refused');
        assert(fs.existsSync(MOTOR), 'movePath refused: source kept');
    }
    fresh();
    {
        // Our write lands, a later step fails, but someone changed our file in between: reported, not clobbered.
        const other = path.join(POUS, 'other.txt');
        fs.writeFileSync(other, 'one');
        const bad = faultyIo({ remove: true });
        const edit = createStructureEdit(bad);
        await edit.stageText(other, () => 'two');
        await edit.stageText(other, (t) => t + '!');
        edit.stageRemove(MOTOR, false);
        const origWrite = bad.writeText;
        bad.writeText = async (f, t) => { await origWrite(f, t); if (t === 'two!') fs.writeFileSync(f, 'three'); };
        const r = await edit.apply();
        assert(!r.ok && r.rollbackFailures.length === 1 && r.rollbackFailures[0].reason === 'changed-after-write' && read(other) === 'three',
            'rollback: a file changed after our write is reported and left alone; restaged text composed');
        let threw = false;
        try { await edit.apply(); } catch (_) { threw = true; }
        assert(threw, 'a structure edit applies once');
    }
    fresh();
    {
        const edit = createStructureEdit(io);
        await edit.stageText(PLCPROJ, (t) => t + '<!-- x -->');
        fs.writeFileSync(PLCPROJ, BOM + PLCPROJ_TEXT + 'changed');
        const r = await edit.apply();
        assert(!r.ok && r.reason === 'changed-on-disk' && read(PLCPROJ).endsWith('changed'), 'apply: a file changed since staging is refused, not clobbered');
    }

    // ── Review findings (PR #55) ────────────────────────────────────────────────────────────────
    // 1: a directory holding its own .plcproj is moved as a folder of the outer project; its files
    // stay in the nested project only. 9: deleting it removes the outer project's <Folder> entry.
    fresh();
    {
        const vendor = path.join(POUS, 'Vendor Lib');
        fs.mkdirSync(path.join(vendor, 'Sub'), { recursive: true });
        const nestedText = '<?xml version="1.0" encoding="utf-8"?>\r\n<Project>\r\n  <ItemGroup>\r\n    <Compile Include="FB_V.TcPOU">\r\n      <SubType>Code</SubType>\r\n    </Compile>\r\n  </ItemGroup>\r\n</Project>\r\n';
        fs.writeFileSync(path.join(vendor, 'Vendor.plcproj'), nestedText);
        fs.writeFileSync(path.join(vendor, 'FB_V.TcPOU'), objects.objectTemplate('FB', 'FB_V'));
        fs.writeFileSync(path.join(vendor, 'Sub', 'FB_W.TcPOU'), objects.objectTemplate('FB', 'FB_W'));
        fs.writeFileSync(PLCPROJ, BOM + PLCPROJ_TEXT.replace('    <Folder Include="My POUs" />', '    <Folder Include="My POUs" />\r\n    <Folder Include="My POUs\\Vendor Lib" />'));
        await objects.movePath(io, { source: vendor, targetDir: PROJ_DIR, isDirectory: true });
        const moved = path.join(PROJ_DIR, 'Vendor Lib');
        assert(includes('Folder').includes('Vendor Lib') && !includes('Folder').includes('My POUs\\Vendor Lib'), 'move nested project: the outer <Folder> follows the move');
        assert(!includes('Compile').some(c => /FB_V|FB_W/.test(c)) && !includes('Folder').some(f => /Vendor Lib\\Sub/.test(f)),
            "move nested project: none of the nested project's files or folders land in the outer project");
        assert(read(path.join(moved, 'Vendor.plcproj')) === nestedText, 'move nested project: the nested .plcproj is untouched');
        await objects.deletePath(io, { target: moved, isFolder: true });
        assert(!fs.existsSync(moved) && !includes('Folder').some(f => /Vendor/.test(f)), 'delete nested project folder: the outer <Folder> entry is removed');
    }

    // 2: folder and object names Windows refuses.
    fresh();
    for (const bad of ['', '.', '..', 'Name.', 'Name ', 'a|b', 'a:b', 'tab\there', 'CON', 'lpt1.txt']) {
        await rejects(() => objects.createFolder(io, { parentDir: POUS, name: bad }), 'bad-name', `createFolder ${JSON.stringify(bad)}: refused`);
    }
    assert(read(PLCPROJ) === BOM + PLCPROJ_TEXT && fs.readdirSync(POUS).join() === 'FB_Motor.TcPOU', 'refused folder names: nothing created or registered');
    await rejects(() => objects.createObject(io, { dir: POUS, kind: 'FB', name: 'CON' }), 'bad-name', 'createObject "CON": a device name refused');

    // 3: a dangling symlink out of the root, and a NUL character.
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(path.join(TMP, 'not-there', 'x'), path.join(ROOT, 'dangling'), linkType);
    await rejects(async () => project.confineToRoot(ROOT, 'dangling'), 'outside-root', 'confineToRoot: a dangling symlink pointing out refused');
    await rejects(async () => project.confineToRoot(ROOT, 'dangling/deeper/file'), 'outside-root', 'confineToRoot: a path through a dangling symlink refused');
    await rejects(async () => project.confineToRoot(ROOT, 'a\u0000b'), 'bad-path', 'confineToRoot: a NUL character refused');
    fs.symlinkSync('inside-target', path.join(ROOT, 'dangling-in'), linkType);
    assert(project.confineToRoot(ROOT, 'dangling-in') === path.join(ROOT, 'dangling-in'), 'confineToRoot: a dangling symlink pointing inside accepted');

    // 9b: a member edit that finds no place to edit is an error, not a silent success.
    fresh();
    {
        await rejects(() => objects.addAccessor(io, { file: MOTOR, componentId: 'prop_P_Value', accessorType: 'Get' }), 'no-anchor', 'addAccessor: an existing accessor is an error');
        await rejects(() => objects.addAccessor(io, { file: MOTOR, componentId: 'prop_Nope', accessorType: 'Set' }), 'not-found', 'addAccessor: an unknown property is an error');
        await rejects(() => objects.deleteMember(io, { file: MOTOR, componentId: 'method_Nope' }), 'not-found', 'deleteMember: an unknown member is an error');
        await rejects(() => objects.deleteVirtualFolder(io, { file: MOTOR, folderPath: 'Nope\\' }), 'no-anchor', 'deleteVirtualFolder: an unknown folder is an error');
        const broken = path.join(POUS, 'Broken.TcPOU');
        fs.writeFileSync(broken, MOTOR_TEXT.replace('  </POU>\r\n', ''));
        await rejects(() => objects.createMember(io, { file: broken, type: 'Method', name: 'M_X' }), 'no-anchor', 'createMember: no </POU> to insert before is an error');
        assert(read(MOTOR) === BOM + MOTOR_TEXT, '9b: the refused edits wrote nothing');
        await objects.setMemberFolder(io, { file: MOTOR, componentType: 'Property', componentName: 'P_Value', folderPath: '' });
        assert(read(MOTOR) === BOM + MOTOR_TEXT, 'setMemberFolder: a member already there is a no-op, not an error');
    }

    fs.rmSync(TMP, { recursive: true, force: true });
    console.log(errors === 0 ? '\nAll core checks passed.' : `\n${errors} core check(s) FAILED.`);
    process.exit(errors === 0 ? 0 : 1);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
