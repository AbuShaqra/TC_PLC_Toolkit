/**
 * @file objects.js
 * @description The PLC object structure edits, VS Code-free (roadmap R16, phase 1): create and delete
 * object files and physical folders, move them, and create / delete members and virtual folders inside
 * an object. ONE implementation, used by the extension's PLC Objects commands and drag & drop
 * (src/commands/objectCommands.js, src/treeDragAndDrop.js) and later by the MCP server.
 *
 * Every operation is one staged structure edit (src/core/structureEdit.js): the object file change
 * and the `.plcproj` change are applied together and rolled back together, so a failure never leaves
 * a file on disk without its `<Compile>` entry or the other way round. The `CoreIo` decides HOW files
 * are written and what a delete means (the extension: through its documents, to the OS trash; the
 * Node io: atomic writes, permanent deletes).
 *
 * Results carry `warnings`: a created or moved item with no `.plcproj` above it is legitimate in some
 * workspaces, so it is reported, not refused.
 */

'use strict';

const path = require('path');
const crypto = require('crypto');
const { CoreError } = require('./errors');
const { createStructureEdit, throwIfFailed } = require('./structureEdit');
const { findOwningPlcProj, plcProjRelative } = require('./project');
const { registerPlcProjEntry, unregisterPlcProjEntries } = require('../plcProjText');
const { TWINCAT_WATCH_EXTS } = require('../twincatWorkspace');
const {
    parseTwinCatXml,
    insertFolderIntoXml,
    insertComponentIntoXml,
    insertPropertyAccessorIntoXml,
    deleteComponentFromXml,
    deleteFolderTagFromXml,
    setComponentFolderPathInXml,
    getFoldersDetailedFromXml
} = require('../xmlParser');

/** @typedef {import('./structureEdit').CoreIo} CoreIo */
/** @typedef {'FB'|'PRG'|'FUN'|'ITF'|'GVL'|'DUT'} ObjectKind */
/** @typedef {{ changed: string[], plcproj: string|null, warnings: string[] }} StructureResult */

/** File extension per object kind. */
const OBJECT_EXT = { FB: '.TcPOU', PRG: '.TcPOU', FUN: '.TcPOU', ITF: '.TcIO', GVL: '.TcGVL', DUT: '.TcDUT' };

/** A valid IEC identifier (object and member names). */
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Names an object or member cannot have: IEC 61131-3 reserved words (keywords), the elementary type
 * names and the generic ANY_* types. Deliberately NOT the language server's completion lists: those
 * also hold words TwinCAT accepts as names (GVL — its default name for a new list —, Get, Set, Action,
 * Method, Bit, Any). Compared in upper case.
 */
