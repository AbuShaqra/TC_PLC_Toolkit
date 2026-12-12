/**
 * @file core/stubPacks.js
 * @description Library stub packs for unit test runs (R23). A test run compiles the project's objects, and a
 * POU that uses a vendor library block (`AXIS_REF`, `MC_Power` …) does not compile without that library's
 * declarations. A stub pack is one compiled `.stlib` per library: every type and block of the library with
 * empty bodies, named as the library names them. This module finds the libraries a
 * `.plcproj` references, downloads the matching packs once into a cache (`~/.tc-toolkit/library-stubs`), and
 * returns one folder per pack for the compiler's `-L`.
 *
 * Only the packs a project references are passed: the compiler builds every `.stlib` on `-L` into each test
 * run, used or not. A pack's own dependencies come with it (Tc2_MC2 needs Tc2_System's types).
 *
 * The index (`index.json`) is fetched at most once a day; when it cannot be fetched (offline, blocked), the cached
 * index and packs are used, and a run without packs still runs (its POUs that use library blocks fail to compile,
 * as before). Each pack's SHA-256 is checked against the index before it is used.
 *
 * vscode-free: the Test Explorer and the MCP server (`run_tests`) share it through `runProjectTests`.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { parseLibraryReferences } = require('../lsp/plcprojRefs');
const { maskXmlComments, referencedVersion } = require('./libraryReferences');

/** Where the packs are published (a public repository's latest release). */
const DEFAULT_INDEX_URL = 'https://github.com/AbuShaqra/tc-toolkit-stubs/releases/latest/download/index.json';
/** The `.stlib` format the bundled compiler reads. A pack of another format is not used. */
const STLIB_FORMAT = 1;
/** How long a fetched index is trusted before it is fetched again. */
const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const PACK_NAME = /^[A-Za-z0-9_]+$/;
/** A concrete library version as XAE writes it (`3.3.75.0`). */
const LIBRARY_VERSION = /^\d{1,9}(?:\.\d{1,9}){0,3}$/;
/** A pack file's name (`<Lib>.stlib`, `<Lib>.docs.json`): one path component, never `.` or `..`. */
const PACK_FILE = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;

/**
 * Whether `value` is one safe path component: the allowed characters, and not `.` or `..`.
 * @param {unknown} value
 * @returns {boolean}
 */
function safeComponent(value) {
    return PACK_FILE.test(String(value || ''));
}

/** The default cache folder, shared by the extension, the MCP server and any later CLI. */
function defaultCacheDir() {
    return path.join(os.homedir(), '.tc-toolkit', 'library-stubs');
}

/**
 * The library names a `.plcproj` references, upper-cased: each reference's Include name, the library name at
 * the head of its default resolution (`Tc2_MC2, * (Beckhoff Automation GmbH)`) and of the project's own one, and
 * its namespaces.
 * @param {string} plcprojPath
 * @returns {Set<string>}
 */
function referencedLibraries(plcprojPath) {
    const names = new Set();
    let xml;
    try {
        xml = fs.readFileSync(plcprojPath, 'utf8');
    } catch {
        return names;
    }
    for (const block of parseLibraryReferences(xml)) {
        const candidates = [block.include, String(block.resolution || '').split(',')[0], String(block.override || '').split(',')[0], ...block.namespaces];
        for (const c of candidates) {
            const name = String(c || '').trim();
            if (name) names.add(name.toUpperCase());
        }
    }
    return names;
}

/**
 * The library version a pack describes, from its index entry's optional `libraryVersion`.
 * @param {any} entry
 * @returns {string} '' when the index does not say (an older index, or a pack made from the documentation).
 */
function stubLibraryVersion(entry) {
    const version = entry && typeof entry.libraryVersion === 'string' ? entry.libraryVersion.trim() : '';
    return LIBRARY_VERSION.test(version) ? version : '';
}

/**
 * How the version a project uses relates to the one its stub describes. Only two concrete versions are compared
 * (`3.3.75` is `3.3.75.0`).
 * @param {string} projectVersion As the project writes it.
 * @param {string} stubVersion
 * @returns {'same'|'other'|'latest'|'unknown'} `latest`: the project takes whatever is installed; `unknown`: one
 *   of the two is missing or not a plain version (`3.3.40.0-rc1`).
 */
