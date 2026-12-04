#!/usr/bin/env node
/**
 * @file scripts/st-textconv.js
 * @description Git textconv filter: print the ST of a TwinCAT XML object so `git diff` and
 * `git log -p` show code instead of XML. Configured by "Enable ST diffs in Git for this
 * repository"; Git passes the file path as the only argument.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { extractSt } = require('../src/git/stObjectText');

// Git appends the file path; the configured command may precede it with --tc-version=<n>, which
// only exists to invalidate Git's textconv cache when the extractor changes.
const file = process.argv.slice(2).find((argument) => !argument.startsWith('--tc-version='));
if (!file) {
    process.stderr.write('usage: st-textconv.js <file>\n');
    process.exit(2);
}
let xml;
try {
    xml = fs.readFileSync(file, 'utf8');
} catch (e) {
    process.stderr.write(`st-textconv: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
}
process.stdout.write(extractSt(xml, path.basename(file)).text);
