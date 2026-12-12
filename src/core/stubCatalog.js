/**
 * @file core/stubCatalog.js
 * @description The "PLC Libraries" view's definitions for what the machine has no local data for, read from
 * the library's stub pack (R23, src/core/stubPacks.js).
 *
 * A library's types normally come from the project's `.tmc`, the signature dumps and the `.compiled-library`
 * archives under `_Libraries/` (src/lsp/libsymbols.js). A fresh clone has none of those (they are git-ignored
 * and the archives are the vendor's), so its referenced libraries show "No indexed types". A stub pack holds
 * the same declarations, so what is missing comes from there, marked as a stub: a whole library, or the gaps in
 * one the `.tmc` covers only in part (it lists just the types the project uses). Local data always wins: a stub
 * never changes anything that is known. Once XAE has exported a library (*Update Library Definitions*,
 * `entry.exported`), the stub adds only what that export cannot carry: struct fields, enum values, methods and
 * properties of the types it lists. Every added type, field, method and property is marked.
 *
 * The `.stlib` manifest stores every name upper-cased, so the spelling comes from the pack's own ST source,
 * which the pack ships (the first spelling of each identifier wins).
 *
 * vscode-free, so `test/test_stub_packs.js` runs it under plain Node.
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
    // The compiler names a subrange of its own; what the user wrote was its base type.
    for (const t of (stlib.manifest && stlib.manifest.types) || []) {
        const key = String(t.name).toUpperCase();
        if (key.startsWith('__INLINE') && t.kind === 'alias' && t.baseType) map.set(key, map.get(String(t.baseType).toUpperCase()) || String(t.baseType));
    }
    return (name) => map.get(String(name).toUpperCase()) || String(name);
}

/** The text of an array row, which the manifest spells with a name of the compiler's own; '' for any other row. */
function arrayText(v, spell) {
    if (!/^__INLINE_ARRAY/i.test(String(v.type || '')) || !v.elementTypeName || !Array.isArray(v.arrayDimensions)) return '';
    const bounds = v.arrayDimensions.map((d) => `${d.start}..${d.end}`).join(', ');
    return `ARRAY [${bounds}] OF ${typeText(v.elementMaxLength ? { type: v.elementTypeName, maxLength: v.elementMaxLength } : v.elementTypeName, spell)}`;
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
    const type = arrayText(v, spell) || typeText(v.maxLength ? v : v.type, spell);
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
            properties: (fb.properties || []).map((p) => ({ name: spell(p.name) })),
            ...(typeof fb.extends === 'string' && fb.extends ? { extendsType: spell(fb.extends.split('.').pop()) } : {})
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
    // The compiler's own helper names (`__INLINE_…`), which the local catalog leaves out too.
    return types.filter((t) => !t.name.startsWith('__'));
}

/**
 * One locally known type with its gaps filled from the same type in the stub: an empty list of fields, methods
 * or properties, a missing return type, and the parameters of a method known only by name. What is added is
 * marked `stub: true`.
 * @param {any} local
 * @param {any} stub
 * @param {boolean} exported Whether XAE exported the library: a function's or function block's parameters and
 *   return type are then known, so an empty list is a fact and not a gap.
 * @returns {any} `local` itself when there was nothing to fill; else a copy marked `stub: 'part'`.
 */
