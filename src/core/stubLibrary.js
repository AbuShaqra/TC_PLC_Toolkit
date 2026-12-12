/**
 * @file core/stubLibrary.js
 * @description R24: a library's public declarations, read from its stub pack (`core/stubPacks.js`) for
 * the MCP server's library tools. The pack is one compiled `.stlib` of empty-bodied declarations; the
 * published packs also carry `<Lib>.docs.json`, which adds a one-line library description, a public
 * page, and each symbol's folder, kind, owner, summary and public link.
 *
 * Older packs have no docs. Everything here then works from the `.stlib` alone: its manifest lists
 * every type and block with its kind (names upper-cased), and its shipped ST source supplies the
 * spelling and the declaration text. The source is read with comments masked, so a block keyword or a
 * name in a comment is never taken for a declaration.
 *
 * For R25 phase 2, a docs file may also carry an optional `package`: the `tcpkg` product that installs
 * the library (`TF6310.TcpIp.XAE`). It is display-only here — *Install Library…* uses it to build the
 * command, and `suggest_libraries` prints it; nothing reads or installs it from this module.
 *
 * Read-only, and it keeps no cache of its own: the pack cache under `~/.tc-toolkit/library-stubs` is
 * the only one. `loadCatalog` never downloads a pack; `docsOf` downloads only a docs file (much smaller
 * than an `.stlib`), and `symbolsOf` downloads the pack itself only when a pack has no docs.
 *
 * vscode-free, so `test/test_stub_library.js` runs it under plain Node.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
    loadIndex, readCachedIndex, packFolder, ensurePack, ensureDocs,
    defaultCacheDir, DEFAULT_INDEX_URL, STLIB_FORMAT, stubLibraryVersion
} = require('./stubPacks');

/** The four folders every library symbol is listed under. */
const FOLDERS = Object.freeze(['POU', 'DUT', 'GVL', 'ITF']);
const FOLDER_SET = new Set(FOLDERS);

/**
 * @typedef {Object} DocsSymbol One symbol of a `<Lib>.docs.json`.
 * @property {string} name
 * @property {'POU'|'DUT'|'GVL'|'ITF'} folder
 * @property {string} kind
 * @property {string} [owner] The block that declares a METHOD or PROPERTY.
 * @property {string} [summary]
 * @property {string} [docUrl]
 * @property {string} declaration The exact ST declaration.
 */

/**
 * @typedef {Object} LibraryDocs A parsed `<Lib>.docs.json` (format 1).
 * @property {number} formatVersion
 * @property {string} library
 * @property {string} description
 * @property {string} [docUrl]
 * @property {string} [package] The `tcpkg` package that installs the library (R25 phase 2; display-only).
 * @property {DocsSymbol[]} symbols
 */

/**
 * @typedef {DocsSymbol} LibrarySymbol A symbol as the tools show it.
 */

/**
 * @typedef {Object} Library One catalog entry (an index library, or a `.stlib` of the folder mode).
 * @property {string} name The index's (or file's) spelling.
 * @property {string} upper Upper-cased, for case-insensitive matching.
 * @property {string[]} dependencies
 * @property {LibraryCategory} [category]
 * @property {string} [libraryVersion] The library version the pack describes, where the index says.
 * @property {string} docsFile A folder-mode docs file, or the cached docs path once docsOf has verified
 *   it; '' otherwise.
 * @property {string} stlibFile The cached `.stlib` ('' in download mode until it is fetched).
 * @property {any} entry The pack index entry, or null in folder mode.
 */

/**
 * @typedef {Object} LibraryCatalog
 * @property {Library[]} libraries
 * @property {string} packVersion
 * @property {string[]} notes
 * @property {'download'|'off'|'folder'} source
 * @property {(lib: Library) => Promise<{docs: LibraryDocs|null, note: string}>} docsOf
 * @property {(lib: Library) => Promise<{symbols: LibrarySymbol[], note: string, fromDocs: boolean, docs: LibraryDocs|null}>} symbolsOf
 * @property {(name: string) => Library|null} find
 * @property {(lib: Library) => Promise<string>} versionOf
 */

/**
 * @typedef {Object} LibraryOptions
 * @property {string} [mode] `download` (default) or `off` (only what a previous run cached).
 * @property {string} [folder] A folder of `.stlib` files (and any `<Lib>.docs.json` beside them).
 * @property {string} [cacheDir]
 * @property {string} [indexUrl]
 * @property {typeof fetch} [fetchImpl]
 * @property {number} [now]
 */

