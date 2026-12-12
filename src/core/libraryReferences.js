/**
 * @file core/libraryReferences.js
 * @description R25 phase 1: the libraries installed on this machine and the `.plcproj` reference
 * block that makes one usable in a PLC project.
 *
 * Installed libraries are found in XAE's installed-libraries (Managed Libraries) folder — detected
 * automatically on Windows when `tcToolkit.libraries.managedLibrariesPath` is empty — and in the user's
 * own repository folders (`tcToolkit.libraries.repositoryFolders`). Each library's metadata comes from the
 * `projectinfo` file XAE keeps beside it (`core/libraryProjectInfo`). Only a library without one (a loose
 * archive in a repository folder) falls back to its archive's string table
 * (`__shared_data_storage_string_table__.auxiliary`), where a field's value usually, but not always, follows
 * its name: an implausible follower is dropped, and the folder names fill the gap. A `.compiled-library-v3`
 * archive is opaque (magic `10 a6 d5 a7`), so without a `projectinfo` it has only its folder names.
 *
 * Archive reads are bounded (256 MiB), cached by `(path, size, mtime)` across calls, and asynchronous, so
 * the extension host's window never freezes on a large store. The walk budget is per root and a
 * truncated walk is reported as partial, never as complete.
 *
 * The edit itself is a pure text insertion: an unpinned `PlaceholderReference` or a pinned
 * `LibraryReference` goes into the `ItemGroup` that already holds library references (XML comments are
 * ignored), else a new `ItemGroup` before `<ProjectExtensions>` (or before `</Project>`). Nothing
 * outside the insertion changes, including the file's line endings and BOM (the BOM is the caller's to
 * preserve — `fsio.readTextFile` strips it and `editTextFile`/`writeTextKeepingBom` write it back).
 *
 * No `vscode`: the extension side is `src/commands/libraryReferenceCommands.js`, the agent side
 * `src/mcp/libraryReferenceTools.js`.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { CoreError } = require('./errors');
const { editTextFile } = require('./fsio');
const { parseLibraryReferences } = require('../lsp/plcprojRefs');
const { readZipEntries, readZipEntryData, parseStringTable } = require('../lsp/libsymbols');
const { parseProjectInfo, MAX_PROJECT_INFO_BYTES } = require('./libraryProjectInfo');

/** Extensions an installed library has. `.compiled-library-v3` is listed but not read. */
const LIBRARY_EXTENSIONS = Object.freeze(['.library', '.compiled-library', '.compiled-library-ge33', '.compiled-library-v3']);
/** The opaque v3 archive's magic. */
const V3_MAGIC = Buffer.from([0x10, 0xa6, 0xd5, 0xa7]);
/** The largest archive whose metadata is read (mirrors libsymbols' MAX_ARCHIVE_BYTES). */
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
/** Bounds on the store walk: a huge repository folder cannot stall the command. */
const MAX_WALK_DEPTH = 8;
const MAX_WALK_DIRS = 5000;
const MAX_ARCHIVES = 2000;
/** Bounds on the auto-detection search under %ProgramData%\Beckhoff\TwinCAT. */
const DETECT_SEARCH_DEPTH = 4;
const DETECT_SEARCH_DIRS = 500;
const WALK_SKIP_DIRS = new Set(['node_modules', '.git', '.svn', '.hg', '.vs', 'bin', 'obj']);
/** A namespace is a dotted IEC identifier (no spaces, dashes or a title). */
const NAMESPACE_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** `Project Information` field name → the metadata field it fills. */
const PROJECT_FIELDS = Object.freeze({
    DefaultNamespace: 'namespace',
    Company: 'company',
    Version: 'version',
    Placeholder: 'placeholder',
    Description: 'description'
});
/**
 * Texts that are never a field's value: another Project Information name, or an id. The string table stores
 * each text once, so a value that already occurred is missing and one of these follows the name instead.
 */
const PROJECT_FIELD_NAMES = new Set([
    ...Object.keys(PROJECT_FIELDS), 'Title', 'Author', 'Project', 'Released', 'LibraryCategories', 'LibraryCategoryIds',
    'Licenses', 'DocFormat', 'LanguageModelAttribute', 'LinkInSimulation', 'UsingExternalTypes', 'IECCodeConverter',
    'ServerBuildException', 'PreserveCompiledLibComments', 'CompiledLibraryCompatibilityVersion', 'TcLibraryId',
    'IsExternallyImplemented', 'IsInterfaceLibrary', 'IsEndUserLibrary', 'AutoResolveUnbound', 'UnitTestingDefine',
    'Library', 'Library Manager'
]);
const GUID_RE = /^\{?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\}?$/i;

/** Metadata cache: absolute path → `{identity, rootsKey, value}` (identity: both files' size and mtime). */
const metadataCache = new Map();
/** Observation counters for the harnesses; the extension never reads them. */
const __metadataStats = { reads: 0, hits: 0 };

/**
 * @typedef {Object} LibraryMetadata One installed archive.
 * @property {string} file Absolute path.
 * @property {string} title The library's title, as XAE's Library Manager lists it.
 * @property {string} placeholder The name of its placeholder (a `PlaceholderReference`'s `Include`), which can
 *   differ from the title; '' when it has none or it is unknown.
 * @property {string} company The distributor; '' when unknown.
 * @property {string} version The library version; '' when unknown.
 * @property {string} namespace The namespace the project must use; '' when absent or unreadable (v3).
 * @property {string} description A one-line description; '' when absent.
 * @property {boolean} opaque True for `.compiled-library-v3` (listed from folder names).
 * @property {string} [note] Why the archive's metadata was not read (too large), when it was not.
 */

