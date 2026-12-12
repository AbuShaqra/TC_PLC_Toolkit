/**
 * @file test_mcp_library_tools.js
 * @description R24's MCP library tools (src/mcp/libraryTools.js) without VS Code or network: all five
 * over a temporary pack cache and a fake fetch, with one library that has docs and one without, a
 * `.plcproj` referencing one of them, category/keyword filters, limits, Library.Symbol, unknown names,
 * `off` mode (no download at all), and the "stub declarations, no behaviour" wording.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createLibraryTools, parseSymbolQuery } = require('../src/mcp/libraryTools');
const { envName } = require('../src/mcp/settings');
const { makeLibraryZip } = require('./_libraryArchive');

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

function fakeFetch(files) {
    const impl = async (url) => {
        impl.calls.push(String(url));
        if (impl.offline) throw new Error('getaddrinfo ENOTFOUND');
        const data = files.get(String(url));
        if (!data) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
        return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
    };
    impl.calls = [];
    impl.offline = false;
    return impl;
}

/** A `.stlib` read by the old-pack fallback: FB_Demo with DoIt/Speed, a struct, an enum and globals. */
function oldStlib(name) {
    return {
        formatVersion: 1,
        manifest: {
            name,
            version: '0.3.0',
            functions: [],
            functionBlocks: [{ name: 'FB_DEMO', methods: [{ name: 'DOIT' }], properties: [{ name: 'SPEED' }] }],
            interfaces: [],
            types: [{ name: 'ST_Ref', kind: 'struct' }],
            globals: [{ name: 'GFLAG', type: 'BOOL' }]
        },
        sources: [{
            fileName: `${name}.st`,
            source: `TYPE ST_Ref :
STRUCT
    nId : UDINT;
END_STRUCT
END_TYPE

FUNCTION_BLOCK FB_Demo
VAR_INPUT
    bRun : BOOL;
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

VAR_GLOBAL
    gFlag : BOOL;
END_VAR
`
        }]
    };
}

function docsFor(library, description, docUrl, symbols, packageName) {
    return {
        formatVersion: 1,
        library,
        description,
        docUrl,
        ...(packageName ? { package: packageName } : {}),
        symbols: symbols.map((symbol) => ({
            folder: 'POU',
            kind: 'FUNCTION_BLOCK',
            ...symbol
        }))
    };
}

async function tool(tools, name, args, ctx = { cancelled: () => false, onCancelled: () => undefined }) {
    const found = tools.find((t) => t.name === name);
    assert(found !== undefined, `${name} is offered`);
    return found.run(args || {}, ctx);
}

