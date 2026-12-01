/**
 * @file scope.js
 * @description What the MCP server may see (roadmap R16): one project root, every path a tool is
 * given confined to it through `core/project.confineToRoot`, and the PLC projects found under it.
 *
 * The root is `--root <dir>` when given. Otherwise it is the client's working directory, or else the
 * first `file://` MCP root, but only one that passes {@link isImplicitProjectRoot}: a bounded search
 * finds a `.plcproj`, and it is not the home directory or a filesystem root. With neither, no root is
 * served (`server.js` decides; this module only answers for the root it is handed).
 *
 * Confinement covers what a `.plcproj` names too: an object it compiles from outside the root
 * (`..\..\outside\X.TcPOU`) is never read, printed or counted by a tool; the tools say how many
 * such files were left out.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { confineToRoot } = require('../core/project');
const { CoreError } = require('../core/errors');
const { createProjectMap, normalizeProjectPath } = require('../lsp/projectMap');
const { createSolutionMap, solutionReferences } = require('../solutionMap');
const { TWINCAT_XML_EXTS, PROJECT_WALK_SKIP_DIRS } = require('../twincatWorkspace');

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
 * True when `abs` lies inside `root` (symbolic links followed, as {@link confineToRoot} does).
 * @param {string} root
 * @param {string} abs
 * @param {import('../core/project').PathIo} [io] For tests: another platform's path semantics.
 * @returns {boolean}
 */
function isInsideRoot(root, abs, io) {
    try {
        confineToRoot(root, abs, io);
        return true;
    } catch (e) {
        return false;
    }
}

/**
 * @typedef {Object} ProjectInfo One PLC project under the root.
 * @property {string} key Normalized `.plcproj` path (the language server's partition key).
 * @property {string} name Display name (unique under the root).
 * @property {string} plcprojPath Absolute `.plcproj` path.
 * @property {string} dir Absolute project directory.
 * @property {string|null} solutionPath Absolute `.sln`, or null for a project no solution names.
 * @property {string|null} tcVersion The solution's TwinCAT version, when known.
 * @property {string[]} objectFiles Absolute paths of the objects the `.plcproj` compiles that lie
 *   inside the root, sorted. An object a `.plcproj` names outside the root (`..\..\X.TcPOU`) is never
 *   served: it is counted in `outsideFiles` and nothing else.
 * @property {number} outsideFiles How many of the compiled objects lie outside the root.
 */

/**
 * @typedef {Object} Discovery The PLC projects under one root.
 * @property {ProjectInfo[]} projects Projects whose `.plcproj` is inside the root.
 * @property {number} outsideProjects Projects found whose `.plcproj` resolves outside the root.
 * @property {number} outsideFiles Compiled objects outside the root, over every project.
 */

/**
 * The PLC projects under the root, confined: a project whose `.plcproj` resolves outside the root is
 * dropped, and so is every object path outside it.
 * @param {string} root
 * @returns {Discovery}
 */
function discoverProjects(root) {
    const projectMap = createProjectMap([root]);
    const solutionMap = createSolutionMap([root], projectMap);
    const projects = [];
    let outsideProjects = 0;
    let outsideFiles = 0;
    for (const p of projectMap.projects.values()) {
        if (!isInsideRoot(root, p.plcprojPath)) { outsideProjects++; continue; }
        const sln = solutionMap.solutionForProject(p.key);
        const all = Array.from(p.objectFiles.values());
        const inside = all.filter(f => isInsideRoot(root, f)).sort();
        outsideFiles += all.length - inside.length;
        projects.push({
            key: p.key,
            name: projectMap.displayName(p.key),
            plcprojPath: p.plcprojPath,
            dir: p.dir,
            solutionPath: sln && isInsideRoot(root, sln.slnPath) ? sln.slnPath : null,
            tcVersion: sln && isInsideRoot(root, sln.slnPath) ? solutionTcVersion(sln.slnPath) : null,
            objectFiles: inside,
            outsideFiles: all.length - inside.length
        });
    }
    projects.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return { projects, outsideProjects, outsideFiles };
}

/**
 * The line a tool adds when the projects it served name files outside the root; empty otherwise.
 * @param {ProjectInfo[]} projects
 * @returns {string}
 */
function outsideNotice(projects) {
    const n = projects.reduce((sum, p) => sum + p.outsideFiles, 0);
    return n > 0 ? `Note: ${n} file(s) the .plcproj names outside the project root are not served.` : '';
}

