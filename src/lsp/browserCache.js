'use strict';

/**
 * @file browserCache.js
 * @description Reads TwinCAT's per-library **browsercache** — the plain-XML object tree it caches under
 * `%ProgramData%\Beckhoff\TwinCAT\PlcEngineering\Managed Libraries\<Company>\<Title>\<Version>\browsercache`.
 *
 * Why this exists: neither the `.compiled-library` archives (bare names), the project `.tmc` (structure,
 * but only for the ~types the project uses), nor `ProduceAllLibrarySignatures` (FB/function I/O, no
 * methods) lists a library FB's or interface's **methods and properties** for types the project has not
 * adopted. The browsercache does — for *every* installed library, fully offline. It is a navigation tree,
 * so it carries member **names and kinds only**: no parameters, no return types (those live in the
 * library's opaque binary `.object` entries). So it complements the `.tmc`, which keeps its richer
 * method signatures on overlap — the merge in libsymbols.js `indexBrowserCache` lets the `.tmc` win.
 *
 * The tree is `<Node Name="…" TypeGUID="…" ObjectGUID="…">children</Node>`, nested so that a member is a
 * child of the FB/interface that owns it. The TypeGUIDs are CODESYS object-type GUIDs — stable across
 * libraries and versions — and were established empirically against IbtCoreLib and Tc2_System.
 */

const fs = require('fs');
const path = require('path');

// CODESYS object-type GUIDs (stable). A TYPE node owns members; a PROPERTY's Get/Set accessors are its
// own children, never the FB's, so a direct child of a type is a property (by this GUID) or else a
// method — which folds in method variants (interface methods, implementers) and the rare action without
// depending on an exhaustive method-GUID list.
const GUID_FB = '{6f9dac99-8de1-4efc-8465-68ac443b7d08}';
const GUID_INTERFACE = '{6654496c-404d-479a-aad2-8551054e5f1e}';
const GUID_PROPERTY = '{5a3b8626-d3e9-4f37-98b5-66420063d91e}';
// Not types with members, but names a program can write after the namespace: data types (struct, alias, enum)
// and global variable lists.
const GUID_DUT = new Set(['{2db5746d-d284-4425-9f7f-2663a34b0ebc}', '{40989022-e4d2-4dc7-89d2-9a412930b20e}']);
const GUID_GVL = '{ffbfa93a-b94d-45fc-a329-229860183b1d}';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * @typedef {{name: string, kind: 'fb'|'function'|'pou'|'interface'|'dut'|'gvl', methods: string[], properties: string[]}} BrowserCacheType
 */

/** One `<Node …>` open/self-close, or a `</Node>` close. */
const NODE_TAG = /<Node\s+([^>]*?)(\/?)>|<\/Node>/g;

/** Reads an attribute out of a `<Node>`'s attribute string. */
function nodeAttr(attrs, name) {
    const m = new RegExp(`${name}="([^"]*)"`).exec(attrs);
    return m ? m[1] : '';
}

/**
 * Parses a browsercache XML string into the members of each function block and interface.
 *
 * A stack tracks the enclosing type; every direct child of a type node is filed as one of its members.
 * Member names are de-duplicated case-insensitively (Structured Text is case-insensitive) and kept in
 * first-seen order.
 * @param {string} xml The browsercache file contents.
 *
 * Functions and function blocks carry the same TypeGUID, so a POU is only called an `fb` when it has members or
 * is named like one, a `function` when it is named like one, and else `pou` (either). Checked 2026-12-12 against
 * XAE's own signature export of 71 libraries: every data type, interface and variable list is told apart, and the
 * lists miss next to nothing. Of some 7,000 POUs the name misled once: the standard block `F_TRIG`, named below.
 * @returns {Map<string, BrowserCacheType>} Keyed by the type name, lower-cased.
 */