const RESERVED_NAMES = new Set([
    // control flow
    'IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF', 'CASE', 'OF', 'END_CASE', 'FOR', 'TO', 'BY', 'DO', 'END_FOR',
    'WHILE', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'RETURN', 'EXIT', 'CONTINUE', 'JMP',
    // literals and operators written as words
    'TRUE', 'FALSE', 'NULL', 'AND', 'OR', 'XOR', 'NOT', 'MOD', 'AND_THEN', 'OR_ELSE',
    // declarations
    'VAR', 'END_VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_GLOBAL', 'VAR_TEMP', 'VAR_STAT',
    'VAR_EXTERNAL', 'VAR_INST', 'VAR_CONFIG', 'VAR_ACCESS', 'CONSTANT', 'RETAIN', 'NON_RETAIN', 'PERSISTENT', 'AT',
    'PROGRAM', 'END_PROGRAM', 'FUNCTION_BLOCK', 'END_FUNCTION_BLOCK', 'FUNCTION', 'END_FUNCTION',
    'INTERFACE', 'END_INTERFACE', 'IMPLEMENTS', 'EXTENDS', 'END_METHOD', 'END_PROPERTY', 'END_ACTION',
    'END_GET', 'END_SET', 'TYPE', 'END_TYPE', 'STRUCT', 'END_STRUCT', 'UNION', 'END_UNION',
    'ARRAY', 'POINTER', 'REFERENCE', 'REF_TO', 'THIS', 'SUPER',
    'ABSTRACT', 'FINAL', 'PUBLIC', 'PRIVATE', 'PROTECTED', 'INTERNAL', 'OVERRIDE',
    'CONFIGURATION', 'END_CONFIGURATION', 'END_RESOURCE', 'END_STEP', 'END_TRANSITION', 'INITIAL_STEP',
    'READ_ONLY', 'READ_WRITE',
    // elementary types
    'BOOL', 'BYTE', 'WORD', 'DWORD', 'LWORD', 'SINT', 'INT', 'DINT', 'LINT', 'USINT', 'UINT', 'UDINT', 'ULINT',
    'REAL', 'LREAL', 'TIME', 'LTIME', 'DATE', 'LDATE', 'TIME_OF_DAY', 'TOD', 'LTOD', 'DATE_AND_TIME', 'DT', 'LDT',
    'STRING', 'WSTRING', 'CHAR', 'WCHAR',
    // generic types
    'ANY_DERIVED', 'ANY_ELEMENTARY', 'ANY_MAGNITUDE', 'ANY_NUM', 'ANY_REAL', 'ANY_INT', 'ANY_SIGNED',
    'ANY_UNSIGNED', 'ANY_BIT', 'ANY_STRING', 'ANY_CHAR', 'ANY_DATE', 'ANY_DURATION'
]);

/** Names Windows reserves for devices, with or without an extension (`CON`, `CON.TcPOU`). */
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Characters XML 1.0 does not allow anywhere in a document (`Char` production): C0 controls other
 * than tab, LF and CR, U+FFFE / U+FFFF, and a lone surrogate. Written into an object file, any of them
 * makes TwinCAT refuse the file.
 */
// eslint-disable-next-line no-control-regex -- matching the control characters XML forbids is the point
const XML_FORBIDDEN_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * Why `text` cannot be stored in an XML file, or null when it can.
 * @param {string} text
 * @returns {string|null}
 */
function xmlCharProblem(text) {
    const m = XML_FORBIDDEN_RE.exec(String(text == null ? '' : text));
    if (!m) return null;
    const code = m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `it contains the character U+${code}, which an XML file cannot hold`;
}

/**
 * Why `name` cannot be a physical folder (or file) name in a TwinCAT project, or null when it can.
 * TwinCAT projects live on Windows, so Windows' rules apply on every platform: no empty name, no
 * `.` / `..`, no trailing dot or space, none of `<>:"/\|?*` or control characters, no device name.
 * @param {string} name
 * @returns {string|null}
 */