/**
 * @typedef {Object} LibraryReference What `addReferenceToPlcProj` writes.
 * @property {string} title The library title (`DefaultResolution`, and a pinned `Include`).
 * @property {string} [placeholder] An unpinned reference's `Include`; the title when absent.
 * @property {string} [company]
 * @property {string} [version] `*` (or absent) for an unpinned reference, a version for a pinned one.
 * @property {string} [namespace]
 */

/**
 * @typedef {Object} LibraryDetection Where the managed-libraries folder(s) came from.
 * @property {'setting'|'auto'|'none'} source
 * @property {string[]} paths The folders used (one for a setting, every existing store for auto, none).
 * @property {string[]} tried The candidate paths tried (auto detection), or the search root marker.
 * @property {boolean} [searchTruncated] The bounded auto-detection search stopped at its directory budget.
 */

/**
 * @typedef {Object} LibraryDiscovery
 * @property {LibraryMetadata[]} libraries
 * @property {string[]} roots
 * @property {boolean} unknown No root at all, or none could be read.
 * @property {boolean} partial A walk stopped at a budget; the list is not complete.
 * @property {string[]} notes
 * @property {LibraryDetection} detection
 */

/**
 * The metadata fields from a library's shared-data string table: the text after each `Project Information`
 * name, unless that text cannot be its value (see PROJECT_FIELD_NAMES). A field it drops stays empty.
 * @param {string[]} strings The decoded string table.
 * @returns {{placeholder: string, company: string, version: string, namespace: string, description: string}}
 */
function metadataFromStrings(strings) {
    const list = Array.isArray(strings) ? strings.map((s) => String(s)) : [];
    const out = { placeholder: '', company: '', version: '', namespace: '', description: '' };
    let from = list.indexOf('Project Information');
    if (from < 0) from = 0;
    let to = list.length;
    if (from > 0) {
        const end = list.indexOf('Library Manager', from + 1);
        if (end > from) to = end;
    }
    for (let i = from; i + 1 < to; i++) {
        const field = PROJECT_FIELDS[list[i]];
        if (!field || out[field]) continue;
        const value = list[i + 1].trim();
        if (!value || PROJECT_FIELD_NAMES.has(value) || GUID_RE.test(value)) continue;
        if (field === 'namespace' && !isValidNamespace(value)) continue;
        if (field === 'version' && !/^\d+(?:\.\d+)+/.test(value)) continue;
        out[field] = value;
    }
    return out;
}

/** @param {unknown} value @returns {string[]} A settings string list, whichever form it came in. */
function stringList(value) {
    if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(';').map((v) => v.trim()).filter(Boolean);
    return [];
}

/**
 * Whether a namespace is a dotted IEC identifier.
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidNamespace(value) {
    return NAMESPACE_RE.test(String(value || '').trim());
}

/**
 * The configured roots only: the managed path when it is absolute, plus absolute repository folders.
 * Auto-detection happens in {@link discoverInstalledLibraries}; a relative value is never guessed at.
 * @param {{managedLibrariesPath?: string, repositoryFolders?: string[]|string,
 *   isAbsolute?: (p: string) => boolean}} [options]
 * @returns {{roots: string[], notes: string[]}}
 */
function libraryRoots(options = {}) {
    const isAbsolute = options.isAbsolute || path.isAbsolute;
    const roots = [];
    const notes = [];
    const managed = String(options.managedLibrariesPath || '').trim();
    if (managed) {
        if (isAbsolute(managed)) roots.push(managed);
        else notes.push(`tcToolkit.libraries.managedLibrariesPath must be an absolute path; "${managed}" is relative and was not used.`);
    }
    for (const folder of stringList(options.repositoryFolders)) {
        if (isAbsolute(folder)) roots.push(folder);
        else notes.push(`tcToolkit.libraries.repositoryFolders: "${folder}" is relative and was ignored.`);
    }
    return { roots: [...new Set(roots.map((root) => path.resolve(root)))], notes };
}

/**
 * Finds every installed-libraries (Managed Libraries) folder on Windows. A machine with 4024 and 4026
 * installed has both stores, and a project may use either, so **every** existing candidate is collected
 * (the confirmed 4026 ProgramData default, the ProgramData 3.1 variant, the confirmed 4024
 * `%TwinCAT3Dir%\Components\Plc\Managed Libraries`, the `Lib` repository folder, and every
 * `Managed Libraries` directory found by a bounded search), de-duplicated. When none exists, `tried`
 * lists the candidates and the search root for the report.
 * @param {{platform?: string, env?: Object<string, string|undefined>,
 *   isDirectory?: (p: string) => boolean|Promise<boolean>}} [options]
 * @returns {Promise<LibraryDetection>}
 */
