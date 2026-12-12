/**
 * @file test_bundled_library_order.js
 * @description What the bundled compiler makes of libraries as stub packs have them (no g++ needed: the generated
 * C++ is read, not built):
 *   - a library STRUCT pointing to a later one that holds a block, and an interface extending a later one, come out
 *     in an order C++ accepts. The fork's 58500a6 does not do this; resources/compiler/patches/ does. A re-pin that
 *     drops the patch before the fork has the fix fails here;
 *   - two libraries declaring one name: `Library.Name` finds each, a bare name is the first one's, with a warning.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const COMPILER = path.join(REPO, 'resources', 'compiler', 'compiler.cjs');
const LIBS = path.join(REPO, 'resources', 'compiler', 'libs');
const DIALECT = path.join(REPO, 'resources', 'dialects', 'twincat3.json');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundled-library-order-'));
const run = (...args) => {
    const r = spawnSync(process.execPath, [COMPILER, '--dialect-file', DIALECT, ...args], { cwd: tmp, encoding: 'utf8' });
    return { code: r.status, text: `${r.stdout}${r.stderr}` };
};
const library = (name, source) => {
    fs.writeFileSync(path.join(tmp, `${name}.st`), source);
    const r = run('--compile-lib', `${name}.st`, '-o', 'packs', '--lib-name', name, '--lib-version', '1', '-L', LIBS);
    assert(r.code === 0, `library ${name} compiles${r.code === 0 ? '' : `: ${r.text}`}`);
};
/** The generated header of a program using the libraries, and what the compiler said. */
const program = (source) => {
    fs.writeFileSync(path.join(tmp, 'p.st'), source);
    for (const f of ['out.cpp', 'out.hpp']) fs.rmSync(path.join(tmp, f), { force: true });
    const r = run('-L', 'packs', 'p.st', '-o', 'out.cpp');
    const header = path.join(tmp, 'out.hpp');
    return { ...r, header: fs.existsSync(header) ? fs.readFileSync(header, 'utf8') : '' };
};

try {
    fs.mkdirSync(path.join(tmp, 'packs'));
    library('LibOrder', `INTERFACE I_B EXTENDS I_A
METHOD MB : INT
VAR_IN_OUT s : ST_D; END_VAR
END_METHOD
END_INTERFACE
INTERFACE I_A
METHOD MA : INT
VAR_IN_OUT s : ST_D; END_VAR
END_METHOD
END_INTERFACE
TYPE ST_P : STRUCT p : POINTER TO ST_D; END_STRUCT END_TYPE
TYPE ST_D : STRUCT t : TON; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_X
VAR_INPUT s : ST_P; i : I_B; END_VAR
END_FUNCTION_BLOCK
`);
    const order = program('PROGRAM P\nVAR f : FB_X; END_VAR\nf();\nEND_PROGRAM\n');
    const at = (re) => order.header.search(re);
    assert(order.code === 0 && at(/IEC_Ptr<ST_D>/) >= 0, `a program using LibOrder compiles${order.code === 0 ? '' : `: ${order.text}`}`);
    assert(at(/struct ST_D;/) >= 0 && at(/struct ST_D;/) < at(/IEC_Ptr<ST_D>/), 'a STRUCT a library points to before declaring it is announced first');
    assert(at(/^class I_A\b[^;]*\{/m) >= 0 && at(/^class I_A\b[^;]*\{/m) < at(/^class I_B\b[^;]*\{/m), 'an interface a library extends before declaring it comes first');

    fs.rmSync(path.join(tmp, 'packs'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'packs'));
    library('LibA', 'TYPE ST_Q : STRUCT a : INT; END_STRUCT END_TYPE\n');
    library('LibB', 'TYPE ST_Q : STRUCT b : INT; END_STRUCT END_TYPE\n');
    const named = program('PROGRAM P\nVAR x : LibA.ST_Q; y : LibB.ST_Q; END_VAR\nx.a := 1; y.b := 2;\nEND_PROGRAM\n');
    assert(named.code === 0 && !/warning/i.test(named.text), `Library.Name finds each library's own type${named.code === 0 ? '' : `: ${named.text}`}`);
    const bare = program('PROGRAM P\nVAR x : ST_Q; END_VAR\nx.a := 1;\nEND_PROGRAM\n');
    assert(bare.code === 0 && /'ST_Q' is ambiguous: the libraries 'LibA' and 'LibB' declare it/.test(bare.text), `a bare name is the first library's, with a warning${bare.code === 0 ? '' : `: ${bare.text}`}`);
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (errors) { console.error(`\n${errors} assertion(s) failed.`); process.exit(1); }
console.log('\nAll bundled-library-order assertions passed.');
