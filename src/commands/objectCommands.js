/**
 * @file objectCommands.js
 * @description Registers the "PLC Objects" explorer create/delete commands: methods, properties and
 * actions on a POU; re-adding a property's missing Get/Set accessor; new FB/PRG/FUN/ITF/GVL files;
 * physical folders; and virtual (in-XML) folders and components. These are thin adapters: the UI
 * (prompts, pickers, confirmations, messages) lives here, the edit itself in the VS Code-free core
 * (src/core/objects.js), which stages the object file and `.plcproj` changes and applies them
 * together, through the extension's CoreIo (src/plcProjHelper.js: text documents, OS trash).
 */

const vscode = require('vscode');
const path = require('path');
const { createVscodeIo, readDocumentText, writeDocumentText, showStructureWarnings } = require('../plcProjHelper');
const { getFoldersDetailedFromXml } = require('../xmlParser');
const core = require('../core/objects');

/** The CoreIo every command here hands to the core. */
const io = createVscodeIo();

/**
 * Registers the PLC Objects explorer create/delete commands.
 * @param {vscode.ExtensionContext} context The extension context.
 * @param {object} deps Injected collaborators owned by extension.js.
 * @param {any} deps.treeProvider The Objects tree data provider (refreshed after edits).
 */
function registerObjectCommands(context, { treeProvider }) {
    // Create Method Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createMethod', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleComponentCreation(node, 'Method');
        })
    );

    // Create Property Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createProperty', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleComponentCreation(node, 'Property');
        })
    );

    // Create Action Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createAction', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleComponentCreation(node, 'Action');
        })
    );

    // Create File FB Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createFileFB', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleFileCreation(node, 'FB');
        })
    );

    // Create File Program Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createFileProgram', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleFileCreation(node, 'PRG');
        })
    );

    // Create File Function Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createFileFunction', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleFileCreation(node, 'FUN');
        })
    );

    // Create File Interface Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createFileInterface', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleFileCreation(node, 'ITF');
        })
    );

    // Create File GVL Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createFileGVL', async (node) => {
            if (!node || !node.resourceUri) return;
            await handleFileCreation(node, 'GVL');
        })
    );

    // Create Physical Folder Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createPhysicalFolder', async (node) => {
            if (!node || !node.resourceUri) return;
            // Every name prompt here sets title + ignoreFocusOut: the quick-input drops down at the
            // top of the window and is easy to miss, and its default focus-out dismissal meant a
            // user who clicked elsewhere (wondering why "nothing happened") silently killed the
            // prompt (user report). The title bar makes the widget taller and self-explaining; the
            // prompt now stays until answered or Esc.
            const folderName = await vscode.window.showInputBox({
                title: 'TC Toolkit — Create Folder',
                ignoreFocusOut: true,
                prompt: 'Enter Folder Name',
                placeHolder: 'e.g. MyFolder',
                validateInput: val => {
                    if (!val || val.trim().length === 0) return 'Folder name cannot be empty';
                    if (val.includes('/') || val.includes('\\') || val.includes(':') || val.includes('*') || val.includes('?') || val.includes('"') || val.includes('<') || val.includes('>') || val.includes('|')) {
                        return 'Folder name contains invalid characters';
                    }
                    return null;
                }
            });
            if (!folderName) return;

            try {
                showStructureWarnings(await core.createFolder(io, { parentDir: node.resourceUri.fsPath, name: folderName }));
                treeProvider.refresh();
            } catch (err) {
                vscode.window.showErrorMessage(`Failed to create folder: ${err.message}`);
            }
        })
    );

    // Delete Physical Item Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.deletePhysicalItem', async (node) => {
            if (!node || !node.resourceUri) return;

            const isDir = node.contextValue === 'directory';
            const label = path.basename(node.resourceUri.fsPath);
            const itemType = isDir ? 'folder' : 'file';

            const answer = await vscode.window.showWarningMessage(
                `Are you sure you want to delete the ${itemType} "${label}"?`,
                { modal: true },
                'Yes'
            );
            if (answer !== 'Yes') return;

            try {
                await core.deletePath(io, { target: node.resourceUri.fsPath, isFolder: isDir });
                treeProvider.refresh();
            } catch (err) {
                vscode.window.showErrorMessage(`Failed to delete ${itemType}: ${err.message}`);
            }
        })
    );

    // Create Virtual Folder Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.createVirtualFolder', async (node) => {
            if (!node || !node.resourceUri) return;

            const folderName = await vscode.window.showInputBox({
                title: 'TC Toolkit — Create Virtual Folder',
                ignoreFocusOut: true,
                prompt: 'Enter Folder Name',
                placeHolder: 'e.g. Internal',
                validateInput: val => {
                    if (!val || val.trim().length === 0) return 'Folder name cannot be empty';
                    if (val.includes('\\') || val.includes('/')) return 'Folder name cannot contain slashes';
                    return null;
                }
            });
            if (!folderName) return;

            const parentFolderPath = (node && node.contextValue && node.contextValue.startsWith('pouVirtualFolder')) ? node.folderPath : '';
            try {
                await core.createVirtualFolder(io, { file: node.resourceUri.fsPath, parentPath: parentFolderPath, name: folderName });
            } catch (err) {
                vscode.window.showErrorMessage(`Failed to create virtual folder: ${err.message}`);
                return;
            }
            treeProvider.refresh();
        })
    );

    // Delete Component Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.deleteComponent', async (node) => {
            if (!node || !node.resourceUri || !node.componentId) return;

            const answer = await vscode.window.showWarningMessage(
                `Are you sure you want to delete "${node.label}"?`,
                { modal: true },
                'Yes'
            );
            if (answer !== 'Yes') return;

            try {
                await core.deleteMember(io, { file: node.resourceUri.fsPath, componentId: node.componentId });
            } catch (err) {
                vscode.window.showErrorMessage(`Failed to delete "${node.label}": ${err.message}`);
                return;
            }
            treeProvider.refresh();
        })
    );

    // Add Get / Add Set Accessor Commands (issue #25): re-add an accessor deleted from a property,
    // here or in XAE. The menu shows each only while that accessor is missing (the property row's
    // contextValue says which — see objectKinds.propertyContextValue).
    for (const accessorType of /** @type {const} */ (['Get', 'Set'])) {
        context.subscriptions.push(
            vscode.commands.registerCommand(`twincat.add${accessorType}Accessor`, async (node) => {
                if (!node || !node.resourceUri || !node.componentId) return;
                await handleAccessorCreation(node, accessorType);
            })
        );
    }

    // Delete Virtual Folder Command
    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.deleteVirtualFolder', async (node) => {
            if (!node || !node.resourceUri || !node.folderPath) return;

            const answer = await vscode.window.showWarningMessage(
                `Are you sure you want to delete virtual folder "${node.label}" and all its nested sub-components?`,
                { modal: true },
                'Yes'
            );
            if (answer !== 'Yes') return;

            try {
                await core.deleteVirtualFolder(io, { file: node.resourceUri.fsPath, folderPath: node.folderPath });
            } catch (err) {
                vscode.window.showErrorMessage(`Failed to delete virtual folder "${node.label}": ${err.message}`);
                return;
            }
            treeProvider.refresh();
        })
    );

    /**
     * Adds a missing Get or Set accessor to the property a tree node stands for. Accessors live
     * inside the property's XML, so the .plcproj has nothing to sync.
     * @param {vscode.TreeItem & {componentId?: string}} node The property tree item.
     * @param {'Get'|'Set'} accessorType The accessor to add.
     */
    async function handleAccessorCreation(node, accessorType) {
        try {
            await core.addAccessor(io, { file: node.resourceUri.fsPath, componentId: node.componentId, accessorType });
        } catch (err) {
            vscode.window.showErrorMessage(`Failed to add ${accessorType} accessor: ${err.message}`);
            return;
        }
        treeProvider.refresh();
    }

    /**
     * Coordinates the QuickPick selection dialogue and inputs when creating a sub-component.
     * @param {vscode.TreeItem & {folderPath?: string}} node The context tree item.
     * @param {string} componentType 'Method', 'Property', or 'Action'.
     */
    async function handleComponentCreation(node, componentType) {
        const fileUri = node.resourceUri;

        let xmlText;
        try {
            xmlText = await readDocumentText(fileUri);
        } catch (err) {
            vscode.window.showErrorMessage(`Failed to open document: ${err.message}`);
            return;
        }

        if (componentType === 'Property') {
            const refusal = core.propertyRefusal(xmlText);
            if (refusal) {
                vscode.window.showWarningMessage(refusal);
                return;
            }
        }

        const name = await vscode.window.showInputBox({
            title: `TC Toolkit — Create ${componentType}`,
            ignoreFocusOut: true,
            prompt: `Enter ${componentType} Name`,
            placeHolder: componentType === 'Property' ? 'e.g. MyProperty' : (componentType === 'Method' ? 'e.g. M_DoSomething' : 'e.g. A_DoSomething'),
            validateInput: val => {
                if (!val || val.trim().length === 0) return `${componentType} name cannot be empty`;
                if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(val)) return 'Invalid identifier';
                return null;
            }
        });
        if (!name) return;

        const existingFolders = getFoldersDetailedFromXml(xmlText).map(f => f.path);

        /** @type {Array<{label:string,description?:string,folderPath?:string,isCreateNew?:boolean}>} */
        const quickPickItems = [
            {
                label: '$(root) [Root / No Folder]',
                description: 'Place at root level',
                folderPath: ''
            },
            {
                label: '$(folder-active) [Create New Folder...]',
                description: 'Create a new virtual folder',
                isCreateNew: true
            }
        ];
        existingFolders.forEach(folder => {
            quickPickItems.push({
                label: `$(folder) ${folder}`,
                folderPath: folder
            });
        });

        const quickPick = vscode.window.createQuickPick();
        quickPick.items = quickPickItems;
        quickPick.title = `TC Toolkit — Select folder for ${componentType} "${name}"`;
        // Same rationale as the name prompts above: a focus-out here silently aborted the whole
        // create flow one step before the name prompt.
        quickPick.ignoreFocusOut = true;

        const isFolderNode = node && node.contextValue && node.contextValue.startsWith('pouVirtualFolder');
        if (isFolderNode && node.folderPath) {
            const matchedItem = quickPickItems.find(item => item.folderPath === node.folderPath);
            if (matchedItem) {
                quickPick.activeItems = [matchedItem];
            }
        }

        const selectedItem = await new Promise((resolve) => {
            quickPick.onDidAccept(() => {
                resolve(quickPick.selectedItems[0]);
                quickPick.hide();
            });
            quickPick.onDidHide(() => {
                resolve(null);
                quickPick.dispose();
            });
            quickPick.show();
        });

        if (!selectedItem) return;

        let targetFolderPath = '';
        let parentPath = '';
        let newFolderName = '';
        let isNewFolder = false;

        if (selectedItem.isCreateNew) {
            newFolderName = await vscode.window.showInputBox({
                title: 'TC Toolkit — Create Virtual Folder',
                ignoreFocusOut: true,
                prompt: 'Enter New Folder Name',
                placeHolder: 'e.g. Internal',
                validateInput: val => {
                    if (!val || val.trim().length === 0) return 'Folder name cannot be empty';
                    if (val.includes('\\') || val.includes('/')) return 'Folder name cannot contain slashes';
                    return null;
                }
            });
            if (!newFolderName) return;

            /** @type {Array<{label:string,description?:string,folderPath?:string}>} */
            const parentQuickPickItems = [
                {
                    label: '$(root) [Root / No Folder]',
                    description: 'Place new folder at root level',
                    folderPath: ''
                }
            ];
            existingFolders.forEach(folder => {
                parentQuickPickItems.push({
                    label: `$(folder) ${folder}`,
                    folderPath: folder
                });
            });

            const parentQuickPick = vscode.window.createQuickPick();
            parentQuickPick.items = parentQuickPickItems;
            parentQuickPick.title = `Select parent folder for new folder "${newFolderName}"`;

            if (isFolderNode && node.folderPath) {
                const matchedItem = parentQuickPickItems.find(item => item.folderPath === node.folderPath);
                if (matchedItem) {
                    parentQuickPick.activeItems = [matchedItem];
                }
            }

            const selectedParent = await new Promise((resolve) => {
                parentQuickPick.onDidAccept(() => {
                    resolve(parentQuickPick.selectedItems[0]);
                    parentQuickPick.hide();
                });
                parentQuickPick.onDidHide(() => {
                    resolve(null);
                    parentQuickPick.dispose();
                });
                parentQuickPick.show();
            });

            if (!selectedParent) return;

            parentPath = selectedParent.folderPath;
            isNewFolder = true;
        } else {
            targetFolderPath = selectedItem.folderPath;
        }

        try {
            await core.createMember(io, {
                file: fileUri.fsPath,
                type: /** @type {'Method'|'Property'|'Action'} */ (componentType),
                name,
                folderPath: targetFolderPath,
                newFolder: isNewFolder ? { parentPath, name: newFolderName } : undefined
            });
        } catch (err) {
            vscode.window.showErrorMessage(`Failed to create ${componentType}: ${err.message}`);
        }
    }

    /**
     * Coordinates the file creation dialogue and generates boilerplate XML template.
     * @param {vscode.TreeItem} node The context directory tree item.
     * @param {string} fileType 'FB', 'PRG', 'FUN', 'ITF', or 'GVL'.
     */
    async function handleFileCreation(node, fileType) {
        const dirUri = node.resourceUri;
        const name = await vscode.window.showInputBox({
            title: `TC Toolkit — Create ${fileType}`,
            ignoreFocusOut: true,
            prompt: `Enter ${fileType} Name`,
            placeHolder: `e.g. My${fileType}`,
            validateInput: val => {
                if (!val || val.trim().length === 0) return `${fileType} name cannot be empty`;
                if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(val)) return 'Invalid identifier';
                return null;
            }
        });
        if (!name) return;

        try {
            showStructureWarnings(await core.createObject(io, {
                dir: dirUri.fsPath,
                kind: /** @type {import('../core/objects').ObjectKind} */ (fileType),
                name
            }));
            treeProvider.refresh();
        } catch (err) {
            if (err && err.code === 'exists') vscode.window.showErrorMessage(err.message);
            else vscode.window.showErrorMessage(`Failed to create file: ${err.message}`);
        }
    }
}

