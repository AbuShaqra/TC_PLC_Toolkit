/**
 * @file mcp/diffTools.js
 * @description R19's MCP tools, read-only: `list_st_changes` (the repository's changed TwinCAT
 * objects) and `st_diff` (one object's ST on two sides). Both use the same extractor as the
 * editor's Compare with Git (ST) and the Git textconv filter; they never write the repository or
 * run Git commands that change state.
 */

'use strict';

const path = require('path');
const { changedObjectsOf, isObjectFile } = require('../git/stChanges');
const { absentSideText, extractSt, objectXmlAt, renameSourceAt, repoRoot, repoRootFor, relativeTo } = require('../git/stObjectText');
const { displayPath, isInsideRoot } = require('./scope');
const { CoreError } = require('../core/errors');

/**
 * The diff tools.
 * @param {{root: () => Promise<string>}} env
 */
function createDiffTools(env) {
    return [
        {
            name: 'list_st_changes',
            description: 'Lists the TwinCAT objects changed in the Git repository that contains the project root (working tree vs HEAD), with their status. Read-only.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            run: async () => {
                const root = await env.root();
                const repo = repoRoot(root);
                if (repo === undefined) return `No Git repository contains ${root}.`;
                const changed = changedObjectsOf(repo);
                if (changed.length === 0) return `No changed TwinCAT objects in ${repo}.`;
                const lines = [`${changed.length} changed TwinCAT object(s) in ${repo}:`];
                for (const entry of changed) {
                    const shown = relativeTo(repo, entry.file);
                    const label = shown.startsWith('..') ? shown : displayPath(root, entry.file);
                    lines.push(`- ${entry.status} ${label}`);
                }
                lines.push('', 'Read one with st_diff (path = the object, ref = HEAD, a revision, or ":" for the index).');
                return lines.join('\n');
            }
        },
        {
            name: 'st_diff',
            description: 'Shows one TwinCAT object\'s Structured Text on two sides — a Git revision (default HEAD) and the working tree — with XML metadata stripped. Read-only; this is the ST the editor\'s Compare with Git (ST) shows.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'The object file (.TcPOU, .TcGVL, .TcDUT, .TcIO, .TcTLEO, .TcPRG), relative to the project root.' },
                    ref: { type: 'string', description: 'Git revision to compare with the working tree. Default HEAD; ":" is the index.' }
                },
                required: ['path'],
                additionalProperties: false
            },
            run: async (args) => {
                if (typeof args.path !== 'string' || args.path.trim() === '') {
                    throw new CoreError('bad-argument', '`path` is required.');
                }
                const root = await env.root();
                // A deleted object has no file to resolve; the path must still be inside the root.
                const file = path.resolve(root, args.path);
                if (!isInsideRoot(root, file)) {
                    throw new CoreError('outside-root', `"${args.path}" is outside the project root.`);
                }
                if (!isObjectFile(file)) {
                    throw new CoreError('not-an-object', `"${args.path}" is not a TwinCAT object.`);
                }
                const repo = repoRootFor(file);
                if (repo === undefined) throw new CoreError('no-repo', `"${path.basename(file)}" is not in a Git repository.`);
                const ref = typeof args.ref === 'string' && args.ref.trim() !== '' ? args.ref.trim() : 'HEAD';
                if (ref.startsWith('-')) throw new CoreError('bad-argument', '`ref` must be a revision, not an option.');
                let original;
                let working;
                let source;
                try {
                    original = objectXmlAt(repo, ref, file);
                    // A renamed object compares with its old path: the header line shows the rename.
                    source = original === undefined ? renameSourceAt(repo, ref, file) : undefined;
                    if (source !== undefined) original = objectXmlAt(repo, ref, source);
                    working = objectXmlAt(repo, undefined, file);
                } catch (error) {
                    throw new CoreError('git', error instanceof Error ? error.message : String(error));
                }
                const side = (xml, sideRef) => (xml === undefined ? absentSideText(sideRef) : extractSt(xml, relativeTo(repo, file)).text);
                const before = side(original, ref);
                const after = side(working, undefined);
                const renamed = source === undefined ? '' : `${relativeTo(repo, source)} → `;
                const lines = [
                    `${renamed}${relativeTo(repo, file)} (${ref} ↔ working tree)`,
                    before === after ? 'No ST change.' : 'ST differs.',
                    '',
                    `--- ${ref} ---`,
                    before,
                    '',
                    '--- working tree ---',
                    after
                ];
                return lines.join('\n');
            }
        }
    ];
}

module.exports = { createDiffTools };
