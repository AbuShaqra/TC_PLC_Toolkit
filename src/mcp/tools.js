/**
 * @file tools.js
 * @description The read-only tools of the TC Toolkit MCP server (roadmap R16, phase 2):
 * `list_projects`, `list_objects`, `read_object`, `diagnostics`, `find_symbol`, `references`, `hover`.
 *
 * Every tool works on the files on disk under the server's root; every path it is given goes through
 * `scope.js` (confined to the root). The language-server tools assemble an object into one ST unit
 * exactly as the custom editor does (`src/livePath.js`), ask the toolkit's own language server
 * (`lspClient.js`) the same `custom/*` question, and map the answer back to pane-local lines.
 *
 * Coordinates a tool shows or takes are pane-local and 1-based: a component (`root`, `method_Init`,
 * `prop_Speed_get`, …), a pane (`declaration` or `implementation`), a line and a column within it —
 * the numbers `read_object` prints.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readTextFile } = require('../core/fsio');
const { CoreError } = require('../core/errors');
const { parseTwinCatXml } = require('../xmlParser');
const { fsPathToFileUri, fileUriToFsPath } = require('../fileUri');
const { createObjectsTreeModel, ENTRY_TYPE } = require('../objectsTreeModel');
const { normalizeProjectPath } = require('../lsp/projectMap');
const {
    assembleSt, localToAbsolute, createStResolver, mapDefinition,
    mapDiagnosticsToLocal, listExternalReferences
} = require('../livePath');
const { displayPath, resolveObjectFile, isInsideRoot, selectProjects, outsideNotice } = require('./scope');

/** LSP severity → the word a result shows. */
const SEVERITY = { 1: 'error', 2: 'warning', 3: 'info', 4: 'hint' };

/** Pane names as tools take and show them. */
const PANE_IN = { declaration: 'decl', decl: 'decl', implementation: 'impl', impl: 'impl' };
const PANE_OUT = { decl: 'declaration', impl: 'implementation' };

/** What the `diagnostics` tool says about its own findings (spec, "Lessons from a real project"). */
const ADVISORY = 'Advisory: these come from the editor\'s language checks, which stay silent on anything they cannot fully resolve; '
    + 'the compiler check decides. If a finding looks wrong on code that compiles, say so rather than "fixing" working code.';

/**
 * @typedef {Object} ToolEnv What the tools need from the server.
 * @property {() => Promise<string>} root The project root (resolved on first use). Rejects with a
 *   CoreError `no-root` when there is none to serve.
 * @property {() => Promise<import('./scope').Discovery>} projects The projects under the root (cached).
 * @property {() => Promise<{request: (method: string, params?: Object) => Promise<any>}>} lsp The
 *   language server, started on first use, index complete and up to date with the disk.
 */

// ---------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------

/** Splits pane text into lines the way the unit does (one per `\n`, a trailing `\r` dropped). */
const paneLines = (text) => (text || '').split('\n').map(l => l.replace(/\r$/, ''));

/**
 * Reads and parses an object file.
 * @param {string} abs
 * @returns {{text: string, parsed: ReturnType<typeof parseTwinCatXml>}}
 * @throws {CoreError} `unparseable`.
 */
function readObject(abs) {
    const { text } = readTextFile(abs);
    const parsed = parseTwinCatXml(text);
    if (!parsed) throw new CoreError('unparseable', `"${path.basename(abs)}" is not a PLC object this server can read.`, abs);
    return { text, parsed };
}

/**
 * Picks one component of a parsed object by id (`method_Init`) or, failing that, by name.
 * @param {Array<Object>} components
 * @param {unknown} spec
 * @returns {Object}
 * @throws {CoreError} `no-component`.
 */
function pickComponent(components, spec) {
    const want = spec === undefined || spec === null || spec === '' ? 'root' : String(spec);
    const byId = components.find(c => c.id === want);
    if (byId) return byId;
    const lower = want.toLowerCase();
    const byName = components.filter(c => c.id.toLowerCase() === lower
        || (c.xmlContext.subName && !c.xmlContext.accessorType && c.xmlContext.subName.toLowerCase() === lower)
        || (c.id === 'root' && c.name.toLowerCase() === lower));
    if (byName.length === 1) return byName[0];
    throw new CoreError('no-component', `No component "${want}". Components: ${components.map(c => c.id).join(', ')}.`);
}

