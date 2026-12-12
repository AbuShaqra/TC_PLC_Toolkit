'use strict';

// Tests the browsercache parser (src/lsp/browserCache.js): TwinCAT's per-library object tree, from which
// we harvest the METHOD and PROPERTY names of library function blocks and interfaces. Standalone Node.
//
// The parse must: file each member under the FB/interface that owns it; tell a property from a method by
// its TypeGUID; and NOT mistake a property's Get/Set accessors (its own children) for methods of the FB.

const { parseBrowserCache } = require('../src/lsp/browserCache');

let errors = 0;
function ok(cond, msg) { console.log(`${cond ? '[PASS]' : '[FAIL]'} ${msg}`); if (!cond) errors++; }
function eqArr(actual, expected, msg) {
    ok(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)})`);
}

// CODESYS object-type GUIDs (stable), the same the parser keys on.
const FB = '{6f9dac99-8de1-4efc-8465-68ac443b7d08}';
const ITF = '{6654496c-404d-479a-aad2-8551054e5f1e}';
const METHOD = '{f8a58466-d7f6-439f-bbb8-d4600e41d099}';
const METHOD2 = '{8ac092e5-3128-4e26-9e7e-11016c6684f2}';   // a second FB-method variant
const ITF_METHOD = '{f89f7675-27f1-46b3-8abb-b7da8e774ffd}'; // interface method
const PROPERTY = '{5a3b8626-d3e9-4f37-98b5-66420063d91e}';
const ACCESSOR = '{792f2eb6-721e-4e64-ba20-bc98351056db}';   // Get/Set — a property's children
const FOLDER = '{738bea1e-99bb-4f04-90bb-a7a567e74e3a}';
const DUT = '{2db5746d-d284-4425-9f7f-2663a34b0ebc}';
const GVL = '{ffbfa93a-b94d-45fc-a329-229860183b1d}';
let g = 0; const oid = () => `{00000000-0000-0000-0000-${String(++g).padStart(12, '0')}}`;
const node = (name, type, children) => children
    ? `<Node Name="${name}" TypeGUID="${type}" ObjectGUID="${oid()}">${children}</Node>`
    : `<Node Name="${name}" TypeGUID="${type}" ObjectGUID="${oid()}" />`;

const XML = `<?xml version="1.0" encoding="utf-8"?>
<Library Name="TestLib, 1.0.0.0 (Acme)">
  ${node('COMPONENTs', FOLDER,
        node('FB_Widget', FB,
            node('Init', METHOD) +
            node('Cyclic', METHOD) +
            node('Reset', METHOD2) +
            node('Enabled', PROPERTY, node('Get', ACCESSOR) + node('Set', ACCESSOR)) +
            // a same-named method in a different case must not double
            node('cyclic', METHOD)
        )
  )}
  ${node('I_Widget', ITF,
        node('DoThing', ITF_METHOD) +
        node('Status', PROPERTY, node('Get', ACCESSOR))
  )}
  ${node('ST_Data', DUT)}
