/**
 * @file test_stub_packs.js
 * @description R23 library stub packs (src/core/stubPacks.js): which libraries a `.plcproj` references, the
 * pack index cached for a day and kept when a refresh fails, SHA-256 checks, a pack's dependencies coming with
 * it, `off` and a custom folder. Then end to end: a POU that uses a library block compiles and its test passes
 * through runProjectTests once a stub pack (built here with the bundled compiler) is served. All fetches are
 * fakes: no network. The end-to-end part skips when g++ is absent. Last, the "PLC Libraries" view's stub
 * definitions (src/core/stubCatalog.js): a library with no local types takes its pack's blocks and types, spelled
 * as the pack's source spells them; one with local types is left alone.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { stubPackDirs, stubPacksFor, referencedLibraries, stubVersionRelation, stubLibraryVersion } = require('../src/core/stubPacks');
const { stlibTypes, withStubTypes, fillTypes, catalogLibraryNames } = require('../src/core/stubCatalog');
const { runProjectTests } = require('../src/core/testRunner');
const { resolveGpp, thisMachine } = require('../src/gpp');

const ROOT = path.join(__dirname, '..');
const COMPILER = path.join(ROOT, 'resources/compiler/compiler.cjs');
const DIALECT = path.join(ROOT, 'resources/dialects/twincat3.json');
const INDEX_URL = 'https://example.invalid/stubs/releases/latest/download/index.json';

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

function plcproj(dir, refs, version = '*') {
    const blocks = refs.map((r) => `    <PlaceholderReference Include="${r}">\n      <DefaultResolution>${r}, ${version} (Some Vendor)</DefaultResolution>\n      <Namespace>${r}</Namespace>\n    </PlaceholderReference>`).join('\n');
    const file = path.join(dir, 'Demo.plcproj');
    fs.writeFileSync(file, `<?xml version="1.0" encoding="utf-8"?>\n<Project>\n  <ItemGroup>\n${blocks}\n  </ItemGroup>\n</Project>\n`);
    return file;
}

/** A fake fetch over `files` (url → Buffer); counts the requests. */
function fakeFetch(files) {
    const impl = async (url) => {
        impl.calls.push(String(url));
        const data = files.get(String(url));
        if (impl.offline) throw new Error('getaddrinfo ENOTFOUND');
        if (!data) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
        return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
    };
    impl.calls = [];
    impl.offline = false;
    return impl;
}