// ---------------------------------------------------------------------------------------------------
// The docs file
// ---------------------------------------------------------------------------------------------------

/**
 * Validates one parsed docs object. A docs file is an enrichment: an invalid one is ignored with a
 * note, and the pack is still read from its `.stlib`. Symbols that lack a name, a folder, a kind or a
 * declaration are skipped rather than failing the file.
 * @param {unknown} data
 * @returns {{docs?: LibraryDocs, problem?: string}}
 */
function parseDocs(data) {
    if (!data || typeof data !== 'object') return { problem: 'not a JSON object' };
    const raw = /** @type {any} */ (data);
    if (raw.formatVersion !== 1) return { problem: `format ${raw.formatVersion}, not 1` };
    if (typeof raw.library !== 'string' || raw.library.trim() === '') return { problem: 'no library name' };
    if (!Array.isArray(raw.symbols)) return { problem: 'no symbols array' };
    /** @type {DocsSymbol[]} */
    const symbols = [];
    for (const entry of raw.symbols) {
        if (!entry || typeof entry !== 'object') continue;
        const name = typeof entry.name === 'string' ? entry.name.trim() : '';
        const folder = String(entry.folder || '').toUpperCase();
        const kind = typeof entry.kind === 'string' ? entry.kind.trim().toUpperCase() : '';
        const declaration = typeof entry.declaration === 'string' ? entry.declaration.replace(/\r\n/g, '\n') : '';
        if (!name || !FOLDER_SET.has(folder) || !kind || !declaration) continue;
        symbols.push({
            name,
            folder: /** @type {'POU'|'DUT'|'GVL'|'ITF'} */ (folder),
            kind,
            ...(typeof entry.owner === 'string' && entry.owner.trim() ? { owner: entry.owner.trim() } : {}),
            ...(typeof entry.summary === 'string' && entry.summary.trim() ? { summary: entry.summary.trim() } : {}),
            ...(typeof entry.docUrl === 'string' && entry.docUrl.trim() ? { docUrl: entry.docUrl.trim() } : {}),
            declaration
        });
    }
    return {
        docs: {
            formatVersion: 1,
            library: raw.library.trim(),
            description: typeof raw.description === 'string' ? raw.description.trim() : '',
            ...(typeof raw.docUrl === 'string' && raw.docUrl.trim() ? { docUrl: raw.docUrl.trim() } : {}),
            // R25 phase 2: the tcpkg package, display-only. Any other type is ignored.
            ...(typeof raw.package === 'string' && raw.package.trim() ? { package: raw.package.trim() } : {}),
            symbols
        }
    };
}

/**
 * Reads and validates one docs file.
 * @param {string} file
 * @returns {{docs?: LibraryDocs, problem?: string}}
 */
function readDocsFile(file) {
    let data;
    try {
        data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
        return { problem: `not valid JSON (${e instanceof Error ? e.message : String(e)})` };
    }
    return parseDocs(data);
}

// ---------------------------------------------------------------------------------------------------
// The `.stlib` source: comment masking and the declaration scanner
// ---------------------------------------------------------------------------------------------------

/**
 * Replaces every ST comment (`(* … *)`, nested too, and `// …` to the line's end) with spaces, keeping
 * the line structure. Strings are left alone.
 * @param {string} text
 * @returns {string}
 */
function maskComments(text) {
    let out = '';
    let depth = 0;
    for (let i = 0; i < text.length;) {
        const c = text[i];
        const n = text[i + 1];
        if (depth > 0) {
            if (c === '(' && n === '*') { depth++; out += '  '; i += 2; continue; }
            if (c === '*' && n === ')') { depth--; out += '  '; i += 2; continue; }
            out += c === '\n' ? '\n' : ' ';
            i++;
            continue;
        }
        if (c === '/' && n === '/') {
            while (i < text.length && text[i] !== '\n') { out += ' '; i++; }
            continue;
        }
        if (c === '(' && n === '*') { depth = 1; out += '  '; i += 2; continue; }
        if (c === '\'' || c === '"') {
            // A string literal: a `//` or `(*` inside it is not a comment (a doubled quote escapes one,
            // and `$` escapes the next character).
            out += c;
            i++;
            while (i < text.length) {
                out += text[i];
                if (text[i] === '$' && i + 1 < text.length) { out += text[i + 1]; i += 2; continue; }
                if (text[i] === c) {
                    if (text[i + 1] === c) { out += text[i + 1]; i += 2; continue; }
                    i++;
                    break;
                }
                if (text[i] === '\n') break;
                i++;
            }
            continue;
        }
        out += c;
        i++;
    }
    return out;
}