/** How long a discovery is trusted before the root is walked again for new projects. */
const DISCOVERY_TTL_MS = 30000;

/**
 * A cached {@link discoverProjects} for one root. A call re-walks the root only when a known
 * `.plcproj` or `.sln` changed or vanished, or the cached result is older than {@link DISCOVERY_TTL_MS}
 * (which is how a newly added project is found); otherwise it costs one `stat` per known project file.
 * @param {string} root
 * @param {{now?: () => number}} [opts]
 * @returns {{get: () => Discovery, invalidate: () => void}}
 */
function createProjectCache(root, opts = {}) {
    const now = opts.now || Date.now;
    let cached = null;
    let stamps = null;
    let at = 0;
    const statAll = (d) => {
        const m = new Map();
        for (const p of d.projects) {
            for (const f of [p.plcprojPath, p.solutionPath]) {
                if (!f) continue;
                try { m.set(f, fs.statSync(f).mtimeMs); } catch (e) { m.set(f, -1); }
            }
        }
        return m;
    };
    const fresh = () => {
        if (!cached || now() - at > DISCOVERY_TTL_MS) return false;
        for (const [f, t] of stamps) {
            let cur;
            try { cur = fs.statSync(f).mtimeMs; } catch (e) { cur = -1; }
            if (cur !== t) return false;
        }
        return true;
    };
    return {
        get: () => {
            if (!fresh()) {
                cached = discoverProjects(root);
                stamps = statAll(cached);
                at = now();
            }
            return cached;
        },
        invalidate: () => { cached = null; }
    };
}

/**
 * Picks the projects a tool works on: the one named by `spec` (its display name, its `.plcproj` path,
 * or any path inside its directory), or every project when `spec` is empty.
 * @param {string} root
 * @param {ProjectInfo[]} projects The discovered projects.
 * @param {unknown} spec
 * @returns {ProjectInfo[]}
 * @throws {CoreError} `no-project` when nothing matches, `outside-root` for a path outside the root.
 */
function selectProjects(root, projects, spec) {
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

/** Directories the implicit-root search visits at most, and how deep it goes. */
const IMPLICIT_SEARCH_MAX_DIRS = 2000;
const IMPLICIT_SEARCH_MAX_DEPTH = 6;

/**
 * Whether a directory may serve as a root the user did not name (the working directory or an MCP
 * root): never the home directory or a filesystem root, and only when a `.plcproj` is found within
 * a bounded walk (at most {@link IMPLICIT_SEARCH_MAX_DIRS} directories, {@link IMPLICIT_SEARCH_MAX_DEPTH}
 * levels, vendor and output folders skipped, symbolic links not followed). The bound keeps a server
 * started in a large directory from walking all of it.
 * @param {string} dir
 * @returns {boolean}
 */
function isImplicitProjectRoot(dir) {
    const abs = path.resolve(dir);
    if (abs === path.parse(abs).root) return false;
    if (abs === path.resolve(os.homedir())) return false;
    let visited = 0;
    const queue = [{ d: abs, depth: 0 }];
    while (queue.length > 0) {
        const { d, depth } = queue.shift();
        if (++visited > IMPLICIT_SEARCH_MAX_DIRS) return false;
        let entries;
        try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
        for (const e of entries) {
            if (e.isFile() && e.name.toLowerCase().endsWith('.plcproj')) return true;
        }
        if (depth >= IMPLICIT_SEARCH_MAX_DEPTH) continue;
        for (const e of entries) {
            if (e.isDirectory() && !PROJECT_WALK_SKIP_DIRS.has(e.name.toLowerCase())) queue.push({ d: path.join(d, e.name), depth: depth + 1 });
        }
    }
    return false;
}

/**
 * Whether create_project may write in a folder nobody named (the working directory with no project
 * yet; then only with an explicit `location`): never the home directory or a filesystem root.
 * @param {string} dir
 * @returns {boolean}
 */
function isCreationRoot(dir) {
    const abs = path.resolve(dir);
    return abs !== path.parse(abs).root && abs !== path.resolve(os.homedir());
}

module.exports = {
    isCreationRoot,
    displayPath, resolveInRoot, resolveObjectFile, isInsideRoot, discoverProjects, createProjectCache, selectProjects,
    outsideNotice, isImplicitProjectRoot, solutionTcVersion, DISCOVERY_TTL_MS
};
