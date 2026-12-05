/**
 * @file commands/stDiffCommands.js
 * @description R19: review TwinCAT XML as ST in Git. The vscode-free extraction is
 * src/git/stObjectText.js and the repository configuration is src/git/stTextconvConfig.js; this
 * module adds the diff editor (two virtual documents), a Source Control view of changed objects,
 * and the opt-in Git textconv filter.
 */

'use strict';

const vscode = require('vscode');
const path = require('path');
const { git, OBJECT_EXTENSIONS } = require('../git/git');
const os = require('os');
const { absentSideText, objectXmlAt, renameSourceAt, repoRoot, repoRootFor, relativeTo, stTextAt } = require('../git/stObjectText');
const { isObjectFile, changedObjectsOf, objectFileOfTabInput } = require('../git/stChanges');
const { encodeLocation, decodeLocation } = require('../git/stVirtualDocs');
const textconvConfig = require('../git/stTextconvConfig');

const SCHEME = 'tctoolkit-st';
/** A ref Git can never produce, so a branch named like the working side cannot collide. */
const WORKTREE = '\u0000worktree';
const DEBOUNCE_MS = 300;

/** Distinguishes successive opens so VS Code never reuses a cached document. */
let nonce = 0;
let refreshTimer;

/** A virtual document URI; the content is derived from it when VS Code asks. */
function makeUri(file, ref) {
    return vscode.Uri.parse(
        `${SCHEME}:/${encodeURIComponent(path.basename(file))}?${encodeLocation(file, ref, ++nonce)}`
    );
}

/** The ST of the document a virtual URI names, read now — never a cached side. */
function textFor(uri) {
    const location = decodeLocation(uri.query);
    if (location === undefined) return '';
    const root = repoRootFor(location.file);
    if (root === undefined) return '';
    return sideText(root, location.ref === WORKTREE ? undefined : location.ref, location.file);
}

/** The ST of one side; an absent side is a header line saying so, a read failure propagates. */
function sideText(root, ref, file) {
    const st = stTextAt(root, ref, file);
    return st === undefined ? absentSideText(ref) : st.text;
}

/**
 * Open the ST diff of `file` between `ref` (HEAD, a revision, or ':' for the index) and the
 * working tree.
 */
async function compare(file, ref, label) {
    if (!file || !isObjectFile(file)) {
        vscode.window.showInformationMessage('TC Toolkit: select a TwinCAT XML object first.');
        return;
    }
    const root = repoRootFor(file);
    if (root === undefined) {
        vscode.window.showInformationMessage('TC Toolkit: this file is not in a Git repository.');
        return;
    }
    // Read both sides once so a bad revision or an unmerged index entry is reported now; the
    // provider reads them again when VS Code asks, so an open diff is never a stale snapshot.
    // A renamed object compares with its old path, so the diff shows the header change only.
    const source = objectXmlAt(root, ref, file) === undefined ? renameSourceAt(root, ref, file) : undefined;
    const before = source || file;
    sideText(root, ref, before);
    sideText(root, undefined, file);
    const target = relativeTo(root, file);
    const title = source ? `${relativeTo(root, source)} → ${target}` : target;
    await vscode.commands.executeCommand(
        'vscode.diff',
        makeUri(before, String(ref)),
        makeUri(file, WORKTREE),
        `${title} (${label} ↔ Working)`
    );
}

/** The active object: the command's argument, the active tab (incl. the XML custom editor), or a text editor. */
function activeObjectFile(uri) {
    if (uri && uri.scheme === 'file' && isObjectFile(uri.fsPath)) return uri.fsPath;
    const tab = vscode.window.tabGroups
        && vscode.window.tabGroups.activeTabGroup
        && vscode.window.tabGroups.activeTabGroup.activeTab;
    const fromTab = objectFileOfTabInput(tab && tab.input);
    if (fromTab !== undefined) return fromTab;
    const document = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
    if (document && document.uri.scheme === 'file' && isObjectFile(document.uri.fsPath)) {
        return document.uri.fsPath;
    }
    return undefined;
}