/**
 * Upper-cased identifier → its first spelling in the source (the manifest upper-cases every name).
 * @param {string[]} lines
 * @returns {(name: string) => string}
 */
function spellingOf(lines) {
    /** @type {Map<string, string>} */
    const map = new Map();
    for (const line of lines) {
        for (const m of line.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
            const key = m[0].toUpperCase();
            if (!map.has(key)) map.set(key, m[0]);
        }
    }
    return (name) => map.get(String(name).toUpperCase()) || String(name);
}

/**
 * The index of the first line at or after `from` that starts with `keyword`, else the last line.
 * @param {string[]} lines
 * @param {number} from
 * @param {string} keyword
 * @returns {number}
 */
function endIndex(lines, from, keyword) {
    const atStart = new RegExp(`^\\s*${keyword}\\b`, 'i');
    const anywhere = new RegExp(`\\b${keyword}\\b`, 'i');
    for (let i = from; i < lines.length; i++) {
        // The header line may hold the whole one-line declaration (`TYPE E : (A, B); END_TYPE`).
        if ((i === from ? anywhere : atStart).test(lines[i])) return i;
    }
    return lines.length - 1;
}

/**
 * A block's header, including an `EXTENDS` / `IMPLEMENTS` continuation line.
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} start
 * @param {number} end
 * @returns {{text: string, next: number}}
 */
function headerLines(rawLines, maskedLines, start, end) {
    const out = [rawLines[start]];
    let next = start + 1;
    while (next <= end && /^\s*(EXTENDS|IMPLEMENTS)\b/i.test(maskedLines[next])) {
        out.push(rawLines[next]);
        next++;
    }
    return { text: out.join('\n').trimEnd(), next };
}

/**
 * Every `VAR…END_VAR` block that directly follows `from` (blank lines between them allowed), as
 * written; stops at the first other line.
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} from
 * @param {number} end
 * @returns {string}
 */
function varRegion(rawLines, maskedLines, from, end) {
    const out = [];
    let i = from;
    while (i <= end) {
        const t = maskedLines[i].trim();
        if (t === '') { out.push(rawLines[i]); i++; continue; }
        if (!/^VAR(_INPUT|_OUTPUT|_IN_OUT|_TEMP|_STAT|_INST|_EXTERNAL)?\b/i.test(t)) break;
        while (i <= end) {
            out.push(rawLines[i]);
            if (/\bEND_VAR\b/i.test(maskedLines[i])) { i++; break; }
            i++;
        }
    }
    while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
    return out.join('\n');
}

/**
 * A POU's declaration: its header and the `VAR` blocks that follow (not its body).
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} from
 * @param {number} end
 * @param {string} header
 * @returns {string}
 */
function declarationText(rawLines, maskedLines, from, end, header) {
    const vars = varRegion(rawLines, maskedLines, from, end);
    return vars ? `${header}\n${vars}` : header;
}

/**
 * `METHOD` / `PROPERTY` / `ACTION` declarations inside a POU or interface's body.
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} start
 * @param {number} end
 * @param {string} owner
 * @param {'POU'|'DUT'|'GVL'|'ITF'} folder
 * @param {LibrarySymbol[]} out
 */
function scanMembers(rawLines, maskedLines, start, end, owner, folder, out) {
    let i = start;
    while (i <= end) {
        const m = /^(METHOD|PROPERTY|ACTION)\s+([A-Za-z_]\w*)/i.exec(maskedLines[i].trim());
        if (!m) { i++; continue; }
        const kind = m[1].toUpperCase();
        const stop = endIndex(maskedLines, i, kind === 'METHOD' ? 'END_METHOD' : kind === 'PROPERTY' ? 'END_PROPERTY' : 'END_ACTION');
        const head = headerLines(rawLines, maskedLines, i, stop);
        const declaration = kind === 'METHOD'
            ? declarationText(rawLines, maskedLines, head.next, stop, head.text)
            : head.text;
        out.push({ name: m[2], folder, kind, owner, declaration });
        i = stop + 1;
    }
}

/**
 * One `TYPE … END_TYPE` block.
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} start
 * @returns {{symbol: LibrarySymbol, next: number}|null}
 */