/**
 * The pane argument, normalized to `decl` / `impl`.
 * @param {unknown} pane
 * @returns {'decl'|'impl'}
 */
function paneArg(pane) {
    const p = PANE_IN[String(pane || 'implementation').toLowerCase()];
    if (!p) throw new CoreError('bad-argument', '`pane` must be "declaration" or "implementation".');
    return /** @type {'decl'|'impl'} */ (p);
}

/**
 * A positive integer argument.
 * @param {unknown} v
 * @param {string} name
 * @returns {number}
 */
function positiveInt(v, name) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new CoreError('bad-argument', `\`${name}\` must be a whole number from 1.`);
    return n;
}

/**
 * Resolves a pane position from tool arguments: `path`, `component`, `pane`, `line`, and either
 * `column` or `word` (the first whole-word occurrence of it on that line).
 * @param {string} root
 * @param {Object} args
 * @returns {{abs: string, uri: string, text: string, unit: {stText: string, lineMap: Object}, componentId: string,
 *   pane: 'decl'|'impl', line: number, column: number, position: {line: number, character: number}}}
 */
function resolvePosition(root, args) {
    const abs = resolveObjectFile(root, args.path);
    const { text, parsed } = readObject(abs);
    const comp = pickComponent(parsed.components, args.component);
    const pane = paneArg(args.pane);
    const line = positiveInt(args.line, 'line');
    const paneText = pane === 'decl' ? comp.declaration : comp.implementation;
    if (paneText === null || paneText === undefined) {
        throw new CoreError('no-pane', `Component "${comp.id}" has no ${PANE_OUT[pane]} pane.`);
    }
    const lines = paneLines(paneText);
    if (line > lines.length) throw new CoreError('bad-argument', `Line ${line} is past the end of the ${PANE_OUT[pane]} pane (${lines.length} lines).`);
    let column;
    if (args.word !== undefined && args.word !== null && args.word !== '') {
        const word = String(args.word);
        const re = new RegExp(`(^|[^A-Za-z0-9_])(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Za-z0-9_])`, 'i');
        const m = re.exec(lines[line - 1]);
        if (!m) throw new CoreError('bad-argument', `"${word}" does not appear on line ${line} of the ${PANE_OUT[pane]} pane.`);
        column = m.index + m[1].length + 1;
    } else {
        column = positiveInt(args.column, 'column');
    }
    const unit = assembleSt(text, null);
    if (!unit) throw new CoreError('unparseable', `"${args.path}" could not be converted.`, abs);
    const position = localToAbsolute(unit.lineMap, comp.id, pane, line, column);
    if (!position) throw new CoreError('no-pane', `Component "${comp.id}" has no ${PANE_OUT[pane]} pane.`);
    return { abs, uri: fsPathToFileUri(abs), text, unit, componentId: comp.id, pane, line, column, position };
}

/**
 * A file reader for {@link createStResolver} that refuses anything outside the root, so a location the
 * language server reports in a file outside it resolves to nothing and is never printed.
 * @param {string} root
 * @returns {(uri: string) => Promise<string>}
 */
const confinedReader = (root) => async (uri) => {
    const abs = fileUriToFsPath(uri);
    if (!isInsideRoot(root, abs)) throw new CoreError('outside-root', 'outside the project root', abs);
    return readTextFile(abs).text;
};

/**
 * Joins a tool's output lines with the outside-the-root notice, when there is one.
 * @param {string[]} lines
 * @param {string} notice
 * @returns {string}
 */
const withNotice = (lines, notice) => (notice ? [...lines, '', notice] : lines).join('\n');

/**
 * One location line: `file  component  pane  line:col`.
 * @param {string} root
 * @param {string} uri
 * @param {string} componentId
 * @param {string} pane `decl` / `impl`.
 * @param {number} line1 1-based pane line.
 * @param {number} col1 1-based column.
 * @returns {string}
 */
function locationText(root, uri, componentId, pane, line1, col1) {
    return `${displayPath(root, fileUriToFsPath(uri))}  ${componentId}  ${PANE_OUT[pane] || pane}  ${line1}:${col1}`;
}