function stubVersionRelation(projectVersion, stubVersion) {
    const [a, b] = [projectVersion, stubVersion].map((v) => String(v || '').trim());
    if (!LIBRARY_VERSION.test(b)) return 'unknown';
    if (/^(?:\*|newest)$/i.test(a)) return 'latest';
    if (!LIBRARY_VERSION.test(a)) return 'unknown';
    const [pa, pb] = [a, b].map((v) => v.split('.').map(Number));
    return [0, 1, 2, 3].some((i) => (pa[i] || 0) !== (pb[i] || 0)) ? 'other' : 'same';
}

/**
 * One note for the libraries a project pins to another version than the used stubs describe.
 * @param {string} plcprojPath
 * @param {string[]} used Pack names.
 * @param {Map<string, string>} versions Upper-cased pack name → the version it describes.
 * @returns {string[]} Empty when there is none.
 */
function versionNotes(plcprojPath, used, versions) {
    if (versions.size === 0) return [];
    let xml;
    try {
        xml = fs.readFileSync(plcprojPath, 'utf8').replace(/^\uFEFF/, '');
    } catch {
        return [];
    }
    /** @type {Set<string>} */
    const differing = new Set();
    for (const block of parseLibraryReferences(maskXmlComments(xml))) {
        let reference;
        try {
            reference = referencedVersion(xml, { kind: block.kind, include: block.include });
        } catch {
            continue; // written in a form we do not read: nothing to compare
        }
        // By the library's own name: a pack found by the placeholder's name or the namespace only may be of
        // another library than the one the project resolves it to.
        const name = used.find((u) => u.toUpperCase() === reference.title.trim().toUpperCase());
        const stub = name && versions.get(name.toUpperCase());
        if (stub && stubVersionRelation(reference.version, stub) === 'other') differing.add(`${name} (stub ${stub}, project ${reference.version})`);
    }
    if (differing.size === 0) return [];
    return [`Library stubs of another version than the project uses: ${[...differing].join(', ')}. Declarations that changed between them may not match.`];
}

/** @param {any} index @returns {string} '' when the index is usable, else why not. */
function indexProblem(index) {
    if (!index || typeof index !== 'object' || !index.libraries || typeof index.libraries !== 'object') return 'the pack index is not valid';
    if (index.formatVersion !== 1) return `the pack index has format ${index.formatVersion}; this TC Toolkit reads format 1`;
    // The packs are for TwinCAT 3 only; an index of another platform is never used (an index without the field
    // predates it and is TwinCAT's).
    if (index.platform !== undefined && index.platform !== 'twincat3') return `the pack index is for ${index.platform}, not TwinCAT 3`;
    return '';
}

/**
 * Fetch `url` as bytes. `fetchImpl` defaults to the runtime's fetch.
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<Buffer>}
 */
async function fetchBytes(url, fetchImpl) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return Buffer.from(await response.arrayBuffer());
}

/** Write `data` to `file` through a temporary name, so a reader never sees half a file. */
function writeAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(temp, data);
    fs.renameSync(temp, file);
}

/**
 * The pack index: the cached copy when it is younger than a day, else a fresh fetch, else the cached copy
 * whatever its age. Returns `{index, note}`; `index` is undefined when there is none.
 */
async function loadIndex(cacheDir, indexUrl, fetchImpl, now) {
    const file = path.join(cacheDir, 'index.json');
    let cached;
    try {
        cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        cached = undefined;
    }
    const fresh = cached && cached.indexUrl === indexUrl && typeof cached.fetchedAt === 'number' && now - cached.fetchedAt < INDEX_MAX_AGE_MS;
    if (fresh) return { index: cached.index, note: '' };
    try {
        const index = JSON.parse((await fetchBytes(indexUrl, fetchImpl)).toString('utf8'));
        const problem = indexProblem(index);
        if (problem) throw new Error(problem);
        writeAtomic(file, JSON.stringify({ indexUrl, fetchedAt: now, index }, null, 2));
        return { index, note: '' };
    } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        if (cached && cached.index) return { index: cached.index, note: `Library stubs: could not refresh the pack index (${why}); using the cached one.` };
        return { index: undefined, note: `Library stubs: could not fetch the pack index (${why}); running without library stubs.` };
    }
}