function scanType(rawLines, maskedLines, start) {
    const m = /^TYPE\s+([A-Za-z_]\w*)\s*:/i.exec(maskedLines[start].trim());
    if (!m) return null;
    const stop = endIndex(maskedLines, start, 'END_TYPE');
    const declaration = rawLines.slice(start, stop + 1).join('\n').trim();
    const body = declaration.replace(/^\s*TYPE\s+[A-Za-z_]\w*\s*:/i, ' ').replace(/\bEND_TYPE\b[\s\S]*$/i, ' ').trim();
    let kind = 'ALIAS';
    if (/^STRUCT\b/i.test(body)) kind = 'STRUCT';
    else if (/^UNION\b/i.test(body)) kind = 'UNION';
    else if (body.startsWith('(')) kind = 'ENUM';
    else if (/\bSTRUCT\b/i.test(body)) kind = 'STRUCT';
    else if (/\bUNION\b/i.test(body)) kind = 'UNION';
    else if (/\b\(/.test(body)) kind = 'ENUM';
    return { symbol: { name: m[1], folder: 'DUT', kind, declaration }, next: stop };
}

/**
 * Splits ST text on `;` outside string literals (a `;` in `'a;b'` is part of the value).
 * @param {string} text
 * @returns {string[]}
 */
function splitStatements(text) {
    const out = [];
    let current = '';
    let quote = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) {
            current += c;
            if (c === '$' && i + 1 < text.length) { current += text[i + 1]; i++; continue; }
            if (c === quote) {
                if (text[i + 1] === quote) { current += text[i + 1]; i++; }
                else quote = '';
            }
            continue;
        }
        if (c === '\'' || c === '"') { quote = c; current += c; continue; }
        if (c === ';') { out.push(current); current = ''; continue; }
        current += c;
    }
    if (current.trim()) out.push(current);
    return out;
}

/**
 * The variables one `VAR_GLOBAL … END_VAR` block declares (several names per declaration allowed).
 * @param {string[]} rawLines
 * @param {string[]} maskedLines
 * @param {number} start
 * @param {number} end
 * @returns {LibrarySymbol[]}
 */
