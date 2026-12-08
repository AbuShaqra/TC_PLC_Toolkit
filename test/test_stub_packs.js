/**
 * @file test_stub_packs.js
 * @description R23 library stub packs (src/core/stubPacks.js): which libraries a `.plcproj` references, the
 * pack index cached for a day and kept when a refresh fails, SHA-256 checks, a pack's dependencies coming with
 * it, `off` and a custom folder. Then end to end: a POU that uses a library block compiles and its test passes
 * through runProjectTests once a stub pack (built here with the bundled compiler) is served. All fetches are
 * fakes: no network. The end-to-end part skips when g++ is absent.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { stubPackDirs, referencedLibraries } = require('../src/core/stubPacks');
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

function plcproj(dir, refs) {
    const blocks = refs.map((r) => `    <PlaceholderReference Include="${r}">\n      <DefaultResolution>${r}, * (Some Vendor)</DefaultResolution>\n      <Namespace>${r}</Namespace>\n    </PlaceholderReference>`).join('\n');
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
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll stub pack checks passed.');
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
