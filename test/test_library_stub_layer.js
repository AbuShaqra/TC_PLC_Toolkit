/**
 * @file test_library_stub_layer.js
 * @description The stub packs of a project's referenced libraries in the editor (src/lsp/libraryStubs.js): through
 * the server's own scan (scanWorkspace + createIndexLibraries) a referenced library's types, members, parameters
 * and constants complete and pass the syntax check with no local library data; a library only ANOTHER project
 * references, or that is only a dependency, adds nothing; real data wins over a stub; a stub never makes an error;
 * the Libraries view's catalog is untouched; packs that arrive after the scan apply in place, and none clears them.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { scanWorkspace } = require('../src/lsp/workspaceScan');
const { createIndexLibraries } = require('../src/lsp/libraryIndex');
const { applyLibraryStubs } = require('../src/lsp/libraryStubs');
const { parseAndIndexDocument } = require('../src/lsp/parser');
const { registerLibrarySymbolNodes, getLibraryCatalog, ensureLibraryRegistry } = require('../src/lsp/libsymbols');
const { provideCompletions, provideDiagnostics, setDiagnosticsConfig } = require('../src/lsp/features');

let errors = 0;
function assert(cond, msg) {
    if (cond) { console.log(`[PASS] ${msg}`); return; }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tctk-stub-layer-'));
const pack = (name, manifest, source) => {
    const file = path.join(TMP, `${name}.stlib`);
    fs.writeFileSync(file, JSON.stringify({ formatVersion: 1, manifest: { name, version: '1.0.0', ...manifest }, sources: [{ source }] }));
    return file;
};
const project = (name, refs) => {
    const dir = path.join(TMP, 'ws', name);
    fs.mkdirSync(dir, { recursive: true });
    const main = '<?xml version="1.0" encoding="utf-8"?>\n<TcPlcObject><POU Name="MAIN" Id="{00000000-0000-0000-0000-000000000001}"><Declaration><![CDATA[PROGRAM MAIN\nVAR\nEND_VAR]]></Declaration><Implementation><ST><![CDATA[]]></ST></Implementation></POU></TcPlcObject>';
    fs.writeFileSync(path.join(dir, 'MAIN.TcPOU'), main);
    fs.writeFileSync(path.join(dir, `${name}.plcproj`), `<Project><ItemGroup><Compile Include="MAIN.TcPOU"><SubType>Code</SubType></Compile></ItemGroup><ItemGroup>${refs.map((r) => `<PlaceholderReference Include="${r}"><DefaultResolution>${r}, * (Some Vendor)</DefaultResolution><Namespace>${r}</Namespace></PlaceholderReference>`).join('')}</ItemGroup></Project>`);
    return pathToFileURL(path.join(dir, 'MAIN.TcPOU')).href;
};

try {
    const files = new Map([
        ['LIBA', pack('LibA', {
            functionBlocks: [{ name: 'FB_DRIVE', inputs: [{ name: 'BENABLE', type: 'BOOL' }], outputs: [{ name: 'BREADY', type: 'BOOL' }], inouts: [], methods: [{ name: 'RESET', parameters: [{ name: 'BHARD', type: 'BOOL', direction: 'input' }], returnType: 'BOOL' }] },
                { name: 'FB_INTERNAL_HELPER', inputs: [], outputs: [], inouts: [] }, { name: 'FB_SHARED', inputs: [{ name: 'BFROMA', type: 'BOOL' }], outputs: [], inouts: [] },
                { name: 'FB_SPECIAL', extends: 'FB_DRIVE', inputs: [{ name: 'NLEVEL', type: 'UDINT' }, { name: 'ALIST', type: '__INLINE_ARRAY_INT', arrayDimensions: [{ start: 1, end: 4 }], elementTypeName: 'INT' }, { name: 'PNEXT', type: 'UDINT', referenceKind: 'pointer_to' }, { name: 'RVALUE', type: 'UDINT', referenceKind: 'reference_to' }], outputs: [], inouts: [] }],
            functions: [{ name: 'F_SCALE', returnType: 'LREAL', parameters: [{ name: 'FIN', type: 'LREAL', direction: 'input' }] }],
            types: [{ name: 'E_MODE', kind: 'enum', members: [{ name: 'EMODE_AUTO', value: 0 }] }, { name: 'ST_AXIS', kind: 'struct', fields: [{ name: 'FPOS', type: 'LREAL' }] }],
            globals: [{ name: 'CLIMIT', type: 'UDINT', constant: true, value: 5 }]
        }, 'FB_Drive bEnable bReady Reset FB_Internal_Helper FB_Shared F_Scale fIn E_Mode eMode_Auto ST_Axis fPos cLimit bFromA FB_Special nLevel aList pNext rValue bHard')],
        ['LIBB', pack('LibB', { functionBlocks: [{ name: 'FB_OTHER', inputs: [], outputs: [], inouts: [] }, { name: 'FB_SHARED', inputs: [{ name: 'BFROMB', type: 'BOOL' }], outputs: [], inouts: [] }] }, 'FB_Other FB_Shared bFromB')],
        ['LIBDEP', pack('LibDep', { functionBlocks: [{ name: 'FB_DEP', inputs: [], outputs: [], inouts: [] }] }, 'FB_Dep')]
    ]);
    const uriA = project('ProjA', ['LibA']);
    const uriB = project('ProjB', ['LibB']);
    const uriBoth = project('ProjBoth', ['LibA', 'LibB']);
    const scan = (stubFiles) => scanWorkspace([path.join(TMP, 'ws')], { indexLibraries: createIndexLibraries({ stubFiles: () => stubFiles }) });
    const ws = scan(files);

    /** Completion labels at `|`. */
    const at = (workspace, uri, decl, body) => {
        const marked = `PROGRAM MAIN\nVAR\n${decl}\nEND_VAR\n${body}\nEND_PROGRAM\n`;
        const before = marked.slice(0, marked.indexOf('|'));
        const code = marked.replace('|', '');
        const index = workspace.indexForUri(uri);
        parseAndIndexDocument(code, uri, index);
        registerLibrarySymbolNodes(index, code);
        return provideCompletions(code, { line: before.split('\n').length - 1, character: before.length - before.lastIndexOf('\n') - 1 }, index, uri);
    };
    const has = (items, label) => items.some((i) => i.label === label);
    const check = (workspace, uri, decl, body) => {
        const code = `PROGRAM MAIN\nVAR\n${decl}\nEND_VAR\n${body}\nEND_PROGRAM\n`;
        const index = workspace.indexForUri(uri);
        parseAndIndexDocument(code, uri, index);
        registerLibrarySymbolNodes(index, code);
        return provideDiagnostics(code, index, uri).map((d) => d.message);
    };
    setDiagnosticsConfig({ memberAccess: true, callArguments: true, declarationTypes: true, typeCompatibility: true });

    // --- completion -------------------------------------------------------------------------------
    const inLib = at(ws, uriA, 'x : LibA.|', '');
    assert(['FB_Drive', 'F_Scale', 'E_Mode', 'ST_Axis'].every((n) => has(inLib, n)), 'after the namespace: the library\'s blocks, functions and types, in its own spelling');
    const sorted = [...inLib].sort((a, b) => (a.sortText || a.label).localeCompare(b.sortText || b.label));
    assert(sorted[sorted.length - 1].label === 'FB_Internal_Helper', 'a name the library marks internal ranks last');
    assert(['bEnable', 'bReady', 'Reset'].every((n) => has(at(ws, uriA, 'fb : FB_Drive;', 'fb.|'), n)), 'after an instance: its inputs, outputs and methods');
    assert(has(at(ws, uriA, 'fb : FB_Drive;', 'fb(|'), 'bEnable') && has(at(ws, uriA, 'fb : LibA.FB_Drive;', 'fb(|'), 'bEnable'), 'inside a call: the parameter names, the type written with or without its namespace');
    assert(has(at(ws, uriA, 'f : LREAL;', 'f := F_Scale(|'), 'fIn') && has(at(ws, uriA, 'f : LREAL;', 'f := LibA.F_Scale(|'), 'fIn'), '... and of a function, likewise');
    assert(has(at(ws, uriA, 'st : ST_Axis;', 'st.|'), 'fPos'), 'after a structure: its fields');
    assert(has(at(ws, uriA, 'e : E_Mode;', 'e := E_Mode.|'), 'eMode_Auto'), 'after an enumeration: its values');
    const type = at(ws, uriA, 'x : FB_D|', '');
    assert(has(type, 'FB_Drive') && !has(type, 'F_Scale') && !has(type, 'FB_Internal_Helper'), 'without the namespace, at a type: types only, no internal one');
    const value = at(ws, uriA, 'f : LREAL;', 'f := sca|');
    assert(has(value, 'F_Scale') && !has(at(ws, uriA, 'f : LREAL;', 'f := FB_|'), 'FB_Shared'), 'without the namespace, at a value: functions, matched on any part of the name');
    assert((type.find((i) => i.label === 'FB_Drive').sortText || '') > 'zz' || type.find((i) => i.label === 'FB_Drive').sortText.startsWith('zy_'), 'a library name ranks below the project\'s');

    const special = at(ws, uriA, 's : FB_Special;', 's.|');
    assert(has(special, 'nLevel') && has(special, 'Reset') && special.find((i) => i.label === 'aList').detail.includes('ARRAY [1..4] OF INT'), 'a block\'s inherited methods are offered, and an array reads as one');
    assert(has(at(ws, uriA, 's : FB_Special;', 's(|'), 'bEnable'), '... and its inherited parameters');
    assert(has(at(ws, uriA, 's : FB_Special;', 's.Reset(|'), 'bHard'), '... and those of an inherited method');
    assert(has(at(ws, uriA, 's : Outer.LibA.FB_Special;', 's.|'), 'nLevel'), 'a type behind two namespaces answers from the inner one');

    // --- only the project's own references --------------------------------------------------------
    const other = at(ws, uriA, 'x : FB_|', '');
    assert(!has(other, 'FB_Other') && !has(other, 'FB_Dep'), 'a library only another project references, and one that is only a dependency, add nothing');
    assert(has(at(ws, uriB, 'x : FB_|', ''), 'FB_Other') && !has(at(ws, uriB, 'x : FB_|', ''), 'FB_Drive'), 'each project gets its own libraries');
    const both = at(ws, uriBoth, 'x : FB_Sh|', '');
    assert(has(both, 'LibA.FB_Shared') && has(both, 'LibB.FB_Shared') && !has(both, 'FB_Shared'), 'a name two of its libraries declare is offered with each namespace');

    for (const ns of ['A', 'B']) {
        const shared = [at(ws, uriBoth, `x : Lib${ns}.FB_Shared;`, 'x(|'), at(ws, uriBoth, `x : Lib${ns}.FB_Shared;`, 'x.|')];
        assert(shared.every((items) => has(items, `bFrom${ns}`) && !has(items, `bFrom${ns === 'A' ? 'B' : 'A'}`)), `Lib${ns}.FB_Shared answers from Lib${ns}`);
    }

    // --- syntax check -----------------------------------------------------------------------------
    const good = check(ws, uriA, 'fb : FB_Drive; e : E_Mode; st : ST_Axis; f : LREAL; n : UDINT;', 'fb(bEnable := TRUE); e := eMode_Auto; f := F_Scale(st.fPos); n := cLimit;');
    assert(good.length === 0, `the referenced library's types, functions, enum values and constants are known (${good.join(' | ')})`);
    const unknown = check(ws, uriA, 'fb : FB_Drivee; o : FB_Other;', 'fb();');
    assert(unknown.some((m) => /FB_Drivee/.test(m)) && unknown.some((m) => /FB_Other/.test(m)), 'a misspelt name and a library the project does not reference are still reported');
    assert(check(ws, uriA, 'fb : FB_Drive;', 'fb(bNewer := TRUE); fb.NewerMethod();').length === 0, 'what a stub lacks is never an error: it may describe another version');

    const derived = (body) => {
        const code = `FUNCTION_BLOCK FB_Mine EXTENDS FB_Drive\nVAR\n  n : UDINT;\n  other : FB_Mine;\nEND_VAR\n${body}\nEND_FUNCTION_BLOCK\n`;
        const uri = uriA.replace('MAIN.TcPOU', 'FB_Mine.st');
        const index = ws.indexForUri(uriA);
        parseAndIndexDocument(code, uri, index);
        registerLibrarySymbolNodes(index, code);
        return provideDiagnostics(code, index, uri).map((d) => d.message);
    };
    assert(derived('NewerMethod(); n := nInherited; other(bNewer := TRUE); other.Reset(bNewer := TRUE);').length === 0, 'a project block that extends a library block: what it inherits is not fully known, so nothing is reported');
    const scalar = check(ws, uriA, 'fb : FB_Special; s : STRING;', 'fb.nLevel.nField := 1; s := fb.nLevel * 2; s := 1 + fb.nLevel;');
    assert(scalar.length === 0, `a value typed only by a stub is never flagged, alone or in an expression (${scalar.join(' | ')})`);
    const wrapped = check(ws, uriA, 'fb : FB_Special; s : STRING;', 'fb.aList[1].nField := 1; s := fb.aList[1]; s := fb.aList[1] * 2; fb.aList[1] := s; fb.pNext^.nField := 1; s := fb.pNext^; fb.rValue.nField := 1; s := fb.rValue;');
    assert(wrapped.length === 0, `... nor one behind its array, pointer or reference (${wrapped.join(' | ')})`);
    assert(check(ws, uriA, 'n : UDINT; s : STRING;', 'n.nField := 1; s := n * 2;').length === 2, '... while the project\'s own values still are');

    // --- the view's catalog, arriving later, clearing --------------------------------------------
    assert(getLibraryCatalog(ws.indexForUri(uriA)).every((l) => l.types.length === 0), 'the Libraries view\'s catalog still holds local data only');
    const late = scan(new Map());
    assert(check(late, uriA, 'fb : FB_Drive;', 'fb();').length > 0 && !has(at(late, uriA, 'x : LibA.|', ''), 'FB_Drive'), 'without packs the library stays unknown');
    applyLibraryStubs(late.indexForUri(uriA), files);
    assert(check(late, uriA, 'fb : FB_Drive;', 'fb();').length === 0 && has(at(late, uriA, 'fb : FB_Drive;', 'fb.|'), 'bEnable'), 'packs that arrive after the scan apply in place');
    applyLibraryStubs(late.indexForUri(uriA), new Map());
    assert(check(late, uriA, 'fb : FB_Drive;', 'fb();').length > 0, 'and no packs (the setting turned off) clears them again');

    // --- a name known from a contents list only gives way --------------------------------------------
    const thin = scan(new Map());
    const thinIndex = thin.indexForUri(uriBoth);
    ensureLibraryRegistry(thinIndex).typeSystemTypes.set('fb_other', { name: 'FB_Other', kind: 'fb', namespace: 'LibA', members: [], methods: [], contents: true });
    applyLibraryStubs(thinIndex, new Map([['LIBB', pack('LibB', { functionBlocks: [{ name: 'FB_OTHER', inputs: [{ name: 'BKNOWN', type: 'BOOL' }], outputs: [], inouts: [] }] }, 'FB_Other bKnown')]]));
    assert(has(at(thin, uriBoth, 'x : FB_Other;', 'x.|'), 'bKnown'), 'a bare name that one library only lists and another one\'s stub describes answers from the stub');

    // --- real data wins ---------------------------------------------------------------------------
    fs.writeFileSync(path.join(TMP, 'ws', 'library-signatures.xml'), '<Libraries><Library><LibraryName>LibA</LibraryName><Version>2.0</Version><TypeSignature type="FunctionBlock"><Name>FB_Drive</Name><Inputs><Input><Name>bRealEnable</Name><DataType>BOOL</DataType></Input></Inputs></TypeSignature></Library></Libraries>');
    const real = scan(files);
    const members = at(real, uriA, 'fb : FB_Drive;', 'fb.|');
    assert(has(members, 'bRealEnable') && !has(members, 'bEnable') && has(members, 'Reset'), 'an exported block keeps its real parameters; only its methods come from the stub');
    const names = at(real, uriA, 'x : LibA.|', '');
    assert(has(names, 'FB_Drive') && !has(names, 'ST_Axis'), 'an exported library\'s list of types is complete: a stub-only type is not offered');
    assert(check(real, uriA, 'st : ST_Axis;', '').length === 0, '... and still not reported, since the export can leave a type out');
    fs.rmSync(path.join(TMP, 'ws', 'library-signatures.xml'));
    fs.writeFileSync(path.join(TMP, 'ws', 'ProjA', 'ProjA.tmc'), '<TcModuleClass><DataTypes><DataType><Name Namespace="Some.Dep">ST_Axis</Name><BitSize>64</BitSize><SubItem><Name>nReal</Name><Type>LREAL</Type><BitSize>64</BitSize><BitOffs>0</BitOffs></SubItem></DataType></DataTypes></TcModuleClass>');
    const unattributed = at(scan(files), uriA, 'st : ST_Axis;', 'st.|');
    assert(has(unattributed, 'nReal') && !has(unattributed, 'fPos'), 'a type the .tmc describes under no referenced namespace keeps its real fields');
} finally {
    fs.rmSync(TMP, { recursive: true, force: true });
}

if (errors) { console.error(`\n${errors} failure(s)`); process.exit(1); }
console.log('\nAll library stub layer tests passed.');