function folderNameProblem(name) {
    const n = String(name == null ? '' : name);
    if (!n.trim()) return 'Folder name cannot be empty';
    if (n === '.' || n === '..') return `"${n}" is not a folder name`;
    if (/[<>:"/\\|?*]/.test(n) || Array.from(n).some(ch => ch.charCodeAt(0) < 32) || xmlCharProblem(n)) return 'Folder name contains invalid characters (< > : " / \\ | ? * or control characters)';
    if (/[. ]$/.test(n)) return 'Folder name cannot end with a dot or a space';
    if (WINDOWS_RESERVED_RE.test(n)) return `"${n}" is a name Windows reserves for a device`;
    return null;
}

/**
 * Why `name` cannot be an object or member name, or null when it can: an IEC identifier that is not a
 * keyword or an elementary type name, and for an object (which becomes a file name) not a Windows
 * device name.
 * @param {string} name
 * @param {boolean} [isFileName] True when the name becomes a file name.
 * @returns {string|null}
 */
function identifierProblem(name, isFileName) {
    if (!IDENTIFIER_RE.test(name || '')) return `"${name}" is not a valid identifier`;
    const upper = String(name).toUpperCase();
    if (RESERVED_NAMES.has(upper)) return `"${name}" is a reserved word or an elementary type name of the language (a keyword)`;
    if (isFileName && WINDOWS_RESERVED_RE.test(name)) return `"${name}" is a name Windows reserves for a device`;
    return null;
}

/**
 * Why `name` cannot be a virtual folder name (a `<Folder Name>` inside an object), or null when it
 * can: not empty, and no slash (the folder path separator is a backslash).
 * @param {string} name
 * @returns {string|null}
 */
function virtualFolderNameProblem(name) {
    if (!name || String(name).trim().length === 0) return 'Folder name cannot be empty';
    if (/[\\/]/.test(name)) return 'Folder name cannot contain slashes';
    const chars = xmlCharProblem(name);
    if (chars) return `Folder name cannot be stored: ${chars}`;
    return null;
}

/** Member kinds that share one name space in an object: no two may have the same name. */
const MEMBER_TYPES = new Set(['Method', 'Property', 'Action', 'Transition']);

/**
 * The member of an object that already has `name` (case-insensitive, as IEC names are), or null.
 * Methods, properties, actions and transitions share one name space: ST has no method overloads,
 * and a property cannot share its name with a method.
 * @param {string} xml The object's XML.
 * @param {string} name
 * @returns {{type: string, name: string}|null}
 */
function existingMember(xml, name) {
    const parsed = parseTwinCatXml(xml);
    if (!parsed) return null;
    const lower = String(name).toLowerCase();
    for (const c of parsed.components) {
        if (c.id === 'root' || !c.xmlContext) continue;
        const type = c.xmlContext.subType || c.type;
        const subName = c.xmlContext.subName;
        if (subName && MEMBER_TYPES.has(type) && subName.toLowerCase() === lower) return { type, name: subName };
    }
    return null;
}

/**
 * Throws an `exists` CoreError when the object already has a member named `name`.
 * @param {string} xml
 * @param {string} name
 * @param {string} file
 */
function refuseExistingMember(xml, name, file) {
    const taken = existingMember(xml, name);
    if (taken) {
        throw new CoreError('exists', `"${path.basename(file)}" already has a ${taken.type.toLowerCase()} named "${taken.name}".`, file);
    }
}

/**
 * Throws an `exists` CoreError when the object already has the virtual folder `parentPath` + `name`
 * (case-insensitive, as TwinCAT compares them).
 * @param {string} xml
 * @param {string} parentPath `A\B\`, or '' for the object's root.
 * @param {string} name
 * @param {string} file
 */
function refuseExistingFolder(xml, parentPath, name, file) {
    const wanted = `${parentPath || ''}${name}\\`.toLowerCase();
    if (getFoldersDetailedFromXml(xml).some(f => f.path.toLowerCase() === wanted)) {
        throw new CoreError('exists', `"${path.basename(file)}" already has a virtual folder "${name}"${parentPath ? ` in "${parentPath.replace(/\\+$/, '')}"` : ''}.`, file);
    }
}

/** A new `{uuid}` as TwinCAT writes them. */
const newUuid = () => `{${crypto.randomUUID()}}`;

/**
 * Returns `next`, or throws a `no-anchor` CoreError when an edit that must change the XML did not
 * (the xmlParser edits return their input when they find no place to edit): a silent no-op must not
 * be reported as success.
 * @param {string} next The edited XML.
 * @param {string} prev The XML before the edit.
 * @param {string} file
 * @param {string} what What could not be done, for the message.
 * @returns {string}
 */
function mustChange(next, prev, file, what) {
    if (next === prev) throw new CoreError('no-anchor', `Nothing was changed in "${path.basename(file)}": ${what}.`, file);
    return next;
}

/**
 * The text of a new object file: the extension's long-standing templates (LF line endings, no BOM).
 * `DUT` (a structure; the MCP server's create_object, R16 phase 3) has no PLC Objects command yet.
 * @param {ObjectKind} kind
 * @param {string} name A valid identifier.
 * @param {string} [uuid] The object's `{uuid}`; a fresh one by default.
 * @returns {string}
 */
function objectTemplate(kind, name, uuid = newUuid()) {
    const head = '<?xml version="1.0" encoding="utf-8"?>\n<TcPlcObject Version="1.1.0.1" ProductVersion="3.1.4024.12">\n';
    const pou = (decl) => `${head}  <POU Name="${name}" Id="${uuid}">
    <Declaration><![CDATA[${decl}]]></Declaration>
    <Implementation>
      <ST><![CDATA[]]></ST>
    </Implementation>
  </POU>
</TcPlcObject>\n`;
    switch (kind) {
        case 'FB': return pou(`FUNCTION_BLOCK ${name}\nVAR_INPUT\nEND_VAR\nVAR_OUTPUT\nEND_VAR\nVAR\nEND_VAR\n`);
        case 'PRG': return pou(`PROGRAM ${name}\nVAR\nEND_VAR\n`);
        case 'FUN': return pou(`FUNCTION ${name} : BOOL\nVAR_INPUT\nEND_VAR\nVAR\nEND_VAR\n`);
        case 'ITF': return `${head}  <Itf Name="${name}" Id="${uuid}">
    <Declaration><![CDATA[INTERFACE ${name}]]></Declaration>
  </Itf>
</TcPlcObject>\n`;
        case 'GVL': return `${head}  <GVL Name="${name}" Id="${uuid}">
    <Declaration><![CDATA[{attribute 'qualified_only'}
VAR_GLOBAL
END_VAR
]]></Declaration>
  </GVL>
</TcPlcObject>\n`;
        case 'DUT': return `${head}  <DUT Name="${name}" Id="${uuid}">
    <Declaration><![CDATA[TYPE ${name} :
STRUCT
END_STRUCT
END_TYPE
]]></Declaration>
  </DUT>
</TcPlcObject>\n`;
        default: throw new CoreError('bad-kind', `Unknown object kind "${kind}".`);
    }
}

/**
 * Stages the `.plcproj` registration of `targets` (all under one project: the one owning `fromDir`).
 * @param {CoreIo} io
 * @param {ReturnType<typeof createStructureEdit>} edit
 * @param {string} fromDir Directory to look for the owning `.plcproj` from.
 * @param {Array<{file: string, isFolder: boolean}>} targets
 * @param {string[]} warnings Receives the no-project warning.
 * @returns {Promise<string|null>} The `.plcproj`, or null when there is none.
 */
async function stageRegister(io, edit, fromDir, targets, warnings) {
    const plcproj = await findOwningPlcProj(fromDir, io);
    if (!plcproj) {
        warnings.push(`No .plcproj was found above "${targets[0].file}", so it is not registered in a PLC project.`);
        return null;
    }
    await edit.stageText(plcproj, (text) => targets.reduce(
        (t, target) => registerPlcProjEntry(t, plcProjRelative(plcproj, target.file), target.isFolder).text, text));
    return plcproj;
}

/**
 * Stages the `.plcproj` unregistration of a file or folder.
 * @param {CoreIo} io
 * @param {ReturnType<typeof createStructureEdit>} edit
 * @param {string} fromDir Directory to look for the owning `.plcproj` from.
 * @param {string} target
 * @param {boolean} isFolder
 * @returns {Promise<string|null>}
 */
async function stageUnregister(io, edit, fromDir, target, isFolder) {
    const plcproj = await findOwningPlcProj(fromDir, io);
    if (!plcproj) return null;
    await edit.stageText(plcproj, (text) => unregisterPlcProjEntries(text, plcProjRelative(plcproj, target), isFolder).text);
    return plcproj;
}

/**
 * Applies `edit` and returns the result, or throws a CoreError naming what failed and whether the
 * project was restored.
 * @param {ReturnType<typeof createStructureEdit>} edit
 * @param {string|null} plcproj
 * @param {string[]} warnings
 * @returns {Promise<StructureResult>}
 */
async function commit(edit, plcproj, warnings) {
    const result = await edit.apply();
    throwIfFailed(result);
    const changed = [];
    for (const step of edit.steps) {
        changed.push(step.file);
        if (step.kind === 'move') changed.push(step.to);
    }
    return { changed, plcproj, warnings };
}

/**
 * Creates an object file in `dir` and registers it in the owning `.plcproj`.
 * @param {CoreIo} io
 * @param {{ dir: string, kind: ObjectKind, name: string, uuid?: string }} args
 * @returns {Promise<StructureResult & { file: string }>}
 * @throws {CoreError} `bad-name`, `exists`, or the failed step's code (nothing changed).
 */
async function createObject(io, { dir, kind, name, uuid }) {
    const nameProblem = identifierProblem(name, true);
    if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
    if (!OBJECT_EXT[kind]) throw new CoreError('bad-kind', `Unknown object kind "${kind}".`);
    const fileName = name + OBJECT_EXT[kind];
    const file = path.join(dir, fileName);
    if (await io.exists(file)) throw new CoreError('exists', `File "${fileName}" already exists.`, file);
    const edit = createStructureEdit(io);
    const warnings = [];
    edit.stageCreateFile(file, objectTemplate(kind, name, uuid));
    const plcproj = await stageRegister(io, edit, dir, [{ file, isFolder: false }], warnings);
    return Object.assign(await commit(edit, plcproj, warnings), { file });
}

/**
 * Writes a new object file with the given content and registers it (a paste: the content is a copy
 * of another object with new Ids). The file's name (without extension) follows the create rules.
 * @param {CoreIo} io
 * @param {{ file: string, text: string }} args
 * @returns {Promise<StructureResult>}
 */
async function addObjectFile(io, { file, text }) {
    const nameProblem = identifierProblem(path.basename(file, path.extname(file)), true);
    if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
    if (await io.exists(file)) throw new CoreError('exists', `File "${path.basename(file)}" already exists.`, file);
    const edit = createStructureEdit(io);
    const warnings = [];
    edit.stageCreateFile(file, text);
    const plcproj = await stageRegister(io, edit, path.dirname(file), [{ file, isFolder: false }], warnings);
    return commit(edit, plcproj, warnings);
}

/**
 * Creates a physical folder and registers it.
 * @param {CoreIo} io
 * @param {{ parentDir: string, name: string }} args
 * @returns {Promise<StructureResult & { dir: string }>}
 */
async function createFolder(io, { parentDir, name }) {
    const problem = folderNameProblem(name);
    if (problem) throw new CoreError('bad-name', `${problem}.`);
    const dir = path.join(parentDir, name);
    const edit = createStructureEdit(io);
    const warnings = [];
    await edit.stageMkdir(dir);
    const plcproj = await stageRegister(io, edit, parentDir, [{ file: dir, isFolder: true }], warnings);
    return Object.assign(await commit(edit, plcproj, warnings), { dir });
}

/**
 * Deletes an object file or a physical folder (with everything in it) and its `.plcproj` entries. The
 * `.plcproj` is written first and the delete is the last step, so a failed delete restores the
 * `.plcproj`. What "delete" means is the io's `remove` (OS trash in the extension).
 * @param {CoreIo} io
 * @param {{ target: string, isFolder: boolean }} args
 * @returns {Promise<StructureResult>}
 */
async function deletePath(io, { target, isFolder }) {
    const edit = createStructureEdit(io);
    // From the parent, also for a folder: a folder holding its own .plcproj is still an entry of the
    // project around it, and that project's entry is the one to remove (the nested one goes with it).
    const plcproj = await stageUnregister(io, edit, path.dirname(target), target, isFolder);
    edit.stageRemove(target, true);
    return commit(edit, plcproj, []);
}

/**
 * Lists the TwinCAT object files and folders of a directory tree, as they will be registered in the
 * project around it: the directory itself, then each entry (sub-directories recursively). A directory
 * that holds its own `.plcproj` is listed but not descended into: its contents belong to that nested
 * project, whose project-relative paths a move does not change.
 * @param {CoreIo} io
 * @param {string} dir
 * @returns {Promise<Array<{rel: string[], isFolder: boolean}>>} Paths relative to `dir` as segments.
 */
async function listTree(io, dir) {
    /** @type {Array<{rel: string[], isFolder: boolean}>} */
    const out = [{ rel: [], isFolder: true }];
    const walk = async (abs, rel) => {
        const entries = await io.readDir(abs);
        if (entries.some(e => !e.isDirectory && e.name.toLowerCase().endsWith('.plcproj'))) return;
        for (const entry of entries) {
            const childRel = rel.concat(entry.name);
            if (entry.isDirectory) {
                out.push({ rel: childRel, isFolder: true });
                await walk(path.join(abs, entry.name), childRel);
            } else if (TWINCAT_WATCH_EXTS.has(path.extname(entry.name).toLowerCase())) {
                out.push({ rel: childRel, isFolder: false });
            }
        }
    };
    await walk(dir, []);
    return out;
}

/**
 * Moves an object file or a physical folder into `targetDir` and re-registers it: the old entries are
 * removed (from the project that owned it) and the new ones added (to the project that owns the
 * destination), a directory with every object file and folder inside it.
 * @param {CoreIo} io
 * @param {{ source: string, targetDir: string, isDirectory: boolean }} args
 * @returns {Promise<StructureResult & { to: string }>}
 * @throws {CoreError} `exists` when the destination is taken (nothing changed).
 */
async function movePath(io, { source, targetDir, isDirectory }) {
    const to = path.join(targetDir, path.basename(source));
    if (await io.exists(to)) {
        throw new CoreError('exists', `Cannot move "${path.basename(source)}": "${to}" already exists.`, to);
    }
    const tree = isDirectory ? await listTree(io, source) : [{ rel: [], isFolder: false }];
    const edit = createStructureEdit(io);
    const warnings = [];
    edit.stageMove(source, to);
    await stageUnregister(io, edit, path.dirname(source), source, isDirectory);
    const plcproj = await stageRegister(io, edit, targetDir,
        tree.map(t => ({ file: path.join(to, ...t.rel), isFolder: t.isFolder })), warnings);
    return Object.assign(await commit(edit, plcproj, warnings), { to });
}

/**
 * Edits one object file's XML as one staged edit (read, modify, verify unchanged, write).
 * @param {CoreIo} io
 * @param {string} file
 * @param {(xml: string) => string} modify
 * @returns {Promise<StructureResult>}
 */
async function editObjectXml(io, file, modify) {
    const edit = createStructureEdit(io);
    await edit.stageText(file, modify);
    return commit(edit, null, []);
}

/**
 * Why a property cannot be created in this object, or null when it can (a FUNCTION has none).
 * @param {string} xml The object's XML.
 * @returns {string|null}
 */
function propertyRefusal(xml) {
    const parsed = parseTwinCatXml(xml);
    const root = parsed && parsed.components.find(c => c.id === 'root');
    if (root && /\bFUNCTION\b(?!\s*BLOCK)/i.test(root.declaration || '')) {
        return `Properties cannot be created under Functions (FUN) like "${root.name}".`;
    }
    return null;
}

/**
 * The XML of an object with a new method, property or action inserted, optionally in a new virtual
 * folder created in the same edit. Pure: {@link createMember} applies it as one staged edit, and the
 * MCP server's create_member composes it with the member's first code in one edit (R16, phase 3).
 * @param {string} xml The object's XML.
 * @param {string} file The object file (for messages and the interface check).
 * @param {{ type: 'Method'|'Property'|'Action', name: string, folderPath?: string,
 *           newFolder?: { parentPath: string, name: string }, accessors?: Array<'Get'|'Set'> }} args
 *   `folderPath` is the existing virtual folder (`A\B\`); with `newFolder`, the member goes into
 *   that new folder instead. `accessors` (a property only): the ones to keep, default both — a
 *   get-only or set-only property is common in object-oriented code.
 * @returns {string}
 * @throws {CoreError} `bad-name`; `exists` when the object already has a member of that name (or the
 *   new folder); `no-anchor` when there is no place to insert it.
 */
function insertMemberXml(xml, file, { type, name, folderPath = '', newFolder, accessors }) {
    const nameProblem = identifierProblem(name, false);
    if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
    if (newFolder) {
        const folderProblem = virtualFolderNameProblem(newFolder.name);
        if (folderProblem) throw new CoreError('bad-name', `${folderProblem}.`);
    }
    const keep = accessors && type === 'Property' ? accessors : ['Get', 'Set'];
    if (type === 'Property' && (keep.length === 0 || keep.some(a => a !== 'Get' && a !== 'Set'))) {
        throw new CoreError('bad-argument', 'A property keeps its Get accessor, its Set accessor, or both.');
    }
    const isItf = path.extname(file).toLowerCase() === '.tcio';
    const owner = parseTwinCatXml(xml);
    if (owner && owner.rootName && owner.rootName.toLowerCase() === String(name).toLowerCase()) {
        throw new CoreError('bad-name', `A member cannot have the name of its own object ("${owner.rootName}").`, file);
    }
    refuseExistingMember(xml, name, file);
    let out = xml;
    let target = folderPath;
    if (newFolder) {
        refuseExistingFolder(xml, newFolder.parentPath, newFolder.name, file);
        out = mustChange(insertFolderIntoXml(out, newFolder.parentPath, newFolder.name, newUuid()), out, file,
            `no place for the virtual folder "${newFolder.name}" was found`);
        target = newFolder.parentPath ? `${newFolder.parentPath}${newFolder.name}\\` : `${newFolder.name}\\`;
    }
    out = mustChange(insertComponentIntoXml(out, { fsPath: file }, isItf, name, type, target), out, file,
        `no place for the ${type.toLowerCase()} "${name}" was found`);
    if (type === 'Property') {
        const parsed = parseTwinCatXml(out);
        for (const accessor of ['Get', 'Set']) {
            if (keep.includes(accessor) || !parsed) continue;
            out = mustChange(deleteComponentFromXml(out, parsed.rootName, 'Property', name, accessor), out, file,
                `the ${accessor} accessor of "${name}" could not be left out`);
        }
    }
    return out;
}

/**
 * Creates a method, property (with Get and Set, or the accessors asked for) or action in an object,
 * optionally in a new virtual folder created in the same edit.
 * @param {CoreIo} io
 * @param {{ file: string, type: 'Method'|'Property'|'Action', name: string, folderPath?: string,
 *           newFolder?: { parentPath: string, name: string }, accessors?: Array<'Get'|'Set'> }} args
 *   As {@link insertMemberXml}.
 * @returns {Promise<StructureResult>}
 * @throws {CoreError} `bad-name`; `exists` when the object already has a member of that name (or the
 *   new folder), nothing changed.
 */
async function createMember(io, args) {
    const nameProblem = identifierProblem(args.name, false);
    if (nameProblem) throw new CoreError('bad-name', `${nameProblem}.`);
    if (args.newFolder) {
        const folderProblem = virtualFolderNameProblem(args.newFolder.name);
        if (folderProblem) throw new CoreError('bad-name', `${folderProblem}.`);
    }
    return editObjectXml(io, args.file, (xml) => insertMemberXml(xml, args.file, args));
}

/**
 * Re-adds a property's missing Get or Set accessor.
 * @param {CoreIo} io
 * @param {{ file: string, componentId: string, accessorType: 'Get'|'Set' }} args
 * @returns {Promise<StructureResult>}
 */
async function addAccessor(io, { file, componentId, accessorType }) {
    const isItf = path.extname(file).toLowerCase() === '.tcio';
    return editObjectXml(io, file, (xml) => {
        const parsed = parseTwinCatXml(xml);
        const prop = parsed && parsed.components.find(c => c.id === componentId);
        if (!prop || prop.type !== 'Property' || !prop.xmlContext.subName) {
            throw new CoreError('not-found', `The property was not found in "${path.basename(file)}".`, file);
        }
        return mustChange(insertPropertyAccessorIntoXml(xml, prop.xmlContext.subName, accessorType, isItf), xml, file,
            `the ${accessorType} accessor of "${prop.xmlContext.subName}" could not be added (it may exist already)`);
    });
}

/**
 * Deletes a member (method, property, accessor, action, transition) by its component id.
 * @param {CoreIo} io
 * @param {{ file: string, componentId: string }} args
 * @returns {Promise<StructureResult>}
 */
async function deleteMember(io, { file, componentId }) {
    return editObjectXml(io, file, (xml) => {
        const parsed = parseTwinCatXml(xml);
        const comp = parsed && parsed.components.find(c => c.id === componentId);
        if (!comp) throw new CoreError('not-found', `The member was not found in "${path.basename(file)}".`, file);
        const componentType = comp.xmlContext.subType || comp.type;
        const componentName = comp.xmlContext.subName || comp.name;
        if (!componentType || !componentName) throw new CoreError('not-found', `The member was not found in "${path.basename(file)}".`, file);
        return mustChange(deleteComponentFromXml(xml, parsed.rootName, componentType, componentName, comp.xmlContext.accessorType), xml, file,
            `"${componentName}" could not be removed`);
    });
}

/**
 * Creates a virtual folder in an object.
 * @param {CoreIo} io
 * @param {{ file: string, parentPath?: string, name: string }} args
 * @returns {Promise<StructureResult>}
 * @throws {CoreError} `bad-name`; `exists` when that folder is already there.
 */
async function createVirtualFolder(io, { file, parentPath = '', name }) {
    const problem = virtualFolderNameProblem(name);
    if (problem) throw new CoreError('bad-name', `${problem}.`);
    return editObjectXml(io, file, (xml) => {
        refuseExistingFolder(xml, parentPath, name, file);
        return mustChange(insertFolderIntoXml(xml, parentPath, name, newUuid()), xml, file,
            `no place for the virtual folder "${name}" was found`);
    });
}

/**
 * Deletes a virtual folder, every member in it (and in its sub-folders) and its folder tag.
 * @param {CoreIo} io
 * @param {{ file: string, folderPath: string }} args The folder's full path (`A\B\`).
 * @returns {Promise<StructureResult>}
 */
async function deleteVirtualFolder(io, { file, folderPath }) {
    return editObjectXml(io, file, (xml) => {
        const parsed = parseTwinCatXml(xml);
        if (!parsed) return xml;
        let out = xml;
        parsed.components.forEach(c => {
            if (c.id === 'root') return;
            if (c.folderPath && c.folderPath.startsWith(folderPath)) {
                const componentType = c.xmlContext.subType;
                const componentName = c.xmlContext.subName;
                if (componentType && componentName) {
                    out = deleteComponentFromXml(out, parsed.rootName, componentType, componentName);
                }
            }
        });
        return mustChange(deleteFolderTagFromXml(out, folderPath), xml, file, `the virtual folder "${folderPath}" was not found`);
    });
}

/**
 * Moves a member into a virtual folder of its own object (`''` = the object's root). A member that is
 * already there is a no-op.
 * @param {CoreIo} io
 * @param {{ file: string, componentType: string, componentName: string, folderPath: string }} args
 * @returns {Promise<StructureResult>}
 */
async function setMemberFolder(io, { file, componentType, componentName, folderPath }) {
    return editObjectXml(io, file, (xml) => setComponentFolderPathInXml(xml, componentType, componentName, folderPath));
}

module.exports = {
    RESERVED_NAMES,
    xmlCharProblem,
    folderNameProblem,
    identifierProblem,
    virtualFolderNameProblem,
    existingMember,
    mustChange,
    objectTemplate,
    OBJECT_EXT,
    createObject,
    addObjectFile,
    createFolder,
    deletePath,
    movePath,
    editObjectXml,
    propertyRefusal,
    insertMemberXml,
    createMember,
    addAccessor,
    deleteMember,
    createVirtualFolder,
    deleteVirtualFolder,
    setMemberFolder
};