async function detectManagedLibraries(options = {}) {
    const platform = options.platform || process.platform;
    const env = options.env || process.env;
    const isDirectory = options.isDirectory || (async (candidate) => {
        try { return (await fs.promises.stat(candidate)).isDirectory(); } catch { return false; }
    });
    const tried = [];
    /** @type {string[]} */
    const paths = [];
    const seen = new Set();
    const add = (candidate) => {
        const resolved = path.resolve(candidate);
        // Windows paths are case-insensitive; a Linux test path is still de-duplicated this way.
        const key = resolved.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        paths.push(resolved);
    };
    if (platform !== 'win32') return { source: 'none', paths, tried, searchTruncated: false };
    const programData = env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData';
    const twinCat3Dir = env.TwinCAT3Dir || 'C:\\TwinCAT\\3.1';
    let searchTruncated = false;
    const candidates = [
        // 4026 (XAE 64) — confirmed on a real machine 2026-12-11.
        path.join(programData, 'Beckhoff', 'TwinCAT', 'PlcEngineering', 'Managed Libraries'),
        // A 3.1 layout under the ProgramData tree.
        path.join(programData, 'Beckhoff', 'TwinCAT', '3.1', 'PlcEngineering', 'Managed Libraries'),
        // 4024 — confirmed on a real machine 2026-12-11.
        path.join(twinCat3Dir, 'Components', 'Plc', 'Managed Libraries'),
        path.join(twinCat3Dir, 'Components', 'Plc', 'Lib')
    ];
    for (const candidate of candidates) {
        tried.push(candidate);
        try {
            if (await isDirectory(candidate)) add(candidate);
        } catch {
            // an unreadable candidate is simply not a store
        }
    }
    // A bounded search for every "Managed Libraries" directory under the XAE ProgramData tree.
    const searchRoot = path.join(programData, 'Beckhoff', 'TwinCAT');
    tried.push(`${searchRoot} (searched to depth ${DETECT_SEARCH_DEPTH})`);
    try {
        const rootStat = await fs.promises.stat(searchRoot);
        if (rootStat.isDirectory()) {
            const queue = [{ dir: searchRoot, depth: 0 }];
            let visited = 0;
            while (queue.length > 0) {
                const { dir, depth } = queue.shift();
                if (++visited > DETECT_SEARCH_DIRS) { searchTruncated = true; break; }
                let entries;
                try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
                for (const entry of entries) {
                    if (!entry.isDirectory() || depth >= DETECT_SEARCH_DEPTH) continue;
                    const abs = path.join(dir, entry.name);
                    if (entry.name.toLowerCase() === 'managed libraries') {
                        add(abs);
                        continue; // do not descend into a store
                    }
                    if (!WALK_SKIP_DIRS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
                        queue.push({ dir: abs, depth: depth + 1 });
                    }
                }
            }
        }
    } catch {
        // no ProgramData tree to search
    }
    return { source: paths.length > 0 ? 'auto' : 'none', paths, tried, searchTruncated };
}

/**
 * A library's metadata from its folder names (a v3 archive, an unreadable archive, or an archive whose
 * string table has no `Project Information`). The common store layout is
 * `<root>/<Company>/<Title>/<Version>/<file>`, so the version is the file's folder, the title its
 * parent, and the company the parent of that when it is not a root. A file directly in a root uses its
 * name (without its extension) as the title.
 * @param {string} file
 * @param {string[]} roots
 * @returns {{title: string, company: string, version: string}}
 */
function folderMetadata(file, roots) {
    const rootSet = new Set((roots || []).map((root) => path.resolve(root).toLowerCase()));
    const fileDir = path.dirname(path.resolve(file));
    const base = path.basename(file);
    const stem = base.replace(/\.(?:compiled-library-v3|compiled-library-ge33|compiled-library|library)$/i, '');
    if (rootSet.has(fileDir.toLowerCase())) return { title: stem, company: '', version: '' };
    const versionFolder = path.basename(fileDir);
    const looksLikeVersion = /^\d+(?:\.\d+)+(?:[.-][0-9A-Za-z]+)*$/.test(versionFolder);
    if (!looksLikeVersion) {
        const parent = path.dirname(fileDir);
        return {
            title: versionFolder,
            version: '',
            company: rootSet.has(fileDir.toLowerCase()) || rootSet.has(parent.toLowerCase()) ? '' : path.basename(parent)
        };
    }
    const titleDir = path.dirname(fileDir);
    const companyDir = path.dirname(titleDir);
    return {
        title: path.basename(titleDir),
        version: versionFolder,
        company: rootSet.has(titleDir.toLowerCase()) || rootSet.has(companyDir.toLowerCase()) ? '' : path.basename(companyDir)
    };
}

/**
 * The `projectinfo` beside a library file: its identity for the cache, and a reader.
 * @param {string} dir
 * @returns {Promise<{identity: string, read: () => Promise<import('./libraryProjectInfo').ProjectInfo|null>}>}
 */
async function projectInfoIn(dir) {
    const file = path.join(dir, 'projectinfo');
    try {
        const stat = await fs.promises.stat(file);
        if (!stat.isFile() || stat.size > MAX_PROJECT_INFO_BYTES) return { identity: '', read: async () => null };
        return {
            identity: `${stat.size}:${stat.mtimeMs}`,
            read: async () => {
                try { return parseProjectInfo(await fs.promises.readFile(file)); } catch { return null; }
            }
        };
    } catch {
        return { identity: '', read: async () => null };
    }
}

/**
 * One library's metadata: its `projectinfo` when it has one, else its archive's string table, else the
 * folder names; cached by both files' size and mtime. An archive over {@link MAX_ARCHIVE_BYTES} is not
 * read, and says so in `note`.
 * @param {string} file
 * @param {string[]} [roots]
 * @returns {Promise<LibraryMetadata>}
 */
