/**
 * @file libraryStubs.js
 * @description The lowest layer of a project's library registry: the declarations of its referenced
 * libraries' stub packs (R23, src/core/stubPacks.js), for completion and the syntax check.
 *
 * The `.tmc`, the signature dumps and the archives (libsymbols.js) describe a library only where this machine
 * has them, so without them `Tc2_Drive.` offers nothing and a library type is reported as unknown. The packs
 * fill that. Three rules:
 *
 *  - **Only what the project references.** A pack is applied through the project's own library catalog (its
 *    `.plcproj`); the packs a referenced one depends on are not.
 *  - **Real data wins.** The gaps are filled by the same code the Libraries view uses (core/stubCatalog.js),
 *    and the layer is kept apart from the registry's own maps, so the view still tells a stub from the rest.
 *  - **A stub never makes an error.** It may describe another version, so its nodes are library nodes like
 *    every other (`external`, `membersComplete: false`): they make names known and flag nothing.
 */

'use strict';

const fs = require('fs');
const { stlibTypes, fillTypes } = require('../core/stubCatalog');
const { libRegistryFor, ensureLibraryRegistry, getLibraryCatalog } = require('./libsymbols');

/**
 * @typedef {{types: Array<any>, globals: Array<string>}} PackContent
 * @type {Map<string, {stamp: string, content: PackContent|null}>} Pack path → its content; a pack is shared by
 *   every project that references it and read again only when the file changed.
 */
const packCache = new Map();

/** @param {string} file @returns {PackContent|null} */
function readPack(file) {
    try {
        const stat = fs.statSync(file);
        const stamp = `${stat.size}:${stat.mtimeMs}`;
        const hit = packCache.get(file);
        if (hit && hit.stamp === stamp) return hit.content;
        let content = null;
        try {
            const stlib = JSON.parse(fs.readFileSync(file, 'utf8'));
            content = {
                types: stlibTypes(stlib),
                globals: ((stlib.manifest && stlib.manifest.globals) || []).map((g) => String(g.name || '')).filter(Boolean)
            };
        } catch { /* an unreadable pack adds nothing */ }
        packCache.set(file, { stamp, content });
        return content;
    } catch {
        return null;
    }
}

/** A view type as the registry's LibraryType (an enum's members marked the way the parser marks them). */
function toLibraryType(type, namespace) {
    return {
        name: type.name,
        kind: type.kind,
        namespace,
        returnType: type.returnType || '',
        extendsType: type.extendsType || '',
        members: (type.members || []).map((m) => (type.kind === 'enum'
            ? { name: m.name, type: 'Enum', scope: 'ENUM' }
            : { name: m.name, type: m.type || '', scope: m.scope || '' })),
        methods: (type.methods || []).map((m) => ({ name: m.name, returnType: m.returnType || '', params: m.params || [] })),
        properties: (type.properties || []).map((p) => ({ name: p.name }))
    };
}

/**
 * Rebuilds one project's stub layer.
 * @param {Object} index The project's symbol index.
 * @param {Map<string, string>} files Upper-cased pack name → `.stlib` path. Empty clears the layer.
 * @returns {number} How many types the layer holds.
 */
function applyLibraryStubs(index, files) {
    const reg = ensureLibraryRegistry(index);
    const layer = { types: new Map(), namespaces: new Map(), symbols: new Map(), enumValues: new Set() };
    reg.stubs = layer;
    for (const entry of files.size > 0 ? getLibraryCatalog(index) : []) {
        const file = [entry.title, entry.include, entry.namespace]
            .map((name) => files.get(String(name || '').split(',')[0].trim().toUpperCase())).find(Boolean);
        const pack = file ? readPack(file) : null;
        if (!pack || !entry.namespace) continue;
        const nsKey = entry.namespace.toLowerCase();
        const bucket = layer.namespaces.get(nsKey) || new Map();
        layer.namespaces.set(nsKey, bucket);
        const bases = new Map(pack.types.map((t) => [t.name.toLowerCase(), t.extendsType || '']));
        for (const type of fillTypes(entry.types || [], pack.types, entry.exported === true).types) {
            const key = type.name.toLowerCase();
            const base = type.extendsType || bases.get(key) || ''; // an export does not say what a block extends
            if (!type.stub && base === (type.extendsType || '')) continue;
            const record = toLibraryType({ ...type, extendsType: base }, entry.namespace);
            if (!bucket.has(key)) bucket.set(key, record);
            // Unqualified, a name something local describes stays that: only the record filled just now, which
            // came from this namespace, a bare name nobody could attribute, or one known from a contents list gives way.
            const real = reg.typeSystemTypes.get(key);
            const own = !real || String(real.namespace || '').toLowerCase() === nsKey || (!real.namespace && real.kind === 'opaque') || real.contents === true;
            if (own && !layer.types.has(key)) layer.types.set(key, record);
        }
        // Every name the pack declares is known to the syntax check, also one the local export left out.
        for (const type of pack.types) {
            layer.symbols.set(type.name.toLowerCase(), type.name);
            if (type.kind === 'enum') for (const v of type.members || []) layer.enumValues.add(v.name.toLowerCase());
        }
        for (const name of pack.globals) layer.symbols.set(name.toLowerCase(), name);
    }
    // A library node a document registered earlier was built from the old layer; the next sync makes it anew.
    for (const key of Object.keys(index)) if (index[key] && index[key].external) delete index[key];
    return layer.types.size;
}

/**
 * The types of the project's referenced libraries that a program can name, each once per namespace.
 * @param {Object} [index]
 * @returns {Array<{name: string, kind: string, namespace: string}>}
 */
function referencedLibraryTypes(index) {
    const reg = libRegistryFor(index);
    const out = [];
    const namespaces = new Set([...reg.typeSystemNamespaces.keys(), ...(reg.stubs ? reg.stubs.namespaces.keys() : [])]);
    for (const nsKey of namespaces) {
        const namespace = reg.namespaceNames.get(nsKey);
        if (!namespace) continue; // not a library this project references
        const seen = new Set();
        const stubs = (reg.stubs && reg.stubs.namespaces.get(nsKey)) || new Map();
        // The stub layer's record first: for a type known by name only it carries the kind.
        for (const type of [...stubs.values(), ...(reg.typeSystemNamespaces.get(nsKey) || [])]) {
            const key = type.name.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ name: type.name, kind: type.kind, namespace });
        }
    }
    return out;
}

module.exports = { applyLibraryStubs, referencedLibraryTypes };