/**
 * The folder one pack is cached in (`<cacheDir>/<packVersion>/<name>`), refusing a name or version
 * that is not a plain path component.
 * @param {any} index
 * @param {string} name The index's spelling.
 * @param {string} cacheDir
 * @returns {string}
 */
function packFolder(index, name, cacheDir) {
    const version = String(index.packVersion || '0');
    if (!PACK_NAME.test(name) || !safeComponent(version)) throw new Error(`unexpected pack name ${String(name)} or version ${version}`);
    return path.join(cacheDir, version, name);
}

/**
 * The cached pack file of `name`, downloaded and checked first when it is missing.
 * @returns {Promise<string>} The pack's folder.
 */
async function ensurePack(index, name, entry, cacheDir, indexUrl, fetchImpl) {
    const dir = packFolder(index, name, cacheDir);
    const file = path.join(dir, `${name}.stlib`);
    const sha = String(entry.sha256 || '').toLowerCase();
    const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
    if (fs.existsSync(file) && digest(fs.readFileSync(file)) === sha) return dir;
    const url = new URL(String(entry.file || `${name}.stlib`), indexUrl).toString();
    const data = await fetchBytes(url, fetchImpl);
    if (digest(data) !== sha) throw new Error(`${name}.stlib does not match the pack index (SHA-256)`);
    writeAtomic(file, data);
    return dir;
}

/**
 * The cached docs file (`<Lib>.docs.json`, format 1) of one pack entry, downloaded and checked first
 * when it is missing. Older packs have no `docs`, so this returns `''` and the callers work from the
 * `.stlib` alone. The docs file lives in the pack's own folder; it is a separate, much smaller fetch,
 * so the library tools can read descriptions without downloading every `.stlib`.
 *
 * A failure here is the caller's to turn into a note: docs are an enrichment, never a pack's validity.
 * @param {any} index
 * @param {string} name The index's spelling.
 * @param {any} entry
 * @param {string} cacheDir
 * @param {string} indexUrl
 * @param {typeof fetch} fetchImpl
 * @param {{allowFetch?: boolean}} [options] `allowFetch` false verifies a cached file without any
 *   network access (the library tools' `off` mode); a missing or mismatching file then yields ''.
 * @returns {Promise<string>} The docs file's path, or `''` when the entry has none (or no digest, or no
 *   cached file while fetching is disallowed).
 */
async function ensureDocs(index, name, entry, cacheDir, indexUrl, fetchImpl, options = {}) {
    if (!entry || !entry.docs || typeof entry.docs !== 'object') return '';
    const file = path.basename(String(entry.docs.file || `${name}.docs.json`));
    if (!safeComponent(file)) throw new Error(`unexpected docs file name ${file}`);
    const sha = String(entry.docs.sha256 || '').toLowerCase();
    if (!sha) return '';
    const target = path.join(packFolder(index, name, cacheDir), file);
    const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
    if (fs.existsSync(target) && digest(fs.readFileSync(target)) === sha) return target;
    if (options.allowFetch === false) return '';
    const url = new URL(String(entry.docs.file || `${name}.docs.json`), indexUrl).toString();
    const data = await fetchBytes(url, fetchImpl);
    if (digest(data) !== sha) throw new Error(`${file} does not match the pack index (SHA-256)`);
    writeAtomic(target, data);
    return target;
}

/**
 * The cached pack index, with no network access at all (the library tools' `off` mode: only what a
 * previous run downloaded is used).
 * @param {string} cacheDir
 * @param {string} indexUrl
 * @returns {{index: any, note: string}} `index` is undefined when no usable cached copy exists.
 */
function readCachedIndex(cacheDir, indexUrl) {
    const file = path.join(cacheDir, 'index.json');
    let cached;
    try {
        cached = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        cached = undefined;
    }
    if (cached && cached.indexUrl === indexUrl && cached.index) return { index: cached.index, note: '' };
    const why = cached ? `the cached pack index is for ${cached.indexUrl}` : `no pack index is cached under ${cacheDir}`;
    return { index: undefined, note: `Library stubs: ${why}; library stubs are off, so no index is fetched.` };
}