/**
 * The project files a whole-project pass reads: every object the `.plcproj` compiles that exists.
 * @param {import('./scope').ProjectInfo} project
 * @returns {string[]}
 */
const existingObjects = (project) => project.objectFiles.filter(f => fs.existsSync(f));

/**
 * The version of an object file's text that read_object prints and write_object can check
 * (`expected_version`): the first 12 hex digits of the SHA-1 of the BOM-less text.
 * @param {string} text
 * @returns {string}
 */
const fileVersion = (text) => crypto.createHash('sha1').update(String(text).replace(/^\uFEFF/, ''), 'utf8').digest('hex').slice(0, 12);

/**
 * The language checks of one object file, one line per finding (`file  component  pane  line:col
 * severity  message`), or a note when the file cannot be checked.
 * @param {string} root
 * @param {{request: (method: string, params?: Object) => Promise<any>}} lsp
 * @param {string} abs
 * @returns {Promise<{checked: boolean, lines: string[]}>}
 */
async function fileDiagnosticLines(root, lsp, abs) {
    let text;
    try { text = readTextFile(abs).text; } catch (e) { return { checked: false, lines: [`${displayPath(root, abs)}  (unreadable: ${e.message})`] }; }
    const unit = assembleSt(text, null);
    if (!unit) return { checked: false, lines: [`${displayPath(root, abs)}  (not a readable PLC object; skipped)`] };
    const raw = await lsp.request('custom/diagnostics', { code: unit.stText, fileUri: fsPathToFileUri(abs) });
    const lines = mapDiagnosticsToLocal(raw || [], unit.lineMap).map(d =>
        `${displayPath(root, abs)}  ${d.componentId}  ${PANE_OUT[d.pane]}  ${d.range.startLineNumber}:${d.range.startColumn}  ${SEVERITY[d.severity] || 'error'}  ${d.message}`);
    return { checked: true, lines };
}

// ---------------------------------------------------------------------------------------------------
// The object tree (also served as the `tc-toolkit://project/objects` resource)
// ---------------------------------------------------------------------------------------------------

/** The object-tree model's I/O over plain Node `fs`. */
const FS_HOST = {
    uriForPath: (p) => ({ fsPath: p, toString: () => fsPathToFileUri(p) }),
    joinPath: (base, name) => FS_HOST.uriForPath(path.join(base.fsPath, name)),
    readDirectory: async (dir) => fs.readdirSync(dir.fsPath, { withFileTypes: true })
        .map(e => /** @type {[string, number]} */ ([e.name, e.isDirectory() ? ENTRY_TYPE.Directory : e.isFile() ? ENTRY_TYPE.File : 0])),
    readFileText: async (file) => readTextFile(file.fsPath).text,
    readDocumentText: async (file) => readTextFile(file.fsPath).text
};

/**
 * One project's object tree as indented text: directories, object files (with their kind, and a mark
 * when the `.plcproj` does not compile them), virtual folders and components (with their ids).
 * @param {string} root
 * @param {import('./scope').ProjectInfo} project
 * @param {() => boolean} [cancelled]
 * @returns {Promise<string>}
 */