async function unit() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stubs-'));
    try {
        const proj = plcproj(temp, ['LibB', 'Unrelated']);
        const refs = referencedLibraries(proj);
        assert(refs.has('LIBB') && refs.has('UNRELATED') && !refs.has('LIBA'), `references read from the .plcproj (${[...refs]})`);

        const packA = Buffer.from('{"formatVersion":1,"manifest":{"name":"LibA"}}');
        const packB = Buffer.from('{"formatVersion":1,"manifest":{"name":"LibB"}}');
        const index = {
            formatVersion: 1, packVersion: '0.1.0',
            libraries: {
                LibA: { file: 'LibA.stlib', sha256: sha(packA), dependencies: [] },
                LibB: { file: 'LibB.stlib', sha256: sha(packB), dependencies: ['LibA'] },
                LibC: { file: 'LibC.stlib', sha256: 'x', dependencies: [] }
            }
        };
        const base = INDEX_URL.replace('index.json', '');
        const files = new Map([[INDEX_URL, Buffer.from(JSON.stringify(index))], [`${base}LibA.stlib`, packA], [`${base}LibB.stlib`, packB]]);
        const fetchImpl = fakeFetch(files);
        const cacheDir = path.join(temp, 'cache');
        const now = 1_000_000_000_000;
        const opts = { cacheDir, indexUrl: INDEX_URL, fetchImpl, now };

        const first = await stubPackDirs(proj, opts);
        assert(JSON.stringify(first.used) === '["LibA","LibB"]', `a referenced pack comes with its dependency, dependency first (${first.used})`);
        assert(first.dirs.every((d) => fs.existsSync(path.join(d, `${path.basename(d)}.stlib`))), 'one folder per pack, holding only that pack');
        assert(first.notes.length === 0, `no notes on a clean download (${first.notes})`);

        fetchImpl.calls.length = 0;
        const second = await stubPackDirs(proj, { ...opts, now: now + 60_000 });
        assert(fetchImpl.calls.length === 0 && second.used.length === 2, `a second run within a day fetches nothing (${fetchImpl.calls})`);

        fetchImpl.offline = true;
        const offline = await stubPackDirs(proj, { ...opts, now: now + 2 * 24 * 3600 * 1000 });
        assert(offline.used.length === 2 && /using the cached one/.test(offline.notes.join(' ')), `offline after a day: cached index and packs, with a note (${offline.notes})`);
        fetchImpl.offline = false;

        fs.writeFileSync(path.join(offline.dirs[1], 'LibB.stlib'), 'tampered');
        const healed = await stubPackDirs(proj, { ...opts, now: now + 60_000 });
        assert(fs.readFileSync(path.join(healed.dirs[1], 'LibB.stlib')).equals(packB), 'a cached pack that no longer matches its SHA-256 is downloaded again');

        files.set(`${base}LibB.stlib`, Buffer.from('not the indexed bytes'));
        fs.rmSync(path.join(cacheDir, '0.1.0', 'LibB'), { recursive: true });
        const bad = await stubPackDirs(proj, { ...opts, now: now + 60_000 });
        assert(!bad.used.includes('LibB') && /does not match the pack index/.test(bad.notes.join(' ')), `a download that does not match the index is refused (${bad.notes})`);

        const off = await stubPackDirs(proj, { ...opts, mode: 'off' });
        assert(off.dirs.length === 0, '`off` passes no packs');

        const own = path.join(temp, 'own');
        fs.mkdirSync(own);
        fs.writeFileSync(path.join(own, 'Mine.stlib'), '{}');
        const folder = await stubPackDirs(proj, { ...opts, folder: own });
        assert(folder.dirs.length === 1 && folder.dirs[0] === own && folder.used[0] === 'Mine', 'a custom folder is passed as it is, instead of downloading');

        const cyclic = { formatVersion: 1, packVersion: '0.1.1', libraries: {
            LibA: { file: 'LibA.stlib', sha256: sha(packA), dependencies: ['LibB', 'LibA'] },
            LibB: { file: 'LibB.stlib', sha256: sha(packB), dependencies: ['LibA'] } } };
        const loop = await stubPackDirs(proj, { cacheDir: path.join(temp, 'c3'), indexUrl: INDEX_URL, now,
            fetchImpl: fakeFetch(new Map([[INDEX_URL, Buffer.from(JSON.stringify(cyclic))], [`${base}LibA.stlib`, packA], [`${base}LibB.stlib`, packB]])) });
        assert(loop.used.length === 2, `a dependency cycle in the index (and a self-dependency) neither loops nor drops a pack (${loop.used})`);

        // The library version a pack describes (index `libraryVersion`, optional).
        const versioned = { ...index, libraries: { ...index.libraries, LibB: { ...index.libraries.LibB, libraryVersion: '3.3.75.0' } } };
        const at = async (version) => (await stubPackDirs(plcproj(temp, ['LibB'], version), { cacheDir: path.join(temp, 'c5'), indexUrl: INDEX_URL, now,
            fetchImpl: fakeFetch(new Map([[INDEX_URL, Buffer.from(JSON.stringify(versioned))], [`${base}LibA.stlib`, packA], [`${base}LibB.stlib`, packB]])) })).notes.join(' ');
        const older = await at('3.3.40.0');
        assert(/another version/.test(older) && /LibB \(stub 3\.3\.75\.0, project 3\.3\.40\.0\)/.test(older), `a run says when a stub describes another version than the project pins (${older})`);
        assert(await at('3.3.75') === '' && await at('*') === '', 'the same version, or the latest installed, gives no note');
        const cases = [['3.3.75.0', '3.3.75', 'same'], ['3.4', '3.3', 'other'], ['*', '3.3', 'latest'], ['newest', '3.3', 'latest'], ['3.3', '', 'unknown'], ['', '3.3', 'unknown'], ['3.3.40.0-rc1', '3.3.75.0', 'unknown'], ['4.0.0.0.1', '4.0.0.0', 'unknown']];
        assert(cases.every(([p, s, want]) => stubVersionRelation(p, s) === want), 'only two concrete versions are called the same or different');
        assert([{ toString: 1, valueOf: 1 }, 3.3, ['3.3.75.0'], '9'.repeat(400)].every((v) => stubLibraryVersion({ libraryVersion: v }) === ''), 'a malformed version in the index is ignored, and does not throw');
        const overridden = async (resolution) => {
            const file = plcproj(temp, ['LibB'], '3.3.75.0');
            fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('</Project>', `<ItemGroup><PlaceholderResolution Include="LibB"><Resolution>${resolution}</Resolution></PlaceholderResolution></ItemGroup></Project>`));
            return (await stubPackDirs(file, { cacheDir: path.join(temp, 'c5'), indexUrl: INDEX_URL, now, fetchImpl: fakeFetch(new Map()) })).notes.join(' ');
        };
        assert(/project 3\.3\.40\.0/.test(await overridden('LibB, 3.3.40.0 (Acme)')), 'the project\'s own resolution decides the version');
        await overridden('MyFork, 8.0.0 (Acme)');
        assert(referencedLibraries(path.join(temp, 'Demo.plcproj')).has('MYFORK'), 'the library the project puts in its place is referenced too, as the editor has it');
        assert(await overridden('MyFork, 8.0.0 (Acme)') === '', 'the version of another library, put in its place, is not compared');
        assert(stubLibraryVersion({ libraryVersion: '**3**' }) === '' && stubLibraryVersion({}) === '' && stubLibraryVersion(null) === '', 'a version the index does not give, or not as a version, is not shown');
        const versions = (await stubPacksFor(new Set(['LIBB']), { cacheDir: path.join(temp, 'c5'), indexUrl: INDEX_URL, now, fetchImpl: fakeFetch(new Map()) })).versions;
        assert(versions.get('LIBB') === '3.3.75.0' && !versions.has('LIBA'), 'stubPacksFor gives the versions the index knows');
        plcproj(temp, ['LibB', 'Unrelated']);

        const foreign = { ...index, platform: 'other' };
        const other = await stubPackDirs(proj, { cacheDir: path.join(temp, 'c4'), indexUrl: INDEX_URL, now,
            fetchImpl: fakeFetch(new Map([[INDEX_URL, Buffer.from(JSON.stringify(foreign))], [`${base}LibA.stlib`, packA], [`${base}LibB.stlib`, packB]])) });
        assert(other.used.length === 0 && /not TwinCAT 3/.test(other.notes.join(' ')), `an index of another platform is not used (${other.notes})`);

        const none = await stubPackDirs(proj, { cacheDir: path.join(temp, 'c2'), indexUrl: INDEX_URL, fetchImpl: fakeFetch(new Map()), now });
        assert(none.dirs.length === 0 && /running without library stubs/.test(none.notes.join(' ')), 'no index and no cache: the run goes on without stubs, with a note');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