/**
 * The stub packs for a set of library names: each name that has a pack, plus that pack's dependencies.
 * @param {Set<string>} names Upper-cased library names (Include, resolution head or namespace).
 * @param {{mode?: string, folder?: string, cacheDir?: string, indexUrl?: string, fetchImpl?: typeof fetch,
 *   now?: number}} [options] `mode`: `download` (default) or `off`. `folder`: a folder of `.stlib` files to use
 *   instead of downloading (all of them are passed).
 * @returns {Promise<{dirs: string[], used: string[], notes: string[], files: Map<string, string>, versions: Map<string, string>}>}
 *   `dirs` for `-L`; `used` the pack names, in dependency order; `files` upper-cased pack name → its `.stlib`
 *   path; `versions` upper-cased pack name → the library version it describes, where the index says (never for
 *   a custom folder).
 */
async function stubPacksFor(names, options = {}) {
    const notes = [];
    /** @type {Map<string, string>} */
    const files = new Map();
    /** @type {Map<string, string>} */
    const versions = new Map();
    const mode = String(options.mode || 'download');
    if (mode === 'off') return { dirs: [], used: [], notes, files, versions };
    const folder = String(options.folder || '').trim();
    if (folder) {
        if (!fs.existsSync(folder)) return { dirs: [], used: [], notes: [`Library stubs: the folder ${folder} does not exist.`], files, versions };
        const used = fs.readdirSync(folder).filter((f) => /\.stlib$/i.test(f)).map((f) => f.replace(/\.stlib$/i, ''));
        for (const name of used) files.set(name.toUpperCase(), path.join(folder, `${name}.stlib`));
        return { dirs: [folder], used, notes, files, versions };
    }
    if (names.size === 0) return { dirs: [], used: [], notes, files, versions };
    const cacheDir = options.cacheDir || defaultCacheDir();
    const indexUrl = options.indexUrl || DEFAULT_INDEX_URL;
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const { index, note } = await loadIndex(cacheDir, indexUrl, fetchImpl, options.now ?? Date.now());
    if (note) notes.push(note);
    if (!index) return { dirs: [], used: [], notes, files, versions };
    /** @type {Map<string, string>} upper-cased name → the index's spelling */
    const byUpper = new Map(Object.keys(index.libraries).map((name) => [name.toUpperCase(), name]));
    const wanted = [];
    const seen = new Set(); // marked before recursing, so a dependency cycle in the index cannot loop
    const add = (name) => {
        if (seen.has(name)) return;
        seen.add(name);
        const entry = index.libraries[name];
        if (!entry || (entry.stlibFormatVersion ?? STLIB_FORMAT) !== STLIB_FORMAT) return;
        for (const dep of Array.isArray(entry.dependencies) ? entry.dependencies : []) {
            const depName = byUpper.get(String(dep).toUpperCase());
            if (depName) add(depName);
        }
        wanted.push(name);
    };
    for (const ref of names) {
        const name = byUpper.get(ref);
        if (name) add(name);
    }
    const dirs = [];
    const used = [];
    for (const name of wanted) {
        try {
            const dir = await ensurePack(index, name, index.libraries[name], cacheDir, indexUrl, fetchImpl);
            dirs.push(dir);
            used.push(name);
            files.set(name.toUpperCase(), path.join(dir, `${name}.stlib`));
            const version = stubLibraryVersion(index.libraries[name]);
            if (version) versions.set(name.toUpperCase(), version);
        } catch (e) {
            notes.push(`Library stubs: ${name} is not available (${e instanceof Error ? e.message : String(e)}).`);
        }
    }
    return { dirs, used, notes, files, versions };
}

/**
 * The library stub folders for one project's test run (see stubPacksFor for `options`).
 * @param {string} plcprojPath
 * @param {Parameters<typeof stubPacksFor>[1]} [options]
 * @returns {Promise<{dirs: string[], used: string[], notes: string[]}>}
 */
async function stubPackDirs(plcprojPath, options = {}) {
    const mode = String(options.mode || 'download');
    const names = mode === 'off' || String(options.folder || '').trim() ? new Set() : referencedLibraries(plcprojPath);
    const { dirs, used, notes, versions } = await stubPacksFor(names, options);
    return { dirs, used, notes: [...notes, ...versionNotes(plcprojPath, used, versions)] };
}

module.exports = {
    stubPackDirs, stubPacksFor, referencedLibraries, defaultCacheDir, DEFAULT_INDEX_URL, STLIB_FORMAT,
    stubLibraryVersion, stubVersionRelation, loadIndex, packFolder, ensurePack, ensureDocs, readCachedIndex
};
