/**
 * @file writeTools.js
 * @description The write tools of the TC Toolkit MCP server (roadmap R16, phase 3): `write_object`,
 * `create_object`, `create_member`, `create_folder` and `delete`.
 *
 * Every write goes through the toolkit's own core (src/core/objects.js and its staged structure
 * edit, src/core/fsio.js, src/plcProjText.js) — never a hand-made XML edit — so a `.Tc*` file keeps
 * every byte outside the edited CDATA block or inserted/removed element, and a structure change and
 * its `.plcproj` entry land together or not at all. The Node io deletes permanently (user decision,
 * 2026-12-01): recovery is through version control, and the `delete` tool says so.
 *
 * Before any write, each tool refuses when:
 *   - a path is outside the root (scope.js), or the `.plcproj` that would change is;
 *   - a file it would write has unsaved edits in a VS Code window (src/core/unsavedEdits.js: pending
 *     Manual Sync edits or a dirty document; a dead or silent window's entry is ignored) — the agent
 *     is told to ask the user to save or discard them;
 *   - the file changed since the agent read it, or no version given (`expected_version`, required: the version read_object prints),
 *     or changes between this tool's own read and its write (the structure edit re-checks);
 *   - a name is not a valid identifier / folder name, or the object or member exists already.
 *
 * Each result says what changed (files, components, `.plcproj` entries). write_object, create_object
 * and create_member end with the language checks of the file they wrote.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const core = require('../core/objects');
const { createNodeIo } = require('../core/fsio');
const { CoreError } = require('../core/errors');
const { findOwningPlcProj, plcProjRelative } = require('../core/project');
const { readLiveStates, findUnsaved, stateDir } = require('../core/unsavedEdits');
const { hasPlcProjEntry, unregisterPlcProjEntries } = require('../plcProjText');
const { parseTwinCatXml, replaceComponentCdata, componentCdataSpan, getFoldersDetailedFromXml } = require('../xmlParser');
const { TWINCAT_XML_EXTS } = require('../twincatWorkspace');
const { displayPath, resolveInRoot, resolveObjectFile, isInsideRoot } = require('./scope');
const { pickComponent, readObject, fileVersion, fileDiagnosticLines, findSymbols, ADVISORY } = require('./tools');

/** Object kinds as the tool takes them → the core's kind. */
const KIND_IN = {
    fb: 'FB', function_block: 'FB', functionblock: 'FB',
    program: 'PRG', prg: 'PRG',
    function: 'FUN', fun: 'FUN',
    interface: 'ITF', itf: 'ITF',
    gvl: 'GVL',
    dut: 'DUT', struct: 'DUT'
};

/** The header keyword each kind's declaration starts with (GVL: none, it holds VAR_GLOBAL). */
const KIND_HEADER = { FB: 'FUNCTION_BLOCK', PRG: 'PROGRAM', FUN: 'FUNCTION', ITF: 'INTERFACE', DUT: 'TYPE' };

/** Files whose presence in a folder makes it more than a folder of objects: never deleted by `delete`. */
const PROJECT_FILE_RE = /\.(plcproj|sln|tsproj|tspproj|xti|hmiproj)$/i;

/**
 * @typedef {import('./tools').ToolEnv & {unsavedDir?: () => string}} WriteEnv The read tools' env,
 *   plus where the unsaved-edit state is (default: `stateDir()`).
 */

// ---------------------------------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------------------------------

/**
 * Refuses when any target has unsaved edits in a live VS Code window.
 * @param {string} root
 * @param {string} dir The unsaved-edit state folder.
 * @param {Array<{path: string, isFolder?: boolean}>} targets
 * @throws {CoreError} `unsaved-edits`.
 */
function refuseUnsaved(root, dir, targets) {
    const hits = findUnsaved(readLiveStates(dir).entries, targets);
    if (hits.length === 0) return;
    const what = hits.map(h => `"${displayPath(root, h.file)}" (${h.reason === 'dirty' ? 'unsaved changes' : 'pending edits not yet saved'}, in the VS Code window of ${h.window})`);
    throw new CoreError('unsaved-edits', `${what.join('; ')}. Nothing was changed. The user has work in the editor that is not on disk; `
        + 'ask them to save or discard it, then try again. Never work around this by writing the file another way.', hits[0].file);
}

/**
 * Refuses content that cannot go into a CDATA block.
 * @param {unknown} value
 * @param {string} name The argument's name.
 * @returns {string}
 */
