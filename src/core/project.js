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
 * links are followed for the part of the path that exists, a dangling link included (its target text
 * is resolved), so no link can lead out of the root. A path containing a NUL character is refused.
 * Both sides are compared in their canonical form (`fs.realpathSync.native`: on Windows it expands 8.3
 * short names such as `RUNNER~1` and spells the drive and the separators one way), and case is ignored
 * on Windows.
 * @param {string} root Absolute root directory.
 * @param {string} candidate The path to confine.
 * @param {PathIo} [io] For tests: another platform's path module, real-path function and platform.
 * @returns {string} The resolved absolute path (as spelled, not link-resolved).
 * @throws {CoreError} `outside-root`, or `bad-path` for a NUL character.
 */
function confineToRoot(root, candidate, io = {}) {
    if (String(candidate).includes('\0') || String(root).includes('\0')) {
        throw new CoreError('bad-path', 'A path cannot contain a NUL character.');
    }
    const px = io.path || path;
    const realpath = io.realpath || realpathFollowingLinks;
    const resolved = px.resolve(root, String(candidate));
    const real = realpath(resolved);
    const realRoot = realpath(px.resolve(root));
    const norm = (/** @type {string} */ p) => ((io.platform || process.platform) === 'win32' ? p.toLowerCase() : p);
    const r = norm(realRoot);
    const p = norm(real);
    if (p !== r && !p.startsWith(r.endsWith(px.sep) ? r : r + px.sep)) {
        throw new CoreError('outside-root', `"${candidate}" is outside the project root "${root}".`, resolved);
    }
    return resolved;
}

/**
 * @typedef {Object} PathIo How {@link confineToRoot} reads paths (each defaults to this machine's).
 * @property {typeof path} [path] `path` or `path.win32` / `path.posix`.
 * @property {(p: string) => string} [realpath] The canonical path (default {@link realpathFollowingLinks}).
 * @property {string} [platform] `process.platform` or a stand-in.
 */

/**
 * The real path of `p`: `fs.realpathSync.native` of the longest existing prefix (on Windows the long
 * name of every 8.3 component, which the JavaScript `fs.realpathSync` keeps as spelled), with the missing tail
 * appended. A component that is a dangling symbolic link is replaced by its target (resolved against
 * the link's directory) and resolution continues from there, up to 40 links.
 * @param {string} p Absolute path.
 * @param {number} [hops] Links followed so far.
 * @returns {string}
 */
function realpathFollowingLinks(p, hops = 0) {
    const tail = [];
    let cur = p;
    for (;;) {
        try {
            return path.join(fs.realpathSync.native(cur), ...tail.reverse());
        } catch (_) {
            let target = null;
            try {
                if (fs.lstatSync(cur).isSymbolicLink()) target = fs.readlinkSync(cur);
            } catch (_lstatErr) { /* does not exist */ }
            if (target !== null) {
                if (hops >= 40) throw new CoreError('bad-path', `Too many symbolic links in "${p}".`, p);
                return realpathFollowingLinks(path.join(path.resolve(path.dirname(cur), target), ...tail.reverse()), hops + 1);
            }
            const parent = path.dirname(cur);
            if (parent === cur) return p;
            tail.push(path.basename(cur));
            cur = parent;
        }
    }
}

module.exports = { findOwningPlcProj, plcProjRelative, listPlcProjects, confineToRoot, realpathFollowingLinks, MAX_PLCPROJ_DEPTH };
