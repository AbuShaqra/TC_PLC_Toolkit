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
    setComponentFolderPathInXml
} = require('../xmlParser');

/** @typedef {import('./structureEdit').CoreIo} CoreIo */
/** @typedef {'FB'|'PRG'|'FUN'|'ITF'|'GVL'} ObjectKind */
/** @typedef {{ changed: string[], plcproj: string|null, warnings: string[] }} StructureResult */

/** File extension per object kind. */
const OBJECT_EXT = { FB: '.TcPOU', PRG: '.TcPOU', FUN: '.TcPOU', ITF: '.TcIO', GVL: '.TcGVL' };

/** A valid IEC identifier (object and member names). */
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** A new `{uuid}` as TwinCAT writes them. */
const newUuid = () => `{${crypto.randomUUID()}}`;

/**
 * The text of a new object file: the extension's long-standing templates (LF line endings, no BOM).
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
    if (!IDENTIFIER_RE.test(name || '')) throw new CoreError('bad-name', `"${name}" is not a valid identifier.`);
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
 * of another object with new Ids).
 * @param {CoreIo} io
 * @param {{ file: string, text: string }} args
 * @returns {Promise<StructureResult>}
 */
async function addObjectFile(io, { file, text }) {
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
    if (!name || !name.trim() || /[\\/:*?"<>|]/.test(name)) throw new CoreError('bad-name', `"${name}" is not a valid folder name.`);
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
    const plcproj = await stageUnregister(io, edit, isFolder ? target : path.dirname(target), target, isFolder);
    edit.stageRemove(target, true);
    return commit(edit, plcproj, []);
}

/**
 * Lists the TwinCAT object files and folders of a directory tree, as they will be registered: the
 * directory itself, then each entry (sub-directories recursively).
 * @param {CoreIo} io
 * @param {string} dir
 * @returns {Promise<Array<{rel: string[], isFolder: boolean}>>} Paths relative to `dir` as segments.
 */
async function listTree(io, dir) {
    /** @type {Array<{rel: string[], isFolder: boolean}>} */
    const out = [{ rel: [], isFolder: true }];
    const walk = async (abs, rel) => {
        for (const entry of await io.readDir(abs)) {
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
 * Creates a method, property (with Get and Set) or action in an object, optionally in a new virtual
 * folder created in the same edit.
 * @param {CoreIo} io
 * @param {{ file: string, type: 'Method'|'Property'|'Action', name: string, folderPath?: string,
 *           newFolder?: { parentPath: string, name: string } }} args `folderPath` is the existing
 *   virtual folder (`A\B\`); with `newFolder`, the member goes into that new folder instead.
 * @returns {Promise<StructureResult>}
 */
async function createMember(io, { file, type, name, folderPath = '', newFolder }) {
    if (!IDENTIFIER_RE.test(name || '')) throw new CoreError('bad-name', `"${name}" is not a valid identifier.`);
    const isItf = path.extname(file).toLowerCase() === '.tcio';
    return editObjectXml(io, file, (xml) => {
        let out = xml;
        let target = folderPath;
        if (newFolder) {
            out = insertFolderIntoXml(out, newFolder.parentPath, newFolder.name, newUuid());
            target = newFolder.parentPath ? `${newFolder.parentPath}${newFolder.name}\\` : `${newFolder.name}\\`;
        }
        return insertComponentIntoXml(out, { fsPath: file }, isItf, name, type, target);
    });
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
        if (!parsed) return xml;
        const prop = parsed.components.find(c => c.id === componentId);
        if (!prop || prop.type !== 'Property' || !prop.xmlContext.subName) return xml;
        return insertPropertyAccessorIntoXml(xml, prop.xmlContext.subName, accessorType, isItf);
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
        if (!parsed) return xml;
        const comp = parsed.components.find(c => c.id === componentId);
        if (!comp) return xml;
        const componentType = comp.xmlContext.subType || comp.type;
        const componentName = comp.xmlContext.subName || comp.name;
        if (!componentType || !componentName) return xml;
        return deleteComponentFromXml(xml, parsed.rootName, componentType, componentName, comp.xmlContext.accessorType);
    });
}

/**
 * Creates a virtual folder in an object.
 * @param {CoreIo} io
 * @param {{ file: string, parentPath?: string, name: string }} args
 * @returns {Promise<StructureResult>}
 */
async function createVirtualFolder(io, { file, parentPath = '', name }) {
    if (!name || !name.trim() || /[\\/]/.test(name)) throw new CoreError('bad-name', `"${name}" is not a valid folder name.`);
    return editObjectXml(io, file, (xml) => insertFolderIntoXml(xml, parentPath, name, newUuid()));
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
        return deleteFolderTagFromXml(out, folderPath);
    });
}

/**
 * Moves a member into a virtual folder of its own object (`''` = the object's root).
 * @param {CoreIo} io
 * @param {{ file: string, componentType: string, componentName: string, folderPath: string }} args
 * @returns {Promise<StructureResult>}
 */
async function setMemberFolder(io, { file, componentType, componentName, folderPath }) {
    return editObjectXml(io, file, (xml) => setComponentFolderPathInXml(xml, componentType, componentName, folderPath));
}

module.exports = {
    OBJECT_EXT,
    IDENTIFIER_RE,
    objectTemplate,
    createObject,
    addObjectFile,
    createFolder,
    deletePath,
    movePath,
    editObjectXml,
    propertyRefusal,
    createMember,
    addAccessor,
    deleteMember,
    createVirtualFolder,
    deleteVirtualFolder,
    setMemberFolder
};