/** Every distinct Git repository root containing a workspace folder. */
function workspaceRepositoryRoots() {
    const roots = new Set();
    for (const folder of vscode.workspace.workspaceFolders || []) {
        const root = repoRoot(folder.uri.fsPath);
        if (root !== undefined) roots.add(root);
    }
    return [...roots];
}

/** The root a command without an open object applies to: the workspace's first repository. */
function workspaceRepositoryRoot() {
    return workspaceRepositoryRoots()[0];
}

/**
 * Apply the `tcToolkit.git.stDiff` setting: `on` enables the filter for every workspace repository,
 * `off` disables it, and `manual` (the default) leaves the repository to the commands.
 */
function applyStDiffMode(context) {
    const mode = vscode.workspace.getConfiguration('tcToolkit.git').get('stDiff');
    if (mode !== 'on' && mode !== 'off') return;
    let failure;
    for (const root of workspaceRepositoryRoots()) {
        try {
            if (mode === 'on') textconvConfig.enable(root, commandOptions(context));
            else textconvConfig.disable(root);
        } catch (error) {
            failure = failure || error;
        }
    }
    if (failure !== undefined) {
        vscode.window.showErrorMessage(
            `TC Toolkit: ${failure instanceof Error ? failure.message : String(failure)}`
        );
    }
}

/** The repository refs for the revision picker (HEAD first). */
function refChoices(root) {
    const refs = ['HEAD'];
    try {
        const out = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/tags']);
        for (const ref of out.split(/\r?\n/)) {
            if (ref && !refs.includes(ref)) refs.push(ref);
        }
    } catch {
        // No refs beyond HEAD
    }
    return refs;
}

/** The extractor command's options, from the extension host's own runtime. */
function commandOptions(context) {
    return {
        execPath: process.execPath,
        script: path.join(__dirname, '../../scripts/st-textconv.js'),
        version: (context.extension && context.extension.packageJSON
            && context.extension.packageJSON.version) || '0',
        electron: Boolean(process.versions.electron),
        storageDir: (context.globalStorageUri && context.globalStorageUri.fsPath)
            || path.join(os.tmpdir(), 'tc-toolkit-textconv')
    };
}

/**
 * Enable the Git textconv filter for this repository: lines in the untracked `.git/info/attributes`
 * and the local `diff.tcst.textconv` configuration, both removable by the disable command.
 */