async function main() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-mcp-libs-'));
    const cacheDir = path.join(root, '.cache');
    try {
        const plcproj = path.join(root, 'Demo.plcproj');
        fs.writeFileSync(plcproj, `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <ItemGroup>
    <PlaceholderReference Include="LibDocs">
      <DefaultResolution>LibDocs, * (Some Vendor)</DefaultResolution>
      <Namespace>LibDocs</Namespace>
    </PlaceholderReference>
  </ItemGroup>
</Project>
`, 'utf8');

        const docsPack = Buffer.from(JSON.stringify(oldStlib('LibDocs')));
        const thirdPack = Buffer.from(JSON.stringify(oldStlib('LibThird')));
        const oldPack = Buffer.from(JSON.stringify(oldStlib('LibOld')));
        // R25 phase 2: a not-installed library whose docs name its tcpkg package.
        const pkgPack = Buffer.from(JSON.stringify(oldStlib('LibPkg')));
        const docsJson = Buffer.from(JSON.stringify(docsFor('LibDocs', 'Documented motion library.', 'https://example.invalid/libdocs', [
            { name: 'FB_Doc', summary: 'Documented block.', declaration: 'FUNCTION_BLOCK FB_Doc\nVAR_INPUT\n    bRun : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK' },
            { name: 'MC_Move', summary: 'Moves an axis.', declaration: 'FUNCTION_BLOCK MC_Move\nVAR_INPUT\n    bExecute : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK' },
            { name: 'FB_B', summary: 'A second block.', declaration: 'FUNCTION_BLOCK FB_B\nEND_FUNCTION_BLOCK' },
            { name: 'Init', kind: 'METHOD', owner: 'FB_Doc', declaration: 'METHOD Init' },
            { name: 'Init', kind: 'METHOD', owner: 'FB_B', declaration: 'METHOD Init' }
        ])));
        const thirdJson = Buffer.from(JSON.stringify(docsFor('LibThird', 'Another motion library.', 'https://example.invalid/libthird', [
            { name: 'MC_Move', summary: 'Moves an axis, too.', declaration: 'FUNCTION_BLOCK MC_Move\nVAR_INPUT\n    bGo : BOOL;\nEND_VAR\nEND_FUNCTION_BLOCK' },
            { name: 'ST_Third', folder: 'DUT', kind: 'STRUCT', declaration: 'TYPE ST_Third :\nSTRUCT\n    n : INT;\nEND_STRUCT\nEND_TYPE' },
            { name: 'GVL_Third', folder: 'GVL', kind: 'GLOBAL_VARIABLE', declaration: 'gThird : BOOL;' }
        ])));
        const pkgJson = Buffer.from(JSON.stringify(docsFor('LibPkg', 'A package-installed motion library.', 'https://example.invalid/libpkg', [
            { name: 'MC_Drive', summary: 'Moves an axis.', declaration: 'FUNCTION_BLOCK MC_Drive\nEND_FUNCTION_BLOCK' }
        ], 'TF6310.TcpIp.XAE')));
        const index = {
            formatVersion: 1,
            packVersion: '0.4.0',
            libraries: {
                LibDocs: { file: 'LibDocs.stlib', sha256: sha(docsPack), dependencies: [], stlibFormatVersion: 1, libraryVersion: '3.3.75.0',
                    category: { id: 'motion', label: 'Motion control', phase: 2 },
                    docs: { file: 'LibDocs.docs.json', sha256: sha(docsJson) } },
                LibThird: { file: 'LibThird.stlib', sha256: sha(thirdPack), dependencies: [], stlibFormatVersion: 1,
                    category: { id: 'motion', label: 'Motion control', phase: 2 },
                    docs: { file: 'LibThird.docs.json', sha256: sha(thirdJson) } },
                LibOld: { file: 'LibOld.stlib', sha256: sha(oldPack), dependencies: ['LibDocs'], stlibFormatVersion: 1,
                    category: { id: 'system', label: 'System', phase: 1 } },
                LibPkg: { file: 'LibPkg.stlib', sha256: sha(pkgPack), dependencies: [], stlibFormatVersion: 1,
                    category: { id: 'motion', label: 'Motion control', phase: 2 },
                    docs: { file: 'LibPkg.docs.json', sha256: sha(pkgJson) } }
            }
        };
        const files = new Map([
            [INDEX_URL, Buffer.from(JSON.stringify(index))],
            [`${BASE}LibDocs.stlib`, docsPack],
            [`${BASE}LibThird.stlib`, thirdPack],
            [`${BASE}LibOld.stlib`, oldPack],
            [`${BASE}LibPkg.stlib`, pkgPack],
            [`${BASE}LibDocs.docs.json`, docsJson],
            [`${BASE}LibThird.docs.json`, thirdJson],
            [`${BASE}LibPkg.docs.json`, pkgJson]
        ]);
        const fetchImpl = fakeFetch(files);
        const now = 3_000_000_000_000;
        const installed = path.join(root, '.installed');
        fs.mkdirSync(path.join(installed, 'Acme', 'LibThird', '1.0.0'), { recursive: true });
        fs.writeFileSync(path.join(installed, 'Acme', 'LibThird', '1.0.0', 'libthird.library'), makeLibraryZip([
            'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'LibThird', 'Version', '1.0.0',
            'Placeholder', 'LibThird', 'Description', 'An installed library.', 'Library Manager'
        ]));
        const discovery = { projects: [{ name: 'Demo', dir: root, plcprojPath: plcproj, objectFiles: [] }], outsideProjects: 0 };
        const makeTools = (settingsEnv = {}, overrides = {}) => createLibraryTools({
            root: async () => root,
            projects: async () => discovery,
            settingsEnv,
            configDir: () => path.join(root, '.no-config'),
            cacheDir,
            indexUrl: INDEX_URL,
            fetchImpl,
            now,
            platform: 'linux',
            processEnv: {},
            ...overrides
        });
        const tools = makeTools();

        // ---- list_libraries ----
        const listed = await tool(tools, 'list_libraries', {});
        assert(/LibDocs/.test(listed) && /LibOld/.test(listed) && /LibThird/.test(listed), 'list_libraries lists the index libraries');
        assert(/Documented motion library\./.test(listed) && /\[Motion control\]/.test(listed), 'a library with docs shows its description and category label');
        assert(/Depends on|depends on: LibDocs/.test(listed), 'dependencies are shown');
        assert(/stub declarations/.test(listed) && /no behaviour/.test(listed), 'list_libraries says the declarations are stubs');
        const byCategory = await tool(tools, 'list_libraries', { category: 'MOTION-CONTROL' });
        assert(/LibDocs/.test(byCategory) && /LibThird/.test(byCategory) && !/LibOld/.test(byCategory), 'category filtering matches an id or label, case-insensitively');
        const byId = await tool(tools, 'list_libraries', { category: 'motion' });
        assert(/LibDocs/.test(byId) && /LibThird/.test(byId) && !/LibOld/.test(byId), 'the category id matches');
        const byLabel = await tool(tools, 'list_libraries', { category: 'Motion control' });
        assert(/LibDocs/.test(byLabel) && /LibThird/.test(byLabel) && !/LibOld/.test(byLabel), 'a category label matches too');
        const byKeyword = await tool(tools, 'list_libraries', { keyword: 'another motion' });
        assert(/LibThird/.test(byKeyword) && !/LibDocs/.test(byKeyword), 'keyword filtering matches the description');
        const limited = await tool(tools, 'list_libraries', { limit: 1 });
        assert(/3 more match/.test(limited), 'a limit says how many more match');

        // ---- find_library_symbol ----
        const found = await tool(tools, 'find_library_symbol', { name: 'FB_Doc' });
        assert(/1 declaration\(s\) of "FB_Doc"/.test(found) && /LibDocs\s+POU\s+FUNCTION_BLOCK\s+FB_Doc/.test(found), 'find_library_symbol finds a docs symbol with its folder and kind');
        const qualified = await tool(tools, 'find_library_symbol', { name: 'libdocs.fb_doc' });
        assert(/LibDocs\s+POU\s+FUNCTION_BLOCK\s+FB_Doc/.test(qualified), 'Library.Symbol is accepted, case-insensitively');
        const narrowed = await tool(tools, 'find_library_symbol', { name: 'FB_Demo', library: 'LibOld' });
        assert(/LibOld\s+POU\s+FUNCTION_BLOCK\s+FB_Demo/.test(narrowed), 'a pack without docs is searched from its .stlib');
        const member = await tool(tools, 'find_library_symbol', { name: 'DoIt', library: 'LibOld' });
        assert(/owner: FB_Demo/.test(member), 'a member hit names its owner');
        const ownerMember = await tool(tools, 'find_library_symbol', { name: 'FB_Demo.DoIt' });
        assert(/LibOld\s+POU\s+METHOD\s+DoIt/.test(ownerMember), 'Owner.Member is found when the prefix is not a library name');
        const initHits = await tool(tools, 'find_library_symbol', { name: 'Init', library: 'LibDocs' });
        assert(/2 declaration\(s\)/.test(initHits) && initHits.indexOf('owner: FB_B') < initHits.indexOf('owner: FB_Doc'),
            'member hits are sorted by owner for a stable result');
        const many = await tool(tools, 'find_library_symbol', { name: 'MC_Move' });
        assert(/2 declaration\(s\)/.test(many) && /LibDocs/.test(many) && /LibThird/.test(many), 'a symbol in several libraries lists every hit');
        const manyLimited = await tool(tools, 'find_library_symbol', { name: 'MC_Move', limit: 1 });
        assert(/1 more match/.test(manyLimited), 'find_library_symbol says how many more match');
        const unknownSymbol = await tool(tools, 'find_library_symbol', { name: 'MC_Nope', library: 'LibDocs' });
        assert(/No library declares "MC_Nope"/.test(unknownSymbol) && /Did you mean/.test(unknownSymbol), 'an unknown symbol offers close names');
        const unknownLibrary = await tool(tools, 'find_library_symbol', { name: 'MC_Move', library: 'LibDcos' });
        assert(/No library "LibDcos"/.test(unknownLibrary) && /Did you mean: LibDocs/.test(unknownLibrary), 'an unknown library offers close names');
        assert(/stub declarations/.test(found), 'find_library_symbol says the declarations are stubs');

        // ---- get_library ----
        const details = await tool(tools, 'get_library', { library: 'LibDocs' });
        assert(/Library LibDocs \(pack version 0\.4\.0\)/.test(details), 'get_library names the pack version');
        assert(/Describes library version: 3\.3\.75\.0/.test(details) && (listed.match(/describes library version/g) || []).length === 1, 'get_library and list_libraries give the library version a pack describes, where it is known');
        assert(/Description: Documented motion library\./.test(details) && /Public page: https:\/\/example\.invalid\/libdocs/.test(details),
            'get_library shows the docs description and public page');
        assert(/POU \(5\):/.test(details) && /FB_Doc/.test(details) && /MC_Move/.test(details), 'get_library groups contents by folder with counts and names');
        assert(/stub declarations/.test(details) && /no behaviour/.test(details), 'get_library says the declarations are stubs');
        const oldDetails = await tool(tools, 'get_library', { library: 'LibOld' });
        assert(/LibOld/.test(oldDetails) && /this pack has no docs/.test(oldDetails) && /FB_Demo/.test(oldDetails),
            'get_library reads a pack without docs from its .stlib and says docs are missing');
        assert(/DUT \(1\)/.test(oldDetails) && /GVL \(1\)/.test(oldDetails), 'the old pack lists its DUT and GVL symbols');
        const noLibrary = await tool(tools, 'get_library', { library: 'LibDcos' });
        assert(/No library "LibDcos"/.test(noLibrary) && /Did you mean: LibDocs/.test(noLibrary), 'get_library offers close names');

        // ---- get_library_symbol ----
        const symbol = await tool(tools, 'get_library_symbol', { name: 'FB_Doc', library: 'LibDocs' });
        assert(/Library: LibDocs \(pack version 0\.4\.0\)/.test(symbol) && /Folder: POU/.test(symbol) && /Kind: FUNCTION_BLOCK/.test(symbol),
            'get_library_symbol shows library, folder and kind');
        assert(/Summary: Documented block\./.test(symbol) && /Public page: https:\/\/example\.invalid\/libdocs/.test(symbol), 'the docs summary and link are shown');
        assert(/Declaration:\nFUNCTION_BLOCK FB_Doc\nVAR_INPUT\n {4}bRun : BOOL;/.test(symbol), 'the exact declaration is printed');
        assert(/stub declaration \(no behaviour\)/.test(symbol), 'get_library_symbol says it is a stub with no behaviour');
        const oldSymbol = await tool(tools, 'get_library_symbol', { name: 'DoIt', library: 'LibOld' });
        assert(/Owner: FB_Demo/.test(oldSymbol) && /METHOD DoIt : BOOL/.test(oldSymbol) && /nX : DINT/.test(oldSymbol),
            'a member of an old pack shows its owner and its source-extracted declaration');
        const ambiguous = await tool(tools, 'get_library_symbol', { name: 'MC_Move' });
        assert(/is declared 2 times/.test(ambiguous) && /Owner\.Member/.test(ambiguous), 'get_library_symbol lists an ambiguous symbol and says how to disambiguate');
        assert(/stub declarations/.test(ambiguous), 'the ambiguous result says the declarations are stubs');
        const twoInits = await tool(tools, 'get_library_symbol', { name: 'Init', library: 'LibDocs' });
        assert(/is declared 2 times/.test(twoInits) && /owner: FB_B/.test(twoInits) && /owner: FB_Doc/.test(twoInits),
            'two FBs declaring Init are both listed under an explicit library');
        assert(twoInits.indexOf('owner: FB_B') < twoInits.indexOf('owner: FB_Doc'), 'ambiguous hits are sorted by owner');
        const ownerInit = await tool(tools, 'get_library_symbol', { name: 'FB_Doc.Init', library: 'LibDocs' });
        assert(/Symbol: Init/.test(ownerInit) && /Owner: FB_Doc/.test(ownerInit) && !/is declared/.test(ownerInit),
            'Owner.Member under an explicit library selects one member');
        const ownerInitNoLibrary = await tool(tools, 'get_library_symbol', { name: 'FB_B.Init' });
        assert(/Owner: FB_B/.test(ownerInitNoLibrary) && !/is declared/.test(ownerInitNoLibrary),
            'Owner.Member without a library selects one member');
        const fullyQualified = await tool(tools, 'get_library_symbol', { name: 'LibDocs.FB_B.Init' });
        assert(/Library: LibDocs/.test(fullyQualified) && /Owner: FB_B/.test(fullyQualified),
            'Library.Owner.Member selects one member');
        const noSymbol = await tool(tools, 'get_library_symbol', { name: 'MC_Nope', library: 'LibDocs' });
        assert(/No library declares "MC_Nope"/.test(noSymbol) && /stub declarations/.test(noSymbol), 'a no-hit result says the declarations are stubs');

        // ---- suggest_libraries ----
        const suggested = await tool(tools, 'suggest_libraries', { task: 'move an axis' });
        assert(/Libraries for "move an axis"/.test(suggested) && /LibDocs/.test(suggested), 'suggest_libraries ranks a library by its symbol names and summaries');
        assert(/installed state unknown/.test(suggested) && /Installed state: unknown/.test(suggested),
            'without a readable store the installed state is unknown');
        assert(/No installed-libraries folder is configured for this platform/.test(suggested),
            'without detection the store report says the folder must be configured');
        assert(/stub declarations/.test(suggested), 'suggest_libraries says the declarations are stubs');
        const storeTools = makeTools({ [envName('tcToolkit.libraries.managedLibrariesPath')]: installed });
        const withStore = await tool(storeTools, 'suggest_libraries', { task: 'motion axis system' });
        const blocks = withStore.split(/\n(?=\d+\. )/);
        const blockOf = (name) => blocks.find((block) => block.includes(` ${name} `)) || '';
        assert(/already referenced by a \.plcproj/.test(blockOf('LibDocs')), 'a library the .plcproj references is marked');
        assert(/installed, add it in XAE's Library Manager/.test(blockOf('LibThird')), 'an installed library is marked as installed');
        assert(/\bnot installed\b/.test(blockOf('LibOld')), 'a library that is not installed is marked as such');
        assert(/Installed state: read from .*\.installed/.test(withStore), 'the result names the installed-library store it read');
        // Not Windows: the tool adds no tcpkg suggestion and no note.
        assert(!/install with:|find the package with:|tcpkg was not found/.test(withStore),
            'off Windows suggest_libraries adds no tcpkg suggestion or note');

        // R25 phase 2: a not-installed library's state line carries the command that would install it.
        // tcpkg is located from the setting; the injected isFile keeps this hermetic on any host.
        const fakeTcpkg = 'C:\\Fake\\TcPkg\\TcPkg.exe';
        const winTools = makeTools({
            [envName('tcToolkit.libraries.managedLibrariesPath')]: installed,
            [envName('tcToolkit.libraries.tcpkgPath')]: fakeTcpkg
        }, { platform: 'win32', isFile: (candidate) => candidate === fakeTcpkg });
        const winSuggested = await tool(winTools, 'suggest_libraries', { task: 'move an axis system' });
        const winBlocks = winSuggested.split(/\n(?=\d+\. )/);
        const winBlockOf = (name) => winBlocks.find((entry) => entry.includes(` ${name} `)) || '';
        assert(/not installed — install with: .*install TF6310\.TcpIp\.XAE -y/.test(winBlockOf('LibPkg')),
            `a docs package names the exact install command, with the default -y (${winBlockOf('LibPkg')})`);
        const customArgs = makeTools({
            [envName('tcToolkit.libraries.managedLibrariesPath')]: installed,
            [envName('tcToolkit.libraries.tcpkgPath')]: fakeTcpkg,
            [envName('tcToolkit.libraries.tcpkgInstallArgs')]: '--bypass'
        }, { platform: 'win32', isFile: (candidate) => candidate === fakeTcpkg });
        const customOutput = await tool(customArgs, 'suggest_libraries', { task: 'move an axis system' });
        const customBlock = customOutput.split(/\n(?=\d+\. )/).find((entry) => entry.includes(' LibPkg ')) || '';
        assert(/install TF6310\.TcpIp\.XAE --bypass/.test(customBlock) && !/ -y\b/.test(customBlock),
            `the configured install arguments replace the -y default (${customBlock})`);
        assert(/not installed — find the package with: .* list LibOld/.test(winBlockOf('LibOld')),
            `without a package the answer prints the tcpkg list term (${winBlockOf('LibOld')})`);
        // The tool only prints commands: no command was run (there is nothing in it that spawns).
        assert(!/exit code|did not run/.test(winSuggested), 'suggest_libraries shows a command and never runs it');
        const winNoTcpkg = makeTools({
            [envName('tcToolkit.libraries.managedLibrariesPath')]: installed,
            [envName('tcToolkit.libraries.tcpkgPath')]: 'C:\\NoSuch\\TcPkg.exe'
        }, { platform: 'win32', isFile: () => false });
        const noTcpkgOutput = await tool(winNoTcpkg, 'suggest_libraries', { task: 'move an axis system' });
        const notFoundNotes = noTcpkgOutput.match(/tcpkg was not found; set tcToolkit\.libraries\.tcpkgPath/g) || [];
        assert(notFoundNotes.length === 1 && !/install with:/.test(noTcpkgOutput),
            'without tcpkg on Windows one note points at the setting and no command is printed');
        const suggestedLimited = await tool(storeTools, 'suggest_libraries', { task: 'move an axis', limit: 1 });
        assert(/more match/.test(suggestedLimited), 'suggest_libraries says how many more match');
        const noRoot = makeTools({}, { root: async () => { throw new Error('no root'); }, projects: async () => { throw new Error('no root'); } });
        const unknownState = await tool(noRoot, 'suggest_libraries', { task: 'move an axis' });
        assert(/Reference state: unknown \(no project root\)/.test(unknownState), 'without a project root the reference state is unknown');

        // ---- off mode: no download at all ----
        fetchImpl.calls.length = 0;
        const offTools = makeTools({ [envName('tcToolkit.tests.libraryStubs')]: 'off' });
        const offListed = await tool(offTools, 'list_libraries', {});
        assert(fetchImpl.calls.length === 0 && /Library stubs are off/.test(offListed), `off mode fetches nothing (${fetchImpl.calls})`);
        assert(/LibDocs/.test(offListed) && /Documented motion library\./.test(offListed), 'off mode uses the cached index and cached docs');
        const offSymbol = await tool(offTools, 'get_library_symbol', { name: 'FB_Demo', library: 'LibOld' });
        assert(fetchImpl.calls.length === 0 && /stub declaration \(no behaviour\)/.test(offSymbol), 'off mode reads a cached pack without fetching');

        // A cancelled request stops before any work, like the other tools.
        const cancelled = { cancelled: () => true, onCancelled: () => undefined };
        for (const [name, args] of [
            ['list_libraries', {}],
            ['find_library_symbol', { name: 'MC_Move' }],
            ['get_library', { library: 'LibDocs' }],
            ['get_library_symbol', { name: 'MC_Move' }],
            ['suggest_libraries', { task: 'move an axis' }]
        ]) {
            assert(await tool(tools, name, args, cancelled) === 'Cancelled.', `${name} honours cancellation`);
        }

        // A dotted folder-mode pack name: the longest library prefix wins.
        const dotted = /** @type {any} */ ({ libraries: [{ name: 'Foo.Bar', upper: 'FOO.BAR' }, { name: 'Foo', upper: 'FOO' }] });
        assert(JSON.stringify(parseSymbolQuery(dotted, 'Foo.Bar.Init', '')) === JSON.stringify({ library: 'Foo.Bar', symbol: 'Init' }),
            'a dotted pack name is matched as the longest library prefix');
        assert(JSON.stringify(parseSymbolQuery(dotted, 'Foo.Bar.Init', 'Foo.Bar')) === JSON.stringify({ library: 'Foo.Bar', symbol: 'Init' }),
            'an explicit dotted library prefix is stripped');
        assert(JSON.stringify(parseSymbolQuery(dotted, 'FB_A.Init', '')) === JSON.stringify({ library: '', symbol: 'FB_A.Init' }),
            'a prefix that names no library stays part of the symbol');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

main().then(
    () => {
        if (errors) {
            console.error(`\n${errors} assertion(s) failed`);
            process.exit(1);
        }
        console.log('\nAll MCP library tool assertions passed.');
    },
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