async function projectTreeText(root, project, cancelled = () => false) {
    const model = createObjectsTreeModel({ host: FS_HOST, workspaceFolders: [FS_HOST.uriForPath(project.dir)] });
    const compiled = new Set(project.objectFiles.map(normalizeProjectPath));
    const out = [`${project.name}  (${displayPath(root, project.plcprojPath)})`];
    const kindOf = (node) => (node.tooltip ? String(node.tooltip).split(' — ')[0] : node.kind);
    /** The rows under `parent`; a directory with no PLC content under it (vendor archives) yields none. */
    const walk = async (parent, depth) => {
        const rows = [];
        if (cancelled()) return rows;
        const children = await model.childrenOf(parent);
        for (const node of children) {
            if (/^generated/.test(node.contextValue)) continue;
            const pad = '  '.repeat(depth);
            if (node.kind === 'directory') {
                const below = await walk(node, depth + 1);
                if (below.length > 0) rows.push(`${pad}${node.label}/`, ...below);
            } else if (node.kind === 'file') {
                const rel = displayPath(root, node.resourceUri.fsPath);
                const mark = compiled.has(normalizeProjectPath(node.resourceUri.fsPath)) || /\.st$/i.test(rel) ? '' : '  [not in .plcproj]';
                rows.push(`${pad}${node.label}  [${kindOf(node)}]  ${rel}${mark}`);
                if (node.collapsible !== 'none') rows.push(...await walk(node, depth + 1));
            } else if (node.kind === 'virtualFolder') {
                rows.push(`${pad}${node.label}/  [virtual folder]`, ...await walk(node, depth + 1));
            } else if (node.kind === 'component') {
                rows.push(`${pad}${node.label}  [${kindOf(node)}]  id=${node.componentId}`);
                if (node.children) rows.push(...await walk(node, depth + 1));
            }
        }
        return rows;
    };
    out.push(...await walk(/** @type {any} */ ({ kind: 'directory', resourceUri: FS_HOST.uriForPath(project.dir), children: null }), 1));
    return out.join('\n');
}
// ---------------------------------------------------------------------------------------------------
// find_symbol's lookup (project objects, their members, global variables)
// ---------------------------------------------------------------------------------------------------

/**
 * The global variables a GVL declares, with their pane-local line and column. A line-level read:
 * comments are skipped, and a line it cannot read as `name[, name] [AT %…] :` declares nothing here.
 * @param {string} decl The GVL's declaration pane.
 * @returns {Array<{name: string, line: number, column: number}>}
 */
