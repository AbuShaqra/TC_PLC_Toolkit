/**
 * @file test_st_virtual_docs.js
 * @description R19's virtual-document location token (src/git/stVirtualDocs.js): the query is
 * decoded exactly once, so files and revisions containing `+ & = %` round-trip unchanged.
 */

'use strict';

const { encodeLocation, decodeLocation } = require('../src/git/stVirtualDocs');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}

const file = '/repo/a+b&c=d%e f.TcPOU';
const ref = 'feature/x+y&z=1%2F';
const query = encodeLocation(file, ref, 7);
// vscode-uri percent-decodes the query before the provider sees it; that is the only decode.
const decoded = decodeLocation(decodeURIComponent(query));
assert(decoded !== undefined, 'a token decodes');
assert(decoded.file === file, `the file survives + & = % (${decoded && decoded.file})`);
assert(decoded.ref === ref, `the revision survives + & = % (${decoded && decoded.ref})`);
assert(decoded.nonce === 7, 'the nonce is kept');
assert(!/[&=]/.test(query), 'the encoded token has no query separators');
ok('round-trips paths and revisions with query characters');

assert(decodeLocation('not json') === undefined, 'a foreign query is rejected');
assert(decodeLocation('{"file":"/x"}') === undefined, 'an incomplete token is rejected');
ok('rejects a query it did not write');

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll virtual-document assertions passed.');
