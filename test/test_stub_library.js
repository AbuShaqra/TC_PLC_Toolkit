/**
 * @file test_stub_library.js
 * @description R24 library stubs' declarations (src/core/stubLibrary.js): `<Lib>.docs.json` validation,
 * reading a pack from the `.stlib` manifest + shipped ST source when it has no docs (source spelling,
 * members and their owners, globals, one-line type blocks, masked comments), the folder mode, and the
 * index/docs/cache path with a fake fetch and a temporary cache — including SHA-256 checks, the
 * offline fallback and the fact that reading docs never downloads an `.stlib`. No network, no compiler.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadCatalog, parseDocs, readDocsFile, stlibSymbols, maskComments, tokensOf, closeNames } = require('../src/core/stubLibrary');
const { packFolder, ensureDocs } = require('../src/core/stubPacks');

let errors = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`[PASS] ${msg}`);
        return;
    }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const INDEX_URL = 'https://example.invalid/stubs/releases/latest/download/index.json';
const BASE = INDEX_URL.replace('index.json', '');

/** A fake fetch over `files` (url → Buffer); counts requests. */
function fakeFetch(files) {
    const impl = async (url) => {
        impl.calls.push(String(url));
        if (impl.offline) throw new Error('getaddrinfo ENOTFOUND');
        if (impl.fail && !String(url).endsWith('index.json')) throw new Error('connect ECONNREFUSED');
        const data = files.get(String(url));
        if (!data) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
        return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
    };
    impl.calls = [];
    impl.offline = false;
    impl.fail = false;
    return impl;
}

const SOURCE = `(* FUNCTION_BLOCK InComment END_FUNCTION_BLOCK *)  // METHOD Nope
TYPE ST_Ref :
STRUCT
    nId : UDINT;
    sName : STRING(20);
END_STRUCT
END_TYPE

TYPE E_Mode : (eIdle := 0, eRun := 5); END_TYPE

TYPE U_Bits :
UNION
    nValue : UINT;
END_UNION
END_TYPE

TYPE T_Alias : UDINT; END_TYPE

FUNCTION F_Add : DINT
VAR_INPUT
    nA : DINT;
    nB : DINT;
END_VAR
F_Add := nA + nB;
END_FUNCTION

FUNCTION_BLOCK FB_Demo
VAR_INPUT
    bRun : BOOL;
END_VAR
VAR_OUTPUT
    bBusy : BOOL;
END_VAR
METHOD DoIt : BOOL
VAR_INPUT
    nX : DINT;
END_VAR
DoIt := nX > 0;
END_METHOD
PROPERTY Speed : DINT
GET
Speed := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK

INTERFACE I_Demo
METHOD Run : BOOL
VAR_INPUT
    nY : DINT;
END_VAR
END_METHOD
END_INTERFACE

VAR_GLOBAL
    gCounter : UDINT;
    gFlag : BOOL;
    gText : STRING(20) := 'a;b';
    gEscaped : STRING(40) := 'It$'s;a';
END_VAR
`;

function demoStlib() {
    return {
        formatVersion: 1,
        manifest: {
            name: 'DemoLib',
            version: '0.4.0',
            namespace: 'DemoLib',
            functions: [{ name: 'F_ADD' }, { name: 'F_MISSING' }],
            functionBlocks: [{ name: 'FB_DEMO', methods: [{ name: 'DOIT' }], properties: [{ name: 'SPEED' }] }],
            interfaces: [{ name: 'I_DEMO', methods: [{ name: 'RUN' }] }],
            types: [
                { name: 'ST_REF', kind: 'struct' }, { name: 'E_MODE', kind: 'enum' },
                { name: 'U_BITS', kind: 'union' }, { name: 'T_ALIAS' }
            ],
            globals: [{ name: 'GCOUNTER', type: 'UDINT' }, { name: 'GFLAG', type: 'BOOL' }]
        },
        sources: [{ fileName: 'DemoLib.st', source: SOURCE }]
    };
}

function byName(symbols) {
    return new Map(symbols.map((symbol) => [symbol.name, symbol]));
}

