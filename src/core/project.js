/**
 * @file project.js
 * @description Project location and path confinement for the VS Code-free core (roadmap R16):
 * the `.plcproj` that owns a path, the project-relative path TwinCAT writes in it, every `.plcproj`
 * under a root, and the check that keeps a path inside the root a caller was started for.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { CoreError } = require('./errors');
const { findPlcProjFiles } = require('../lsp/projectMap');

/** How far up `findOwningPlcProj` walks (the extension's long-standing limit). */
const MAX_PLCPROJ_DEPTH = 10;

/**
 * The closest `.plcproj`: the first directory, from `startDir` upwards, that holds one. A directory
 * that cannot be read (for example one just moved away) is skipped, not fatal.
 * @param {string} startDir Absolute directory to start from.
 * @param {import('./structureEdit').CoreIo} io
 * @returns {Promise<string|null>} Absolute `.plcproj` path, or null.
 */
async function findOwningPlcProj(startDir, io) {
    let dir = startDir;
    for (let depth = 0; depth < MAX_PLCPROJ_DEPTH; depth++) {
        try {
            const entries = await io.readDir(dir);
            const hit = entries.find(e => !e.isDirectory && e.name.toLowerCase().endsWith('.plcproj'));
            if (hit) return path.join(dir, hit.name);
        } catch (_) {
            // unreadable or missing: keep walking up
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return null;
}

/**
 * The path of `target` as a `.plcproj` names it: relative to the project's directory, backslashes.
 * @param {string} plcprojPath Absolute `.plcproj` path.
 * @param {string} target Absolute path of a file or folder of the project.
 * @returns {string}
 */
function plcProjRelative(plcprojPath, target) {
    return path.relative(path.dirname(plcprojPath), target).split(path.sep).join('\\');
}

/**
 * Every `.plcproj` under `root` (vendor, build-output and HMI folders skipped, as the language
 * server's own project walk does).
 * @param {string} root
 * @returns {string[]} Sorted absolute paths.
 */
function listPlcProjects(root) {
    return findPlcProjFiles([root]);
}

/**
 * Resolves `candidate` (absolute, or relative to `root`) and refuses anything outside `root`. Symbolic
 * links are resolved for the part of the path that exists, so a link cannot lead out of the root.
 * Comparison ignores case on Windows.
 * @param {string} root Absolute root directory.
 * @param {string} candidate The path to confine.
 * @returns {string} The resolved absolute path (as spelled, not link-resolved).
 * @throws {CoreError} `outside-root`.
 */
function confineToRoot(root, candidate) {
    const resolved = path.resolve(root, String(candidate));
    const real = realpathOfExistingPart(resolved);
    const realRoot = realpathOfExistingPart(path.resolve(root));
    const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const r = norm(realRoot);
    const p = norm(real);
    if (p !== r && !p.startsWith(r.endsWith(path.sep) ? r : r + path.sep)) {
        throw new CoreError('outside-root', `"${candidate}" is outside the project root "${root}".`, resolved);
    }
    return resolved;
}

/**
 * `fs.realpathSync` of the longest existing prefix of `p`, with the missing tail appended.
 * @param {string} p Absolute path.
 * @returns {string}
 */
function realpathOfExistingPart(p) {
    const tail = [];
    let cur = p;
    for (;;) {
        try {
            return path.join(fs.realpathSync(cur), ...tail.reverse());
        } catch (_) {
            const parent = path.dirname(cur);
            if (parent === cur) return p;
            tail.push(path.basename(cur));
            cur = parent;
        }
    }
}

module.exports = { findOwningPlcProj, plcProjRelative, listPlcProjects, confineToRoot, MAX_PLCPROJ_DEPTH };