function cdataText(value, name) {
    if (typeof value !== 'string') throw new CoreError('bad-argument', `\`${name}\` must be text.`);
    if (value.includes(']]>')) throw new CoreError('bad-content', `\`${name}\` contains "]]>", which cannot be stored in a PLC object; rewrite that code.`);
    const chars = core.xmlCharProblem(value);
    if (chars) throw new CoreError('bad-content', `\`${name}\` cannot be stored: ${chars}. Remove it.`);
    return value;
}

/**
 * The line ending a block's new text is written with: the one the block uses now, else the file's.
 * @param {string} fileText
 * @param {string|null} oldBlock
 * @returns {'\r\n'|'\n'}
 */
function eolFor(fileText, oldBlock) {
    if (oldBlock && oldBlock.includes('\n')) return oldBlock.includes('\r\n') ? '\r\n' : '\n';
    return fileText.includes('\r\n') ? '\r\n' : '\n';
}

/** @param {string} text @param {'\r\n'|'\n'} eol */
const withEol = (text, eol) => text.replace(/\r\n|\r|\n/g, eol);

/**
 * Comments, pragmas and string literals blanked (left to right, so a quote inside a comment and a
 * comment marker inside a string are both read right), so a header check reads code only.
 */
const codeOnly = (text) => String(text || '').replace(/\(\*[\s\S]*?\*\)|\/\/[^\n]*|\{[^}]*\}|'(?:\$[\s\S]|[^'$\n])*'|"(?:\$[\s\S]|[^"$\n])*"/g, ' ');

/** The keywords that start a declaration of their own (one per pane). */
const HEADER_RE = /\b(FUNCTION_BLOCK|PROGRAM|FUNCTION|INTERFACE|TYPE|METHOD|PROPERTY)\b/gi;

/**
 * Why a declaration does not fit the object or member it is written to, or null.
 * @param {string} keyword `FUNCTION_BLOCK`, `PROGRAM`, `FUNCTION`, `INTERFACE`, `TYPE`, `METHOD`, `PROPERTY`, or `VAR_GLOBAL`.
 * @param {string} name The expected name ('' for a GVL).
 * @param {string} decl
 * @returns {string|null}
 */
function headerProblem(keyword, name, decl) {
    const code = codeOnly(decl);
    if (keyword === 'VAR_GLOBAL') {
        if (/\b(FUNCTION_BLOCK|PROGRAM|FUNCTION|INTERFACE|TYPE|METHOD|PROPERTY)\b/i.test(code)) return 'a global variable list holds VAR_GLOBAL blocks only';
        return null;
    }
    const m = /\b(FUNCTION_BLOCK|PROGRAM|FUNCTION|INTERFACE|TYPE|METHOD|PROPERTY)\b((?:\s+(?:PUBLIC|PRIVATE|PROTECTED|INTERNAL|ABSTRACT|FINAL))*)\s+([A-Za-z_]\w*)/i.exec(code);
    if (!m) return `it must start with "${keyword} ${name}"`;
    const headers = code.match(HEADER_RE) || [];
    if (headers.length > 1) return `it declares more than one ${keyword === 'TYPE' ? 'type' : 'POU or member'} ("${headers.slice(0, 2).join('", "')}"); one declaration per object or member`;
    if (m[1].toUpperCase() !== keyword) return `it declares a ${m[1].toUpperCase()}, but this is a ${keyword}`;
    if (m[3].toLowerCase() !== name.toLowerCase()) return `it names "${m[3]}", but this ${keyword} is "${name}" (rename is not available here)`;
    return null;
}

/**
 * Throws `bad-content` for a declaration that does not fit.
 * @param {string} keyword
 * @param {string} name
 * @param {string} decl
 */
function checkHeader(keyword, name, decl) {
    const problem = headerProblem(keyword, name, decl);
    if (problem) throw new CoreError('bad-content', `The declaration does not fit: ${problem}.`);
}

/**
 * The `.plcproj` a structure change in `dir` registers in: it must exist and lie inside the root.
 * @param {string} root
 * @param {string} dir
 * @param {import('../core/structureEdit').CoreIo} io
 * @returns {Promise<string>}
 * @throws {CoreError} `no-project` or `outside-root`.
 */
async function owningProject(root, dir, io) {
    const plcproj = await findOwningPlcProj(dir, io);
    if (!plcproj) throw new CoreError('no-project', `"${displayPath(root, dir)}" is not inside a PLC project (no .plcproj above it).`, dir);
    if (!isInsideRoot(root, plcproj)) {
        throw new CoreError('outside-root', `"${displayPath(root, dir)}" belongs to a PLC project whose .plcproj is outside the project root; it is not changed from here.`, plcproj);
    }
    return plcproj;
}

/**
 * Refuses a directory the `.plcproj` does not register as a folder (the project directory itself is
 * fine): an object or folder created there would sit in a folder the project does not know.
 * @param {string} root
 * @param {string} plcproj
 * @param {string} dir
 */