</Library>`;

const types = parseBrowserCache(XML);

ok(types.size === 3, `the FB, the interface and the data type, not the folder (got ${types.size})`);
const dut = types.get('st_data');
ok(dut && dut.kind === 'dut' && dut.methods.length === 0 && dut.properties.length === 0, 'a data type is known by name only');

// A function and a function block share one TypeGUID: only its members or its name tell them apart.
const kinds = parseBrowserCache(`<Library>${['F_Scale', 'FB_Plain', 'MC_Power', 'F_TRIG'].map(n => node(n, FB)).join('')}${node('Engine', FB, node('Start', METHOD))}${node('GVL_Const', GVL)}</Library>`);
const kindOf = n => (kinds.get(n) || {}).kind;
eqArr(['f_scale', 'fb_plain', 'mc_power', 'f_trig', 'engine', 'gvl_const'].map(kindOf), ['function', 'fb', 'pou', 'fb', 'fb', 'gvl'], 'a POU is named a function or a block only where the list shows it');

const fb = types.get('fb_widget');
ok(fb && fb.kind === 'fb', 'FB_Widget parsed as an fb');
eqArr(fb && fb.methods, ['Init', 'Cyclic', 'Reset'], "FB methods, de-duplicated case-insensitively (no 'cyclic' twin)");
eqArr(fb && fb.properties, ['Enabled'], 'FB property, told from methods by its GUID');
ok(fb && !fb.methods.some(m => m.toLowerCase() === 'get'),
    "a property's Get/Set accessors are NOT harvested as methods of the FB");

const itf = types.get('i_widget');
ok(itf && itf.kind === 'interface', 'I_Widget parsed as an interface');
eqArr(itf && itf.methods, ['DoThing'], 'interface method (its own GUID) is harvested');
eqArr(itf && itf.properties, ['Status'], 'interface property is harvested');

// Robustness: malformed / empty input must not throw.
ok(parseBrowserCache('').size === 0, 'empty string yields no types');
ok(parseBrowserCache(null).size === 0, 'null yields no types');

// ---------------------------------------------------------------------------------------------
// Ranking a namespace-qualified caret (`Tc2_MC2.▮`) — rankNamespaceSymbol.
// ---------------------------------------------------------------------------------------------
// A library's string table cannot tell a top-level type from an internal member name: measured on
// the real Tc2_MC2, 2,269 names of which the `.tmc` describes ~57 and the browsercache names 128 as
// real FBs plus 27 as member-only. The two sources cover different ground — the `.tmc` only exports
// what the project already USES, the browsercache lists everything the library declares — so both
// feed the ranking, and neither may filter: each is evidence of presence, never of absence.
console.log('\n--- namespace symbol ranking ---');
{
    const { rankNamespaceSymbol } = require('../src/lsp/features/completions');

    const tmc = new Map([['mc_power', { name: 'MC_Power', kind: 'fb' }]]);
    const bc = new Map([
        ['mc_power', { name: 'MC_Power', kind: 'fb' }],           // in BOTH — the .tmc must win
        ['mc_movevelocity', { name: 'MC_MoveVelocity', kind: 'fb' }],
        ['i_axis', { name: 'I_Axis', kind: 'interface' }]
    ]);
    const members = new Set(['actstop']);
    const isMember = n => members.has(String(n).toLowerCase());
    const rank = n => rankNamespaceSymbol(n, 'Tc2_MC2', tmc, bc, isMember);

    const tmcItem = rank('MC_Power');
    ok(tmcItem.sortText === '0_MC_Power', `a .tmc type takes tier 0 (got ${tmcItem.sortText})`);
    ok(tmcItem.detail === 'Function Block (Tc2_MC2)', `...with its real kind, not "Library Symbol" (got ${tmcItem.detail})`);

    const bcItem = rank('MC_MoveVelocity');
    ok(bcItem.sortText === '1_MC_MoveVelocity',
        `a type only the browsercache declares takes tier 1 (got ${bcItem.sortText})`);
    ok(bcItem.detail === 'Function Block (Tc2_MC2)', `...also with a real kind (got ${bcItem.detail})`);

    const itfItem = rank('I_Axis');
    ok(itfItem.kind === 8 && itfItem.detail === 'Interface (Tc2_MC2)',
        `an interface is reported as one, not as a Class (got kind=${itfItem.kind}, ${itfItem.detail})`);

    const plain = rank('SomethingUnknown');
    ok(plain.sortText === undefined,
        `an undifferentiated string-table name stays untiered (got ${plain.sortText})`);
    ok(plain.detail === 'Library Symbol (Tc2_MC2)', `...and keeps the generic detail (got ${plain.detail})`);

    const member = rank('ActStop');
    ok(member.sortText === 'zz_ActStop', `a member-only name sinks to tier 3 (got ${member.sortText})`);
    ok(member.detail === 'Member of a Tc2_MC2 type', `...and says why (got ${member.detail})`);

    // Nothing is ever dropped, whatever the tier — that is the standing rule for this list.
    for (const n of ['MC_Power', 'MC_MoveVelocity', 'I_Axis', 'SomethingUnknown', 'ActStop']) {
        ok(rank(n).label === n, `${n} survives ranking (nothing is filtered out)`);
    }

    // Ordering: the tier prefixes must actually sort the way the tiers are numbered — asserted
    // under BOTH comparisons, because they disagree about punctuation and digits. The member tier
    // is the trap: it has to land below entries that carry no sortText at all and so sort on their
    // letter-initial labels, which a '9_' or '~' prefix does not do.
    const keyed = ['MC_Power', 'MC_MoveVelocity', 'SomethingUnknown', 'ActStop']
        .map(n => { const i = rank(n); return { n, key: (i.sortText || i.label) }; });
    const EXPECTED = ['MC_Power', 'MC_MoveVelocity', 'SomethingUnknown', 'ActStop'];
    const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    eqArr([...keyed].sort((a, b) => byCodePoint(a.key, b.key)).map(x => x.n), EXPECTED,
        'tiers sort .tmc type, then browsercache type, then unknown, then member (code-point order)');
    eqArr([...keyed].sort((a, b) => a.key.localeCompare(b.key)).map(x => x.n), EXPECTED,
        '...and identically under locale collation');

    // Both sources absent (a fresh clone: no .tmc, no libraries installed) must still yield a
    // usable list rather than throwing or hiding everything.
    const bare = rankNamespaceSymbol('MC_Power', 'Tc2_MC2', new Map(), new Map(), () => false);
    ok(bare.label === 'MC_Power' && bare.sortText === undefined,
        'with neither .tmc nor browsercache, symbols still list (untiered)');
}

// ---------------------------------------------------------------------------------------------
// A library that is only installed: no export, no .tmc, no archive in the project, no stub pack.
// ---------------------------------------------------------------------------------------------
console.log('\n--- an installed library from its contents list alone ---');
{
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { findBrowserCacheFile } = require('../src/lsp/browserCache');
    const { indexLibraryTitles, indexBrowserCache, indexLibrarySignaturesFromXml, registerLibrarySymbolNodes, getLibraryCatalog, getQualifiedLibraryNode, ensureLibraryRegistry } = require('../src/lsp/libsymbols');
    const { makeLibraryZip } = require('./_libraryArchive');
    const { indexLibraryNamespaces } = require('../src/lsp/libraries');
    const { parseAndIndexDocument } = require('../src/lsp/parser');
    const { provideCompletions, provideDiagnostics, setDiagnosticsConfig } = require('../src/lsp/features');
    setDiagnosticsConfig({ memberAccess: true, callArguments: true, declarationTypes: true, typeCompatibility: true });

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tctk-contents-'));
    try {
        const store = path.join(tmp, 'store');
        const install = (title, version, body) => {
            const dir = path.join(store, 'Some Vendor', title, version);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'browsercache'), `<Library>${body}</Library>`);
            return path.join(dir, 'browsercache');
        };
        const list = node('FB_Queue', FB, node('Push', METHOD) + node('Count', PROPERTY, node('Get', ACCESSOR))) + node('I_Queue', ITF, node('Push', ITF_METHOD))
            + node('F_Hash', FB) + node('Merge', FB) + node('ST_Entry', DUT) + node('GVL_Limits', GVL);
        const old = install('Vendor Queues', '3.9.0.0', node('FB_Old', FB));
        const newest = install('Vendor Queues', '3.10.0.0', list);
        install('Not Referenced', '1.0.0.0', node('FB_Stranger', FB));

        const find = v => findBrowserCacheFile('Some Vendor', ['Vendor Queues'], v, [path.join(tmp, 'none'), store]);
        ok(find('3.9.0.0') === old, 'the pinned version is read when it is installed');
        const second = path.join(tmp, 'second');
        fs.cpSync(path.join(store, 'Some Vendor', 'Vendor Queues', '3.9.0.0'), path.join(second, 'Some Vendor', 'Vendor Queues', '2.0.0.0'), { recursive: true });
        ok(findBrowserCacheFile('Some Vendor', ['Vendor Queues'], '2.0.0.0', [store, second]) === path.join(second, 'Some Vendor', 'Vendor Queues', '2.0.0.0', 'browsercache'), 'the pinned version is found in any store');
        ok(find('*') === newest && find('') === newest && find('1.2.3.4') === newest, '...else the newest, 3.10 being newer than 3.9');

        const ws = path.join(tmp, 'ws');
        fs.mkdirSync(ws);
        fs.writeFileSync(path.join(ws, 'P.plcproj'), '<Project><ItemGroup><PlaceholderReference Include="Vendor Queues"><DefaultResolution>Vendor Queues, * (Some Vendor)</DefaultResolution><Namespace>VQ</Namespace></PlaceholderReference></ItemGroup></Project>');
        const build = (signatures) => {
            const index = {};
            indexLibraryNamespaces(ws, index); // the scan's own order (lsp/libraryIndex.js)
            indexLibraryTitles(ws, index);
            if (signatures) indexLibrarySignaturesFromXml(signatures, index);
            indexBrowserCache(ws, index, [store]);
            return index;
        };
        const uri = 'file:///ws/MAIN.st';
        const index = build('');
        const load = code => { parseAndIndexDocument(code, uri, index); registerLibrarySymbolNodes(index, code); };
        const at = (decl, body) => {
            const marked = `PROGRAM MAIN\nVAR\n${decl}\nEND_VAR\n${body}\nEND_PROGRAM\n`;
            const before = marked.slice(0, marked.indexOf('|'));
            const code = marked.replace('|', '');
            load(code);
            return provideCompletions(code, { line: before.split('\n').length - 1, character: before.length - before.lastIndexOf('\n') - 1 }, index, uri);
        };
        const check = (decl, body) => {
            const code = `PROGRAM MAIN\nVAR\n${decl}\nEND_VAR\n${body}\nEND_PROGRAM\n`;
            load(code);
            return provideDiagnostics(code, index, uri).map(d => d.message);
        };
        const labels = items => items.map(i => i.label).sort();

        eqArr(labels(at('x : VQ.|', '')), ['FB_Queue', 'F_Hash', 'GVL_Limits', 'I_Queue', 'Merge', 'ST_Entry'], 'after the namespace: what the library declares, and only that');
        const members = at('fb : FB_Queue;', 'fb.|');
        eqArr(labels(members), ['Count', 'Push'], 'after an instance: its methods and properties, each once');
        eqArr(members.map(i => i.detail).sort(), ['Method (of FB_Queue)', 'Property (of FB_Queue)'], '...claiming no return type, which is not known');
        eqArr(labels(at('fb : VQ.FB_Queue;', 'fb.|')), ['Count', 'Push'], '...also when the type is written with its namespace');
        const unqualified = labels(at('x : FB_Q|', ''));
        ok(unqualified.includes('FB_Queue') && !unqualified.includes('FB_Stranger'), 'without the namespace: the block, and none of a library the project does not reference');

        eqArr(check('fb : FB_Queue; q : VQ.FB_Queue; i : I_Queue; e : ST_Entry; n : INT;',
            'fb(bAnything := TRUE, nOther => n);\nfb.Push(1, 2);\nn := fb.Count;\nn := fb.NotListed;\ni := fb;\ne.nField := n;\nn := F_Hash(n);\nn := Merge(a := n);\nn := VQ.F_Hash(n);\nn := GVL_Limits.nMax;'), [],
        'the list never makes an error: what it cannot say (parameters, types, further members) is not judged');
        ok(check('x : FB_Stranger;', '').length > 0, '...and a type of a library the project does not reference is still reported');

        // The archive beside the list: an enum's values and global constants are known names, but not offered.
        ok(check('n : INT;', 'n := eQueueFull;').length === 1, 'without an archive an enum value is not known');
        fs.writeFileSync(path.join(path.dirname(newest), 'Vendor Queues.library'), makeLibraryZip(['FB_Queue', 'eQueueFull', 'cMaxQueues', 'END_CASE', 'SomeFolder']));
        const withArchive = build('');
        const bare = 'PROGRAM MAIN\nVAR\nn : INT;\nEND_VAR\nn := eQueueFull;\nn := cMaxQueues;\nn := nNowhere;\nEND_PROGRAM\n';
        parseAndIndexDocument(bare, uri, withArchive);
        registerLibrarySymbolNodes(withArchive, bare);
        eqArr(provideDiagnostics(bare, withArchive, uri).map(d => d.message.includes('nNowhere')), [true], 'with it, a bare enum value and a constant are known, and a name nothing declares is still reported');
        const after = 'PROGRAM MAIN\nVAR\nx : VQ.\nEND_VAR\nEND_PROGRAM\n';
        parseAndIndexDocument(after, uri, withArchive);
        eqArr(labels(provideCompletions(after, { line: 2, character: 7 }, withArchive, uri)), ['FB_Queue', 'F_Hash', 'GVL_Limits', 'I_Queue', 'Merge', 'ST_Entry'], '...and none of the archive\'s other words is offered after the namespace');

        // A function or function block that cannot be told apart is neither a data type nor missing from a value.
        ok(getLibraryCatalog(index)[0].types.find(t => t.name === 'Merge').kind === 'pou', 'a POU of unknown kind is filed as such');
        ok(labels(at('n : INT;', 'n := Mer|')).includes('Merge') && labels(at('m : Mer|', '')).includes('Merge'), '...and offered as a value and as a type');
        const mine = 'FUNCTION_BLOCK FB_Mine EXTENDS FB_Queue\nVAR\nk : INT;\nEND_VAR\nk := ;\nEND_FUNCTION_BLOCK\n';
        const mineUri = 'file:///ws/FB_Mine.st';
        parseAndIndexDocument(mine, mineUri, index);
        registerLibrarySymbolNodes(index, mine);
        const inherits = provideCompletions(mine, { line: 4, character: 5 }, index, mineUri).filter(i => ['Push', 'Count'].includes(i.label));
        ok(inherits.length === 2 && inherits.every(i => !/undefined|: \(/.test(i.detail)), `a block that extends one names its members without a type (${inherits.map(i => i.detail)})`);

        // Anything that says more than the list wins.
        const tmcType = { name: 'FB_Queue', kind: 'fb', namespace: '', members: [{ name: 'bIn', type: 'BOOL', scope: 'VAR_INPUT' }], methods: [] };
        const rich = {};
        indexLibraryNamespaces(ws, rich);
        indexLibraryTitles(ws, rich);
        ensureLibraryRegistry(rich).typeSystemTypes.set('fb_queue', tmcType);
        indexBrowserCache(ws, rich, [store]);
        const node2 = getQualifiedLibraryNode('VQ.FB_Queue', rich);
        ok(node2.variables.length === 1 && node2.methods.some(m => m.name === 'Push'), 'a type the .tmc gives without its namespace keeps its inputs, with the method names added');

        // What XAE exported is complete and says more: the list then only adds member names to it.
        const sig = build('<Library><LibraryName>Vendor Queues</LibraryName><TypeSignatures><TypeSignature type="FunctionBlock"><Name>FB_Queue</Name><Inputs><Input><Name>bRun</Name><DataType>BOOL</DataType></Input></Inputs></TypeSignature></TypeSignatures></Library>');
        const exported = getLibraryCatalog(sig)[0];
        eqArr(exported.types.map(t => [t.name, t.members.length, t.methods.length]), [['FB_Queue', 1, 1]], 'an exported library keeps XAE\'s list of types, with the method names added');

        const other = build('');
        getLibraryCatalog(index)[0].types.find(t => t.name === 'FB_Queue').methods.push({ name: 'Leaked' });
        ok(!build('').FB_Queue && !getLibraryCatalog(other)[0].types.find(t => t.name === 'FB_Queue').methods.some(m => m.name === 'Leaked')
            && !getLibraryCatalog(build(''))[0].types.find(t => t.name === 'FB_Queue').methods.some(m => m.name === 'Leaked'), 'each project has records of its own, and nothing is put into its symbol index up front');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
}

console.log(`\n--- BROWSER CACHE TESTS COMPLETE with ${errors} error(s) ---`);
process.exit(errors ? 1 : 0);
