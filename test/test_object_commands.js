/**
 * @file test_object_commands.js
 * @description Characterization of the PLC Objects structure edits as the user drives them: the
 * commands in src/commands/objectCommands.js, the `.plcproj` sync in src/plcProjHelper.js and the
 * drag & drop controller in src/treeDragAndDrop.js, run under a `vscode` stub backed by the real
 * filesystem (test/_fsVscodeStub.js) on a synthetic project whose folder names contain spaces and
 * whose files carry a UTF-8 BOM and CRLF line endings.
 *
 * Pinned, for every command: the files it creates, changes or removes, and the exact `.plcproj` text
 * it leaves. XML member edits are pinned against the xmlParser transform they must apply (UUIDs
 * normalized), so the harness proves the command applies exactly that edit and nothing else.
 *
 * Not provable here (check by hand in a real VS Code): the OS trash, an open editor following a moved
 * file, the tree redraw (see test/_fsVscodeStub.js).
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { createFsVscodeStub, BOM } = require('./_fsVscodeStub');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}
/** Asserts two texts are equal and, when not, prints where they first differ. */
function assertText(actual, expected, msg) {
    if (actual === expected) { console.log(`[PASS] ${msg}`); return; }
    let i = 0;
    while (i < actual.length && i < expected.length && actual[i] === expected[i]) i++;
    console.error(`[FAIL] ${msg}\n  first difference at ${i}:\n  actual:   ${JSON.stringify(actual.slice(Math.max(0, i - 40), i + 60))}\n  expected: ${JSON.stringify(expected.slice(Math.max(0, i - 40), i + 60))}`);
    errors++;
}

const TMP = fs.mkdtempSync(path.join(process.env.TC_TEST_TMPDIR || os.tmpdir(), 'tc_object_commands_'));
const WS = path.join(TMP, 'Work Space');

const stub = createFsVscodeStub({ workspaceRoot: WS });
const realLoad = Module._load;
Module._load = function (request) {
    if (request === 'vscode') return stub.vscode;
    return realLoad.apply(this, arguments);
};
const { registerObjectCommands } = require('../src/commands/objectCommands');
const { applyXmlEdit } = require('../src/commands/objectCommands');
const { TwinCatDragAndDropController } = require('../src/treeDragAndDrop');
const xml = require('../src/xmlParser');

let refreshes = 0;
const treeProvider = { refresh: () => { refreshes++; } };
registerObjectCommands({ subscriptions: [] }, { treeProvider });
const dnd = new TwinCatDragAndDropController({ treeProvider, applyXmlEdit });
const run = (id, node) => stub.handlers.get(id)(node);

// ── Fixture ─────────────────────────────────────────────────────────────────────────────────────
const CRLF = '\r\n';
const PLCPROJ = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Project DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
    '  <PropertyGroup>',
    '    <Name>Test PLC</Name>',
    '  </PropertyGroup>',
    '  <ItemGroup>',
    '    <Compile Include="My POUs\\FB_Motor.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '    <Compile Include="My POUs\\Sub Dir\\FB_Inner.TcPOU">',
    '      <SubType>Code</SubType>',
    '    </Compile>',
    '    <Compile Include="GVLs\\GVL_Main.TcGVL">',
    '      <SubType>Code</SubType>',
    '      <LinkAlways>true</LinkAlways>',
    '    </Compile>',
    '  </ItemGroup>',
    '  <ItemGroup>',
    '    <Folder Include="GVLs" />',
    '    <Folder Include="My POUs" />',
    '    <Folder Include="My POUs\\Sub Dir" />',
    '  </ItemGroup>',
    '</Project>',
    ''
].join(CRLF);