function requireProjectFolder(root, plcproj, dir) {
    if (path.resolve(dir) === path.dirname(plcproj)) return;
    const rel = plcProjRelative(plcproj, dir);
    if (!hasPlcProjEntry(fs.readFileSync(plcproj, 'utf8'), 'Folder', rel)) {
        throw new CoreError('not-a-project-folder', `"${displayPath(root, dir)}" is not a folder of the PLC project (the .plcproj has no <Folder> entry for it). `
            + 'Create folders with create_folder, or use one list_objects shows.', dir);
    }
}

/**
 * Refuses a path that goes through a symbolic link: the `.plcproj` names files by their real path, so
 * a structure change made through a link would register or unregister the wrong entry.
 * @param {string} root
 * @param {string} abs A path inside the root (confined).
 */
function refuseLinks(root, abs) {
    let real;
    try { real = fs.realpathSync.native(abs); } catch (_) { return; }
    let rootReal = root;
    try { rootReal = fs.realpathSync.native(root); } catch (_) { /* as given */ }
    const rel = path.relative(rootReal, real);
    const spelled = path.relative(path.resolve(root), path.resolve(abs));
    const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    if (norm(rel) !== norm(spelled)) {
        throw new CoreError('bad-path', `"${displayPath(root, abs)}" goes through a symbolic link (it is "${rel.split(path.sep).join('/')}"); `
            + 'give the real path. Nothing was changed.', abs);
    }
}

/**
 * A directory argument: inside the root, and an existing directory.
 * @param {string} root
 * @param {unknown} candidate
 * @returns {string}
 */
function existingDir(root, candidate) {
    const abs = resolveInRoot(root, candidate);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new CoreError('not-found', `"${candidate}" is not an existing folder.`, abs);
    refuseLinks(root, abs);
    return abs;
}

/**
 * A virtual folder path as an object stores it (`A\B\`), from `A/B`, `A\B` or `A\B\`; '' for none.
 * @param {unknown} value
 * @returns {string}
 */
function virtualPath(value) {
    if (value === undefined || value === null || value === '') return '';
    const parts = String(value).split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts.join('\\') + '\\' : '';
}

/**
 * The language checks of a file just written, as the tail of a result. A language server that is
 * unavailable is a note, not a failure: the write has happened.
 * @param {WriteEnv} env
 * @param {string} root
 * @param {string} abs
 * @returns {Promise<string[]>}
 */
async function diagnosticsTail(env, root, abs) {
    try {
        const lsp = await env.lsp();
        const { lines } = await fileDiagnosticLines(root, lsp, abs);
        return ['', `Language checks of ${displayPath(root, abs)}: ${lines.length} finding(s).`, ...lines, ...(lines.length ? [ADVISORY] : [])];
    } catch (e) {
        return ['', `Language checks could not run (${e && e.message ? e.message : e}); run diagnostics later.`];
    }
}

/**
 * The components of an object as `id (Type Name)`, for results.
 * @param {string} text
 * @returns {string}
 */
function componentList(text) {
    const parsed = parseTwinCatXml(text);
    return parsed ? parsed.components.map(c => c.id).join(', ') : '';
}

/**
 * Lists everything under a directory (for a delete's result and its unsaved-edit check).
 * @param {string} dir
 * @returns {string[]} Absolute file paths.
 */
function filesUnder(dir) {
    const out = [];
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else out.push(p);
        }
    };
    walk(dir);
    return out;
}

// ---------------------------------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------------------------------

const PERMANENT = 'Deleted permanently (not to the trash): recover it through version control if needed.';