function docsParsing() {
    const valid = parseDocs({
        formatVersion: 1,
        library: 'Tc2_Demo',
        description: 'A demo library.',
        docUrl: 'https://example.invalid/docs',
        symbols: [
            { name: 'FB_X', folder: 'POU', kind: 'FUNCTION_BLOCK', declaration: 'FUNCTION_BLOCK FB_X\nEND_FUNCTION_BLOCK', summary: 'Does things.' },
            { name: 'Init', folder: 'POU', kind: 'METHOD', owner: 'FB_X', declaration: 'METHOD Init' },
            { name: 'Broken', folder: 'NOPE', kind: 'FUNCTION', declaration: 'FUNCTION Broken' }
        ]
    });
    assert(valid.docs && valid.docs.library === 'Tc2_Demo' && valid.docs.description === 'A demo library.', 'a valid docs file is read');
    assert(valid.docs.symbols.length === 2 && valid.docs.symbols[1].owner === 'FB_X', 'a symbol with an invalid folder is skipped, owner kept');
    assert(valid.docs.symbols[0].summary === 'Does things.' && valid.docs.symbols[0].declaration.includes('END_FUNCTION_BLOCK'), 'a docs symbol keeps its summary and exact declaration');
    assert(!parseDocs({ formatVersion: 2, library: 'L', symbols: [] }).docs, 'another docs format is refused');
    assert(!parseDocs({ formatVersion: 1, library: 'L' }).docs, 'docs without a symbols array are refused');
    assert(!parseDocs({ formatVersion: 1, library: '', symbols: [] }).docs, 'docs without a library name are refused');
    // R25 phase 2: an optional tcpkg package, display-only.
    const withPackage = parseDocs({ formatVersion: 1, library: 'L', package: ' TF6310.TcpIp.XAE ', symbols: [] });
    assert(withPackage.docs && withPackage.docs.package === 'TF6310.TcpIp.XAE', 'a non-empty package string is trimmed and kept');
    for (const value of ['', '   ', 42, null, { id: 'x' }]) {
        const parsed = parseDocs({ formatVersion: 1, library: 'L', package: value, symbols: [] });
        assert(parsed.docs && !('package' in parsed.docs), `a package of ${JSON.stringify(value)} is ignored`);
    }

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stublib-docs-'));
    try {
        const bad = path.join(temp, 'Bad.docs.json');
        fs.writeFileSync(bad, '{ not json');
        const read = readDocsFile(bad);
        assert(!read.docs && /not valid JSON/.test(read.problem || ''), 'an unparsable docs file says so');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function scanSource() {
    const symbols = stlibSymbols(demoStlib());
    const names = byName(symbols);
    assert(names.get('FB_Demo') && !names.has('FB_DEMO'), 'the source supplies the spelling, not the upper-cased manifest name');
    assert(names.get('F_Add')?.kind === 'FUNCTION' && names.get('F_Add')?.folder === 'POU', 'a function is a POU FUNCTION');
    assert(names.get('ST_Ref')?.kind === 'STRUCT' && names.get('ST_Ref')?.folder === 'DUT', 'a struct is a DUT STRUCT');
    assert(names.get('E_Mode')?.kind === 'ENUM' && names.get('E_Mode')?.declaration.includes('eRun := 5'), 'a one-line enum keeps its values');
    assert(names.get('U_Bits')?.kind === 'UNION' && names.get('T_Alias')?.kind === 'ALIAS', 'a union and an alias keep their kinds');
    assert(names.get('I_Demo')?.folder === 'ITF' && names.get('I_Demo')?.kind === 'INTERFACE', 'an interface is an ITF INTERFACE');
    assert(names.get('DoIt')?.owner === 'FB_Demo' && names.get('DoIt')?.folder === 'POU' && names.get('DoIt')?.kind === 'METHOD',
        'a method carries its owner and folder');
    assert(names.get('Speed')?.owner === 'FB_Demo' && names.get('Speed')?.kind === 'PROPERTY', 'a property carries its owner');
    assert(names.get('Run')?.owner === 'I_Demo' && names.get('Run')?.folder === 'ITF' && names.get('Run')?.kind === 'METHOD',
        'an interface method is a member of the interface');
    assert(names.get('gCounter')?.folder === 'GVL' && names.get('gCounter')?.kind === 'GLOBAL_VARIABLE'
        && names.get('gFlag')?.declaration === 'gFlag : BOOL;', 'globals are GVL GLOBAL_VARIABLEs from VAR_GLOBAL');
    assert(names.get('gText')?.declaration === "gText : STRING(20) := 'a;b';", 'a semicolon inside a string does not split a global');
    assert(names.get('gEscaped')?.declaration === "gEscaped : STRING(40) := 'It$'s;a';",
        'a `$`-escaped quote inside a string does not end it early');
    assert(!names.get('InComment') && !names.get('Nope'), 'a block keyword or name inside a comment is not a declaration');
    const fb = names.get('FB_Demo').declaration;
    assert(fb.includes('VAR_INPUT') && fb.includes('VAR_OUTPUT') && !fb.includes('DoIt := nX > 0'), 'a block declaration holds its pins, not its body');
    assert(names.get('DoIt').declaration.includes('nX : DINT') && !names.get('DoIt').declaration.includes('DoIt := nX'), 'a method declaration holds its pins, not its body');
    assert(names.get('F_MISSING') && names.get('F_MISSING').kind === 'FUNCTION', 'a manifest entry the scan missed is still listed');
    const masked = maskComments("a := 'x(* y'; (* c *) b; // tail");
    assert(masked.includes("'x(* y'") && masked.includes('b;') && !masked.includes(' c ') && !masked.includes('tail'),
        'comments are masked, a comment marker in a string is not');
}

async function folderMode() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stublib-folder-'));
    try {
        const stlib = demoStlib();
        fs.writeFileSync(path.join(temp, 'WithDocs.stlib'), JSON.stringify(stlib));
        fs.writeFileSync(path.join(temp, 'WithDocs.docs.json'), JSON.stringify({
            formatVersion: 1, library: 'WithDocs', description: 'Docs are present.', docUrl: 'https://example.invalid/withdocs',
            symbols: [{ name: 'FB_Demo', folder: 'POU', kind: 'FUNCTION_BLOCK', declaration: 'FUNCTION_BLOCK FB_Demo\nVAR_INPUT\n    bRun : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK', summary: 'From docs.' }]
        }));
        fs.writeFileSync(path.join(temp, 'Old.stlib'), JSON.stringify({ ...stlib, manifest: { ...stlib.manifest, name: 'Old', version: '0.3.0' } }));

        const catalog = await loadCatalog({ folder: temp });
        assert(catalog.source === 'folder' && catalog.libraries.length === 2, `a folder is read as its .stlib files (${catalog.libraries.map((l) => l.name)})`);
        const withDocsLib = catalog.find('withdocs');
        const oldLib = catalog.find('Old');
        assert(withDocsLib && oldLib, 'library lookup is case-insensitive');
        const docs = await catalog.docsOf(withDocsLib);
        assert(docs.docs && docs.docs.description === 'Docs are present.', 'a docs file beside the pack is used');
        const fromDocs = await catalog.symbolsOf(withDocsLib);
        assert(fromDocs.fromDocs === true && fromDocs.symbols[0].summary === 'From docs.', 'a pack with docs reads its symbols from them');
        const fromOld = await catalog.symbolsOf(oldLib);
        assert(fromOld.fromDocs === false && fromOld.symbols.some((s) => s.name === 'FB_Demo'), 'a pack with no docs uses the manifest + source');
        assert(await catalog.versionOf(oldLib) === '0.3.0', 'the folder mode reads the pack version from its manifest');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

async function downloadMode() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stublib-download-'));
    try {
        const docsJson = Buffer.from(JSON.stringify({
            formatVersion: 1, library: 'LibDocs', description: 'Documented library.', docUrl: 'https://example.invalid/libdocs',
            symbols: [
                {
                    name: 'FB_Doc', folder: 'POU', kind: 'FUNCTION_BLOCK', summary: 'Documented block.',
                    declaration: 'FUNCTION_BLOCK FB_Doc\nVAR_INPUT\n    bRun : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK'
                }
            ]
        }));
        const docsPack = Buffer.from(JSON.stringify(demoStlib()));
        const oldPack = Buffer.from(JSON.stringify(demoStlib()));
        const index = {
            formatVersion: 1,
            packVersion: '0.4.0',
            libraries: {
                LibDocs: { file: 'LibDocs.stlib', sha256: sha(docsPack), dependencies: [], stlibFormatVersion: 1,
                    category: { id: 'motion', label: 'Motion control', phase: 2 },
                    docs: { file: 'LibDocs.docs.json', sha256: sha(docsJson) } },
                LibOld: { file: 'LibOld.stlib', sha256: sha(oldPack), dependencies: ['LibDocs'], stlibFormatVersion: 1,
                    category: 'system' }
            }
        };
        const files = new Map([
            [INDEX_URL, Buffer.from(JSON.stringify(index))],
            [`${BASE}LibDocs.stlib`, docsPack],
            [`${BASE}LibOld.stlib`, oldPack],
            [`${BASE}LibDocs.docs.json`, docsJson]
        ]);
        const fetchImpl = fakeFetch(files);
        const cacheDir = path.join(temp, 'cache');
        const now = 2_000_000_000_000;
        const options = { cacheDir, indexUrl: INDEX_URL, fetchImpl, now };

        const catalog = await loadCatalog(options);
        assert(fetchImpl.calls.length === 1 && fetchImpl.calls[0] === INDEX_URL, `opening the catalog fetches only the index (${fetchImpl.calls})`);
        assert(catalog.packVersion === '0.4.0' && catalog.libraries.length === 2, 'the catalog has both index libraries and the pack version');
        const docsLib = catalog.find('LibDocs');
        const oldLib = catalog.find('LibOld');
        assert(docsLib.category && docsLib.category.id === 'motion' && docsLib.category.label === 'Motion control'
            && docsLib.category.phase === 2 && docsLib.dependencies.length === 0 && oldLib.dependencies[0] === 'LibDocs',
            `the index category object is kept and a plain string is normalized (${JSON.stringify(docsLib.category)})`);
        assert(oldLib.category && oldLib.category.id === 'system' && oldLib.category.label === 'System',
            'a plain-string category is normalized to {id, label}');

        fetchImpl.calls.length = 0;
        const docs = await catalog.docsOf(docsLib);
        assert(docs.docs && docs.docs.description === 'Documented library.', 'a docs file is downloaded and read');
        assert(fetchImpl.calls.length === 1 && fetchImpl.calls[0] === `${BASE}LibDocs.docs.json`,
            `reading docs fetches the docs file and no .stlib (${fetchImpl.calls})`);
        const docsSymbols = await catalog.symbolsOf(docsLib);
        assert(docsSymbols.fromDocs === true && docsSymbols.symbols[0].summary === 'Documented block.', 'with docs, symbols come from the docs');
        assert(!fetchImpl.calls.some((url) => url.endsWith('LibDocs.stlib')), 'a search with docs never downloads the .stlib');

        fetchImpl.calls.length = 0;
        const oldSymbols = await catalog.symbolsOf(oldLib);
        assert(oldSymbols.fromDocs === false && oldSymbols.symbols.some((s) => s.name === 'FB_Demo'), 'a pack without docs falls back to the .stlib manifest + source');
        assert(fetchImpl.calls.length === 1 && fetchImpl.calls[0] === `${BASE}LibOld.stlib`, `the fallback downloads that pack, once (${fetchImpl.calls})`);
        const again = await catalog.symbolsOf(oldLib);
        assert(again.symbols.length === oldSymbols.symbols.length && fetchImpl.calls.length === 1, 'the second read uses the cache');

        fetchImpl.calls.length = 0;
        const cached = await loadCatalog({ ...options, now: now + 60_000 });
        assert(cached.libraries.length === 2 && fetchImpl.calls.length === 0, 'within a day the cached index is used without a fetch');

        fetchImpl.offline = true;
        fetchImpl.calls.length = 0;
        const offline = await loadCatalog({ ...options, now: now + 2 * 24 * 3600 * 1000 });
        assert(offline.libraries.length === 2 && /could not refresh the pack index/.test(offline.notes.join(' ')),
            `offline after a day: the cached index is kept, with a note (${offline.notes})`);
        fetchImpl.offline = false;

        fetchImpl.calls.length = 0;
        const off = await loadCatalog({ ...options, mode: 'off' });
        assert(off.libraries.length === 2 && fetchImpl.calls.length === 0, 'off mode reads the cached index and fetches nothing');
        assert((await off.docsOf(off.find('LibOld'))).docs === null, 'off mode has no docs for a library whose docs are not cached');
        assert((await off.symbolsOf(off.find('LibOld'))).symbols.length > 0, 'off mode still reads a cached pack');

        // A docs file whose bytes do not match the index is refused; the pack itself still works.
        const badCache = path.join(temp, 'bad-cache');
        const badIndex = { ...index, packVersion: '0.4.1', libraries: { ...index.libraries,
            LibDocs: { ...index.libraries.LibDocs, docs: { file: 'LibDocs.docs.json', sha256: '0'.repeat(64) } } } };
        const badFetch = fakeFetch(new Map([
            [INDEX_URL, Buffer.from(JSON.stringify(badIndex))],
            [`${BASE}LibDocs.stlib`, docsPack],
            [`${BASE}LibDocs.docs.json`, docsJson]
        ]));
        const badCatalog = await loadCatalog({ cacheDir: badCache, indexUrl: INDEX_URL, fetchImpl: badFetch, now });
        const badDocs = await badCatalog.docsOf(badCatalog.find('LibDocs'));
        assert(!badDocs.docs && /does not match the pack index/.test(badDocs.note), `a docs file that does not match its SHA-256 is refused (${badDocs.note})`);
        const badSymbols = await badCatalog.symbolsOf(badCatalog.find('LibDocs'));
        assert(badSymbols.fromDocs === false && badSymbols.symbols.length > 0 && badFetch.calls.some((url) => url.endsWith('LibDocs.stlib')),
            'after a docs failure the pack is still read from its .stlib');

        // One failed fetch stops the rest of that catalog from trying the network again.
        const flakyFetch = fakeFetch(new Map([[INDEX_URL, Buffer.from(JSON.stringify(index))]]));
        flakyFetch.fail = true;
        const flaky = await loadCatalog({ cacheDir: path.join(temp, 'flaky-cache'), indexUrl: INDEX_URL, fetchImpl: flakyFetch, now });
        const flakyDocs = await flaky.docsOf(flaky.find('LibDocs'));
        assert(!flakyDocs.docs && /could not fetch LibDocs's docs/.test(flakyDocs.note), 'a failed docs fetch is a note');
        const flakyOld = await flaky.symbolsOf(flaky.find('LibOld'));
        assert(flakyOld.symbols.length === 0 && !flakyFetch.calls.some((url) => url.endsWith('LibOld.stlib')),
            `after a network failure the catalog stops fetching (${flakyFetch.calls})`);

        // Cached docs are verified against the index, never trusted merely because they exist.
        const tamperCache = path.join(temp, 'tamper-cache');
        const tamperFetch = fakeFetch(files);
        const first = await loadCatalog({ cacheDir: tamperCache, indexUrl: INDEX_URL, fetchImpl: tamperFetch, now });
        await first.docsOf(first.find('LibDocs'));
        const cachedDocs = path.join(tamperCache, '0.4.0', 'LibDocs', 'LibDocs.docs.json');
        assert(fs.existsSync(cachedDocs), 'the docs file is cached in the pack folder');
        fs.writeFileSync(cachedDocs, '{"formatVersion":1,"library":"Tampered","symbols":[]}');
        const offCatalog = await loadCatalog({ ...options, cacheDir: tamperCache, mode: 'off' });
        const callsBefore = tamperFetch.calls.length;
        const tampered = await offCatalog.docsOf(offCatalog.find('LibDocs'));
        assert(!tampered.docs && tamperFetch.calls.length === callsBefore,
            'off mode does not use a cached docs file that no longer matches the index, and fetches nothing');
        const downloadAgain = await loadCatalog({ cacheDir: tamperCache, indexUrl: INDEX_URL, fetchImpl: tamperFetch, now });
        const restored = await downloadAgain.docsOf(downloadAgain.find('LibDocs'));
        assert(restored.docs && restored.docs.library === 'LibDocs' && tamperFetch.calls.includes(`${BASE}LibDocs.docs.json`),
            'a tampered cached docs file is downloaded and checked again');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

async function pathComponents() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stublib-path-'));
    try {
        for (const version of ['.', '..']) {
            let threw = false;
            try {
                packFolder({ packVersion: version }, 'Lib', temp);
            } catch {
                threw = true;
            }
            assert(threw, `a pack version of "${version}" is refused`);
        }
        for (const file of ['.', '..']) {
            let threw = false;
            try {
                await ensureDocs({ packVersion: '1' }, 'Lib', { docs: { file, sha256: '0'.repeat(64) } }, temp, INDEX_URL, fakeFetch(new Map()));
            } catch (e) {
                threw = /unexpected docs file name/.test(String(e && e.message));
            }
            assert(threw, `a docs file named "${file}" is refused`);
        }
        assert(fs.readdirSync(temp).length === 0, 'a refused path component writes nothing');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function helpers() {
    assert(tokensOf('read a drive parameter over SoE').join(',') === 'drive,parameter,soe,so', 'task words are lower-cased and stopwords dropped');
    assert(closeNames(['MC_Power', 'MC_Reset', 'TC_SoE'], 'MC_Pwer')[0] === 'MC_Power', 'close names find the near miss');
}

(async () => {
    docsParsing();
    scanSource();
    helpers();
    await folderMode();
    await downloadMode();
    await pathComponents();
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll stub library checks passed.');
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