const FB_MOTOR = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4024.12">',
    '  <POU Name="FB_Motor" Id="{11111111-1111-1111-1111-111111111111}" SpecialFunc="None">',
    '    <Declaration><![CDATA[FUNCTION_BLOCK FB_Motor',
    'VAR',
    '\tnSpeed : INT;',
    'END_VAR',
    ']]></Declaration>',
    '    <Implementation>',
    '      <ST><![CDATA[nSpeed := nSpeed + 1;]]></ST>',
    '    </Implementation>',
    '    <Folder Name="Internal" Id="{22222222-2222-2222-2222-222222222222}" />',
    '    <Method Name="M_Run" Id="{33333333-3333-3333-3333-333333333333}" FolderPath="Internal\\">',
    '      <Declaration><![CDATA[METHOD M_Run : BOOL',
    ']]></Declaration>',
    '      <Implementation>',
    '        <ST><![CDATA[M_Run := TRUE;]]></ST>',
    '      </Implementation>',
    '    </Method>',
    '    <Property Name="P_Speed" Id="{44444444-4444-4444-4444-444444444444}">',
    '      <Declaration><![CDATA[PROPERTY P_Speed : INT',
    ']]></Declaration>',
    '      <Get Name="Get" Id="{55555555-5555-5555-5555-555555555555}">',
    '        <Declaration><![CDATA[VAR',
    'END_VAR',
    ']]></Declaration>',
    '        <Implementation>',
    '          <ST><![CDATA[P_Speed := nSpeed;]]></ST>',
    '        </Implementation>',
    '      </Get>',
    '    </Property>',
    '    <Action Name="A_Reset" Id="{66666666-6666-6666-6666-666666666666}">',
    '      <Implementation>',
    '        <ST><![CDATA[nSpeed := 0;]]></ST>',
    '      </Implementation>',
    '    </Action>',
    '  </POU>',
    '</TcPlcObject>'
].join(CRLF);

const simplePou = (name) => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4024.12">',
    `  <POU Name="${name}" Id="{77777777-7777-7777-7777-777777777777}" SpecialFunc="None">`,
    `    <Declaration><![CDATA[FUNCTION_BLOCK ${name}`,
    ']]></Declaration>',
    '    <Implementation>',
    '      <ST><![CDATA[]]></ST>',
    '    </Implementation>',
    '  </POU>',
    '</TcPlcObject>'
].join(CRLF);
const GVL = `<?xml version="1.0" encoding="utf-8"?>${CRLF}<TcPlcObject Version="1.1.0.1"><GVL Name="GVL_Main" Id="{88888888-8888-8888-8888-888888888888}"><Declaration><![CDATA[VAR_GLOBAL${CRLF}END_VAR${CRLF}]]></Declaration></GVL></TcPlcObject>`;

const PROJ_DIR = path.join(WS, 'Test PLC');
const PLCPROJ_PATH = path.join(PROJ_DIR, 'Test PLC.plcproj');
const MOTOR = path.join(PROJ_DIR, 'My POUs', 'FB_Motor.TcPOU');
const INNER = path.join(PROJ_DIR, 'My POUs', 'Sub Dir', 'FB_Inner.TcPOU');
const GVL_PATH = path.join(PROJ_DIR, 'GVLs', 'GVL_Main.TcGVL');

/** Writes the fixture afresh (every case starts from the same project). */
function fresh() {
    fs.rmSync(WS, { recursive: true, force: true });
    for (const [p, text] of [[PLCPROJ_PATH, PLCPROJ], [MOTOR, FB_MOTOR], [INNER, simplePou('FB_Inner')], [GVL_PATH, GVL]]) {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, BOM + text, 'utf8');
    }
    stub.reset();
    stub.answers.input.length = 0;
    stub.answers.warning.length = 0;
    stub.answers.quickPick.length = 0;
    stub.calls.errors.length = 0;
    stub.calls.deletes.length = 0;
    stub.calls.warnings.length = 0;
    stub.faults.failSave.clear();
}
const read = (p) => fs.readFileSync(p, 'utf8');
const plcproj = () => read(PLCPROJ_PATH);
const UUID_RE = /\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}/g;
const normUuids = (t) => t.replace(UUID_RE, '{UUID}');
const node = (p, contextValue, extra) => Object.assign({ resourceUri: stub.uri(p), contextValue }, extra || {});
const BASE_COMPILE = ['My POUs\\FB_Motor.TcPOU', 'My POUs\\Sub Dir\\FB_Inner.TcPOU', 'GVLs\\GVL_Main.TcGVL'];
const BASE_FOLDER = ['GVLs', 'My POUs', 'My POUs\\Sub Dir'];
/**
 * Asserts the `.plcproj` is well-formed XML, keeps its BOM and holds exactly the expected
 * `<Compile>` / `<Folder>` entries (user ruling 2026-12-01: the `.plcproj` must stay valid and
 * correct, not byte-identical). The GVL's `<LinkAlways>` child must survive while its entry is kept.
 */