/**
 * The write tool definitions, each `{name, description, inputSchema, run(args, ctx)}`.
 * @param {WriteEnv} env
 * @returns {Array<{name: string, description: string, inputSchema: Object, run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createWriteTools(env) {
    const io = createNodeIo();
    const unsavedDir = () => (env.unsavedDir ? env.unsavedDir() : stateDir());

    return [
        {
            name: 'write_object',
            description: 'Replaces the declaration and/or the implementation of one component of a PLC object (the root POU/GVL/DUT/interface, a method, a property accessor, an action, a transition). '
                + 'Only that CDATA block changes; the XML wrapper stays byte for byte. expected_version is required: pass the Version read_object printed, so a file changed since you read it is refused. '
                + 'Refused while the file has unsaved edits in the editor. Returns the language checks of the file.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'Object file, relative to the project root or absolute inside it.' },
                    component: { type: 'string', description: 'Component id from read_object (root, method_Init, prop_Speed_get, action_Reset, …). Default: root.' },
                    declaration: { type: 'string', description: 'The new declaration pane text (the whole pane).' },
                    implementation: { type: 'string', description: 'The new implementation pane text (the whole pane; Structured Text only).' },
                    expected_version: { type: 'string', description: 'The Version read_object printed; the write is refused if the file changed since.' }
                },
                required: ['path', 'expected_version'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const abs = resolveObjectFile(root, args.path);
                if (args.declaration === undefined && args.implementation === undefined) {
                    throw new CoreError('bad-argument', 'Give `declaration`, `implementation`, or both.');
                }
                const decl = args.declaration === undefined ? undefined : cdataText(args.declaration, 'declaration');
                const impl = args.implementation === undefined ? undefined : cdataText(args.implementation, 'implementation');
                refuseUnsaved(root, unsavedDir(), [{ path: abs }]);
                const { text, parsed } = readObject(abs);
                if (args.expected_version === undefined || args.expected_version === null || args.expected_version === '') {
                    throw new CoreError('bad-argument', `Give expected_version: read "${displayPath(root, abs)}" with read_object and pass the Version it prints. Nothing was changed.`, abs);
                }
                if (String(args.expected_version) !== fileVersion(text)) {
                    throw new CoreError('changed-on-disk', `"${displayPath(root, abs)}" changed since version ${args.expected_version} was read (it is ${fileVersion(text)} now). `
                        + 'Read it again with read_object and redo the change on the current text. Nothing was changed.', abs);
                }
                const comp = pickComponent(parsed.components, args.component);
                if (decl !== undefined && (comp.declaration === null || comp.declaration === undefined)) {
                    throw new CoreError('no-pane', `Component "${comp.id}" has no declaration pane.`);
                }
                if (impl !== undefined) {
                    if (comp.implementationLanguage && comp.implementationLanguage !== 'ST') {
                        throw new CoreError('not-st', `The implementation of "${comp.id}" is ${comp.implementationLanguage}, not Structured Text; it cannot be written here.`);
                    }
                    if (comp.implementation === null || comp.implementation === undefined) {
                        throw new CoreError('no-pane', `Component "${comp.id}" has no implementation pane.`);
                    }
                }
                if (decl !== undefined && comp.id === 'root') {
                    const kw = { GVL: 'VAR_GLOBAL', Itf: 'INTERFACE', DUT: 'TYPE' }[parsed.rootType];
                    const pouKw = /\bFUNCTION_BLOCK\b/i.test(codeOnly(comp.declaration)) ? 'FUNCTION_BLOCK'
                        : /\bPROGRAM\b/i.test(codeOnly(comp.declaration)) ? 'PROGRAM' : 'FUNCTION';
                    checkHeader(kw || pouKw, kw === 'VAR_GLOBAL' ? '' : parsed.rootName, decl);
                } else if (decl !== undefined && (comp.type === 'Method' || comp.type === 'Property')) {
                    checkHeader(comp.type.toUpperCase(), comp.xmlContext.subName, decl);
                }
                const write = (xml, value, blockType, oldBlock) => {
                    const next = withEol(value, eolFor(xml, oldBlock));
                    if (next === oldBlock) return xml;
                    const out = replaceComponentCdata(xml, comp.xmlContext, blockType, next);
                    return core.mustChange(out, xml, abs, `the ${blockType === 'Declaration' ? 'declaration' : 'implementation'} of "${comp.id}" could not be replaced`);
                };
                let changedPanes = [];
                const result = await core.editObjectXml(io, abs, (xml) => {
                    // The text the edit really works on: a change between the check above and this read is refused too.
                    if (fileVersion(xml) !== String(args.expected_version)) {
                        throw new CoreError('changed-on-disk', `"${displayPath(root, abs)}" changed while it was being written. Read it again with read_object. Nothing was changed.`, abs);
                    }
                    const p = parseTwinCatXml(xml);
                    const c = p && p.components.find(x => x.id === comp.id);
                    if (!c) throw new CoreError('changed-on-disk', `"${displayPath(root, abs)}" changed while it was being written. Nothing was changed.`, abs);
                    let out = xml;
                    changedPanes = [];
                    if (decl !== undefined) {
                        const next = write(out, decl, 'Declaration', c.declaration);
                        if (next !== out) changedPanes.push('declaration');
                        out = next;
                    }
                    if (impl !== undefined) {
                        const next = write(out, impl, 'ST', c.implementation);
                        if (next !== out) changedPanes.push('implementation');
                        out = next;
                    }
                    return out;
                });
                if (changedPanes.length === 0) return `No change: "${comp.id}" in ${displayPath(root, abs)} already holds that text. Version: ${fileVersion(text)}.`;
                const now = readObject(abs);
                const lines = [`Wrote ${displayPath(root, abs)}: ${changedPanes.join(' and ')} of "${comp.id}". Nothing else in the file changed.`,
                    `Files changed: ${result.changed.map(f => displayPath(root, f)).join(', ')}. Version: ${fileVersion(now.text)}.`];
                return [...lines, ...await diagnosticsTail(env, root, abs)].join('\n');
            }
        },
        {
            name: 'create_object',
            description: 'Creates a PLC object file — a function block, program, function, interface, global variable list or structure (DUT) — in a folder of a PLC project, and registers it in the .plcproj in the same step. '
                + 'Optionally with its first declaration and implementation. Returns the language checks of the new file.',
            inputSchema: {
                type: 'object',
                properties: {
                    folder: { type: 'string', description: 'The project folder to create it in (the project directory or a folder list_objects shows), relative to the root.' },
                    kind: { type: 'string', enum: ['FUNCTION_BLOCK', 'PROGRAM', 'FUNCTION', 'INTERFACE', 'GVL', 'DUT'], description: 'What to create (FB, PRG, FUN, ITF and STRUCT are accepted too).' },
                    name: { type: 'string', description: 'The object name, an identifier (also the file name).' },
                    declaration: { type: 'string', description: 'Its declaration (default: an empty one). Must declare this kind and name.' },
                    implementation: { type: 'string', description: 'Its implementation (POUs only).' }
                },
                required: ['folder', 'kind', 'name'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const kind = KIND_IN[String(args.kind || '').toLowerCase()];
                if (!kind) throw new CoreError('bad-kind', '`kind` must be FUNCTION_BLOCK, PROGRAM, FUNCTION, INTERFACE, GVL or DUT.');
                const name = String(args.name || '');
                const nameProblem = core.identifierProblem(name, true);
                if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
                const dir = existingDir(root, args.folder);
                const plcproj = await owningProject(root, dir, io);
                requireProjectFolder(root, plcproj, dir);
                const file = path.join(dir, name + core.OBJECT_EXT[kind]);
                if (fs.existsSync(file)) throw new CoreError('exists', `"${displayPath(root, file)}" already exists.`, file);
                const project = (await env.projects()).projects.find(p => path.resolve(p.plcprojPath) === path.resolve(plcproj));
                const taken = project ? findSymbols([project], name).filter(h => h.componentId === 'root' && !h.member && h.kind !== 'Global variable') : [];
                if (taken.length) {
                    throw new CoreError('exists', `The project already has an object named "${taken[0].rootName}" (${displayPath(root, taken[0].file)}).`, taken[0].file);
                }
                const hasImpl = kind === 'FB' || kind === 'PRG' || kind === 'FUN';
                if (args.implementation !== undefined && !hasImpl) throw new CoreError('no-pane', 'Only a function block, program or function has an implementation.');
                let text = core.objectTemplate(/** @type {import('../core/objects').ObjectKind} */ (kind), name);
                const rootCtx = parseTwinCatXml(text).components[0].xmlContext;
                if (args.declaration !== undefined) {
                    const decl = cdataText(args.declaration, 'declaration');
                    checkHeader(kind === 'GVL' ? 'VAR_GLOBAL' : KIND_HEADER[kind], kind === 'GVL' ? '' : name, decl);
                    text = replaceComponentCdata(text, rootCtx, 'Declaration', withEol(decl, '\n'));
                }
                if (args.implementation !== undefined) {
                    text = replaceComponentCdata(text, rootCtx, 'ST', withEol(cdataText(args.implementation, 'implementation'), '\n'));
                }
                refuseUnsaved(root, unsavedDir(), [{ path: plcproj }]);
                const result = await core.addObjectFile(io, { file, text });
                const lines = [`Created ${displayPath(root, file)} (components: ${componentList(text)}) and registered it in ${displayPath(root, plcproj)} (<Compile Include="${plcProjRelative(plcproj, file)}">).`,
                    `Files changed: ${result.changed.map(f => displayPath(root, f)).join(', ')}.`, ...result.warnings];
                return [...lines, ...await diagnosticsTail(env, root, file)].join('\n');
            }
        },
        {
            name: 'create_member',
            description: 'Adds a method, property or action to a function block, program or interface (a property with Get and Set, or only one of them), optionally in an existing virtual folder and with its first code. '
                + 'Returns the new component ids and the language checks of the file.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'The object file (.TcPOU or .TcIO).' },
                    type: { type: 'string', enum: ['method', 'property', 'action'] },
                    name: { type: 'string', description: 'The member name, an identifier.' },
                    folder: { type: 'string', description: 'An existing virtual folder of the object (A/B). Default: the object itself.' },
                    accessors: { type: 'string', enum: ['both', 'get', 'set'], description: 'A property\'s accessors. Default: both.' },
                    declaration: { type: 'string', description: 'A method\'s or property\'s declaration (METHOD Name : Type …, PROPERTY Name : Type).' },
                    implementation: { type: 'string', description: 'A method\'s or action\'s implementation.' },
                    get_implementation: { type: 'string', description: 'A property\'s Get implementation.' },
                    set_implementation: { type: 'string', description: 'A property\'s Set implementation.' }
                },
                required: ['path', 'type', 'name'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const abs = resolveObjectFile(root, args.path);
                const type = { method: 'Method', property: 'Property', action: 'Action' }[String(args.type || '').toLowerCase()];
                if (!type) throw new CoreError('bad-argument', '`type` must be method, property or action.');
                const name = String(args.name || '');
                const nameProblem = core.identifierProblem(name, false);
                if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
                const ext = path.extname(abs).toLowerCase();
                if (ext !== '.tcpou' && ext !== '.tcio') throw new CoreError('bad-target', 'Members belong to a function block, program or interface (.TcPOU or .TcIO).');
                const isItf = ext === '.tcio';
                if (isItf && type === 'Action') throw new CoreError('bad-target', 'An interface has no actions.');
                const accessorsArg = String(args.accessors || 'both').toLowerCase();
                /** @type {Array<'Get'|'Set'>} */
                const accessors = accessorsArg === 'get' ? ['Get'] : accessorsArg === 'set' ? ['Set'] : accessorsArg === 'both' ? ['Get', 'Set'] : null;
                if (!accessors) throw new CoreError('bad-argument', '`accessors` must be both, get or set.');
                const contents = {
                    declaration: args.declaration, implementation: args.implementation,
                    get_implementation: args.get_implementation, set_implementation: args.set_implementation
                };
                for (const [k, v] of Object.entries(contents)) if (v !== undefined) cdataText(v, k);
                if (type === 'Action' && contents.declaration !== undefined) throw new CoreError('no-pane', 'An action has no declaration.');
                if (type !== 'Property' && (contents.get_implementation !== undefined || contents.set_implementation !== undefined)) {
                    throw new CoreError('bad-argument', '`get_implementation` / `set_implementation` are for a property.');
                }
                if (type === 'Property' && contents.implementation !== undefined) throw new CoreError('bad-argument', 'A property\'s code goes in `get_implementation` / `set_implementation`.');
                if (isItf && (contents.implementation !== undefined || contents.get_implementation !== undefined || contents.set_implementation !== undefined)) {
                    throw new CoreError('no-pane', 'Interface members have no implementation.');
                }
                if (type === 'Property' && (contents.get_implementation !== undefined && !accessors.includes('Get') || contents.set_implementation !== undefined && !accessors.includes('Set'))) {
                    throw new CoreError('bad-argument', 'Code was given for an accessor the property does not get.');
                }
                if (contents.declaration !== undefined) checkHeader(type.toUpperCase(), name, contents.declaration);
                refuseUnsaved(root, unsavedDir(), [{ path: abs }]);
                const { text: before } = readObject(abs);
                if (type === 'Property') {
                    const refusal = core.propertyRefusal(before);
                    if (refusal) throw new CoreError('bad-target', refusal);
                }
                const rootDecl = codeOnly((parseTwinCatXml(before).components.find(c => c.id === 'root') || {}).declaration);
                if (!isItf && !/\b(FUNCTION_BLOCK|PROGRAM)\b/i.test(rootDecl)) {
                    throw new CoreError('bad-target', 'Only a function block, program or interface has methods, properties and actions.');
                }
                const folderPath = virtualPath(args.folder);
                if (folderPath && !getFoldersDetailedFromXml(before).some(f => f.path.toLowerCase() === folderPath.toLowerCase())) {
                    throw new CoreError('not-found', `"${displayPath(root, abs)}" has no virtual folder "${folderPath.replace(/\\$/, '')}". Create it with create_folder first.`, abs);
                }
                let added = [];
                const result = await core.editObjectXml(io, abs, (xml) => {
                    let out = core.insertMemberXml(xml, abs, { type: /** @type {'Method'|'Property'|'Action'} */ (type), name, folderPath, accessors });
                    const parsed = parseTwinCatXml(out);
                    const mine = parsed ? parsed.components.filter(c => c.xmlContext.subType === type && String(c.xmlContext.subName).toLowerCase() === name.toLowerCase()) : [];
                    added = mine.map(c => c.id);
                    const eol = xml.includes('\r\n') ? '\r\n' : '\n';
                    const put = (comp, blockType, value, what) => {
                        if (value === undefined || !comp) return;
                        const span = componentCdataSpan(out, comp.xmlContext, blockType === 'ST' ? 'Implementation' : blockType);
                        if (span && out.slice(span.start, span.end) === withEol(value, eol)) return;
                        out = core.mustChange(replaceComponentCdata(out, comp.xmlContext, blockType, withEol(value, eol)), out, abs, `the ${what} of "${name}" could not be written`);
                    };
                    const signature = mine.find(c => !c.xmlContext.accessorType);
                    put(signature, 'Declaration', contents.declaration, 'declaration');
                    put(signature, 'ST', contents.implementation, 'implementation');
                    put(mine.find(c => c.xmlContext.accessorType === 'Get'), 'ST', contents.get_implementation, 'Get implementation');
                    put(mine.find(c => c.xmlContext.accessorType === 'Set'), 'ST', contents.set_implementation, 'Set implementation');
                    return out;
                });
                const lines = [`Added ${type.toLowerCase()} "${name}" to ${displayPath(root, abs)}${folderPath ? ` in virtual folder "${folderPath.replace(/\\$/, '')}"` : ''}: component(s) ${added.join(', ')}.`,
                    `Files changed: ${result.changed.map(f => displayPath(root, f)).join(', ')}.`];
                return [...lines, ...await diagnosticsTail(env, root, abs)].join('\n');
            }
        },
        {
            name: 'create_folder',
            description: 'Creates a folder: a physical folder of a PLC project (registered in the .plcproj in the same step) when `path` is a folder, or a virtual folder inside an object when `path` is an object file.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'The parent: a project folder (or the project directory), or an object file for a virtual folder.' },
                    name: { type: 'string', description: 'The new folder\'s name.' },
                    parent_virtual_folder: { type: 'string', description: 'For a virtual folder: the existing virtual folder to create it in (A/B). Default: the object itself.' }
                },
                required: ['path', 'name'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const name = String(args.name || '');
                const abs = resolveInRoot(root, args.path);
                if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                    const file = resolveObjectFile(root, args.path);
                    if (!['.tcpou', '.tcio'].includes(path.extname(file).toLowerCase())) throw new CoreError('bad-target', 'Virtual folders belong to a function block, program or interface (.TcPOU or .TcIO).');
                    const parentPath = virtualPath(args.parent_virtual_folder);
                    refuseUnsaved(root, unsavedDir(), [{ path: file }]);
                    if (parentPath && !getFoldersDetailedFromXml(readObject(file).text).some(f => f.path.toLowerCase() === parentPath.toLowerCase())) {
                        throw new CoreError('not-found', `"${displayPath(root, file)}" has no virtual folder "${parentPath.replace(/\\$/, '')}".`, file);
                    }
                    await core.createVirtualFolder(io, { file, parentPath, name });
                    return `Created the virtual folder "${(parentPath + name)}" in ${displayPath(root, file)}. Files changed: ${displayPath(root, file)}.`;
                }
                if (args.parent_virtual_folder !== undefined) throw new CoreError('bad-argument', '`parent_virtual_folder` is for a virtual folder inside an object file.');
                const parentDir = existingDir(root, args.path);
                const problem = core.folderNameProblem(name);
                if (problem) throw new CoreError('bad-name', `${problem}.`);
                const dir = path.join(parentDir, name);
                const sibling = fs.readdirSync(parentDir).find(n => n.toLowerCase() === name.toLowerCase());
                if (sibling) throw new CoreError('exists', `"${displayPath(root, path.join(parentDir, sibling))}" already exists (TwinCAT projects live on Windows, where names ignore case).`, dir);
                const plcproj = await owningProject(root, parentDir, io);
                requireProjectFolder(root, plcproj, parentDir);
                refuseUnsaved(root, unsavedDir(), [{ path: plcproj }]);
                const result = await core.createFolder(io, { parentDir, name });
                return [`Created the folder ${displayPath(root, dir)} and registered it in ${displayPath(root, plcproj)} (<Folder Include="${plcProjRelative(plcproj, dir)}" />).`,
                    `Files changed: ${result.changed.map(f => displayPath(root, f)).join(', ')}.`, ...result.warnings].join('\n');
            }
        },
        {
            name: 'delete',
            description: 'Deletes PERMANENTLY (not to the trash; recovery is through version control): an object file or a project folder with everything in it (their .plcproj entries removed in the same step), '
                + 'a member of an object (`component`: a method, property, accessor, action or transition), or a virtual folder with its members (`virtual_folder`). Code that used what was deleted fails afterwards: run diagnostics.',
            inputSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string', description: 'An object file or a project folder.' },
                    component: { type: 'string', description: 'Delete only this member of the object (a component id from read_object, or its name).' },
                    virtual_folder: { type: 'string', description: 'Delete only this virtual folder of the object (A/B), with every member in it.' }
                },
                required: ['path'],
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                if (args.component !== undefined && args.virtual_folder !== undefined) throw new CoreError('bad-argument', 'Give `component` or `virtual_folder`, not both.');
                if (args.component !== undefined || args.virtual_folder !== undefined) {
                    const file = resolveObjectFile(root, args.path);
                    refuseUnsaved(root, unsavedDir(), [{ path: file }]);
                    const { parsed } = readObject(file);
                    if (args.component !== undefined) {
                        const comp = pickComponent(parsed.components, args.component);
                        if (comp.id === 'root') throw new CoreError('bad-argument', 'The root component is the object itself: delete the file (path only) instead.');
                        await core.deleteMember(io, { file, componentId: comp.id });
                        return `${PERMANENT}\nRemoved "${comp.id}" from ${displayPath(root, file)}. Components now: ${componentList(readObject(file).text)}.`;
                    }
                    const folderPath = virtualPath(args.virtual_folder);
                    if (!folderPath) throw new CoreError('bad-argument', '`virtual_folder` is empty.');
                    const inside = parsed.components.filter(c => c.id !== 'root' && c.folderPath && c.folderPath.toLowerCase().startsWith(folderPath.toLowerCase())).map(c => c.id);
                    const exact = getFoldersDetailedFromXml(readObject(file).text).find(f => f.path.toLowerCase() === folderPath.toLowerCase());
                    if (!exact) throw new CoreError('not-found', `"${displayPath(root, file)}" has no virtual folder "${folderPath.replace(/\\$/, '')}".`, file);
                    await core.deleteVirtualFolder(io, { file, folderPath: exact.path });
                    return `${PERMANENT}\nRemoved the virtual folder "${exact.path.replace(/\\$/, '')}" from ${displayPath(root, file)}${inside.length ? `, with ${inside.join(', ')}` : ''}.`;
                }
                const target = resolveInRoot(root, args.path);
                if (!fs.existsSync(target)) throw new CoreError('not-found', `"${args.path}" does not exist.`, target);
                if (fs.lstatSync(target).isSymbolicLink()) throw new CoreError('bad-path', `"${args.path}" is a symbolic link, not part of the project; nothing was deleted.`, target);
                refuseLinks(root, target);
                const isFolder = fs.statSync(target).isDirectory();
                if (path.resolve(target) === path.resolve(root)) throw new CoreError('bad-target', 'The project root is never deleted.');
                if (!isFolder && !TWINCAT_XML_EXTS.has(path.extname(target).toLowerCase())) {
                    throw new CoreError('bad-target', `"${args.path}" is not a PLC object file; only object files and project folders are deleted here.`, target);
                }
                const files = isFolder ? filesUnder(target) : [target];
                const projectFile = files.find(f => PROJECT_FILE_RE.test(f));
                if (projectFile) {
                    throw new CoreError('bad-target', `"${args.path}" holds ${displayPath(root, projectFile)}: a folder with a project or solution file is not deleted here.`, projectFile);
                }
                const plcproj = await owningProject(root, path.dirname(target), io);
                const plcprojText = fs.readFileSync(plcproj, 'utf8');
                if (!hasPlcProjEntry(plcprojText, isFolder ? 'Folder' : 'Compile', plcProjRelative(plcproj, target))) {
                    throw new CoreError('not-in-project', `"${displayPath(root, target)}" is not ${isFolder ? 'a folder' : 'an object'} of the PLC project (the .plcproj has no `
                        + `<${isFolder ? 'Folder' : 'Compile'}> entry for it), so it is not deleted here. Nothing was changed.`, target);
                }
                refuseUnsaved(root, unsavedDir(), [{ path: target, isFolder }, { path: plcproj }]);
                const entries = unregisterPlcProjEntries(plcprojText, plcProjRelative(plcproj, target), isFolder).count;
                await core.deletePath(io, { target, isFolder });
                const lines = [PERMANENT, `Deleted ${displayPath(root, target)}${isFolder ? '/' : ''}${isFolder ? ` (${files.length} file(s): ${files.map(f => displayPath(root, f)).join(', ') || 'none'})` : ''}.`,
                    `Removed ${entries} entr${entries === 1 ? 'y' : 'ies'} from ${displayPath(root, plcproj)}.`, 'Run diagnostics on the project: code that used what was deleted now fails.'];
                return lines.join('\n');
            }
        }
    ];
}

module.exports = { createWriteTools, headerProblem, virtualPath, eolFor, KIND_IN, refuseLinks, refuseUnsaved };