function gvlVariables(decl) {
    const out = [];
    let inBlockComment = false;
    paneLines(decl).forEach((raw, i) => {
        let line = raw;
        if (inBlockComment) {
            const end = line.indexOf('*)');
            if (end < 0) return;
            line = ' '.repeat(end + 2) + line.slice(end + 2);
            inBlockComment = false;
        }
        const open = line.indexOf('(*');
        if (open >= 0 && line.indexOf('*)', open) < 0) { inBlockComment = true; line = line.slice(0, open); }
        const m = /^(\s*)([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*(?:AT\s+%[\w.*]+\s*)?:(?!=)/i.exec(line);
        if (!m || /^(VAR_GLOBAL|VAR|END_VAR|CONSTANT|RETAIN|PERSISTENT)$/i.test(m[2].trim())) return;
        let offset = m[1].length;
        for (const part of m[2].split(',')) {
            const name = part.trim();
            const at = line.indexOf(name, offset);
            out.push({ name, line: i + 1, column: at + 1 });
            offset = at + name.length;
        }
    });
    return out;
}

/**
 * @typedef {Object} SymbolHit
 * @property {string} kind What the symbol is (Function Block, Method, Global variable, …).
 * @property {string} name Its qualified name (`FB_X`, `FB_X.Init`, `GVL_Io.bStart`).
 * @property {string} file Absolute object file.
 * @property {string} componentId
 * @property {'decl'} pane
 * @property {number} line 1-based pane line of the name.
 * @property {number} column 1-based column of the name.
 * @property {string} rootName The object's name.
 * @property {{kind: string, name: string}|null} member For a method, property or action.
 */

/**
 * Finds a symbol by name in the given projects: an object (`FB_X`), a member (`Init`, or qualified
 * `FB_X.Init`), or a global variable (`bStart`, or `GVL_Io.bStart`). Case-insensitive, like ST.
 * @param {import('./scope').ProjectInfo[]} projects
 * @param {string} query
 * @param {() => boolean} [cancelled]
 * @returns {SymbolHit[]}
 */
function findSymbols(projects, query, cancelled = () => false) {
    const parts = query.trim().split('.');
    if (parts.length > 2 || parts.some(p => !/^[A-Za-z_]\w*$/.test(p))) {
        throw new CoreError('bad-argument', '`name` must be an identifier, or Owner.Member.');
    }
    const [first, second] = parts.map(p => p.toLowerCase());
    const hits = [];
    const seen = new Set();
    for (const project of projects) {
        for (const file of existingObjects(project)) {
            if (cancelled()) return hits;
            const key = normalizeProjectPath(file);
            if (seen.has(key)) continue;
            seen.add(key);
            let parsed;
            try { parsed = readObject(file).parsed; } catch (e) { continue; }
            const rootComp = parsed.components.find(c => c.id === 'root');
            const rootName = parsed.rootName;
            const rootLower = rootName.toLowerCase();
            const rootKind = rootComp ? kindLabel(parsed.rootType, rootComp.declaration) : parsed.rootType;
            if (second === undefined && rootLower === first) {
                const loc = wordLocation(rootComp ? rootComp.declaration : '', rootName);
                hits.push({ kind: rootKind, name: rootName, file, componentId: 'root', pane: 'decl', ...loc, rootName, member: null });
            }
            const ownerOk = second === undefined || rootLower === first;
            const memberWanted = second === undefined ? first : second;
            if (!ownerOk) continue;
            for (const c of parsed.components) {
                const sub = c.xmlContext.subName;
                if (!sub || c.xmlContext.accessorType || sub.toLowerCase() !== memberWanted) continue;
                const loc = wordLocation(c.declaration, sub);
                hits.push({
                    kind: c.xmlContext.subType, name: `${rootName}.${sub}`, file, componentId: c.id, pane: 'decl', ...loc, rootName,
                    member: ['Method', 'Property', 'Action'].includes(c.xmlContext.subType) ? { kind: c.xmlContext.subType, name: sub } : null
                });
            }
            if (parsed.rootType === 'GVL' && rootComp) {
                for (const v of gvlVariables(rootComp.declaration)) {
                    if (v.name.toLowerCase() !== memberWanted) continue;
                    hits.push({ kind: 'Global variable', name: `${rootName}.${v.name}`, file, componentId: 'root', pane: 'decl', line: v.line, column: v.column, rootName, member: null });
                }
            }
        }
    }
    return hits;
}

/**
 * The first whole-word occurrence of `word` in a pane, as a 1-based line and column; line 1 column 1
 * when it is not there (a GVL never names itself in its own text).
 * @param {string} text
 * @param {string} word
 * @returns {{line: number, column: number}}
 */
function wordLocation(text, word) {
    const re = new RegExp(`(^|[^A-Za-z0-9_])(${word})(?![A-Za-z0-9_])`, 'i');
    const lines = paneLines(text);
    for (let i = 0; i < lines.length; i++) {
        const m = re.exec(lines[i]);
        if (m) return { line: i + 1, column: m.index + m[1].length + 1 };
    }
    return { line: 1, column: 1 };
}

/**
 * The object kind of a root component, from its declaration's header.
 * @param {string} rootType POU / GVL / DUT / Itf.
 * @param {string} decl
 * @returns {string}
 */
function kindLabel(rootType, decl) {
    if (rootType === 'GVL') return 'Global Variable List';
    if (rootType === 'Itf') return 'Interface';
    const head = String(decl || '').replace(/\(\*[\s\S]*?\*\)|\/\/[^\n]*|\{[^}]*\}/g, ' ');
    if (rootType === 'POU') {
        if (/\bFUNCTION_BLOCK\b/i.test(head)) return 'Function Block';
        if (/\bPROGRAM\b/i.test(head)) return 'Program';
        if (/\bFUNCTION\b/i.test(head)) return 'Function';
        return 'POU';
    }
    if (rootType === 'DUT') {
        if (/\bSTRUCT\b/i.test(head)) return 'Structure';
        if (/\bUNION\b/i.test(head)) return 'Union';
        if (/:\s*\(/.test(head)) return 'Enumeration';
        return 'Alias';
    }
    return rootType;
}

// ---------------------------------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------------------------------

const POSITION_PROPS = {
    path: { type: 'string', description: 'Object file, relative to the project root (as list_objects prints it) or absolute inside it.' },
    component: { type: 'string', description: 'Component id from read_object / list_objects (root, method_Init, prop_Speed_get, action_Reset, …). Default: root.' },
    pane: { type: 'string', enum: ['declaration', 'implementation'], description: 'Which pane the line is in. Default: implementation.' },
    line: { type: 'integer', minimum: 1, description: '1-based line in that pane, as read_object numbers it.' },
    column: { type: 'integer', minimum: 1, description: '1-based column of the identifier. Give this or `word`.' },
    word: { type: 'string', description: 'The identifier on that line (its first whole-word occurrence is used). Give this or `column`.' }
};

/**
 * The tool definitions, each `{name, description, inputSchema, run(args, ctx)}`.
 * @param {ToolEnv} env
 * @returns {Array<{name: string, description: string, inputSchema: Object, run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createTools(env) {
    return [
        {
            name: 'list_projects',
            description: 'Lists the PLC projects (.plcproj) under the project root, with their solution, TwinCAT version and object count. Start here.',
            inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            run: async () => {
                const root = await env.root();
                const { projects, outsideProjects } = await env.projects();
                const skipped = outsideProjects > 0 ? `Note: ${outsideProjects} project(s) found through a link out of the root are not served.` : '';
                if (projects.length === 0) return withNotice([`No PLC project (.plcproj) under ${root}.`], skipped);
                const lines = [`Root: ${root}`, `${projects.length} PLC project(s):`];
                for (const p of projects) {
                    lines.push(`- ${p.name}`);
                    lines.push(`    plcproj: ${displayPath(root, p.plcprojPath)}`);
                    lines.push(`    solution: ${p.solutionPath ? displayPath(root, p.solutionPath) : '(none found)'}`);
                    lines.push(`    TwinCAT version: ${p.tcVersion || '(unknown)'}`);
                    lines.push(`    objects compiled: ${p.objectFiles.length}${p.outsideFiles ? ` (+${p.outsideFiles} outside the root, not served)` : ''}`);
                }
                return withNotice(lines, [outsideNotice(projects), skipped].filter(Boolean).join('\n'));
            }
        },
        {
            name: 'list_objects',
            description: 'The object tree of a PLC project: folders, object files with their kind and path, virtual folders, and each POU\'s methods, properties (with Get/Set), actions and transitions with their component ids.',
            inputSchema: {
                type: 'object',
                properties: { project: { type: 'string', description: 'Project name from list_projects, or its .plcproj path. Default: every project.' } },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                const root = await env.root();
                const projects = selectProjects(root, (await env.projects()).projects, args.project);
                if (projects.length === 0) return `No PLC project (.plcproj) under ${root}.`;
                const parts = [];
                for (const p of projects) parts.push(await projectTreeText(root, p, ctx.cancelled));
                return parts.join('\n\n');
            }
        },
        {
            name: 'read_object',
            description: 'Reads the Structured Text of a PLC object file: each component\'s declaration and implementation, with pane-local 1-based line numbers (the numbers the navigation tools take), and the file\'s version (pass it to write_object as expected_version). Never read or edit the XML wrapper directly.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: POSITION_PROPS.path,
                    component: { type: 'string', description: 'Only this component (id or member name). Default: every component.' }
                },
                required: ['path'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const abs = resolveObjectFile(root, args.path);
                const { text: fileText, parsed } = readObject(abs);
                const comps = args.component ? [pickComponent(parsed.components, args.component)] : parsed.components;
                const rootComp = parsed.components.find(c => c.id === 'root');
                const out = [`File: ${displayPath(root, abs)}  (${kindLabel(parsed.rootType, rootComp ? rootComp.declaration : '')} ${parsed.rootName})`, `Version: ${fileVersion(fileText)}`];
                for (const c of comps) {
                    out.push('', `=== ${c.id}  (${c.type} ${c.name})${c.folderPath ? `  folder: ${c.folderPath}` : ''} ===`);
                    for (const pane of ['decl', 'impl']) {
                        const text = pane === 'decl' ? c.declaration : c.implementation;
                        if (text === null || text === undefined) continue;
                        const lang = pane === 'impl' && c.implementationLanguage && c.implementationLanguage !== 'ST' ? ` (${c.implementationLanguage})` : '';
                        out.push(`--- ${PANE_OUT[pane]}${lang} ---`);
                        const lines = paneLines(text);
                        const width = String(lines.length).length;
                        lines.forEach((l, i) => out.push(`${String(i + 1).padStart(width)}| ${l}`));
                    }
                }
                return out.join('\n');
            }
        },
        {
            name: 'diagnostics',
            description: 'Runs the toolkit\'s language checks (the same ones the editor shows) on one object file, or on every object of a project. Findings are advisory; the compiler check decides.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'One object file. Omit to check whole projects.' },
                    project: { type: 'string', description: 'With no path: the project to check (default every project).' }
                },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                const root = await env.root();
                const selected = args.path ? [] : selectProjects(root, (await env.projects()).projects, args.project);
                const files = args.path
                    ? [resolveObjectFile(root, args.path)]
                    : [...new Set(selected.flatMap(existingObjects))];
                const lsp = await env.lsp();
                const found = [];
                let checked = 0;
                for (const abs of files) {
                    if (ctx.cancelled()) return 'Cancelled.';
                    const result = await fileDiagnosticLines(root, lsp, abs);
                    if (result.checked) checked++;
                    found.push(...result.lines);
                }
                const head = `${found.length} finding(s) in ${checked} object file(s) checked.`;
                return withNotice([head, ...found, '', ADVISORY], outsideNotice(selected));
            }
        },
        {
            name: 'find_symbol',
            description: 'Finds where a project symbol is declared: an object (FB_Motor), a member (Init, or FB_Motor.Init), or a global variable (bStart, or GVL_Io.bStart). Library and built-in symbols are not in the project and are not listed.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Identifier, or Owner.Member.' },
                    project: { type: 'string', description: 'Limit to one project (default every project).' }
                },
                required: ['name'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (typeof args.name !== 'string' || !args.name.trim()) throw new CoreError('bad-argument', '`name` is required.');
                const root = await env.root();
                const selected = selectProjects(root, (await env.projects()).projects, args.project);
                const hits = findSymbols(selected, args.name, ctx.cancelled);
                if (hits.length === 0) return withNotice([`"${args.name}" is not declared in the project. It may be a library symbol, a built-in, or undeclared.`], outsideNotice(selected));
                return withNotice([`${hits.length} declaration(s) of "${args.name}":`,
                    ...hits.map(h => `- ${h.kind} ${h.name}: ${locationText(root, fsPathToFileUri(h.file), h.componentId, h.pane, h.line, h.column)}`)], outsideNotice(selected));
            }
        },
        {
            name: 'references',
            description: 'Finds every use of a symbol across its project. Give either a position (path, component, pane, line, and column or word) or a `name` as find_symbol takes it.',
            inputSchema: {
                type: 'object',
                properties: { ...POSITION_PROPS, name: { type: 'string', description: 'Symbol name instead of a position (FB_Motor, FB_Motor.Init, GVL_Io.bStart).' }, project: { type: 'string', description: 'With `name`: the project to search.' } },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                const root = await env.root();
                let refs;
                let declaration = null;
                let subject;
                /** The unit the position came from, when the query was a position. */
                let active = { uri: 'tc-toolkit:none', unit: { stText: '', lineMap: {} } };
                if (args.name) {
                    const selected = selectProjects(root, (await env.projects()).projects, args.project);
                    const hits = findSymbols(selected, String(args.name), ctx.cancelled);
                    if (hits.length === 0) return withNotice([`"${args.name}" is not declared in the project; no references to list.`], outsideNotice(selected));
                    if (hits.length > 1) {
                        return [`"${args.name}" is ambiguous; ask again with a position or a qualified name:`,
                            ...hits.map(h => `- ${h.kind} ${h.name}: ${locationText(root, fsPathToFileUri(h.file), h.componentId, h.pane, h.line, h.column)}`)].join('\n');
                    }
                    const hit = hits[0];
                    subject = `${hit.kind} ${hit.name}`;
                    const lsp = await env.lsp();
                    if (hit.kind !== 'Global variable' && hit.kind !== 'Transition') {
                        const spec = { rootName: hit.rootName, fileUri: fsPathToFileUri(hit.file) };
                        if (hit.member) spec.member = hit.member;
                        const r = await lsp.request('custom/referencesForSymbol', spec);
                        if (!r || !r.resolved) return `References for ${subject} could not be resolved.`;
                        refs = r.references || [];
                        declaration = r.declaration || null;
                    } else {
                        const pos = resolvePosition(root, { path: hit.file, component: hit.componentId, pane: 'declaration', line: hit.line, column: hit.column });
                        refs = await lsp.request('custom/references', { code: pos.unit.stText, position: pos.position, fileUri: pos.uri }) || [];
                    }
                } else {
                    const pos = resolvePosition(root, args);
                    const lsp = await env.lsp();
                    refs = await lsp.request('custom/references', { code: pos.unit.stText, position: pos.position, fileUri: pos.uri }) || [];
                    active = { uri: pos.uri, unit: pos.unit };
                    subject = `the symbol at ${locationText(root, pos.uri, pos.componentId, pos.pane, pos.line, pos.column)}`;
                }
                if (ctx.cancelled()) return 'Cancelled.';
                // Locations the language server reports outside the root (a file a .plcproj names from
                // outside) are dropped before anything is read: the confined reader would refuse them anyway.
                const outside = refs.filter(r => r && r.uri && !isInsideRoot(root, fileUriToFsPath(r.uri)));
                refs = refs.filter(r => !outside.includes(r));
                const { items, searchedWord } = await listExternalReferences(refs, createStResolver({ activeUri: active.uri, activeUnit: active.unit, readFile: confinedReader(root) }));
                const isDecl = (it) => declaration && it.uri === declaration.uri && it.line === declaration.range.start.line
                    && it.startCharacter === declaration.range.start.character;
                const lines = [`${items.length} reference(s) to ${searchedWord ? `"${searchedWord}" (${subject})` : subject}:`];
                for (const it of items) {
                    const where = it.pane
                        ? locationText(root, it.uri, it.componentId, it.pane, it.localLine + 1, it.startCharacter + 1)
                        : `${displayPath(root, fileUriToFsPath(it.uri))}  unit line ${it.line + 1}`;
                    lines.push(`- ${where}${isDecl(it) ? '  (declaration)' : ''}  | ${it.lineText}`);
                }
                const outsideFiles = new Set(outside.map(r => r.uri)).size;
                return withNotice(lines, outsideFiles ? `Note: ${outside.length} reference(s) in ${outsideFiles} file(s) outside the project root are not served.` : '');
            }
        },
        {
            name: 'hover',
            description: 'What the identifier or pragma at a position is: for an identifier, where it is declared and its declaration line; for a pragma, what it does.',
            inputSchema: { type: 'object', properties: POSITION_PROPS, required: ['path', 'line'], additionalProperties: false },
            run: async (args) => {
                const root = await env.root();
                const pos = resolvePosition(root, args);
                const lsp = await env.lsp();
                const pragma = await lsp.request('custom/hover', { code: pos.unit.stText, position: pos.position, fileUri: pos.uri });
                if (pragma && pragma.contents && typeof pragma.contents.value === 'string') return pragma.contents.value;
                const raw = await lsp.request('custom/definition', { code: pos.unit.stText, position: pos.position, fileUri: pos.uri });
                const unitLine = pos.unit.stText.split('\n')[pos.position.line] || '';
                const wm = /[A-Za-z_]\w*/g;
                let word = '';
                for (let m; (m = wm.exec(unitLine));) {
                    if (m.index <= pos.position.character && pos.position.character <= m.index + m[0].length) { word = m[0]; break; }
                }
                if (raw && raw.uri && !isInsideRoot(root, fileUriToFsPath(raw.uri))) {
                    return `"${raw.targetWord || word || '?'}" is declared in a file outside the project root, which is not served.`;
                }
                const resolver = createStResolver({ activeUri: pos.uri, activeUnit: pos.unit, readFile: confinedReader(root) });
                const def = await mapDefinition(raw, resolver);
                if (!def || !def.uri || !def.range) {
                    return `No declaration of "${word || '?'}" in the project. It may be a library symbol, a built-in type or function, or a keyword.`;
                }
                const entry = await resolver(def.uri);
                const declLine = entry ? (entry.lines[def.range.start.line] || '').replace(/\r$/, '').trim() : '';
                const where = def.pane
                    ? locationText(root, def.uri, def.componentId, def.pane, def.localLine + 1, def.range.start.character + 1)
                    : displayPath(root, fileUriToFsPath(def.uri));
                return [`"${def.targetWord || word}" is declared at ${where}`, declLine ? `  ${declLine}` : ''].filter(Boolean).join('\n');
            }
        }
    ];
}

module.exports = {
    createTools, projectTreeText, findSymbols, gvlVariables, kindLabel, pickComponent, readObject, paneLines,
    fileVersion, fileDiagnosticLines, ADVISORY, PANE_OUT, SEVERITY
};