function assertProject(expected, msg) {
    const text = plcproj();
    const problem = wellFormedProblem(text.replace(/^\uFEFF/, ''));
    const got = entries(text);
    const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
    const keepsLinkAlways = !got.compile.includes('GVLs\\GVL_Main.TcGVL')
        || /<Compile Include="GVLs\\GVL_Main\.TcGVL">\s*<SubType>Code<\/SubType>\s*<LinkAlways>true<\/LinkAlways>\s*<\/Compile>/.test(text);
    const ok = text.startsWith(BOM) && !problem && same(got.compile, expected.compile) && same(got.folder, expected.folder) && keepsLinkAlways;
    if (!ok) console.error(`  ${problem || ''} compile=${JSON.stringify(got.compile)} folder=${JSON.stringify(got.folder)}`);
    assert(ok, msg);
}
/** Decoded Include values of every `<Compile>` and `<Folder>` entry. */
function entries(text) {
    const dec = (v) => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const all = (tag) => Array.from(text.matchAll(new RegExp(`<${tag}\\s+Include="([^"]*)"`, 'g')), m => dec(m[1]));
    return { compile: all('Compile'), folder: all('Folder') };
}
/** A minimal well-formedness check: balanced tags, quoted attributes, no bare `&` or `<`. Null when fine. */
function wellFormedProblem(text) {
    const body = text.replace(/^<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
    const stack = [];
    const TAG = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+="[^"<]*")*)\s*(\/?)>/g;
    let last = 0;
    let m;
    while ((m = TAG.exec(body))) {
        const between = body.slice(last, m.index);
        if (between.includes('<') || /&(?!(amp|lt|gt|quot|apos);)/.test(between)) return `bad text before <${m[2]}>`;
        if (/&(?!(amp|lt|gt|quot|apos);)/.test(m[3])) return `bare & in <${m[2]}>`;
        last = TAG.lastIndex;
        if (m[1]) { if (stack.pop() !== m[2]) return `unbalanced </${m[2]}>`; }
        else if (!m[4]) stack.push(m[2]);
    }
    if (body.slice(last).trim()) return 'trailing text';
    return stack.length ? `unclosed <${stack[stack.length - 1]}>` : null;
}
const project = (compileAdd = [], compileDel = [], folderAdd = [], folderDel = []) => ({
    compile: BASE_COMPILE.filter(e => !compileDel.includes(e)).concat(compileAdd),
    folder: BASE_FOLDER.filter(e => !folderDel.includes(e)).concat(folderAdd)
});

