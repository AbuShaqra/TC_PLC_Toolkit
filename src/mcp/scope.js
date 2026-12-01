/**
 * @file scope.js
 * @description What the MCP server may see (roadmap R16): one project root, every path a tool is
 * given confined to it through `core/project.confineToRoot`, and the PLC projects found under it.
 *
 * The root is `--root <dir>` when given, else the client's working directory; when that holds no
 * PLC project and the client offers MCP roots, the first `file://` root that does is used instead
 * (`server.js` decides; this module only answers for the root it is handed).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { confineToRoot } = require('../core/project');
const { CoreError } = require('../core/errors');
const { createProjectMap, normalizeProjectPath } = require('../lsp/projectMap');
const { createSolutionMap, solutionReferences } = require('../solutionMap');
const { TWINCAT_XML_EXTS } = require('../twincatWorkspace');

/**
 * A path as the tools show it: relative to the root, forward slashes.
 * @param {string} root
 * @param {string} abs
 * @returns {string}
 */
function displayPath(root, abs) {
    const rel = path.relative(root, abs);
    return (rel === '' ? '.' : rel).split(path.sep).join('/');
}

/**
 * Resolves a tool's path argument inside the root.
 * @param {string} root
 * @param {unknown} candidate Absolute, or relative to the root.
 * @returns {string} Absolute path.
 * @throws {CoreError} `bad-path` for a missing argument, `outside-root` for an escape.
 */
function resolveInRoot(root, candidate) {
    if (typeof candidate !== 'string' || candidate.trim() === '') {
        throw new CoreError('bad-path', 'A path is required.');
    }
    return confineToRoot(root, candidate);
}

/**
 * Resolves the path of a TwinCAT object file (`.TcPOU`, `.TcGVL`, `.TcDUT`, `.TcIO`, `.TcTLEO`)
 * inside the root, and checks it exists.
 * @param {string} root
 * @param {unknown} candidate
 * @returns {string} Absolute path.
 * @throws {CoreError}
 */
function resolveObjectFile(root, candidate) {
    const abs = resolveInRoot(root, candidate);
    if (!TWINCAT_XML_EXTS.has(path.extname(abs).toLowerCase())) {
        throw new CoreError('not-an-object', `"${candidate}" is not a PLC object file (.TcPOU, .TcGVL, .TcDUT, .TcIO, .TcTLEO).`, abs);
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        throw new CoreError('not-found', `"${candidate}" does not exist.`, abs);
    }
    return abs;
}

/**
 * The system project's TwinCAT version (`TcVersion`, e.g. `3.1.4026.22`), from the first system
 * project the solution names.
 * @param {string} slnPath
 * @returns {string|null}
 */
function solutionTcVersion(slnPath) {
    for (const tsproj of solutionReferences(slnPath).tsproj) {
        try {
            const m = /\bTcVersion="([^"]+)"/.exec(fs.readFileSync(tsproj, 'utf8'));
            if (m) return m[1];
        } catch (e) { /* unreadable: try the next one */ }
    }
    return null;
}

/**
 * @typedef {Object} ProjectInfo One PLC project under the root.
 * @property {string} key Normalized `.plcproj` path (the language server's partition key).
 * @property {string} name Display name (unique under the root).
 * @property {string} plcprojPath Absolute `.plcproj` path.
 * @property {string} dir Absolute project directory.
 * @property {string|null} solutionPath Absolute `.sln`, or null for a project no solution names.
 * @property {string|null} tcVersion The solution's TwinCAT version, when known.
 * @property {string[]} objectFiles Absolute paths of the objects the `.plcproj` compiles, sorted.
 */

/**
 * The PLC projects under the root, with the project partition they come from.
 * @param {string} root
 * @returns {{projects: ProjectInfo[], projectMap: Object, solutionMap: Object}}
 */
function discoverProjects(root) {
    const projectMap = createProjectMap([root]);
    const solutionMap = createSolutionMap([root], projectMap);
    const projects = [];
    for (const p of projectMap.projects.values()) {
        const sln = solutionMap.solutionForProject(p.key);
        projects.push({
            key: p.key,
            name: projectMap.displayName(p.key),
            plcprojPath: p.plcprojPath,
            dir: p.dir,
            solutionPath: sln ? sln.slnPath : null,
            tcVersion: sln ? solutionTcVersion(sln.slnPath) : null,
            objectFiles: Array.from(p.objectFiles.values()).sort()
        });
    }
    projects.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return { projects, projectMap, solutionMap };
}

/**
 * Picks the projects a tool works on: the one named by `spec` (its display name, its `.plcproj` path,
 * or any path inside its directory), or every project when `spec` is empty.
 * @param {string} root
 * @param {unknown} spec
 * @returns {ProjectInfo[]}
 * @throws {CoreError} `no-project` when nothing matches.
 */
function selectProjects(root, spec) {
    const { projects } = discoverProjects(root);
    if (spec === undefined || spec === null || spec === '') return projects;
    if (typeof spec !== 'string') throw new CoreError('bad-argument', '`project` must be a string.');
    const byName = projects.filter(p => p.name.toLowerCase() === spec.toLowerCase());
    if (byName.length > 0) return byName;
    const abs = resolveInRoot(root, spec);
    const norm = normalizeProjectPath(abs);
    const hit = projects.find(p => p.key === norm)
        || projects
            .filter(p => norm === normalizeProjectPath(p.dir) || norm.startsWith(normalizeProjectPath(p.dir) + '/'))
            .sort((a, b) => b.dir.length - a.dir.length)[0];
    if (hit) return [hit];
    const names = projects.map(p => p.name).join(', ') || '(none)';
    throw new CoreError('no-project', `No PLC project "${spec}" under the root. Projects: ${names}.`);
}

/**
 * True when the directory holds at least one `.plcproj` somewhere below it.
 * @param {string} dir
 * @returns {boolean}
 */
function hasPlcProject(dir) {
    try {
        return discoverProjects(dir).projects.length > 0;
    } catch (e) {
        return false;
    }
}

module.exports = { displayPath, resolveInRoot, resolveObjectFile, discoverProjects, selectProjects, hasPlcProject, solutionTcVersion };
