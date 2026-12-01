/**
 * @file plcProjHelper.js
 * @description The extension's side of the VS Code-free core (src/core/): the `CoreIo` over
 * `vscode.workspace` that the PLC Objects commands, drag & drop and paste hand to src/core/objects.js,
 * plus the `.plcproj` lookup the rename commands use. The `.plcproj` text edits themselves live in
 * src/plcProjText.js; the staging and rollback in src/core/structureEdit.js.
 *
 * Writes go through text documents (a WorkspaceEdit, then save), so an open editor's document stays
 * in step and its unsaved content is never bypassed; deletes go to the OS trash.
 */

const vscode = require('vscode');
const path = require('path');
const { findOwningPlcProj } = require('./core/project');

/**
 * Updates a text document with new content using WorkspaceEdit.
 * @param {vscode.TextDocument} document The VS Code text document.
 * @param {string} newText The updated text content.
 * @returns {Thenable<boolean>} A promise that resolves to true if the edit was applied.
 */
function updateDocument(document, newText) {
    if (newText === document.getText()) return Promise.resolve(true);
    const edit = new vscode.WorkspaceEdit();
    const lastLine = document.lineAt(document.lineCount - 1);
    const range = new vscode.Range(new vscode.Position(0, 0), lastLine.range.end);
    edit.replace(document.uri, range, newText);
    return vscode.workspace.applyEdit(edit);
}

/**
 * Reads a file's text through the text-document layer (BOM-stripped, as VS Code supplies it).
 * @param {vscode.Uri} fileUri
 * @returns {Promise<string>}
 */
async function readDocumentText(fileUri) {
    const document = await vscode.workspace.openTextDocument(fileUri);
    return document.getText();
}

/**
 * Replaces a file's whole text through a WorkspaceEdit and saves it. Unchanged text is a no-op. A
 * failed save throws its own error after putting the document's text back (the document stays
 * marked dirty: see below).
 * A rejected edit THROWS: applyEdit resolving false means the write silently did not happen, and a
 * caller that believes a file changed when it did not is exactly the failure this must not hide.
 * @param {vscode.Uri} fileUri
 * @param {string} newText The full replacement text.
 * @returns {Promise<void>}
 */
async function writeDocumentText(fileUri, newText) {
    const document = await vscode.workspace.openTextDocument(fileUri);
    const before = document.getText();
    if (newText === before) return;
    const applied = await updateDocument(document, newText);
    if (!applied) throw new Error(`the edit to "${path.basename(fileUri.fsPath)}" was not applied`);
    let saveError = null;
    try {
        if ((await document.save()) === false) saveError = new Error(`"${path.basename(fileUri.fsPath)}" could not be saved`);
    } catch (err) {
        saveError = err instanceof Error ? err : new Error(String(err));
    }
    if (saveError) {
        // Put the document's text back, so a failed save leaves no unsaved half of the edit behind.
        // The save error is the one reported; a failed restore is added to it, never put in its place.
        // VS Code still marks the document dirty after the restore (its text equals the file on disk,
        // so saving it later writes nothing new). Reverting it would need the document to be the active
        // editor (workbench.action.files.revert), which a .plcproj usually is not, so it is left so.
        try {
            if (!(await updateDocument(document, before))) throw new Error('the edit was not applied');
        } catch (restoreErr) {
            saveError.message += ` (and the unsaved change to "${path.basename(fileUri.fsPath)}" could not be undone: ${restoreErr.message})`;
        }
        throw saveError;
    }
}

/**
 * The `CoreIo` (src/core/structureEdit.js) over `vscode.workspace`.
 * @returns {import('./core/structureEdit').CoreIo}
 */
function createVscodeIo() {
    const U = (p) => vscode.Uri.file(p);
    return {
        readText: (file) => readDocumentText(U(file)),
        writeText: (file, text) => writeDocumentText(U(file), text),
        createFile: async (file, text) => { await vscode.workspace.fs.writeFile(U(file), Buffer.from(text, 'utf8')); },
        exists: async (file) => {
            try { await vscode.workspace.fs.stat(U(file)); return true; } catch (_) { return false; }
        },
        readDir: async (dir) => (await vscode.workspace.fs.readDirectory(U(dir)))
            .map(([name, type]) => ({ name, isDirectory: type === vscode.FileType.Directory })),
        mkdir: async (dir) => { await vscode.workspace.fs.createDirectory(U(dir)); },
        rename: async (from, to) => {
            // Through a WorkspaceEdit (not fs.rename) so open editors follow the file.
            const edit = new vscode.WorkspaceEdit();
            edit.renameFile(U(from), U(to));
            if (!(await vscode.workspace.applyEdit(edit))) throw new Error('the filesystem rename was not applied');
        },
        remove: async (target, opts) => { await vscode.workspace.fs.delete(U(target), { recursive: !!opts.recursive, useTrash: true }); },
        discard: async (target, opts) => { await vscode.workspace.fs.delete(U(target), { recursive: !!opts.recursive, useTrash: false }); }
    };
}

/**
 * Shows a core result's warnings (for example, an object created outside any PLC project).
 * @param {{ warnings?: string[] }} result
 */
function showStructureWarnings(result) {
    for (const w of (result && result.warnings) || []) vscode.window.showWarningMessage(w);
}

/**
 * Traverses parent directories to locate the closest .plcproj file.
 * @param {string} startPath Starting directory path.
 * @returns {Promise<vscode.Uri|null>} URI of the found .plcproj file, or null.
 */
async function findPlcProjFile(startPath) {
    const found = await findOwningPlcProj(startPath, createVscodeIo());
    return found ? vscode.Uri.file(found) : null;
}

module.exports = {
    createVscodeIo,
    findPlcProjFile,
    readDocumentText,
    showStructureWarnings,
    updateDocument,
    writeDocumentText
};