function fillType(local, stub, exported) {
    // The same name for another kind of thing is not the same type; an `opaque` or `pou` one is known by name only.
    if (local.kind !== stub.kind && local.kind !== 'opaque' && local.kind !== 'pou') return local;
    const out = { ...local };
    let filled = false;
    const signatureKnown = exported && (local.kind === 'fb' || local.kind === 'function');
    for (const list of signatureKnown ? ['methods', 'properties'] : ['members', 'methods', 'properties']) {
        if ((local[list] || []).length === 0 && (stub[list] || []).length > 0) {
            out[list] = stub[list].map((item) => ({ ...item, stub: true }));
            filled = true;
        }
    }
    // A function's return type, or the type an alias stands for.
    if (!signatureKnown && !local.returnType && stub.returnType) {
        out.returnType = stub.returnType;
        filled = true;
    }
    if (!exported && !local.extendsType && stub.extendsType) {
        out.extendsType = stub.extendsType;
        filled = true;
    }
    if ((local.methods || []).some((m) => !Array.isArray(m.params))) {
        const byName = new Map((stub.methods || []).map((m) => [m.name.toUpperCase(), m]));
        out.methods = local.methods.map((m) => {
            const known = Array.isArray(m.params) ? null : byName.get(String(m.name).toUpperCase());
            if (!known) return m;
            filled = true;
            return { ...m, params: known.params, returnType: m.returnType || known.returnType, stub: true };
        });
    }
    return filled ? { ...out, kind: stub.kind, stub: 'part' } : local;
}

/**
 * A partly known library's types with what its stub adds.
 * @param {Array<any>} local
 * @param {Array<any>} stubs
 * @param {boolean} exported Whether XAE exported the library: its list of types is then complete.
 * @returns {{types: Array<any>, filled: number}} `filled` counts the types added or completed.
 */
function fillTypes(local, stubs, exported) {
    const byName = new Map(stubs.map((t) => [t.name.toUpperCase(), t]));
    let filled = 0;
    const types = local.map((type) => {
        const key = String(type.name).toUpperCase();
        const stub = byName.get(key);
        byName.delete(key);
        const result = stub ? fillType(type, stub, exported) : type;
        if (result !== type) filled++;
        return result;
    });
    for (const stub of exported ? [] : byName.values()) {
        types.push({ ...stub, stub: 'all' });
        filled++;
    }
    return { types, filled };
}

/**
 * Fill each catalog entry from its stub pack: all of it when the machine knows none of its
 * types (`stub.partial` false), else only the gaps. Returns a new array; an entry with nothing to fill, or no
 * pack, comes back as it was.
 * @param {Array<Object>} catalog `custom/libraries` entries ({namespace, title, include, types …}).
 * @param {Map<string, string>} files Upper-cased pack name → `.stlib` path (stubPacksFor's `files`).
 * @param {Map<string, string>} [versions] Upper-cased pack name → the library version it describes (stubPacksFor's
 *   `versions`); `stub.libraryVersion` is '' where it is not known.
 * @returns {Array<Object>}
 */
function withStubTypes(catalog, files, versions = new Map()) {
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
        const local = entry.types || [];
        const exported = entry.exported === true;
        for (const name of [entry.title, entry.include, entry.namespace]) {
            const key = String(name || '').trim().toUpperCase();
            const file = files.get(key);
            const pack = file ? typesFor(file) : null;
            if (!pack || pack.types.length === 0) continue;
            // Only for a pack of the library's own name: one found by the placeholder's name or the namespace may
            // be of another library, whose versions say nothing about this one's.
            const ownName = key === String(entry.title || '').trim().toUpperCase();
            const stub = { packVersion: pack.version, libraryVersion: (ownName && versions.get(key)) || '' };
            if (local.length === 0) return { ...entry, types: pack.types, stub: { ...stub, partial: false } };
            const { types, filled } = fillTypes(local, pack.types, exported);
            return filled > 0 ? { ...entry, types, stub: { ...stub, partial: true } } : entry;
        }
        return entry;
    });
}

/**
 * The upper-cased names a catalog's libraries could match a pack by.
 * @param {Array<Object>} catalog
 * @returns {Set<string>}
 */
function catalogLibraryNames(catalog) {
    const names = new Set();
    for (const entry of catalog) {
        for (const name of [entry.title, entry.include, entry.namespace]) {
            const n = String(name || '').trim().toUpperCase();
            if (n) names.add(n);
        }
    }
    return names;
}

module.exports = { stlibTypes, fillTypes, withStubTypes, catalogLibraryNames };