/**
 * Reads a file's XML through the text-document layer — the same view the writer edits, so an open
 * editor's unsaved content is never bypassed.
 * @param {vscode.Uri} fileUri File URI.
 * @returns {Promise<string>} The document's current text (BOM-stripped, as VS Code supplies it).
 */
const readXmlText = readDocumentText;

/**
 * Replaces a file's whole text through a WorkspaceEdit and saves it. Unchanged text is a no-op; a
 * rejected edit throws (src/plcProjHelper.js writeDocumentText).
 * @param {vscode.Uri} fileUri File URI.
 * @param {string} newText The full replacement text.
 * @returns {Promise<void>}
 */
const writeXmlText = writeDocumentText;

/**
 * Applies an XML edit to a file Uri by reading it, modifying it, and writing it back to disk.
 * @param {vscode.Uri} fileUri File URI.
 * @param {(xml: string) => string} xmlModifier A function mapping old XML string to new XML string.
 * @returns {Promise<void>}
 */
async function applyXmlEdit(fileUri, xmlModifier) {
    await core.editObjectXml(io, fileUri.fsPath, xmlModifier);
}

// applyXmlEdit is exported for the drag & drop controller (extension.js injects it), so every
// structural XML edit — menu command or drop — goes through the one byte-preserving write path.
// readXmlText/writeXmlText are the same path split in two, for the rename transaction: it has to
// read and write at separate moments (stage, then apply) without giving up that single writer.
module.exports = { registerObjectCommands, applyXmlEdit, readXmlText, writeXmlText };
