/**
 * @file plcProjText.js
 * @description The `.plcproj` text edits, as pure functions: rewrite the `Include` path of a renamed
 * file (or of a renamed directory and everything under it) IN PLACE, and register / unregister the
 * `<Compile>` / `<Folder>` entry of a created or deleted file or folder (src/core/objects.js stages
 * them; src/plcProjHelper.js is the extension's adapter).
 *
 * The rename used to unregister the old entry and register a new one. That moved the entry to the end
 * of its ItemGroup and rebuilt it from a template, dropping any child the original carried
 * (`<LinkAlways>true</LinkAlways>` on a GVL, `<ExcludeFromBuild>`), and it was a separate write from
 * the rename's other edits. Rewriting only the attribute value keeps every other byte, and as plain text
 * it can join the rename's single WorkspaceEdit (src/commands/renameCommands.js), so one undo restores
 * it with the rest. Deliberately free of `vscode`: test/test_plcproj_text.js drives it under plain Node.
 */

const { decodeXmlAttribute } = require('./twincatWorkspace');

/** Normalizes a project-relative path: backslashes, no trailing separator. */
const normRel = (p) => String(p).replace(/\//g, '\\').replace(/\\+$/, '');

/**
 * The text with every XML comment overwritten by `#` (same length, so indices still match the
 * original): a commented-out entry is neither an existing entry, an anchor, nor something to remove.
 * @param {string} text
 * @returns {string}
 */
const blankComments = (text) => String(text).replace(/<!--[\s\S]*?-->/g, (c) => '#'.repeat(c.length));

/** The decoded `Include` value in an element's attribute text, or null. */
function includeOf(attrs) {
    const m = /(?:^|\s)Include\s*=\s*"([^"]*)"/.exec(attrs);
    return m ? decodeXmlAttribute(m[1]) : null;
}

/**
 * A project item that names a file or folder of the project (not a library reference): the element
 * name and its attribute text, `Include` in any position among the attributes.
 */
const ITEM_OPEN_RE = /<(Compile|Folder|None|Content)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;

/**
 * Encodes a decoded path for an XML attribute value. Only what must be escaped is.
 * @param {string} value
 * @returns {string}
 */
function encodeXmlAttribute(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Rewrites the `.plcproj` entries of a renamed file or directory. Paths are project-relative with
 * backslashes, as TwinCAT writes them, and compared case-insensitively (TwinCAT is Windows-only). A
 * file matches only its own entry; a directory matches its own `<Folder>` entry and every entry below
 * it (`old\…`), and keeps each one's tail as written. Entries are edited in place: their position,
 * their children and every byte outside the attribute value are unchanged. `Include` is found in any
 * attribute position (after a `Condition`, say), and a commented-out entry is left as it is, as
 * register / unregister do.
 * @param {string} text The `.plcproj` text.
 * @param {string} oldRel Project-relative path before the rename (`POUs\FB_A.TcPOU`, `POUs\Sub`).
 * @param {string} newRel Project-relative path after it.
 * @param {boolean} isFolder True for a directory rename.
 * @returns {{text: string, count: number}} The rewritten text and how many entries changed.
 */
function renamePlcProjEntries(text, oldRel, newRel, isFolder) {
    const oldPath = normRel(oldRel);
    const newPath = normRel(newRel);
    const oldLower = oldPath.toLowerCase();
    const source = String(text);
    if (!oldPath || oldPath === newPath) return { text: source, count: 0 };
    const body = blankComments(source);
    /** @type {Array<{start: number, end: number, value: string}>} */
    const edits = [];
    const re = new RegExp(ITEM_OPEN_RE.source, 'g');
    let m;
    while ((m = re.exec(body))) {
        const attr = /(^|\s)Include\s*=\s*"([^"]*)"/.exec(m[2]);
        if (!attr) continue;
        const value = decodeXmlAttribute(attr[2]);
        const lower = value.toLowerCase();
        let next = null;
        if (lower === oldLower) next = newPath;
        else if (isFolder && lower.startsWith(oldLower + '\\')) next = newPath + value.slice(oldPath.length);
        if (next === null) continue;
        // The value's span in the source: the element name, the attributes before it, `Include="`.
        const valueStart = m.index + 1 + m[1].length + attr.index + attr[0].length - attr[2].length - 1;
        edits.push({ start: valueStart, end: valueStart + attr[2].length, value: encodeXmlAttribute(next) });
    }
    let out = '';
    let at = 0;
    for (const e of edits) { out += source.slice(at, e.start) + e.value; at = e.end; }
    return { text: out + source.slice(at), count: edits.length };
}