function scanGlobals(rawLines, maskedLines, start, end) {
    let stop = start;
    while (stop <= end && !/\bEND_VAR\b/i.test(maskedLines[stop])) stop++;
    stop = Math.min(stop, end);
    let block = rawLines.slice(start, stop + 1).join('\n');
    block = block.replace(/\bVAR_GLOBAL\b/ig, ' ').replace(/\bEND_VAR\b/ig, ' ')
        .replace(/\b(CONSTANT|RETAIN|PERSISTENT)\b/ig, ' ');
    const out = [];
    for (const piece of splitStatements(block)) {
        const declaration = piece.trim();
        if (!declaration) continue;
        const m = /^([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*(?:AT\s+%[\w.*]+\s*)?:/.exec(declaration);
        if (!m) continue;
        for (const part of m[1].split(',')) {
            const name = part.trim();
            if (name) out.push({ name, folder: 'GVL', kind: 'GLOBAL_VARIABLE', declaration: `${declaration};` });
        }
    }
    return out;
}

/**
 * The declarations of one comment-masked ST source: functions, function blocks and programs (with
 * their methods, properties and actions), interfaces, types (enums, structs, unions, aliases) and
 * globals. Order is the source's.
 * @param {string[]} rawLines The source, as written.
 * @param {string[]} maskedLines The same lines with comments blanked out.
 * @returns {LibrarySymbol[]}
 */
function scanDeclarations(rawLines, maskedLines) {
    /** @type {LibrarySymbol[]} */
    const out = [];
    let i = 0;
    while (i < maskedLines.length) {
        const t = maskedLines[i].trim();
        const pou = /^(FUNCTION_BLOCK|FUNCTION|PROGRAM|INTERFACE)\s+([A-Za-z_]\w*)/i.exec(t);
        if (pou) {
            const kind = pou[1].toUpperCase();
            const endKeyword = kind === 'FUNCTION_BLOCK' ? 'END_FUNCTION_BLOCK'
                : kind === 'INTERFACE' ? 'END_INTERFACE' : kind === 'PROGRAM' ? 'END_PROGRAM' : 'END_FUNCTION';
            const end = endIndex(maskedLines, i, endKeyword);
            const head = headerLines(rawLines, maskedLines, i, end);
            /** @type {'POU'|'ITF'} */
            const folder = kind === 'INTERFACE' ? 'ITF' : 'POU';
            const declaration = kind === 'INTERFACE'
                ? head.text
                : declarationText(rawLines, maskedLines, head.next, end, head.text);
            out.push({ name: pou[2], folder, kind, declaration });
            if (kind === 'FUNCTION_BLOCK' || kind === 'INTERFACE') {
                scanMembers(rawLines, maskedLines, head.next, end, pou[2], folder, out);
            }
            i = end + 1;
            continue;
        }
        if (/^TYPE\b/i.test(t)) {
            const type = scanType(rawLines, maskedLines, i);
            if (type) {
                out.push(type.symbol);
                i = type.next + 1;
                continue;
            }
        }
        if (/^VAR_GLOBAL\b/i.test(t)) {
            const end = endIndex(maskedLines, i, 'END_VAR');
            out.push(...scanGlobals(rawLines, maskedLines, i, end));
            i = end + 1;
            continue;
        }
        i++;
    }
    return out;
}

/**
 * The manifest's kind as the docs files name it.
 * @param {any} type A manifest type entry.
 * @returns {string}
 */
function manifestKind(type) {
    const kind = String((type && type.kind) || '').toLowerCase();
    if (kind === 'enum') return 'ENUM';
    if (kind === 'struct') return 'STRUCT';
    if (kind === 'union') return 'UNION';
    return 'ALIAS';
}

/**
 * A manifest type as text (`{type}` record or plain string, with a length).
 * @param {any} type
 * @returns {string}
 */
function manifestType(type) {
    if (type && typeof type === 'object') {
        const base = manifestType(type.type ?? type.baseType ?? '');
        return type.maxLength ? `${base}(${type.maxLength})` : base;
    }
    return String(type || '');
}

/**
 * Every symbol of one `.stlib`: the source scanner's declarations, plus anything the manifest lists
 * that the scan did not see. Manifest names are upper-cased; the source supplies the spelling.
 * @param {any} stlib A parsed `.stlib`.
 * @returns {LibrarySymbol[]}
 */
function stlibSymbols(stlib) {
    const sources = Array.isArray(stlib && stlib.sources) ? stlib.sources : [];
    const text = sources.map((file) => String((file && file.source) || '')).join('\n\n');
    const rawLines = text.split('\n');
    const maskedLines = maskComments(text).split('\n');
    const symbols = scanDeclarations(rawLines, maskedLines);
    const spell = spellingOf(rawLines);
    const manifest = (stlib && stlib.manifest) || {};
    const upper = (name) => String(name || '').toUpperCase();
    /**
     * Adds a manifest entry the scan missed.
     * @param {string} name
     * @param {'POU'|'DUT'|'GVL'|'ITF'} folder
     * @param {string} kind
     * @param {string|undefined} owner
     * @param {(spelled: string) => string} declaration
     */
    const ensure = (name, folder, kind, owner, declaration) => {
        const spelled = spell(upper(name));
        const spelledOwner = owner ? spell(upper(owner)) : '';
        const exists = symbols.some((s) => upper(s.name) === upper(spelled)
            && (!spelledOwner || upper(s.owner) === upper(spelledOwner)));
        if (exists) return;
        symbols.push({ name: spelled, folder, kind, ...(spelledOwner ? { owner: spelledOwner } : {}), declaration: declaration(spelled) });
    };
    for (const fb of Array.isArray(manifest.functionBlocks) ? manifest.functionBlocks : []) {
        ensure(fb.name, 'POU', 'FUNCTION_BLOCK', undefined, (name) => `FUNCTION_BLOCK ${name}\nEND_FUNCTION_BLOCK`);
        for (const m of Array.isArray(fb.methods) ? fb.methods : []) {
            ensure(m.name, 'POU', 'METHOD', fb.name, (name) => `METHOD ${name}\nEND_METHOD`);
        }
        for (const p of Array.isArray(fb.properties) ? fb.properties : []) {
            ensure(p.name, 'POU', 'PROPERTY', fb.name, (name) => `PROPERTY ${name}`);
        }
    }
    for (const fn of Array.isArray(manifest.functions) ? manifest.functions : []) {
        ensure(fn.name, 'POU', 'FUNCTION', undefined, (name) => `FUNCTION ${name}`);
    }
    for (const itf of Array.isArray(manifest.interfaces) ? manifest.interfaces : []) {
        ensure(itf.name, 'ITF', 'INTERFACE', undefined, (name) => `INTERFACE ${name}\nEND_INTERFACE`);
        for (const m of Array.isArray(itf.methods) ? itf.methods : []) {
            ensure(m.name, 'ITF', 'METHOD', itf.name, (name) => `METHOD ${name}\nEND_METHOD`);
        }
    }
    for (const type of Array.isArray(manifest.types) ? manifest.types : []) {
        ensure(type.name, 'DUT', manifestKind(type), undefined, (name) => `TYPE ${name} :\nEND_TYPE`);
    }
    for (const global of Array.isArray(manifest.globals) ? manifest.globals : []) {
        ensure(global.name, 'GVL', 'GLOBAL_VARIABLE', undefined, (name) => `${name} : ${manifestType(global.type)};`);
    }
    return symbols;
}

// ---------------------------------------------------------------------------------------------------
// Small name helpers (also used by the tools for their "did you mean" lines)
// ---------------------------------------------------------------------------------------------------

/**
 * Two words' edit distance (Levenshtein, over upper-cased text).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function editDistance(a, b) {
    const s = String(a).toUpperCase();
    const t = String(b).toUpperCase();
    const row = Array.from({ length: t.length + 1 }, (_, i) => i);
    for (let i = 1; i <= s.length; i++) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= t.length; j++) {
            const current = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (s[i - 1] === t[j - 1] ? 0 : 1));
            previous = current;
        }
    }
    return row[t.length];
}

/**
 * The names closest to `query`, for a "did you mean" line.
 * @param {Iterable<string>} names
 * @param {string} query
 * @param {number} [limit]
 * @returns {string[]}
 */
function closeNames(names, query, limit = 5) {
    const q = String(query || '').toUpperCase();
    if (!q) return [];
    const threshold = Math.max(2, Math.floor(q.length / 3));
    /** @type {Array<{name: string, distance: number}>} */
    const scored = [];
    const seen = new Set();
    for (const raw of names) {
        const name = String(raw || '');
        const key = name.toUpperCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const distance = editDistance(q, key);
        if (distance <= threshold || key.includes(q) || q.includes(key)) scored.push({ name, distance });
    }
    scored.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
    return scored.slice(0, limit).map((s) => s.name);
}

/** Words that say nothing about which library a task needs. */
const STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'get', 'has',
    'have', 'how', 'i', 'in', 'into', 'is', 'it', 'its', 'library', 'my', 'need', 'of', 'on', 'or',
    'our', 'over', 'plc', 'project', 'read', 'set', 'that', 'the', 'their', 'them', 'then', 'this',
    'to', 'twincat', 'use', 'using', 'want', 'was', 'we', 'when', 'which', 'with', 'write'
]);