async function libraryMetadata(file, roots = []) {
    const abs = path.resolve(file);
    const rootsKey = (roots || []).map((root) => path.resolve(root).toLowerCase()).sort().join('|');
    let stat = null;
    try { stat = await fs.promises.stat(abs); } catch { /* unreadable: folder fallback */ }
    // Only XAE's own layout (a version folder) has one library per folder; in a flat folder a stray
    // `projectinfo` would describe every library in it.
    const fallback = folderMetadata(abs, roots);
    const projectInfo = fallback.version ? await projectInfoIn(path.dirname(abs)) : { identity: '', read: async () => null };
    const identity = stat ? `${stat.size}:${stat.mtimeMs}|${projectInfo.identity}` : '';
    if (stat) {
        const cached = metadataCache.get(abs);
        if (cached && cached.identity === identity && cached.rootsKey === rootsKey) {
            __metadataStats.hits++;
            return { ...cached.value };
        }
    }
    let opaque = path.extname(abs).toLowerCase() === '.compiled-library-v3';
    let note = '';
    const fields = { title: '', placeholder: '', company: '', version: '', namespace: '', description: '' };
    const info = await projectInfo.read();
    if (info) {
        Object.assign(fields, info);
    } else if (!opaque && stat && stat.size > MAX_ARCHIVE_BYTES) {
        note = `${abs} is larger than 256 MiB; its metadata was not read.`;
    } else if (!opaque) {
        try {
            const buf = await fs.promises.readFile(abs);
            __metadataStats.reads++;
            opaque = buf.length >= 4 && buf.subarray(0, 4).equals(V3_MAGIC);
            if (!opaque) {
                const entries = readZipEntries(buf);
                const entry = entries.find((e) => /__shared_data_storage_string_table__.*\.auxiliary$/i.test(e.name))
                    || entries.find((e) => /string_table.*\.auxiliary$/i.test(e.name));
                if (entry) Object.assign(fields, metadataFromStrings(parseStringTable(readZipEntryData(buf, entry))));
            }
        } catch {
            // unreadable archive: the folder names are all we have
        }
    }
    /** @type {LibraryMetadata} */
    const value = {
        file: abs,
        title: fields.title || (fallback.version ? fallback.title : fields.placeholder || fallback.title),
        placeholder: fields.placeholder,
        company: fields.company || fallback.company,
        version: fields.version || fallback.version,
        // The namespace is never guessed from the title (a title is not a valid namespace).
        namespace: fields.namespace || '',
        description: fields.description || '',
        opaque,
        ...(note ? { note } : {})
    };
    if (stat) metadataCache.set(abs, { identity, rootsKey, value });
    return { ...value };
}

/**
 * Empties the metadata cache (for the harnesses; the identity guard invalidates on its own).
 * @returns {void}
 */
function clearMetadataCache() {
    metadataCache.clear();
    __metadataStats.reads = 0;
    __metadataStats.hits = 0;
}

/**
 * Walks the roots for library archives, bounded and asynchronous. Unreadable roots/folders are skipped
 * (and reported), never thrown: a discovery failure must not hide the pack catalogue or block an add.
 * @param {{managedLibrariesPath?: string, repositoryFolders?: string[]|string, platform?: string,
 *   env?: Object<string, string|undefined>, maxDepth?: number, maxDirs?: number,
 *   isAbsolute?: (p: string) => boolean, isDirectory?: (p: string) => boolean|Promise<boolean>}} [options]
 * @returns {Promise<LibraryDiscovery>}
 */