/**
 * Whether the `.plcproj` already has an entry of `tag` for `rel` (decoded, case-insensitive; any
 * other attributes allowed; commented-out entries do not count).
 * @param {string} text
 * @param {'Compile'|'Folder'} tag
 * @param {string} rel
 * @returns {boolean}
 */
function hasEntry(text, tag, rel) {
    const lower = normRel(rel).toLowerCase();
    const re = new RegExp(`<${tag}((?:\\s+[\\w:.-]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*/?>`, 'g');
    const body = blankComments(text);
    let m;
    while ((m = re.exec(body))) {
        const value = includeOf(m[1]);
        if (value !== null && value.toLowerCase() === lower) return true;
    }
    return false;
}

/**
 * Registers a created file (`<Compile>`, with `<SubType>Code</SubType>`) or folder (`<Folder />`) in
 * the `.plcproj`: appended to the end of the first ItemGroup that already holds an entry of that kind,
 * indented like it. The layout is the one the extension has always written (TwinCAT re-formats the
 * file on its next save; the user ruled on 2026-12-01 that a `.plcproj` must stay valid, not
 * byte-identical). The path is XML-encoded (a folder named `A & B` would otherwise make the file
 * invalid) and an existing entry is found case-insensitively, as TwinCAT on Windows resolves it.
 * @param {string} text The `.plcproj` text.
 * @param {string} rel Project-relative path (`POUs\FB_A.TcPOU`, `POUs\Sub`).
 * @param {boolean} isFolder True for a folder.
 * A project with no entry of that kind yet gets a new `<ItemGroup>` holding it, right after the last
 * existing ItemGroup (or, with none, before `</Project>`), in the file's line ending and indentation.
 * @returns {{text: string, changed: boolean, reason?: 'exists'}} The new text; `reason` says why it is
 *   unchanged (the entry exists already).
 * @throws {Error} When the text has neither an ItemGroup nor a `</Project>` (not a `.plcproj`).
 */
function registerPlcProjEntry(text, rel, isFolder) {
    const projPath = normRel(rel);
    const encoded = encodeXmlAttribute(projPath);
    // The file's own line ending, so a CRLF .plcproj does not get LF-only lines mixed in.
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    /** Where an entry goes before `</ItemGroup>`: at the start of its line when only indentation precedes it. */
    const lineStartOf = (closeIdx) => {
        const at = text.lastIndexOf('\n', closeIdx - 1) + 1;
        return /^[ \t]*$/.test(text.slice(at, closeIdx)) ? at : closeIdx;
    };
    if (isFolder) {
        if (hasEntry(text, 'Folder', projPath)) return { text, changed: false, reason: 'exists' };
        const body = blankComments(text);
        const folderMatch = body.match(/<Folder Include="[^"]*"\s*\/>/);
        const closeIdx = folderMatch ? body.indexOf('</ItemGroup>', folderMatch.index) : -1;
        if (closeIdx === -1) return addInNewItemGroup(text, [`<Folder Include="${encoded}" />`]);
        const lines = text.substring(0, closeIdx).split('\n');
        const lastEntry = lines.slice().reverse().find(l => l.trim().length > 0) || '';
        const indentMatch = lastEntry.match(/^([ \t]*)/);
        const indent = (indentMatch && indentMatch[1]) || '    ';
        const at = lineStartOf(closeIdx);
        const out = text.substring(0, at) + `${indent}<Folder Include="${encoded}" />${eol}` + text.substring(at);
        return { text: out, changed: true };
    }
    if (hasEntry(text, 'Compile', projPath)) return { text, changed: false, reason: 'exists' };
    const body = blankComments(text);
    const compileMatch = body.match(/<Compile Include="[^"]*">/);
    const closeIdx = compileMatch ? body.indexOf('</ItemGroup>', compileMatch.index) : -1;
    if (closeIdx === -1) {
        return addInNewItemGroup(text, [`<Compile Include="${encoded}">`, '  <SubType>Code</SubType>', '</Compile>']);
    }
    const lines = text.substring(0, closeIdx).split('\n');
    let lastLine = '';
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].trim().length > 0) { lastLine = lines[i]; break; }
    }
    const indentMatch = lastLine.match(/^(\s*)/);
    const indent = (indentMatch && indentMatch[1]) || '    ';
    const entry = `${indent}<Compile Include="${encoded}">${eol}${indent}  <SubType>Code</SubType>${eol}${indent}</Compile>${eol}`;
    const at = lineStartOf(closeIdx);
    return { text: text.substring(0, at) + entry + text.substring(at), changed: true };
}

