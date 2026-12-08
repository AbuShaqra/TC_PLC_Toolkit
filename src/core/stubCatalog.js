/**
 * @file core/stubCatalog.js
 * @description The "PLC Libraries" view's definitions for a library the machine has no local data for, read
 * from that library's stub pack (R23, src/core/stubPacks.js).
 *
 * A library's types normally come from the project's `.tmc`, the signature dumps and the `.compiled-library`
 * archives under `_Libraries/` (src/lsp/libsymbols.js). A fresh clone has none of those (they are git-ignored
 * and the archives are the vendor's), so its referenced libraries show "No indexed types". A stub pack holds
 * the same declarations, so a library with no local types gets them from its pack, marked as stubs.
 * Local data always wins: an entry that already has types is never touched.
 *
 * The `.stlib` manifest stores every name upper-cased, so the spelling comes from the pack's own ST source,
 * which the pack ships (the first spelling of each identifier wins).
 *
 * vscode-free, so `test/test_stub_catalog.js` runs it under plain Node.
 */

'use strict';

const fs = require('fs');

const DIRECTION_SCOPE = { input: 'VAR_INPUT', output: 'VAR_OUTPUT', inout: 'VAR_IN_OUT' };

/**
 * Upper-cased identifier → its first spelling in the pack's sources.
 * @param {any} stlib
 * @returns {(name: string) => string}
 */
function spellingOf(stlib) {
    /** @type {Map<string, string>} */
    const map = new Map();
    for (const file of Array.isArray(stlib.sources) ? stlib.sources : []) {
        const text = String((file && file.source) || '').replace(/\(\*[\s\S]*?\*\)/g, ' ').replace(/\/\/[^\n]*/g, ' ');
        for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
            const key = m[0].toUpperCase();
            if (!map.has(key)) map.set(key, m[0]);
        }
    }
    return (name) => map.get(String(name).toUpperCase()) || String(name);
}

/**
 * A type name as written: `STRING(80)` keeps its length, a qualified name each part's spelling.
 * @param {any} t A manifest type (string) or `{type}` record.
 * @param {(name: string) => string} spell
 */
function typeText(t, spell) {
    if (t && typeof t === 'object') {
        const base = typeText(t.type ?? t.baseType ?? '', spell);
        return t.maxLength ? `${base}(${t.maxLength})` : base;
    }
    return String(t || '').split('.').map(spell).join('.');
}

/** @param {any} v @param {(name: string) => string} spell @param {string} [scope] */
function variable(v, spell, scope) {
    const type = typeText(v.maxLength ? v : v.type, spell);
    const ref = v.referenceKind === 'reference_to' ? 'REFERENCE TO ' : v.referenceKind === 'pointer_to' ? 'POINTER TO ' : '';
    return { name: spell(v.name), type: ref + type, ...(scope ? { scope } : {}) };
}

/** @param {any} m @param {(name: string) => string} spell */
function method(m, spell) {
    const ret = m.returnType && typeof m.returnType === 'object' ? m.returnType.type : m.returnType;
    return {
        name: spell(m.name),
        params: (m.parameters || []).map((p) => variable(p, spell, DIRECTION_SCOPE[p.direction] || 'VAR_INPUT')),
        ...(ret ? { returnType: typeText(ret, spell) } : {})
    };
}

/**
 * The view's type list for one `.stlib`, in the shape `custom/libraries` answers with.
 * @param {any} stlib A parsed `.stlib`.
 * @returns {Array<Object>}
 */
function stlibTypes(stlib) {
    const manifest = (stlib && stlib.manifest) || {};
    const spell = spellingOf(stlib);
    const types = [];
    for (const fb of manifest.functionBlocks || []) {
        types.push({
            name: spell(fb.name),
            kind: 'fb',
            members: [
                ...(fb.inputs || []).map((v) => variable(v, spell, 'VAR_INPUT')),
                ...(fb.outputs || []).map((v) => variable(v, spell, 'VAR_OUTPUT')),
                ...(fb.inouts || []).map((v) => variable(v, spell, 'VAR_IN_OUT'))
            ],
            methods: (fb.methods || []).map((m) => method(m, spell)),
            properties: (fb.properties || []).map((p) => ({ name: spell(p.name) }))
        });
    }
    for (const fn of manifest.functions || []) {
        types.push({
            name: spell(fn.name),
            kind: 'function',
            returnType: typeText(fn.returnType, spell),
            members: (fn.parameters || []).map((p) => variable(p, spell, DIRECTION_SCOPE[p.direction] || 'VAR_INPUT'))
        });
    }
    for (const itf of manifest.interfaces || []) {
        types.push({ name: spell(itf.name), kind: 'interface', members: [], methods: (itf.methods || []).map((m) => method(m, spell)) });
    }
    for (const t of manifest.types || []) {
        if (t.kind === 'enum') {
            types.push({ name: spell(t.name), kind: 'enum', members: (t.members || []).map((v) => ({ name: spell(v.name), type: v.value === undefined ? '' : String(v.value) })) });
        } else if (t.kind === 'struct' || t.kind === 'union') {
            types.push({ name: spell(t.name), kind: 'struct', members: (t.fields || t.members || []).map((f) => variable(f, spell)) });
        } else {
            types.push({ name: spell(t.name), kind: 'opaque', members: [], ...(t.baseType ? { returnType: typeText(t, spell) } : {}) });
        }
    }
    return types;
}

/**
 * Fill each catalog entry that has no types from its stub pack. Returns a new array; entries with types, and
 * entries no pack matches, come back as they were.
 * @param {Array<Object>} catalog `custom/libraries` entries ({namespace, title, include, types …}).
 * @param {Map<string, string>} files Upper-cased pack name → `.stlib` path (stubPacksFor's `files`).
 * @returns {Array<Object>}
 */
function withStubTypes(catalog, files) {
    /** @type {Map<string, {types: Array<Object>, version: string}|null>} */
    const parsed = new Map();
    const typesFor = (file) => {
        if (!parsed.has(file)) {
            try {
                const stlib = JSON.parse(fs.readFileSync(file, 'utf8'));
                parsed.set(file, { types: stlibTypes(stlib), version: String((stlib.manifest && stlib.manifest.version) || '') });
            } catch {
                parsed.set(file, null);
            }
        }
        return parsed.get(file);
    };
    return catalog.map((entry) => {
        if ((entry.types || []).length > 0) return entry;
        for (const name of [entry.title, entry.include, entry.namespace]) {
            const file = files.get(String(name || '').trim().toUpperCase());
            const pack = file ? typesFor(file) : null;
            if (pack && pack.types.length) return { ...entry, types: pack.types, stub: { packVersion: pack.version } };
        }
        return entry;
    });
}

/**
 * The upper-cased names a catalog's untyped entries could match a pack by.
 * @param {Array<Object>} catalog
 * @returns {Set<string>}
 */
function untypedLibraryNames(catalog) {
    const names = new Set();
    for (const entry of catalog) {
        if ((entry.types || []).length > 0) continue;
        for (const name of [entry.title, entry.include, entry.namespace]) {
            const n = String(name || '').trim().toUpperCase();
            if (n) names.add(n);
        }
    }
    return names;
}

module.exports = { stlibTypes, withStubTypes, untypedLibraryNames };
