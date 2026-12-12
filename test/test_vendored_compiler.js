/**
 * @file test_vendored_compiler.js
 * @description The compiler that ships with the extension (`resources/compiler/`, written by
 * scripts/vendor-compiler.js): it is all there, it is exactly what SOURCE.md records (the
 * corresponding-source link of the GPL-3.0 compiler names a full commit), its licence files and
 * third-party notices are present and ship, the bundle needs no npm package at run time, the C++
 * runtime headers the optional g++ build compiles against are there (`include/`, recorded like every
 * other file, under the runtime library exception), and the only dialect profile shipped is
 * resources/dialects/twincat3.json.
 * The REAL run of it is test/test_compile_real.js.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { bundledCompilerPath } = require('../src/compileCheck');

const REPO = path.join(__dirname, '..');
const DIR = path.join(REPO, 'resources', 'compiler');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const rel = (p) => path.relative(DIR, p).split(path.sep).join('/');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

assert(bundledCompilerPath() === path.join(DIR, 'compiler.cjs'), 'the default compiler path is resources/compiler/compiler.cjs');

const source = fs.readFileSync(path.join(DIR, 'SOURCE.md'), 'utf8');
const commit = (/^- Commit: `([0-9a-f]+)`$/m.exec(source) || [])[1] || '';
assert(/^[0-9a-f]{40}$/.test(commit), `SOURCE.md names the full commit the compiler was built from (${commit})`);
assert(source.includes(`/tree/${commit}`) && /^- Repository: https:\/\/github\.com\/\S+$/m.test(source),
    'SOURCE.md links the public source repository at that commit');

// Every file is listed with its size and SHA-256, and the directory holds nothing else.
const rows = [...source.matchAll(/^\| `([^`]+)` \| (\d+) \| `([0-9a-f]{64})` \|$/gm)].map(m => ({ file: m[1], size: Number(m[2]), sha: m[3] }));
const headers = fs.existsSync(path.join(DIR, 'include')) ? fs.readdirSync(path.join(DIR, 'include')).sort() : [];
// Changes the toolkit carries on top of the commit: without them in the VSIX the commit would not be the files' source.
const patches = fs.existsSync(path.join(DIR, 'patches')) ? fs.readdirSync(path.join(DIR, 'patches')).sort() : [];
const notice = (/^- \*\*Changed from that commit\*\* by (.*), which the repository does not hold:$/m.exec(source) || [])[1] || '';
assert(JSON.stringify([...notice.matchAll(/`patches\/([^`]+)`/g)].map(m => m[1]).sort()) === JSON.stringify(patches), `SOURCE.md says which patches the files were built with (${patches.join(', ') || 'none'})`);
const expected = ['compiler.cjs', 'libs/iec-standard-fb.stlib', 'libs/iec-std-functions.stlib', 'LICENSE', 'COPYING', 'COPYING.RUNTIME',
    'third-party/chevrotain-LICENSE.txt', 'third-party/lodash-es-LICENSE.txt', ...headers.map(h => `include/${h}`), ...patches.map(p => `patches/${p}`)];
assert(JSON.stringify(rows.map(r => r.file).sort()) === JSON.stringify(expected.slice().sort()), `SOURCE.md lists exactly the vendored files (${rows.map(r => r.file).join(', ')})`);
for (const r of rows) {
    const file = path.join(DIR, r.file);
    const ok = fs.existsSync(file) && fs.statSync(file).size === r.size &&
        crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === r.sha;
    assert(ok, `${r.file} is the file SOURCE.md records (size and SHA-256)`);
}
const onDisk = walk(DIR).map(rel).sort();
assert(JSON.stringify(onDisk) === JSON.stringify([...expected, 'SOURCE.md'].sort()), `resources/compiler/ holds nothing unrecorded (${onDisk.join(', ')})`);

// The C++ runtime headers (R13 g++ build): the ones the generated code includes are there, they are
// .hpp only, and SOURCE.md states their licence, as COPYING lists them.
for (const h of ['iec_types.hpp', 'iec_var.hpp', 'iec_std_lib.hpp', 'iec_global.hpp', 'iec_located.hpp']) {
    assert(headers.includes(h), `include/${h} is vendored (the generated C++ includes it)`);
}
assert(headers.length >= 20 && headers.every(h => /\.hpp$/.test(h)), `include/ holds the runtime headers and nothing else (${headers.length})`);
assert(/src\/runtime\/include\/\*\.hpp/.test(fs.readFileSync(path.join(DIR, 'COPYING'), 'utf8')) && /STruCpp-runtime-exception/.test(fs.readFileSync(path.join(DIR, 'COPYING'), 'utf8')),
    'COPYING puts src/runtime/include/*.hpp under the runtime library exception');
assert(/## Licence of the runtime headers/.test(source) && /GPL-3\.0-only WITH\s+STruCpp-runtime-exception/.test(source),
    'SOURCE.md records the runtime headers\' licence');
const noticed = headers.filter(h => fs.readFileSync(path.join(DIR, 'include', h), 'utf8').slice(0, 400).includes('SPDX-License-Identifier: GPL-3.0-only WITH STruCpp-runtime-exception'));
assert(source.includes(`${noticed.length} of the ${headers.length} headers carry that SPDX line`), `SOURCE.md counts the headers with a per-file notice right (${noticed.length}/${headers.length})`);
assert(/resources\/compiler\/include\//.test(fs.readFileSync(path.join(REPO, 'THIRD-PARTY-NOTICES.md'), 'utf8')), 'THIRD-PARTY-NOTICES.md names the vendored runtime headers');

// Licences.
assert(/GNU GENERAL PUBLIC LICENSE\s+Version 3/.test(fs.readFileSync(path.join(DIR, 'LICENSE'), 'utf8')), 'LICENSE is the GPL-3.0 text');
assert(/Apache License\s+Version 2\.0/.test(fs.readFileSync(path.join(DIR, 'third-party', 'chevrotain-LICENSE.txt'), 'utf8')), 'chevrotain\'s Apache-2.0 licence ships');
assert(/Permission is hereby granted, free of charge/.test(fs.readFileSync(path.join(DIR, 'third-party', 'lodash-es-LICENSE.txt'), 'utf8')), 'lodash-es\'s MIT licence ships');
const notices = fs.readFileSync(path.join(REPO, 'THIRD-PARTY-NOTICES.md'), 'utf8');
assert(/resources\/compiler\//.test(notices) && /GPL-3\.0/.test(notices) && /chevrotain/.test(notices) && /lodash-es/.test(notices) && notices.includes(commit),
    'THIRD-PARTY-NOTICES.md lists the bundled compiler (GPL-3.0, at its commit) and the two components inside it');
assert(patches.every(p => notices.includes(`resources/compiler/patches/${p}`)), 'THIRD-PARTY-NOTICES.md names every patch on top of that commit');

// It ships, and the dev script does not.
const ignore = fs.readFileSync(path.join(REPO, '.vscodeignore'), 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
assert(!ignore.some(l => /^(resources|resources\/compiler|resources\/compiler\/include)(\/\*\*)?$/.test(l) || /\.cjs$|\.stlib$|\.hpp$/.test(l)), '.vscodeignore keeps resources/compiler/ (headers included) in the VSIX');
assert(ignore.includes('scripts/vendor-compiler.js'), '.vscodeignore drops the vendoring script');

// Dialect profiles (user rule): the extension ships the TwinCAT profile and no other — none from the
// fork either (its CODESYS or IEC profiles are never copied; the bundle's built-in library importer is
// code, not a profile file).
const dialects = fs.readdirSync(path.join(REPO, 'resources', 'dialects')).sort();
assert(JSON.stringify(dialects) === '["twincat3.json"]', `resources/dialects/ holds exactly twincat3.json (${dialects.join(', ')})`);
assert(!walk(DIR).some(f => /\.json$/i.test(f)), 'resources/compiler/ carries no .json (no dialect profile from the fork)');
const profileFiles = walk(path.join(REPO, 'resources')).filter(f => /dialect/i.test(rel(f)) || /[\\/]dialects[\\/]/.test(f));
assert(profileFiles.length === 1 && path.basename(profileFiles[0]) === 'twincat3.json', `the only dialect profile under resources/ is twincat3.json (${profileFiles.map(f => path.relative(REPO, f)).join(', ')})`);
// {IF defined(X)} … {END_IF} is TwinCAT code: without the feature every such block is an error.
const profile = JSON.parse(fs.readFileSync(path.join(REPO, 'resources', 'dialects', 'twincat3.json'), 'utf8'));
assert(Array.isArray(profile.features) && profile.features.includes('conditional_pragmas'), 'the TwinCAT profile turns on conditional_pragmas');
// A STRING written without a length holds 80 characters on the PLC (fork release N, d9b7c01 or later).
assert(profile.features.includes('string_default_80'), 'the TwinCAT profile turns on string_default_80');
// From fork 0ca7eec on, a profile that extends iec-3 refuses these vendor forms unless it lists them
// (S7's seven), and the last three are the user's calls (2026-11-23, 11-25, 12-02).
const PINNED_FEATURES = ['fb_property', 'st_actions', 'bare_self_caret', 'enum_dot_qualify', 'struct_compare',
    'dynamic_memory', 'var_inst', 'call_result_access', 'library_namespaces', 'inline_array_result',
    'query_interface', 'query_pointer'];
const absent = PINNED_FEATURES.filter(f => !profile.features.includes(f));
assert(absent.length === 0, `the TwinCAT profile lists the vendor forms TwinCAT accepts (missing: ${absent.join(', ') || 'none'})`);
// The bundle itself resolves the profile: an unknown feature id would stop every compile.
try {
    const printed = JSON.parse(require('child_process').execFileSync(process.execPath,
        [path.join(DIR, 'compiler.cjs'), '--dialect-file', path.join(REPO, 'resources', 'dialects', 'twincat3.json'), '--print-dialect'],
        { encoding: 'utf8' }));
    const unresolved = profile.features.filter(f => !printed.features.includes(f));
    assert(printed.id === 'twincat3' && unresolved.length === 0,
        `the bundled compiler resolves the TwinCAT profile with every listed feature (unresolved: ${unresolved.join(', ') || 'none'})`);
} catch (e) {
    assert(false, `the bundled compiler accepts the TwinCAT profile (${e instanceof Error ? e.message.split('\n')[0] : e})`);
}

// Self-contained: the bundle requires Node built-ins only.
const bundle = fs.readFileSync(path.join(DIR, 'compiler.cjs'), 'utf8');
const builtins = new Set(require('module').builtinModules);
const required = [...new Set([...bundle.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map(m => m[1]))];
const foreign = required.filter(r => !builtins.has(r.replace(/^node:/, '')));
assert(required.length > 0 && foreign.length === 0, `the bundle requires Node built-ins only (${foreign.join(', ') || 'none foreign'})`);
// Compile Project passes the .plcproj compiler defines with these options (src/compilerDefines.js); a
// compiler without them stops every run of a project that has defines with a usage error.
assert(bundle.includes('"--pragma-define"') && bundle.includes('"--file-define"'),
    'the bundle accepts --pragma-define and --file-define (vendored at fork eb52d2c or later)');

if (errors > 0) {
    console.error(`\n${errors} vendored-compiler assertion(s) failed.`);
    process.exit(1);
}
console.log('\nAll vendored-compiler assertions passed.');