function parseBrowserCache(xml) {
    /** @type {Map<string, BrowserCacheType>} */
    const types = new Map();
    if (!xml || typeof xml !== 'string') return types;

    /** @type {Array<{type: any|null}>} */
    const stack = [];
    let m;
    NODE_TAG.lastIndex = 0;
    while ((m = NODE_TAG.exec(xml)) !== null) {
        if (m[0] === '</Node>') { stack.pop(); continue; }

        const attrs = m[1];
        const selfClose = m[2] === '/';
        const name = nodeAttr(attrs, 'Name');
        const guid = nodeAttr(attrs, 'TypeGUID');
        const parent = stack.length ? stack[stack.length - 1] : null;

        // A member: a direct child of a type node. Property by its own GUID; anything else code is a method.
        if (parent && parent.type && IDENTIFIER.test(name)) {
            const bucket = guid === GUID_PROPERTY ? parent.type.properties : parent.type.methods;
            if (!bucket.some(n => n.toLowerCase() === name.toLowerCase())) bucket.push(name);
        }

        // A type node: register it, and become the context its children are filed under.
        let type = null;
        if (guid === GUID_FB || guid === GUID_INTERFACE) {
            const key = name.toLowerCase();
            type = types.get(key);
            if (!type) {
                type = { name, kind: guid === GUID_FB ? 'fb' : 'interface', methods: [], properties: [] };
                types.set(key, type);
            }
        } else if ((GUID_DUT.has(guid) || guid === GUID_GVL) && IDENTIFIER.test(name) && !types.has(name.toLowerCase())) {
            types.set(name.toLowerCase(), { name, kind: guid === GUID_GVL ? 'gvl' : 'dut', methods: [], properties: [] });
        }

        // Descend into non-leaf nodes. `type` is the context for a type node; a folder/property pushes a
        // null context so ITS children are not mistaken for members of the type further up the stack.
        if (!selfClose) stack.push({ type });
    }

    for (const type of types.values()) {
        if (type.kind !== 'fb' || type.methods.length > 0 || type.properties.length > 0 || /^FB|^F_TRIG$/i.test(type.name)) continue;
        type.kind = /^F_/i.test(type.name) ? 'function' : 'pou';
    }
    return types;
}

/** Managed-libraries root — where TwinCAT caches every installed library's browsercache. */
const MANAGED_LIBRARIES = path.join(
    process.env.ProgramData || 'C:\\ProgramData',
    'Beckhoff', 'TwinCAT', 'PlcEngineering', 'Managed Libraries'
);

/** Every store that may hold an installed library: 4026's, then 4024's (core/libraryReferences.js finds the same two). */
const LIBRARY_STORES = [MANAGED_LIBRARIES, path.join(process.env.TwinCAT3Dir || 'C:\\TwinCAT\\3.1', 'Components', 'Plc', 'Managed Libraries')];

/** Orders version folder names newest first (`3.10.0.0` before `3.9.0.0`). */
function newestFirst(a, b) {
    const [pa, pb] = [a, b].map((v) => v.split(/[^0-9]+/).map(Number));
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
    return 0;
}

/** Case-insensitive child-directory lookup (library titles/companies vary in casing between sources). */
function childDirCI(parent, name) {
    let entries;
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch (e) { return null; }
    const hit = entries.find(e => e.isDirectory() && e.name.toLowerCase() === String(name).toLowerCase());
    return hit ? path.join(parent, hit.name) : null;
}

/**
 * Locates the browsercache file for one library, trying each candidate title (the `.plcproj` gives a
 * library three different spellings). The version the project pins is taken when it is installed, else the newest
 * one: names rarely change between versions, and a list of another version can never cause a diagnostic.
 * @param {string} company The library's distributor (folder under Managed Libraries).
 * @param {string[]} titles Candidate library titles, most specific first.
 * @param {string} [version] The version the `.plcproj` pins (`*` or '' for the newest).
 * @param {string[]} [stores] Library stores, for a test.
 * @returns {string|null} Absolute path to a browsercache file, or null.
 */
function findBrowserCacheFile(company, titles, version = '', stores = LIBRARY_STORES) {
    /** @type {Array<{version: string, file: string}>} */
    const found = [];
    for (const store of stores) {
        const companyDir = childDirCI(store, company);
        if (!companyDir) continue;
        for (const title of titles) {
            const titleDir = title && childDirCI(companyDir, title);
            if (!titleDir) continue;
            let entries;
            try { entries = fs.readdirSync(titleDir, { withFileTypes: true }); } catch (e) { continue; }
            const lists = entries.filter((v) => v.isDirectory()).map((v) => ({ version: v.name, file: path.join(titleDir, v.name, 'browsercache') })).filter((v) => fs.existsSync(v.file));
            found.push(...lists);
            if (lists.length > 0) break; // the most specific title this store knows
        }
    }
    const best = found.find((v) => v.version === version) || found.sort((a, b) => newestFirst(a.version, b.version))[0];
    return best ? best.file : null;
}

module.exports = { parseBrowserCache, findBrowserCacheFile, MANAGED_LIBRARIES };