async function discoverInstalledLibraries(options = {}) {
    const platform = options.platform || process.platform;
    const env = options.env || process.env;
    const isAbsolute = options.isAbsolute || path.isAbsolute;
    const notes = [];
    const configured = String(options.managedLibrariesPath || '').trim();
    /** @type {LibraryDetection} */
    let detection;
    if (configured) {
        const absolute = isAbsolute(configured);
        detection = {
            source: 'setting',
            paths: absolute ? [path.resolve(configured)] : [],
            tried: []
        };
    } else {
        detection = await detectManagedLibraries({ platform, env, isDirectory: options.isDirectory });
    }
    const configuredRoots = libraryRoots({
        managedLibrariesPath: configured,
        repositoryFolders: options.repositoryFolders,
        isAbsolute
    });
    notes.push(...configuredRoots.notes);
    /** @type {string[]} */
    const roots = [];
    for (const detected of detection.paths) {
        const resolved = path.resolve(detected);
        if (!roots.includes(resolved)) roots.push(resolved);
    }
    for (const configuredRoot of configuredRoots.roots) {
        if (!roots.includes(configuredRoot)) roots.push(configuredRoot);
    }
    const maxDepth = Math.max(0, Number(options.maxDepth ?? MAX_WALK_DEPTH));
    const maxDirs = Math.max(1, Number(options.maxDirs ?? MAX_WALK_DIRS));
    /** @type {LibraryMetadata[]} */
    const libraries = [];
    let readAny = false;
    let partial = false;
    const seen = new Set();
    for (const root of roots) {
        let entries;
        try {
            entries = await fs.promises.readdir(root, { withFileTypes: true });
            readAny = true;
        } catch (e) {
            notes.push(`Library store ${root} cannot be read (${e instanceof Error ? e.message : String(e)}).`);
            partial = true;
            continue;
        }
        const queue = [{ dir: root, depth: 0, entries }];
        let visited = 0;
        while (queue.length > 0) {
            const { dir, depth, entries: dirents } = queue.shift();
            if (++visited > maxDirs) {
                partial = true;
                notes.push(`Library store ${root}: the walk stopped at its ${maxDirs}-directory budget; the installed list is partial.`);
                break;
            }
            for (const dirent of dirents) {
                if (libraries.length >= MAX_ARCHIVES) {
                    partial = true;
                    notes.push(`Library store: the walk stopped at its ${MAX_ARCHIVES}-archive budget; the installed list is partial.`);
                    break;
                }
                const abs = path.join(dir, dirent.name);
                if (dirent.isDirectory()) {
                    if (depth < maxDepth && !WALK_SKIP_DIRS.has(dirent.name.toLowerCase()) && !dirent.name.startsWith('.')) {
                        try {
                            queue.push({ dir: abs, depth: depth + 1, entries: await fs.promises.readdir(abs, { withFileTypes: true }) });
                        } catch (e) {
                            notes.push(`Library folder ${abs} cannot be read (${e instanceof Error ? e.message : String(e)}).`);
                            partial = true;
                        }
                    } else if (depth >= maxDepth) {
                        partial = true;
                    }
                    continue;
                }
                if (!dirent.isFile() || !LIBRARY_EXTENSIONS.includes(path.extname(dirent.name).toLowerCase())) continue;
                const metadata = await libraryMetadata(abs, roots);
                if (metadata.note) notes.push(metadata.note);
                const key = [metadata.title, metadata.version, metadata.company, metadata.namespace]
                    .map((part) => String(part).toLowerCase()).join('|');
                if (seen.has(key)) continue;
                seen.add(key);
                libraries.push(metadata);
            }
            if (libraries.length >= MAX_ARCHIVES) break;
        }
    }
    libraries.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
        || a.version.localeCompare(b.version, undefined, { numeric: true, sensitivity: 'base' })
        || a.company.localeCompare(b.company, undefined, { sensitivity: 'base' })
        || a.file.localeCompare(b.file));
    return {
        libraries,
        roots,
        unknown: roots.length === 0 || !readAny,
        partial,
        notes,
        detection
    };
}

/**
 * The human-readable reason a store is unknown, partial or empty; the command, the MCP tool and
 * `suggest_libraries` show it. Empty when the store is readable and complete.
 * @param {LibraryDiscovery|null} discovery
 * @returns {string[]}
 */
function describeStore(discovery) {
    if (!discovery) return [];
    const lines = [];
    const detection = discovery.detection || { source: 'none', paths: [], tried: [] };
    const paths = detection.paths || [];
    if (detection.source === 'none') {
        if ((discovery.roots || []).length > 0) {
            lines.push(`No XAE installed-libraries folder was found; using the configured repository folder(s): ${discovery.roots.join(', ')}.`);
        } else {
            if ((detection.tried || []).length > 0) {
                lines.push('XAE\'s installed-libraries folder could not be found; tried:');
                for (const candidate of detection.tried) lines.push(`  - ${candidate}`);
            } else {
                lines.push('No installed-libraries folder is configured for this platform.');
            }
            lines.push('Set tcToolkit.libraries.managedLibrariesPath to the folder XAE uses.');
        }
    } else if (detection.source === 'auto' && paths.length > 0) {
        lines.push(`XAE's installed-libraries folder(s): ${paths.join(', ')}.`);
    } else if (detection.source === 'setting' && paths.length > 0) {
        lines.push(discovery.unknown
            ? `The installed-library folder(s) ${paths.join(', ')} could not be read.`
            : `XAE's installed-libraries folder: ${paths.join(', ')}.`);
    }
    if (detection.searchTruncated) {
        lines.push('The search for XAE\'s installed-libraries folder stopped at its budget; a store deeper under %ProgramData%\\Beckhoff\\TwinCAT may be missed.');
    }
    if (discovery.partial) lines.push('The installed list is incomplete (the walk stopped at a budget or a folder could not be read).');
    for (const note of discovery.notes || []) lines.push(note);
    if (!discovery.unknown && (discovery.libraries || []).length === 0 && (discovery.roots || []).length > 0) {
        lines.push(`No library archives were found in ${discovery.roots.join(', ')}.`);
    }
    return lines;
}