/**
 * Adds `entryLines` (relative indentation, one level below the ItemGroup) in a new `<ItemGroup>`.
 * @param {string} text The `.plcproj` text.
 * @param {string[]} entryLines The entry, line by line, indented relative to its own first line.
 * @returns {{text: string, changed: boolean}}
 */
function addInNewItemGroup(text, entryLines) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const body = blankComments(text);
    const lastClose = body.lastIndexOf('</ItemGroup>');
    if (lastClose !== -1) {
        const lineStart = text.lastIndexOf('\n', lastClose) + 1;
        const groupIndent = /^[ \t]*$/.test(text.slice(lineStart, lastClose)) ? text.slice(lineStart, lastClose) : '  ';
        const block = groupBlock(groupIndent, entryLines, eol);
        const at = lastClose + '</ItemGroup>'.length;
        return { text: text.slice(0, at) + eol + block + text.slice(at), changed: true };
    }
    const projectClose = body.lastIndexOf('</Project>');
    if (projectClose === -1) throw new Error('the file has no ItemGroup and no </Project>: it is not a .plcproj');
    const lineStart = text.lastIndexOf('\n', projectClose) + 1;
    const before = text.slice(lineStart, projectClose);
    const ownLine = /^[ \t]*$/.test(before);
    const at = ownLine ? lineStart : projectClose;
    const prefix = ownLine ? '' : eol;
    return { text: text.slice(0, at) + prefix + groupBlock('  ', entryLines, eol) + eol + text.slice(at), changed: true };
}

/** `<ItemGroup>` + the entry lines + `</ItemGroup>`, without a trailing line ending. */
function groupBlock(indent, entryLines, eol) {
    const inner = indent + (indent.includes('\t') ? '\t' : '  ');
    return [`${indent}<ItemGroup>`, ...entryLines.map(l => inner + l), `${indent}</ItemGroup>`].join(eol);
}

/**
 * Removes the `.plcproj` entries of a deleted file or folder. A file loses its own `<Compile>`; a
 * folder loses its own `<Folder>` and every `<Folder>` / `<Compile>` below it (`rel\…`). Each entry
 * goes with the whitespace before it, so the lines around it stay as they were. Matching is on the
 * decoded path, case-insensitively (TwinCAT is Windows-only), so an entry TwinCAT wrote in another
 * case is not left behind pointing at a file that is gone. An entry with other attributes (a
 * `Condition`) is removed too; a commented-out one is left alone.
 * @param {string} text The `.plcproj` text.
 * @param {string} rel Project-relative path of the deleted file or folder.
 * @param {boolean} isFolder True for a folder.
 * @returns {{text: string, count: number}} The new text and how many entries were removed.
 */
function unregisterPlcProjEntries(text, rel, isFolder) {
    const lower = normRel(rel).toLowerCase();
    if (!lower) return { text, count: 0 };
    const below = (value) => value.toLowerCase().startsWith(lower + '\\');
    const source = String(text);
    const body = blankComments(source);
    const ENTRY_RE = /\s*<(Folder|Compile)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>[\s\S]*?<\/\1\s*>)/g;
    /** @type {Array<[number, number]>} */
    const spans = [];
    let m;
    while ((m = ENTRY_RE.exec(body))) {
        const value = includeOf(m[2]);
        if (value === null) continue;
        const own = value.toLowerCase() === lower;
        const hit = isFolder ? ((m[1] === 'Folder' && own) || below(value)) : (m[1] === 'Compile' && own);
        if (hit) spans.push([m.index, ENTRY_RE.lastIndex]);
    }
    let out = '';
    let at = 0;
    for (const [start, end] of spans) { out += source.slice(at, start); at = end; }
    return { text: out + source.slice(at), count: spans.length };
}

module.exports = { renamePlcProjEntries, registerPlcProjEntry, unregisterPlcProjEntries, hasPlcProjEntry: hasEntry };