const POU = `<?xml version="1.0" encoding="utf-8"?>
<TcPlcObject Version="1.1.0.1">
  <POU Name="FB_User" Id="{6d1c2f4e-1a2b-4c3d-9e8f-0a1b2c3d4e5f}" SpecialFunc="None">
    <Declaration><![CDATA[FUNCTION_BLOCK FB_User
VAR_OUTPUT
    bIdle : BOOL;
END_VAR
VAR
    axis : DemoLib.ST_DemoRef;
    demo : DemoLib.FB_Demo;
END_VAR]]></Declaration>
    <Implementation>
      <ST><![CDATA[demo(bExecute := TRUE, stRef := axis);
bIdle := NOT demo.bBusy;]]></ST>
    </Implementation>
  </POU>
</TcPlcObject>
`;

const DEMO_LIB = `TYPE ST_DemoRef :
STRUCT
    nId : UDINT;
END_STRUCT
END_TYPE

FUNCTION_BLOCK FB_Demo
VAR_INPUT
    bExecute : BOOL;
END_VAR
VAR_OUTPUT
    bBusy : BOOL;
END_VAR
VAR_IN_OUT
    stRef : ST_DemoRef;
END_VAR
END_FUNCTION_BLOCK
`;

const CATALOG_LIB = `TYPE E_DemoMode : (eIdle := 0, eRun := 5); END_TYPE

FUNCTION F_DemoAdd : DINT
VAR_INPUT
    nA : DINT;
    nB : DINT;
END_VAR
F_DemoAdd := nA + nB;
END_FUNCTION
`;