/** XML-escapes an attribute or text value. */
function xmlEscape(value) {
    return String(value || '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Masks XML comments with spaces, preserving the text's length and every newline (so indices still
 * line up with the original text). An unterminated comment masks to the end.
 * @param {string} xml
 * @returns {string}
 */
function maskXmlComments(xml) {
    return String(xml || '').replace(/<!--[\s\S]*?(?:-->|$)/g, (comment) => comment.replace(/[^\r\n]/g, ' '));
}

/**
 * Compares two dotted version strings, newest first. Numeric segments compare numerically; a release
 * sorts after its pre-release (`1.0.0` after `1.0.0-beta`). A shorter version sorts older
 * (`1.0` before `1.0.1`).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersions(a, b) {
    const parts = (value) => String(value || '').split(/[.\-]/)
        .map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
    const pa = parts(a);
    const pb = parts(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const x = pa[i];
        const y = pb[i];
        if (x === undefined && y === undefined) return 0;
        // A missing segment after the same prefix is a release; it is newer than a pre-release word.
        if (x === undefined) return typeof y === 'string' ? -1 : 1;
        if (y === undefined) return typeof x === 'string' ? 1 : -1;
        if (typeof x === 'number' && typeof y === 'number') {
            if (x !== y) return y - x;
        } else if (typeof x === 'string' && typeof y === 'string') {
            const order = y.localeCompare(x);
            if (order !== 0) return order;
        } else {
            // A numeric release segment is newer than a pre-release word.
            return typeof x === 'number' ? -1 : 1;
        }
    }
    return 0;
}

/**
 * Normalizes and validates a reference; a pinned one has a concrete version, an unpinned one `*`.
 * The namespace must be a dotted IEC identifier.
 * @param {LibraryReference} reference
 * @returns {{title: string, placeholder: string, company: string, version: string, namespace: string, pinned: boolean}}
 * @throws {CoreError} `bad-argument`.
 */
function normalizeReference(reference) {
    const title = String(reference && reference.title || '').trim();
    const company = String(reference && reference.company || '').trim();
    const version = String(reference && reference.version || '').trim();
    const namespace = String(reference && reference.namespace || '').trim();
    if (!title) throw new CoreError('bad-argument', 'A library reference needs the library title.');
    if (!company) throw new CoreError('bad-argument', 'A library reference needs the library company; it is unknown for this archive, so pin an installed version instead.');
    if (!namespace) throw new CoreError('bad-argument', 'A library reference needs a namespace.');
    if (!isValidNamespace(namespace)) {
        throw new CoreError('bad-argument', `The namespace "${namespace}" is not a dotted IEC identifier (letters, digits and underscores, parts separated by dots).`);
    }
    const placeholder = String(reference && reference.placeholder || '').trim() || title;
    return { title, placeholder, company, version, namespace, pinned: version !== '' && version !== '*' };
}

/**
 * The reference block's lines, indented relative to the `<PlaceholderReference>`/`<LibraryReference>`
 * start (children 2 spaces in). Unpinned is a `PlaceholderReference`; pinned a `LibraryReference`.
 * @param {LibraryReference} reference
 * @returns {{lines: string[], pinned: boolean}}
 */
function referenceBlock(reference) {
    const { title, placeholder, company, version, namespace, pinned } = normalizeReference(reference);
    if (pinned) {
        return {
            pinned,
            lines: [
                `<LibraryReference Include="${xmlEscape(`${title},${version},${company}`)}">`,
                `  <Namespace>${xmlEscape(namespace)}</Namespace>`,
                '</LibraryReference>'
            ]
        };
    }
    return {
        pinned,
        lines: [
            `<PlaceholderReference Include="${xmlEscape(placeholder)}">`,
            `  <DefaultResolution>${xmlEscape(`${title}, * (${company})`)}</DefaultResolution>`,
            `  <Namespace>${xmlEscape(namespace)}</Namespace>`,
            '</PlaceholderReference>'
        ]
    };
}

/** The Include/resolution-title/namespace spellings a `.plcproj` block answers to, upper-cased. */
function blockNames(block) {
    const names = new Set();
    const add = (value) => { const s = String(value || '').trim(); if (s) names.add(s.toUpperCase()); };
    add(String(block.include || '').split(',')[0]);
    add(String(block.resolution || '').split(',')[0]);
    for (const ns of block.namespaces || []) add(ns);
    return names;
}

/**
 * Whether a `.plcproj` already references a library, by title, placeholder or namespace (case-insensitive), across
 * any of the three spellings. A text argument is masked for XML comments; parsed blocks must already
 * come from masked text (parse `maskXmlComments(text)` once when checking many libraries).
 * @param {string|ReturnType<typeof parseLibraryReferences>} plcproj The project text, or its parsed blocks.
 * @param {{title?: string, placeholder?: string, namespace?: string}} reference
 * @returns {boolean}
 */
function isReferenced(plcproj, reference) {
    const blocks = typeof plcproj === 'string' ? parseLibraryReferences(maskXmlComments(plcproj)) : plcproj || [];
    const wanted = [reference && reference.title, reference && reference.placeholder, reference && reference.namespace]
        .map((v) => String(v || '').trim().toUpperCase()).filter(Boolean);
    if (wanted.length === 0) return false;
    return blocks.some((block) => {
        const names = blockNames(block);
        return wanted.some((name) => names.has(name));
    });
}

/** The leading whitespace of the line at `index`. */
function lineIndentAt(text, index) {
    const start = text.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
    return /^[ \t]*/.exec(text.slice(start, index))[0];
}

/**
 * The first `ItemGroup` holding a real (not commented-out) library reference.
 * @param {string} xml
 * @returns {{index: number, end: number, text: string, masked: string}|null}
 */
function referenceGroup(xml) {
    const maskedAll = maskXmlComments(xml);
    const re = /<ItemGroup\b[^>]*>[\s\S]*?<\/ItemGroup>/g;
    let match;
    while ((match = re.exec(maskedAll)) !== null) {
        if (/<(?:PlaceholderReference|LibraryReference)\b/.test(match[0])) {
            return {
                index: match.index,
                end: match.index + match[0].length,
                text: xml.slice(match.index, match.index + match[0].length),
                masked: match[0]
            };
        }
    }
    return null;
}

/**
 * Adds a library reference to a `.plcproj`'s text. The file's bytes outside the insertion are
 * unchanged; only the new block (and, when there is no library group, a new `ItemGroup`) is inserted.
 * XML comments are never written into and never satisfy the duplicate check.
 * @param {string} xml The BOM-less `.plcproj` text.
 * @param {LibraryReference} reference
 * @returns {{text: string, block: string, pinned: boolean}}
 * @throws {CoreError} `exists` when already referenced, `bad-argument`, `no-anchor`.
 */
function addReferenceToPlcProj(xml, reference) {
    const text = String(xml || '');
    const normalized = normalizeReference(reference);
    const masked = maskXmlComments(text);
    if (isReferenced(text, normalized)) {
        throw new CoreError('exists', `The project already references "${normalized.title}" (or its namespace "${normalized.namespace}").`);
    }
    const { lines, pinned } = referenceBlock(normalized);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const group = referenceGroup(text);
    let next;
    let block;
    if (group) {
        const childIndent = lineIndentAt(group.text, group.masked.search(/<(?:PlaceholderReference|LibraryReference)\b/));
        const indented = lines.map((line) => childIndent + line);
        block = indented.join(eol);
        const close = group.index + group.masked.lastIndexOf('</ItemGroup>');
        const lineStart = text.lastIndexOf('\n', close - 1) + 1;
        const before = text.slice(lineStart, close);
        if (/^[ \t]*$/.test(before) && lineStart > group.index) {
            next = `${text.slice(0, lineStart)}${block}${eol}${text.slice(lineStart)}`;
        } else {
            const groupIndent = lineIndentAt(text, group.index);
            next = `${text.slice(0, close)}${eol}${block}${eol}${groupIndent}${text.slice(close)}`;
        }
    } else {
        const anchor = /^[ \t]*<ProjectExtensions\b/m.exec(masked) || /^[ \t]*<\/Project>/m.exec(masked);
        if (!anchor) throw new CoreError('no-anchor', 'The .plcproj has no <ProjectExtensions> or </Project> to insert before.');
        const groupIndent = (/^[ \t]*<ItemGroup\b/m.exec(masked) || [anchor[0]])[0].match(/^[ \t]*/)[0];
        const childIndent = `${groupIndent}  `;
        const indented = lines.map((line) => childIndent + line);
        block = indented.join(eol);
        const insert = `${groupIndent}<ItemGroup>${eol}${block}${eol}${groupIndent}</ItemGroup>${eol}`;
        next = `${text.slice(0, anchor.index)}${insert}${text.slice(anchor.index)}`;
    }
    return { text: next, block, pinned };
}

/** The five predefined XML entities, decoded: a `.plcproj` writes `C &amp; D` for the company `C & D`. */
function xmlUnescape(value) {
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return String(value || '').replace(/&(amp|lt|gt|quot|apos);/g, (_all, name) => entities[name]);
}

/** A written version as the user picks it: `*` for the latest installed, which a library reference spells `newest`. */
function versionMeaning(written) {
    const version = String(written || '').trim();
    return version.toLowerCase() === 'newest' ? '*' : version;
}

/** Whether two names are the same library or company name: trimmed, in any letter case. */
function sameName(a, b) {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

/**
 * What a `.plcproj` uses for one library reference, read from its own text: the library, its version and where
 * that version is written. A placeholder has it in `<DefaultResolution>` (`Title, 4.8.0.0 (Company)`; `*` is the
 * latest installed), unless the project overrides it in a `<PlaceholderResolution>` of the same name, which then
 * decides. A library reference has it in the middle of its `Include` (`Title,3.5.1.0,Company`), where the latest
 * installed is `newest`: XAE drops a library reference that says `*` without a word (checked against XAE
 * 3.1.4026, 2026-12-12). Anything not
 * fully understood is refused: a version changed in the place that does not decide would look like success.
 * @param {string} xml The BOM-less `.plcproj` text.
 * @param {{kind: 'placeholder'|'reference', include: string}} reference As the project spells it.
 * @returns {{title: string, company: string, version: string, spots: Array<{start: number, end: number}>}}
 *   `version`: `*` for the latest installed, however it is spelled; `spots`: every place this library's version
 *   is written for the reference, in document order.
 * @throws {CoreError} `not-found` when it is not referenced, `bad-reference` when its version cannot be told.
 */
function referencedVersion(xml, reference) {
    const text = String(xml || '');
    const include = String(reference.include || '').trim();
    const name = xmlUnescape(include);
    const refuse = (why) => new CoreError('bad-reference', `The version of "${name}" cannot be changed here: ${why}. Change it in XAE.`);
    /** @typedef {{title: string, company: string, version: string, start: number, end: number}} Resolution */
    /** @type {Resolution[]} */
    const defaults = [];
    /** @type {Resolution[]} */
    const overrides = [];
    let found = false;
    const blocks = /<(PlaceholderReference|PlaceholderResolution|LibraryReference)\b[^>]*?\bInclude\s*=\s*"([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g;
    for (const block of maskXmlComments(text).matchAll(blocks)) {
        const [whole, tag, spelled, body = ''] = block;
        if ((tag === 'LibraryReference') !== (reference.kind === 'reference')) continue;
        if (tag === 'PlaceholderResolution' ? !sameName(spelled, include) : spelled.trim() !== include) continue;
        if (tag !== 'PlaceholderResolution') found = true;
        const parts = tag === 'LibraryReference'
            ? /^([^,]*)(,\s*)([^,]*?)\s*,([\s\S]*)$/.exec(spelled)
            : /<(?:DefaultResolution|Resolution)>([^<,]*)(,\s*)([^<()]*?)\s*\(([^<]*)\)\s*<\/(?:DefaultResolution|Resolution)>/.exec(body);
        if (!parts || !parts[3]) {
            if (tag === 'PlaceholderResolution') throw refuse('the project overrides it in a form this version does not read');
            continue;
        }
        const within = tag === 'LibraryReference'
            ? whole.indexOf('"', whole.search(/\bInclude\s*=/)) + 1
            : whole.length - `</${tag}>`.length - body.length + parts.index + parts[0].indexOf('>') + 1;
        const start = block.index + within + parts[1].length + parts[2].length;
        (tag === 'PlaceholderResolution' ? overrides : defaults).push({
            title: xmlUnescape(parts[1]).trim(), company: xmlUnescape(parts[4]).trim(), version: parts[3], start, end: start + parts[3].length
        });
    }
    if (!found) throw new CoreError('not-found', `The project does not reference "${name}" any more.`);
    const deciding = overrides.length > 0 ? overrides : defaults;
    if (deciding.length === 0) throw refuse('the reference names no version');
    const [first] = deciding;
    if (deciding.some((other) => !sameName(other.title, first.title) || !sameName(other.company, first.company) || other.version !== first.version)) {
        throw refuse('the project sets it more than once, differently');
    }
    // A default that names another library than the override is left alone: the version is not one of its own.
    const spots = [...defaults, ...overrides].filter((other) => sameName(other.title, first.title) && sameName(other.company, first.company))
        .sort((a, b) => a.start - b.start).map(({ start, end }) => ({ start, end }));
    return { title: first.title, company: first.company, version: versionMeaning(first.version), spots };
}

/**
 * Changes the version a `.plcproj` uses for a library it already references (see {@link referencedVersion}).
 * Only the version text changes; XML comments are never written into.
 * @param {string} xml The BOM-less `.plcproj` text.
 * @param {{kind: 'placeholder'|'reference', include: string}} reference As the project spells it.
 * @param {string} version `*` or an exact version.
 * @returns {{text: string, changed: boolean}}
 * @throws {CoreError} as referencedVersion, plus `bad-argument`, and `exists` when another reference already
 *   names the library in that version.
 */
function setReferenceVersion(xml, reference, version) {
    const text = String(xml || '');
    const wanted = String(version || '').trim();
    if (wanted !== '*' && !/^\d+(?:\.[0-9A-Za-z-]+)*$/.test(wanted)) throw new CoreError('bad-argument', `"${wanted}" is not a library version.`);
    const { title, company, version: current, spots } = referencedVersion(text, reference);
    if (reference.kind === 'reference' && wanted !== current && parseLibraryReferences(maskXmlComments(text)).some((block) => {
        const [otherTitle, otherVersion, ...otherCompany] = block.include.split(',');
        return block.kind === 'reference' && sameName(xmlUnescape(otherTitle), title) && sameName(versionMeaning(otherVersion), wanted) && sameName(xmlUnescape(otherCompany.join(',')), company);
    })) {
        throw new CoreError('exists', `The project already has a reference to ${title} ${wanted}.`);
    }
    const written = reference.kind === 'reference' && wanted === '*' ? 'newest' : wanted;
    let next = text;
    for (const { start, end } of [...spots].reverse()) next = next.slice(0, start) + written + next.slice(end);
    return { text: next, changed: next !== text };
}

/**
 * Adds a reference to a `.plcproj` file, preserving its BOM and refusing a file that changed while it
 * was being read. Thin wrapper over `fsio.editTextFile`.
 * @param {string} file Absolute `.plcproj` path.
 * @param {LibraryReference} reference
 * @returns {{file: string, block: string, pinned: boolean, changed: boolean}}
 */
function addReferenceToFile(file, reference) {
    let block = '';
    let pinned = false;
    const result = editTextFile(file, (text) => {
        const inserted = addReferenceToPlcProj(text, reference);
        block = inserted.block;
        pinned = inserted.pinned;
        return inserted.text;
    });
    return { file, block, pinned, changed: result.changed };
}

/**
 * Whether TwinCAT XAE (or Visual Studio) is running. Windows only and asynchronous; a failure reads as
 * "not running" (the caller shows a warning, never blocks).
 * @param {{platform?: string, execFile?: Function, timeoutMs?: number}} [options] `execFile` is an
 *   injectable probe with `child_process.execFile`'s `(command, args, options, callback)` signature.
 * @returns {Promise<boolean>}
 */
async function xaeIsRunning(options = {}) {
    if ((options.platform || process.platform) !== 'win32') return false;
    const execFile = options.execFile || childProcess.execFile;
    return new Promise((resolve) => {
        let settled = false;
        const done = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        try {
            execFile('tasklist', ['/FO', 'CSV', '/NH'], {
                encoding: 'utf8',
                timeout: options.timeoutMs || 5000,
                windowsHide: true
            }, (error, stdout) => done(!error && /\b(?:TcXaeShell|devenv)\.exe\b/i.test(String(stdout || ''))));
        } catch {
            done(false);
        }
    });
}

module.exports = {
    LIBRARY_EXTENSIONS,
    MAX_ARCHIVE_BYTES,
    metadataFromStrings,
    libraryMetadata,
    folderMetadata,
    libraryRoots,
    detectManagedLibraries,
    discoverInstalledLibraries,
    describeStore,
    isValidNamespace,
    maskXmlComments,
    referenceBlock,
    addReferenceToPlcProj,
    addReferenceToFile,
    referencedVersion,
    setReferenceVersion,
    isReferenced,
    xaeIsRunning,
    compareVersions,
    clearMetadataCache,
    __metadataStats
};