(async () => {
    // ── Physical folder: create ────────────────────────────────────────────────────────────────
    fresh();
    stub.answers.input.push('New Folder');
    await run('twincat.createPhysicalFolder', node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    assert(fs.statSync(path.join(PROJ_DIR, 'My POUs', 'New Folder')).isDirectory(), 'create folder: directory made (name with a space)');
    assertProject(project([], [], ['My POUs\\New Folder']), 'create folder: <Folder> entry added');

    // ── Object files: create each kind ─────────────────────────────────────────────────────────
    const kinds = [
        ['twincat.createFileFB', 'FB_New', '.TcPOU', 'FUNCTION_BLOCK FB_New'],
        ['twincat.createFileProgram', 'PRG_New', '.TcPOU', 'PROGRAM PRG_New'],
        ['twincat.createFileFunction', 'F_New', '.TcPOU', 'FUNCTION F_New : BOOL'],
        ['twincat.createFileInterface', 'I_New', '.TcIO', 'INTERFACE I_New'],
        ['twincat.createFileGVL', 'GVL_New', '.TcGVL', 'VAR_GLOBAL']
    ];
    for (const [cmd, name, ext, declHead] of kinds) {
        fresh();
        stub.answers.input.push(name);
        await run(cmd, node(path.join(PROJ_DIR, 'My POUs', 'Sub Dir'), 'directory'));
        const created = path.join(PROJ_DIR, 'My POUs', 'Sub Dir', name + ext);
        const text = fs.existsSync(created) ? read(created) : '';
        assert(text.startsWith('<?xml version="1.0" encoding="utf-8"?>\n') && text.includes(declHead) && !text.startsWith(BOM),
            `${cmd}: ${name}${ext} written from its template (no BOM, LF)`);
        assert(xml.parseTwinCatXml(text) && xml.parseTwinCatXml(text).rootName === name, `${cmd}: the new file parses with root ${name}`);
        assertProject(project([`My POUs\\Sub Dir\\${name}${ext}`]), `${cmd}: <Compile> entry added`);
    }

    // An existing file is refused, nothing changes.
    fresh();
    stub.answers.input.push('FB_Inner');
    await run('twincat.createFileFB', node(path.join(PROJ_DIR, 'My POUs', 'Sub Dir'), 'directory'));
    assert(stub.calls.errors.some(m => /already exists/.test(m)), 'create FB over an existing file: refused with a message');
    assertText(plcproj(), BOM + PLCPROJ, 'create FB over an existing file: .plcproj untouched');
    assertText(read(INNER), BOM + simplePou('FB_Inner'), 'create FB over an existing file: file untouched');

    // ── Physical delete: file, then directory ─────────────────────────────────────────────────
    fresh();
    stub.answers.warning.push('Yes');
    await run('twincat.deletePhysicalItem', node(GVL_PATH, 'gvlFile'));
    assert(!fs.existsSync(GVL_PATH), 'delete file: removed');
    assert(stub.calls.deletes.length === 1 && stub.calls.deletes[0].opts.useTrash === true, 'delete file: through the trash');
    assertProject(project([], ['GVLs\\GVL_Main.TcGVL']), 'delete file: its <Compile> entry removed');

    fresh();
    stub.answers.warning.push('Yes');
    await run('twincat.deletePhysicalItem', node(path.join(PROJ_DIR, 'My POUs', 'Sub Dir'), 'directory'));
    assert(!fs.existsSync(path.join(PROJ_DIR, 'My POUs', 'Sub Dir')), 'delete directory: removed');
    assert(stub.calls.deletes[0].opts.recursive === true && stub.calls.deletes[0].opts.useTrash === true, 'delete directory: recursive, through the trash');
    assertProject(project([], ['My POUs\\Sub Dir\\FB_Inner.TcPOU'], [], ['My POUs\\Sub Dir']), 'delete directory: its <Folder> and every nested <Compile> removed');

    fresh();
    stub.answers.warning.push(undefined);
    await run('twincat.deletePhysicalItem', node(GVL_PATH, 'gvlFile'));
    assert(fs.existsSync(GVL_PATH) && plcproj() === BOM + PLCPROJ, 'delete dismissed: nothing changes');

    // ── Members inside a POU ───────────────────────────────────────────────────────────────────
    const motorText = () => read(MOTOR);
    const motorDoc = FB_MOTOR; // what the document layer hands the modifier (BOM dropped)
    const parsed = xml.parseTwinCatXml(motorDoc);
    const idOf = (type, name) => parsed.components.find(c => c.type === type && c.xmlContext.subName === name).id;

    for (const [cmd, type, name] of [['twincat.createMethod', 'Method', 'M_Stop'], ['twincat.createProperty', 'Property', 'P_Mode'], ['twincat.createAction', 'Action', 'A_Init']]) {
        fresh();
        stub.answers.input.push(name);
        stub.answers.quickPick.push((i) => i.folderPath === 'Internal\\');
        await run(cmd, node(MOTOR, 'pouFile'));
        const expected = xml.insertComponentIntoXml(motorDoc, stub.uri(MOTOR), false, name, type, 'Internal\\');
        assertText(normUuids(motorText()), normUuids(BOM + expected), `${cmd}: the xmlParser insert into the chosen virtual folder, BOM kept`);
        assertText(plcproj(), BOM + PLCPROJ, `${cmd}: .plcproj untouched`);
    }

    fresh();
    stub.answers.input.push('M_New', 'Extra');
    stub.answers.quickPick.push((i) => i.isCreateNew, (i) => i.folderPath === '');
    await run('twincat.createMethod', node(MOTOR, 'pouFile'));
    {
        const withFolder = xml.insertFolderIntoXml(motorDoc, '', 'Extra', '{00000000-0000-0000-0000-000000000000}');
        const expected = xml.insertComponentIntoXml(withFolder, stub.uri(MOTOR), false, 'M_New', 'Method', 'Extra\\');
        assertText(normUuids(motorText()), normUuids(BOM + expected), 'create method in a new virtual folder: folder then method');
    }

    fresh();
    stub.answers.input.push('Tools');
    await run('twincat.createVirtualFolder', node(MOTOR, 'pouFile'));
    assertText(normUuids(motorText()), normUuids(BOM + xml.insertFolderIntoXml(motorDoc, '', 'Tools', '{00000000-0000-0000-0000-000000000000}')), 'create virtual folder: the xmlParser insert');

    fresh();
    stub.answers.warning.push('Yes');
    await run('twincat.deleteComponent', node(MOTOR, 'component', { componentId: idOf('Action', 'A_Reset'), label: 'A_Reset' }));
    assertText(motorText(), BOM + xml.deleteComponentFromXml(motorDoc, 'FB_Motor', 'Action', 'A_Reset', null), 'delete action: the xmlParser delete');

    fresh();
    stub.answers.warning.push('Yes');
    await run('twincat.deleteVirtualFolder', node(MOTOR, 'pouVirtualFolder', { folderPath: 'Internal\\', label: 'Internal' }));
    assertText(motorText(), BOM + xml.deleteFolderTagFromXml(xml.deleteComponentFromXml(motorDoc, 'FB_Motor', 'Method', 'M_Run'), 'Internal\\'),
        'delete virtual folder: its members and its tag removed');

    fresh();
    await run('twincat.addSetAccessor', node(MOTOR, 'property', { componentId: idOf('Property', 'P_Speed') }));
    assertText(normUuids(motorText()), normUuids(BOM + xml.insertPropertyAccessorIntoXml(motorDoc, 'P_Speed', 'Set', false)), 'add Set accessor: the xmlParser insert');

    // ── Drag & drop ─────────────────────────────────────────────────────────────────────────────
    const drop = async (items, target) => {
        const store = new Map();
        dnd.handleDrag(items, { set: (k, v) => store.set(k, v) });
        await dnd.handleDrop(target, { get: (k) => store.get(k) });
    };

    fresh();
    await drop([node(GVL_PATH, 'gvlFile')], node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    const movedGvl = path.join(PROJ_DIR, 'My POUs', 'GVL_Main.TcGVL');
    assert(fs.existsSync(movedGvl) && !fs.existsSync(GVL_PATH), 'drag file: moved on disk');
    assertText(read(movedGvl), BOM + GVL, 'drag file: content unchanged');
    assertProject(project(['My POUs\\GVL_Main.TcGVL'], ['GVLs\\GVL_Main.TcGVL']), 'drag file: entry re-registered under the new path');

    fresh();
    await drop([node(path.join(PROJ_DIR, 'My POUs', 'Sub Dir'), 'directory')], node(path.join(PROJ_DIR, 'GVLs'), 'directory'));
    assert(fs.existsSync(path.join(PROJ_DIR, 'GVLs', 'Sub Dir', 'FB_Inner.TcPOU')), 'drag directory: moved on disk');
    assertProject(project(['GVLs\\Sub Dir\\FB_Inner.TcPOU'], ['My POUs\\Sub Dir\\FB_Inner.TcPOU'], ['GVLs\\Sub Dir'], ['My POUs\\Sub Dir']),
        'drag directory: the tree re-registered under the new prefix');

    fresh();
    fs.mkdirSync(path.join(PROJ_DIR, 'My POUs', 'GVLs'));
    await drop([node(GVL_PATH, 'gvlFile')], node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    assert(fs.existsSync(path.join(PROJ_DIR, 'My POUs', 'GVL_Main.TcGVL')), 'drag file next to a same-named directory: moved');

    fresh();
    fs.writeFileSync(path.join(PROJ_DIR, 'My POUs', 'GVL_Main.TcGVL'), 'occupied');
    await drop([node(GVL_PATH, 'gvlFile')], node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    assert(stub.calls.errors.some(m => /already exists/.test(m)) && fs.existsSync(GVL_PATH), 'drag onto an occupied name: refused, source kept');
    assertText(plcproj(), BOM + PLCPROJ, 'drag onto an occupied name: .plcproj untouched');

    fresh();
    await drop([node(MOTOR, 'component', { componentId: idOf('Action', 'A_Reset') })], node(MOTOR, 'pouVirtualFolder', { folderPath: 'Internal\\' }));
    assertText(motorText(), BOM + xml.setComponentFolderPathInXml(motorDoc, 'Action', 'A_Reset', 'Internal\\'), 'drag member into a virtual folder: FolderPath set');

    // ── Failures are shown and leave nothing half-done (user decision 2026-12-01) ─────────────
    fresh();
    stub.faults.failSave.add(PLCPROJ_PATH);
    stub.answers.input.push('FB_Rolled');
    await run('twincat.createFileFB', node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    assert(!fs.existsSync(path.join(PROJ_DIR, 'My POUs', 'FB_Rolled.TcPOU')), 'unwritable .plcproj: the created file is rolled back');
    assert(stub.calls.errors.some(m => m.includes('Test PLC.plcproj') && m.includes('EACCES') && /Nothing was changed/.test(m)),
        'unwritable .plcproj: an error names the .plcproj and the cause');
    assertText(plcproj(), BOM + PLCPROJ, 'unwritable .plcproj: .plcproj untouched');

    fresh();
    stub.faults.failSave.add(PLCPROJ_PATH);
    stub.answers.warning.push('Yes');
    await run('twincat.deletePhysicalItem', node(GVL_PATH, 'gvlFile'));
    assert(fs.existsSync(GVL_PATH) && stub.calls.deletes.length === 0, 'unwritable .plcproj: a delete removes nothing');
    assert(stub.calls.errors.some(m => m.includes('Test PLC.plcproj')), 'unwritable .plcproj: the delete error names the .plcproj');

    fresh();
    stub.faults.failSave.add(PLCPROJ_PATH);
    await drop([node(GVL_PATH, 'gvlFile')], node(path.join(PROJ_DIR, 'My POUs'), 'directory'));
    assert(fs.existsSync(GVL_PATH) && !fs.existsSync(path.join(PROJ_DIR, 'My POUs', 'GVL_Main.TcGVL')), 'unwritable .plcproj: a drag moves the file back');
    assert(stub.calls.errors.some(m => m.includes('Test PLC.plcproj')), 'unwritable .plcproj: the drag error names the .plcproj');

    // No .plcproj above the folder: created, with a warning (legitimate in some workspaces).
    fresh();
    fs.mkdirSync(path.join(WS, 'Loose Files'));
    stub.answers.input.push('FB_Loose');
    await run('twincat.createFileFB', node(path.join(WS, 'Loose Files'), 'directory'));
    assert(fs.existsSync(path.join(WS, 'Loose Files', 'FB_Loose.TcPOU')), 'no .plcproj: the object is still created');
    assert(stub.calls.warnings.some(m => /No \.plcproj/.test(m) && m.includes('FB_Loose.TcPOU')), 'no .plcproj: a warning says it is not registered');

    // A folder name with an ampersand stays valid XML in the .plcproj.
    fresh();
    stub.answers.input.push('Motion & Drives');
    await run('twincat.createPhysicalFolder', node(PROJ_DIR, 'directory'));
    assertProject(project([], [], ['Motion & Drives']), 'folder "Motion & Drives": registered, the .plcproj stays well-formed');

    // An entry TwinCAT wrote in another case is still removed with the file.
    fresh();
    fs.writeFileSync(PLCPROJ_PATH, BOM + PLCPROJ.replace('GVLs\\GVL_Main.TcGVL', 'gvls\\gvl_main.TcGVL'));
    stub.answers.warning.push('Yes');
    await run('twincat.deletePhysicalItem', node(GVL_PATH, 'gvlFile'));
    assert(!/gvl_main/i.test(plcproj()), 'delete: an entry in another letter case is removed too');

    // Review of PR #55. 2: the folder prompt refuses what Windows refuses (the stub throws on a rejected answer).
    for (const bad of ['..', 'Name.', 'CON']) {
        fresh();
        stub.answers.input.push(bad);
        let refused = '';
        try { await run('twincat.createPhysicalFolder', node(PROJ_DIR, 'directory')); } catch (err) { refused = err.message; }
        assert(/rejected/.test(refused) && plcproj() === BOM + PLCPROJ, `create folder ${JSON.stringify(bad)}: the prompt refuses it, nothing changes`);
    }
    // 9b: an edit that finds nothing to change is shown as an error.
    fresh();
    await run('twincat.addGetAccessor', node(MOTOR, 'property', { componentId: idOf('Property', 'P_Speed') }));
    assert(stub.calls.errors.some(m => /Failed to add Get accessor/.test(m) && /Nothing was changed/.test(m)), 'add an existing Get accessor: an error, not a silent success');
    fresh();
    stub.answers.warning.push('Yes');
    await run('twincat.deleteComponent', node(MOTOR, 'component', { componentId: 'method_NoSuch', label: 'NoSuch' }));
    assert(stub.calls.errors.some(m => /Failed to delete "NoSuch"/.test(m)), 'delete a member that is gone: an error');

    assert(refreshes > 0, 'the tree is refreshed after edits');
    fs.rmSync(TMP, { recursive: true, force: true });
    console.log(errors === 0 ? '\nAll object-command checks passed.' : `\n${errors} object-command check(s) FAILED.`);
    process.exit(errors === 0 ? 0 : 1);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
