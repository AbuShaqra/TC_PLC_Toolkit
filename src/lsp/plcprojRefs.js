'use strict';

/**
 * @file plcprojRefs.js
 * @description One read, one parse, one walk for the `.plcproj`'s library reference blocks.
 *
 * Why this exists: a single project scan opened the same `.plcproj` **three times** — once in
 * libraries.js `indexLibraryNamespaces` (for the namespace set) and twice in libsymbols.js
 * `indexLibraryTitles`, which `indexLibrarySymbols` and `indexTypeSystem` each call to establish the
 * title → namespace map before they attribute anything. Three reads, three regex passes, three
 * directory walks, per project per scan, over identical bytes.
 *
 * The three consumers want different views of the *same* blocks, so this parses each reference block
 * once into a record that carries every field any of them needs:
 *
 *     <PlaceholderReference Include="System_VisuElems">          <- include
 *       <DefaultResolution>VisuElems, 4.8.0.0 (System)</...>     <- resolution
 *       <Namespace>VisuElems</Namespace>                         <- namespace
 *     </PlaceholderReference>
 *
 * The records are **read-only** and shared between projects: unlike the signature records in
 * parseCache.js, nothing downstream mutates them (each consumer copies the strings it needs into its
 * own registry), so no clone is needed here. Identity is `(absolute path, mtimeMs, size)`, the same
 * guard the archive and parse caches use.
 *
 * The skip set lives here too, because it is the *project-artifact* set — see PROJECT_SKIP_DIRS in
 * twincatWorkspace.js for the half of that story that must NOT skip `_libraries`.
 */

const fs = require('fs');
const path = require('path');
const { walkFiles, PROJECT_SKIP_DIRS } = require('../twincatWorkspace');
const log = require('./log');

/**
 * Directories that never hold a project's own `.plcproj`, `.tmc` or signatures dump: vendored library
 * archives, generated ST exports, build output, VCS and tooling. Compared lower-cased.
 *
 * The same Set object as twincatWorkspace.js's PROJECT_SKIP_DIRS (the discovery owner) — imported
 * directly, by identity, rather than restated. There is no require cycle to fear here: the owner is
 * dependency-free (Node `fs`/`path` only), so it cannot import back into this module, unlike
 * libsymbols.js, which imports THIS module and so cannot be the source instead. test_collect_scope.js
 * pins this Set equal to libsymbols.js's PROJECT_SKIP_DIRS (now the same identity on both sides) and
 * pins the one entry that must NOT be in the archive-walker's set.
 * @type {Set<string>}
 */
const PLCPROJ_SKIP_DIRS = PROJECT_SKIP_DIRS;

/**
 * @typedef {Object} LibraryReferenceBlock
 * @property {'placeholder'|'reference'} kind Which element declared the reference.
 * @property {string} include Raw `Include` attribute ('' when the element has none).
 * @property {string} resolution Raw `<DefaultResolution>` text ('' when the element has none).
 * @property {string} [override] The `<Resolution>` text of the project's `<PlaceholderResolution>` of the same
 *           name, which then decides instead of `resolution`; '' when there is one we cannot read, absent when
 *           there is none.
 * @property {string} namespace The FIRST `<Namespace>` tag in the block, trimmed ('' when the block
 *           declares none, or when that first tag is blank) — what libsymbols.js attributes archives
 *           and types to.
 * @property {string[]} namespaces EVERY `<Namespace>` in the block, in document order. libraries.js
 *           has always taken all of them; keeping both views is what lets one parse serve both
 *           consumers without changing either one's behaviour.
 */

/**
 * Observation counters for the harnesses — never read by the extension.
 * `reads` counts a `.plcproj` actually read and parsed, `hits` a read avoided.
 * @type {{reads: number, hits: number}}
 */
const __stats = { reads: 0, hits: 0 };

/** @type {Map<string, {mtimeMs: number, size: number, value: LibraryReferenceBlock[]}>} */
const refsCache = new Map();

/** Only `<Namespace>` tags INSIDE a reference block count — the tag is generic enough that it also
 *  appears under `<Compile>`, and matching it document-wide would pick up unrelated settings. */
const REFERENCE_BLOCK = /<(PlaceholderReference|LibraryReference)\b([^>]*)>([\s\S]*?)<\/\1>/g;

/** A project's override of a placeholder: `<PlaceholderResolution Include="X"><Resolution>T, 1.0 (C)</Resolution>`. */
const OVERRIDE_BLOCK = /<PlaceholderResolution\b[^>]*?\bInclude\s*=\s*"([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/PlaceholderResolution>)/g;