/**
 * The words of a task, lower-cased: camelCase split, punctuation and stopwords dropped.
 * @param {string} text
 * @returns {string[]}
 */
function tokensOf(text) {
    /** @type {Set<string>} */
    const tokens = new Set();
    for (const word of String(text || '').split(/[^A-Za-z0-9]+/)) {
        if (!word) continue;
        tokens.add(word.toLowerCase());
        for (const piece of word.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' ')) {
            if (piece) tokens.add(piece.toLowerCase());
        }
    }
    return [...tokens].filter((word) => word.length >= 2 && !STOPWORDS.has(word));
}

// ---------------------------------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------------------------------

/**
 * A category as the tools show it. The published index uses `{id, label, phase}`; a plain string
 * (older indexes) is accepted and normalized the same way.
 * @typedef {Object} LibraryCategory
 * @property {string} id
 * @property {string} label
 * @property {number|string} [phase]
 */

/** `Motion control` → `motion-control`. */
function slugOf(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** `motion-control` → `Motion control`. */
function labelOf(value) {
    const text = String(value || '').replace(/[-_]+/g, ' ').trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Normalizes an index entry's category (an `{id, label, phase}` object, or a plain string).
 * @param {unknown} raw
 * @returns {LibraryCategory|undefined}
 */
function normalizeCategory(raw) {
    if (typeof raw === 'string') {
        const id = raw.trim();
        if (!id) return undefined;
        return { id, label: labelOf(id) };
    }
    if (!raw || typeof raw !== 'object') return undefined;
    const entry = /** @type {any} */ (raw);
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    if (!id && !label) return undefined;
    return {
        id: id || slugOf(label),
        label: label || labelOf(id),
        ...(typeof entry.phase === 'number' || typeof entry.phase === 'string' ? { phase: entry.phase } : {})
    };
}

/**
 * The docs file a `.stlib` of the folder mode has beside it: `<Lib>.docs.json`, else the one docs
 * file in the folder whose `library` names this pack.
 * @param {string} folder
 * @param {string} name
 * @returns {string}
 */
function folderDocsFile(folder, name) {
    const direct = path.join(folder, `${name}.docs.json`);
    if (fs.existsSync(direct)) return direct;
    let entries;
    try {
        entries = fs.readdirSync(folder);
    } catch {
        return '';
    }
    for (const file of entries) {
        if (!/\.docs\.json$/i.test(file)) continue;
        const candidate = path.join(folder, file);
        try {
            const data = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            if (data && String(data.library || '').toUpperCase() === name.toUpperCase()) return candidate;
        } catch {
            // not a docs file we can use
        }
    }
    return '';
}

/**
 * Opens the pack catalog: the published index (cached; refreshed at most daily, the cached copy kept
 * when a refresh fails), a folder of `.stlib` files, or — with `mode: 'off'` — the cached index alone.
 * No pack is downloaded here.
 * @param {LibraryOptions} [options]
 * @returns {Promise<LibraryCatalog>}
 */
async function loadCatalog(options = {}) {
    const mode = String(options.mode || 'download').toLowerCase();
    const folder = String(options.folder || '').trim();
    const cacheDir = options.cacheDir || defaultCacheDir();
    const indexUrl = options.indexUrl || DEFAULT_INDEX_URL;
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const now = options.now ?? Date.now();
    const notes = [];
    /** @type {Library[]} */
    const libraries = [];
    let packVersion = '';
    /** @type {any} */
    let index = null;
    /** Set when a fetch fails; the rest of this catalog then reads only what is cached. */
    let networkDown = false;
    /** @type {'download'|'off'|'folder'} */
    let source;

    if (folder) {
        source = 'folder';
        let entries;
        try {
            entries = fs.readdirSync(folder);
        } catch (e) {
            notes.push(`Library stubs: the folder ${folder} cannot be read (${e instanceof Error ? e.message : String(e)}).`);
            entries = [];
        }
        for (const file of entries) {
            if (!/\.stlib$/i.test(file)) continue;
            const name = file.replace(/\.stlib$/i, '');
            libraries.push({
                name,
                upper: name.toUpperCase(),
                dependencies: [],
                docsFile: folderDocsFile(folder, name),
                stlibFile: path.join(folder, file),
                entry: null
            });
        }
    } else {
        source = mode === 'off' ? 'off' : 'download';
        const loaded = source === 'off'
            ? readCachedIndex(cacheDir, indexUrl)
            : await loadIndex(cacheDir, indexUrl, fetchImpl, now);
        if (loaded.note) notes.push(loaded.note);
        if (loaded.note && loaded.index) networkDown = true;
        index = loaded.index || null;
        if (index) {
            packVersion = String(index.packVersion || '');
            for (const name of Object.keys(index.libraries || {})) {
                let dir;
                try {
                    dir = packFolder(index, name, cacheDir);
                } catch (e) {
                    notes.push(`Library stubs: the index entry ${name} was skipped (${e instanceof Error ? e.message : String(e)}).`);
                    continue;
                }
                const entry = index.libraries[name];
                if (!entry || (entry.stlibFormatVersion ?? STLIB_FORMAT) !== STLIB_FORMAT) continue;
                const stlibFile = fs.existsSync(path.join(dir, `${name}.stlib`)) ? path.join(dir, `${name}.stlib`) : '';
                const category = normalizeCategory(entry.category);
                libraries.push({
                    name,
                    upper: name.toUpperCase(),
                    dependencies: Array.isArray(entry.dependencies) ? entry.dependencies.map(String) : [],
                    ...(category ? { category } : {}),
                    ...(stubLibraryVersion(entry) ? { libraryVersion: stubLibraryVersion(entry) } : {}),
                    // Not trusted until docsOf has verified its SHA-256 through ensureDocs.
                    docsFile: '',
                    stlibFile,
                    entry
                });
            }
        }
    }
    libraries.sort((a, b) => a.name.localeCompare(b.name));

    /** @type {Map<string, {docs: LibraryDocs|null, note: string}>} */
    const docsCache = new Map();
    /** @type {Map<string, {stlib: any|null, note: string}>} */
    const stlibCache = new Map();
    /** @type {Map<string, {symbols: LibrarySymbol[], note: string, fromDocs: boolean, docs: LibraryDocs|null}>} */
    const symbolsCache = new Map();

    /**
     * The library's docs. A docs file is trusted only when its SHA-256 matches the index: a cached
     * file is hashed here (`ensureDocs`), and fetched when it is missing or stale unless the mode or a
     * failed fetch forbids the network. A failure is a note; callers fall back to the `.stlib`.
     * @param {Library} lib
     */
    const docsOf = async (lib) => {
        const cached = docsCache.get(lib.upper);
        if (cached) return cached;
        /** @type {{docs: LibraryDocs|null, note: string}} */
        let result;
        const read = (file) => {
            const parsed = readDocsFile(file);
            return parsed.docs
                ? { docs: parsed.docs, note: '' }
                : { docs: null, note: `Library stubs: ${lib.name}'s docs were ignored (${parsed.problem}).` };
        };
        if (!lib.entry) {
            // Folder mode: a docs file beside the `.stlib`; there is no index digest to verify.
            result = lib.docsFile && fs.existsSync(lib.docsFile) ? read(lib.docsFile) : { docs: null, note: '' };
        } else if (source === 'off' || networkDown) {
            // No network: verify a cached copy locally, or use none.
            try {
                const file = await ensureDocs(index, lib.name, lib.entry, cacheDir, indexUrl, fetchImpl, { allowFetch: false });
                result = file ? read(file) : { docs: null, note: '' };
            } catch (e) {
                result = { docs: null, note: `Library stubs: ${lib.name}'s docs were ignored (${e instanceof Error ? e.message : String(e)}).` };
            }
        } else {
            try {
                const file = await ensureDocs(index, lib.name, lib.entry, cacheDir, indexUrl, fetchImpl);
                if (!file) {
                    result = { docs: null, note: '' };
                } else {
                    lib.docsFile = file;
                    result = read(file);
                }
            } catch (e) {
                const why = e instanceof Error ? e.message : String(e);
                if (!/does not match the pack index/.test(why)) networkDown = true;
                result = { docs: null, note: `Library stubs: could not fetch ${lib.name}'s docs (${why}); names and declarations come from the pack.` };
            }
        }
        docsCache.set(lib.upper, result);
        return result;
    };

    /**
     * The library's `.stlib`, from the cache or (download mode) fetched once.
     * @param {Library} lib
     */
    const stlibOf = async (lib) => {
        const cached = stlibCache.get(lib.upper);
        if (cached) return cached;
        let file = lib.stlibFile;
        /** @type {{stlib: any|null, note: string}} */
        let result;
        if (!file && lib.entry && source !== 'off' && !networkDown) {
            try {
                const dir = await ensurePack(index, lib.name, lib.entry, cacheDir, indexUrl, fetchImpl);
                file = path.join(dir, `${lib.name}.stlib`);
            } catch (e) {
                const why = e instanceof Error ? e.message : String(e);
                if (!/does not match the pack index/.test(why)) networkDown = true;
                result = { stlib: null, note: `Library stubs: could not fetch ${lib.name}'s pack (${why}).` };
            }
        }
        if (!result) {
            if (!file || !fs.existsSync(file)) {
                result = { stlib: null, note: '' };
            } else {
                try {
                    result = { stlib: JSON.parse(fs.readFileSync(file, 'utf8')), note: '' };
                    lib.stlibFile = file;
                } catch (e) {
                    result = { stlib: null, note: `Library stubs: ${lib.name}'s pack is not a readable .stlib (${e instanceof Error ? e.message : String(e)}).` };
                }
            }
        }
        stlibCache.set(lib.upper, result);
        return result;
    };

    /**
     * The library's symbols: the docs when the pack has them, else the `.stlib`'s manifest + source.
     * @param {Library} lib
     */
    const symbolsOf = async (lib) => {
        const cached = symbolsCache.get(lib.upper);
        if (cached) return cached;
        const docs = await docsOf(lib);
        /** @type {{symbols: LibrarySymbol[], note: string, fromDocs: boolean, docs: LibraryDocs|null}} */
        let result;
        if (docs.docs) {
            result = { symbols: docs.docs.symbols, note: docs.note, fromDocs: true, docs: docs.docs };
        } else {
            const pack = await stlibOf(lib);
            const note = [docs.note, pack.note].filter(Boolean).join(' ');
            result = pack.stlib
                ? { symbols: stlibSymbols(pack.stlib), note, fromDocs: false, docs: null }
                : { symbols: [], note, fromDocs: false, docs: null };
        }
        symbolsCache.set(lib.upper, result);
        return result;
    };

    /**
     * The library's version: the index's pack version, or the folder-mode pack's manifest version.
     * @param {Library} lib
     */
    const versionOf = async (lib) => {
        if (source !== 'folder') return packVersion;
        const pack = await stlibOf(lib);
        return pack.stlib ? String((pack.stlib.manifest && pack.stlib.manifest.version) || '') : '';
    };

    return {
        libraries,
        packVersion,
        notes,
        source,
        docsOf,
        symbolsOf,
        versionOf,
        find: (name) => libraries.find((lib) => lib.upper === String(name || '').toUpperCase()) || null
    };
}

module.exports = {
    loadCatalog, parseDocs, readDocsFile, stlibSymbols, maskComments, scanDeclarations,
    tokensOf, closeNames, editDistance, FOLDERS
};