async function catalog() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stubs-cat-'));
    try {
        const libSrc = path.join(temp, 'DemoLib.st');
        const built = path.join(temp, 'built');
        fs.writeFileSync(libSrc, DEMO_LIB + CATALOG_LIB);
        const lib = childProcess.spawnSync(process.execPath, [COMPILER, '--compile-lib', libSrc, '-o', built, '--lib-name', 'DemoLib', '--lib-version', '0.3.0', '--dialect-file', DIALECT], { encoding: 'utf8' });
        assert(lib.status === 0, `the catalog demo library compiles (${lib.stdout}${lib.stderr})`);
        const stlib = path.join(built, 'DemoLib.stlib');
        const types = stlibTypes(JSON.parse(fs.readFileSync(stlib, 'utf8')));
        const byName = new Map(types.map((t) => [t.name, t]));
        const fb = byName.get('FB_Demo');
        assert(fb && fb.kind === 'fb' && JSON.stringify(fb.members) === JSON.stringify([
            { name: 'bExecute', type: 'BOOL', scope: 'VAR_INPUT' }, { name: 'bBusy', type: 'BOOL', scope: 'VAR_OUTPUT' },
            { name: 'stRef', type: 'ST_DemoRef', scope: 'VAR_IN_OUT' }]),
            `an FB keeps its source spelling and its pins in VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT order (${JSON.stringify(fb)})`);
        assert(byName.get('ST_DemoRef')?.kind === 'struct' && byName.get('ST_DemoRef')?.members[0]?.name === 'nId', 'a struct and its fields');
        const en = byName.get('E_DemoMode');
        assert(en?.kind === 'enum' && en.members.map((m) => `${m.name}=${m.type}`).join(',') === 'eIdle=0,eRun=5', `an enum and its values (${JSON.stringify(en)})`);
        const fn = byName.get('F_DemoAdd');
        assert(fn?.kind === 'function' && fn.returnType === 'DINT' && fn.members.length === 2, `a function, its return type and inputs (${JSON.stringify(fn)})`);

        const entries = [
            { namespace: 'DemoLib', title: 'DemoLib', include: 'DemoLib', types: [] },
            { namespace: 'Other', title: 'Other', types: [] },
            { namespace: 'Local', title: 'DemoLib', exported: true, types: [{ name: 'FB_Demo', kind: 'fb', members: [], methods: [], properties: [] },
                { name: 'ST_DemoRef', kind: 'opaque', members: [], methods: [], properties: [] }] },
            { namespace: 'Part', title: 'DemoLib', types: [
                { name: 'FromTmc', kind: 'fb', members: [], methods: [], properties: [] },
                { name: 'fb_demo', kind: 'opaque', members: [], methods: [], properties: [] },
                { name: 'ST_DemoRef', kind: 'struct', members: [{ name: 'nReal', type: 'LINT' }], methods: [], properties: [] },
                { name: 'E_DemoMode', kind: 'struct', members: [], methods: [], properties: [] }] }
        ];
        const before = JSON.stringify(entries);
        const names = catalogLibraryNames(entries);
        assert(names.has('DEMOLIB') && names.has('OTHER') && names.has('PART') && names.has('LOCAL'), `every library asks for its pack (${[...names]})`);
        const packs = await stubPacksFor(names, { folder: built });
        assert(packs.files.get('DEMOLIB') === stlib, 'a custom folder maps each pack name to its file');
        const filled = withStubTypes(entries, packs.files);
        assert(filled[0].types.length === types.length && filled[0].stub?.packVersion === '0.3.0' && filled[0].stub.partial === false, `an untyped library takes its pack's types, marked as stubs (${JSON.stringify(filled[0].stub)})`);
        assert(filled[0].stub.libraryVersion === '' && withStubTypes(entries, packs.files, new Map([['DEMOLIB', '2.1.0.0']]))[0].stub.libraryVersion === '2.1.0.0', 'the library version a stub describes comes along when it is known');
        assert(filled[1] === entries[1], 'a library with no pack is left as it was');
        const [exportedFb, exportedStruct] = filled[2].types;
        assert(filled[2].types.length === 2 && exportedFb === entries[2].types[0], 'a library XAE exported gets no new types, and no parameters for a block (none is a fact there)');
        assert(exportedStruct.kind === 'struct' && exportedStruct.stub === 'part' && exportedStruct.members[0].name === 'nId' && exportedStruct.members[0].stub === true,
            'but the struct fields the export cannot carry are filled, each marked');
        const part = new Map(filled[3].types.map((t) => [t.name, t]));
        assert(filled[3].stub?.partial === true && part.get('F_DemoAdd')?.stub === 'all', 'a partly known library gets the types it lacks, each marked as a stub');
        assert(part.get('fb_demo')?.stub === 'part' && part.get('fb_demo').kind === 'fb' && part.get('fb_demo').members.length === 3 && !part.has('FB_Demo'),
            'a type known by name only is completed, not listed twice');
        assert(part.get('ST_DemoRef') === entries[3].types[2] && part.get('FromTmc') === entries[3].types[0], 'a known definition is never changed by its stub');
        assert(part.get('E_DemoMode') === entries[3].types[3], 'the same name for another kind of type is left alone');
        assert(JSON.stringify(entries) === before, 'the catalog passed in is not modified');
        const fill = (local, stub) => fillTypes([local], [stub], false).types[0];
        assert(fill({ name: 'T_Id', kind: 'opaque', members: [] }, { name: 'T_Id', kind: 'opaque', members: [], returnType: 'STRING(23)' }).returnType === 'STRING(23)', 'an alias known by name gets the type it stands for');
        const block = fill({ name: 'MC_X', kind: 'pou', members: [] }, { name: 'MC_X', kind: 'fb', members: [{ name: 'a', type: 'INT' }], methods: [], extendsType: 'MC_Base' });
        assert(block.kind === 'fb' && block.members.length === 1 && block.extendsType === 'MC_Base', 'a POU of unknown kind becomes what the stub says, with its base');
        const methods = withStubTypes([{ namespace: 'M', title: 'M', types: [{ name: 'FB_M', kind: 'fb', members: [{ name: 'a', type: 'INT' }],
            methods: [{ name: 'Run' }, { name: 'Own', params: [], returnType: 'INT' }], properties: [] }] }],
        new Map([['M', writeStlib(temp, { functionBlocks: [{ name: 'FB_M', inputs: [], outputs: [], inouts: [], methods: [
            { name: 'RUN', returnType: 'BOOL', parameters: [{ name: 'N', type: 'INT', direction: 'input' }] },
            { name: 'OWN', returnType: 'BOOL', parameters: [{ name: 'X', type: 'INT', direction: 'input' }] }] }] })]]));
        const [run, own] = methods[0].types[0].methods;
        assert(run.params?.length === 1 && run.returnType === 'BOOL' && run.stub === true && !own.stub && own.params.length === 0 && own.returnType === 'INT',
            `a method known by name only gets its parameters; a known one keeps its own (${JSON.stringify([run, own])})`);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

/** A minimal `.stlib` with this manifest. @returns {string} Its path. */
function writeStlib(dir, manifest) {
    const file = path.join(dir, 'Minimal.stlib');
    fs.writeFileSync(file, JSON.stringify({ formatVersion: 1, manifest: { version: '1.0.0', ...manifest }, sources: [] }));
    return file;
}

async function endToEnd() {
    const gpp = resolveGpp({ configured: '', ...thisMachine() });
    if (gpp.ok !== true) {
        console.log('[SKIP] no usable g++: the end-to-end stub run is a local gate');
        return;
    }
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-stubs-e2e-'));
    try {
        const libSrc = path.join(temp, 'DemoLib.st');
        const built = path.join(temp, 'built');
        fs.writeFileSync(libSrc, DEMO_LIB);
        const lib = childProcess.spawnSync(process.execPath, [COMPILER, '--compile-lib', libSrc, '-o', built, '--lib-name', 'DemoLib', '--dialect-file', DIALECT], { encoding: 'utf8' });
        assert(lib.status === 0, `the demo stub library compiles (${lib.stdout}${lib.stderr})`);
        const pack = fs.readFileSync(path.join(built, 'DemoLib.stlib'));
        const index = { formatVersion: 1, packVersion: '0.1.0', libraries: { DemoLib: { file: 'DemoLib.stlib', sha256: sha(pack), dependencies: [] } } };
        const fetchImpl = fakeFetch(new Map([[INDEX_URL, Buffer.from(JSON.stringify(index))], [INDEX_URL.replace('index.json', 'DemoLib.stlib'), pack]]));

        const project = path.join(temp, 'Demo');
        fs.mkdirSync(project);
        const proj = plcproj(project, ['DemoLib']);
        const pou = path.join(project, 'FB_User.TcPOU');
        fs.writeFileSync(pou, POU);
        const testFile = path.join(project, 'FB_User.test.st');
        fs.writeFileSync(testFile, "TEST 'the stub block does nothing'\n    VAR fb : FB_User; END_VAR\n    fb();\n    ASSERT_TRUE(fb.bIdle);\nEND_TEST\n");
        const run = (libraryStubs) => runProjectTests({ dir: project, plcprojPath: proj, objectFiles: new Map([[pou, pou]]) }, [testFile], {
            extensionRoot: ROOT, compilerPath: COMPILER, nodePath: process.execPath, gppPath: gpp.path, timeoutMs: 180000, libraryStubs
        });

        const without = await run({ mode: 'off' });
        assert(without.result.exitCode !== 0 && JSON.stringify(without.result.report?.diagnostics ?? []).includes('DemoLib'),
            `without stubs, the POU that uses the library does not compile (${JSON.stringify(without.result.report?.diagnostics ?? []).slice(0, 200)})`);

        const withStubs = await run({ cacheDir: path.join(temp, 'cache'), indexUrl: INDEX_URL, fetchImpl });
        assert(withStubs.result.exitCode === 0 && withStubs.result.report?.summary?.passed === 1,
            `with the stub pack, the test compiles and passes (${withStubs.result.exitCode}; ${JSON.stringify(withStubs.result.report?.summary)}; ${withStubs.result.stderr.slice(0, 300)})`);
        assert(withStubs.notes.includes('Library stubs: DemoLib.'), `the run says which stubs it used (${withStubs.notes})`);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

(async () => {
    await unit();
    await endToEnd();
    await catalog();
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll stub pack checks passed.');
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