async function enableTextconv(uri, context) {
    const file = activeObjectFile(uri);
    // Without an open object (the start page), the workspace's first repository is the target.
    const root = file === undefined ? workspaceRepositoryRoot() : repoRootFor(file);
    if (root === undefined) {
        vscode.window.showInformationMessage('TC Toolkit: open a TwinCAT object in a Git repository first.');
        return;
    }
    const choice = await vscode.window.showWarningMessage(
        'TC Toolkit: enable ST diffs in Git for this repository? It edits the repository’s untracked .git/info/attributes and the local Git config (nothing to commit); the disable command reverses it.',
        { modal: true },
        'Enable'
    );
    if (choice !== 'Enable') return;
    try {
        textconvConfig.enable(root, commandOptions(context));
        vscode.window.showInformationMessage('TC Toolkit: ST diffs enabled for this repository.');
    } catch (error) {
        vscode.window.showErrorMessage(`TC Toolkit: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Remove only what enable wrote. */
async function disableTextconv(uri) {
    const file = activeObjectFile(uri);
    const root = file === undefined ? workspaceRepositoryRoot() : repoRootFor(file);
    if (root === undefined) {
        vscode.window.showInformationMessage('TC Toolkit: open a TwinCAT object in a Git repository first.');
        return;
    }
    try {
        textconvConfig.disable(root);
        vscode.window.showInformationMessage('TC Toolkit: ST diffs disabled for this repository.');
    } catch (error) {
        vscode.window.showErrorMessage(`TC Toolkit: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Re-scan every workspace repository and replace the Source Control group's items. */
function refreshChanges(scm, group) {
    const roots = new Set();
    for (const folder of vscode.workspace.workspaceFolders || []) {
        const root = repoRoot(folder.uri.fsPath);
        if (root !== undefined) roots.add(root);
    }
    const changed = [];
    for (const root of roots) {
        try {
            changed.push(...changedObjectsOf(root));
        } catch {
            // A repository Git refuses to read (lock, permissions) should not empty the view.
        }
    }
    group.resourceStates = changed.map(({ file, status }) => {
        const uri = vscode.Uri.file(file);
        return {
            resourceUri: uri,
            contextValue: 'tctoolkitStChanged',
            decorations: { tooltip: status },
            command: {
                command: 'tcToolkit.compareStWithGit',
                title: 'Compare ST with Git',
                arguments: [uri]
            }
        };
    });
    scm.count = changed.length;
}

/** Refresh at most once per quiet period (a build touches many objects at once). */
function scheduleRefresh(scm, group) {
    if (refreshTimer !== undefined) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refreshChanges(scm, group), DEBOUNCE_MS);
}

/** Register the R19 commands, the virtual-document provider and the Source Control view. */
function registerStDiffCommands(context) {
    context.subscriptions.push(
        vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
            provideTextDocumentContent(uri) {
                try {
                    return textFor(uri);
                } catch (error) {
                    return `// TC Toolkit: ${error instanceof Error ? error.message : String(error)}\n`;
                }
            }
        })
    );
    const open = (file, ref, label) => {
        return compare(file, ref, label).catch((error) => {
            vscode.window.showErrorMessage(
                `TC Toolkit: ${error instanceof Error ? error.message : String(error)}`
            );
        });
    };
    const folder = (vscode.workspace.workspaceFolders || [])[0];
    const scm = vscode.scm.createSourceControl('tctoolkitSt', 'TC Toolkit ST changes', folder && folder.uri);
    const group = scm.createResourceGroup('tctoolkitSt.changes', 'Changed PLC objects');
    group.hideWhenEmpty = false;
    refreshChanges(scm, group);
    const watcher = vscode.workspace.createFileSystemWatcher(
        `**/*.{${OBJECT_EXTENSIONS.map((extension) => extension.slice(1)).join(',')}}`
    );
    const refresh = () => scheduleRefresh(scm, group);
    watcher.onDidCreate(refresh);
    watcher.onDidChange(refresh);
    watcher.onDidDelete(refresh);
    applyStDiffMode(context);
    context.subscriptions.push(
        watcher,
        // A refresh still pending at deactivation would run against a disposed Source Control.
        { dispose: () => { if (refreshTimer !== undefined) clearTimeout(refreshTimer); refreshTimer = undefined; } },
        vscode.workspace.onDidSaveTextDocument((document) => {
            if (isObjectFile(document.uri.fsPath)) refresh();
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration('tcToolkit.git.stDiff')) applyStDiffMode(context);
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => applyStDiffMode(context)),
        vscode.commands.registerCommand('tcToolkit.refreshStChanges', () => refreshChanges(scm, group)),
        scm,
        vscode.commands.registerCommand('tcToolkit.compareStWithGit', (uri) => open(activeObjectFile(uri), 'HEAD', 'HEAD')),
        vscode.commands.registerCommand('tcToolkit.compareStWithIndex', (uri) => open(activeObjectFile(uri), ':', 'Index')),
        vscode.commands.registerCommand('tcToolkit.compareStWithRevision', async (uri) => {
            const file = activeObjectFile(uri);
            if (file === undefined) {
                vscode.window.showInformationMessage('TC Toolkit: select a TwinCAT XML object first.');
                return;
            }
            const root = repoRootFor(file);
            if (root === undefined) {
                vscode.window.showInformationMessage('TC Toolkit: this file is not in a Git repository.');
                return;
            }
            const picked = await vscode.window.showQuickPick(refChoices(root), {
                placeHolder: 'Compare the object with…'
            });
            if (picked !== undefined) await open(file, picked, picked);
        }),
        vscode.commands.registerCommand('tcToolkit.enableStTextconv', (uri) => enableTextconv(uri, context)),
        vscode.commands.registerCommand('tcToolkit.disableStTextconv', (uri) => disableTextconv(uri))
    );
}

module.exports = { registerStDiffCommands, isObjectFile, changedObjectsOf };