/**
 * Parses the library reference blocks out of a `.plcproj`'s XML.
 * @param {string} xml Raw `.plcproj` text.
 * @returns {LibraryReferenceBlock[]} Blocks in document order (a block with no `<Namespace>` is kept:
 *          it still has no namespace to contribute, and dropping it here would hide that from a
 *          future consumer that cares about the Include alone).
 */
function parseLibraryReferences(xml) {
    /** @type {LibraryReferenceBlock[]} */
    const blocks = [];
    REFERENCE_BLOCK.lastIndex = 0;
    let block;
    while ((block = REFERENCE_BLOCK.exec(xml)) !== null) {
        const attrs = block[2] || '';
        const body = block[3] || '';

        // Two views of the same tags, because the two consumers have always differed and neither may
        // change: libraries.js takes every non-empty one, libsymbols.js takes the FIRST tag whatever
        // it holds — a block whose first `<Namespace>` is blank contributed no title before this
        // module existed, and must still contribute none.
        const namespaces = [];
        let first = null;
        const nsRegex = /<Namespace>([^<]+)<\/Namespace>/g;
        let ns;
        while ((ns = nsRegex.exec(body)) !== null) {
            const name = ns[1].trim();
            if (first === null) first = name;
            if (name) namespaces.push(name);
        }

        const include = /Include\s*=\s*"([^"]*)"/i.exec(attrs);
        const resolution = /<DefaultResolution>([^<]+)<\/DefaultResolution>/.exec(body);

        blocks.push({
            kind: block[1] === 'PlaceholderReference' ? 'placeholder' : 'reference',
            include: include ? include[1] : '',
            resolution: resolution ? resolution[1] : '',
            namespace: first || '',
            namespaces
        });
    }
    for (const [, name, body = ''] of xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(OVERRIDE_BLOCK)) {
        const text = /<Resolution>([^<]+)<\/Resolution>/.exec(body);
        for (const b of blocks) {
            if (b.kind !== 'placeholder' || b.include.trim().toLowerCase() !== name.trim().toLowerCase()) continue;
            const value = text ? text[1] : '';
            // Set twice, differently: which one decides is not known.
            b.override = b.override === undefined || b.override === value ? value : '';
        }
    }
    return blocks;
}

/**
 * The library reference blocks of one `.plcproj`, read and parsed at most once per
 * (path, mtimeMs, size).
 *
 * The returned array is shared — see the file header: these records are read-only by contract.
 * @param {string} filePath Absolute path to a `.plcproj`.
 * @returns {LibraryReferenceBlock[]|null} null when the file cannot be statted or read; every caller
 *          then contributes nothing for it rather than guessing, which is the pre-existing behaviour.
 */
function readLibraryReferences(filePath) {
    let stat;
    try {
        stat = fs.statSync(filePath);
    } catch (e) {
        return null;
    }
    const key = path.resolve(filePath).toLowerCase();
    const entry = refsCache.get(key);
    if (entry && entry.mtimeMs === stat.mtimeMs && entry.size === stat.size) {
        __stats.hits++;
        return entry.value;
    }
    let xml;
    try {
        xml = fs.readFileSync(filePath, 'utf8');
    } catch (e) {
        // `debug` here, unlike projectMap.js's `warn` for the same file: that read decides a whole
        // project's object list, this one only decides which library NAMESPACES it declares, and the
        // consequence is a narrower library catalog rather than an empty index.
        log.debug('plcproj-references-unreadable', { file: filePath, error: e });
        return null; // unreadable .plcproj: skip, never throw out of indexing
    }
    const value = parseLibraryReferences(xml);
    __stats.reads++;
    refsCache.set(key, { mtimeMs: stat.mtimeMs, size: stat.size, value });
    return value;
}

/**
 * Recursively collects `.plcproj` files under a directory. The one implementation both libraries.js
 * and libsymbols.js use, so their results can never drift apart.
 * @param {string} dirPath Absolute directory path.
 * @param {string[]} out Accumulator, mutated.
 */
function collectPlcProjFiles(dirPath, out) {
    return walkFiles(dirPath, {
        skipDirs: PLCPROJ_SKIP_DIRS,
        isMatch: (name) => name.toLowerCase().endsWith('.plcproj'),
        out
    });
}

/**
 * Empties the cache and zeroes the counters — the counters exist only to observe the cache, so a
 * cleared cache with stale counts would be a lie. For the harnesses; the extension never needs it
 * (the identity guard already invalidates an edited `.plcproj` on its own, which is what keeps the
 * `.plcproj` watcher's `custom/reindex` honest).
 */
function clearPlcProjRefsCache() {
    refsCache.clear();
    __stats.reads = 0;
    __stats.hits = 0;
}

module.exports = {
    PLCPROJ_SKIP_DIRS,
    parseLibraryReferences,
    readLibraryReferences,
    collectPlcProjFiles,
    clearPlcProjRefsCache,
    __stats
};
