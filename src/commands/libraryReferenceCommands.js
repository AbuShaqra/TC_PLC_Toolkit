/**
 * @file commands/libraryReferenceCommands.js
 * @description R25 phase 1's *Add Library Reference…* command (`tcToolkit.addLibraryReference`): pick an
 * installed vendor library, an optional installed version and its namespace, then write the reference
 * into a PLC project's `.plcproj` through the text-document layer so the file on disk and any open
 * editor stay in step.
 *
 * Installed libraries come from `core/libraryReferences` (Beckhoff's Managed Libraries store, overridable
 * with `tcToolkit.libraries.managedLibrariesPath`, plus `tcToolkit.libraries.repositoryFolders`). The
 * target project is the active file's `.plcproj`, else the only project, else a QuickPick.
 *
 * The command never installs a library. When XAE is running it only warns that the project must be
 * reloaded there; it never blocks the edit.
 */

'use strict';

const path = require('path');
const vscode = require('vscode');
const {
    discoverInstalledLibraries, addReferenceToPlcProj, isReferenced, xaeIsRunning, compareVersions
} = require('../core/libraryReferences');
const { writeDocumentText } = require('../plcProjHelper');

/** The settings group this command reads. */
const SETTINGS = 'tcToolkit.libraries';
/** The command id. */
const COMMAND = 'tcToolkit.addLibraryReference';

/** @param {Object|null} map @returns {Array<Object>} */
function projectList(map) {
    return map && map.projects ? [...map.projects.values()] : [];
}

/**
 * The project a new reference should go to: the active file's project, or a `.plcproj` itself.
 * @param {Object|null} map The extension host's project map.
 * @param {string} activeFsPath
 * @returns {Object|null}
 */
function activeProject(map, activeFsPath) {
    if (!map || !activeFsPath) return null;
    const abs = path.resolve(activeFsPath).toLowerCase();
    const direct = projectList(map).find((project) => path.resolve(project.plcprojPath).toLowerCase() === abs);
    if (direct) return direct;
    const key = map.projectFor(activeFsPath);
    return key ? (map.get(key) || null) : null;
}

/**
 * Installed libraries not already referenced by a project, grouped by title/company/namespace so the
 * first pick is a library and the second its version. Pure (no vscode), so the harness can drive it.
 * @param {Array<import('../core/libraryReferences').LibraryMetadata>} libraries
 * @param {string} plcprojText
 * @returns {Array<{library: import('../core/libraryReferences').LibraryMetadata, versions: string[]}>}
 */
function groupInstalledLibraries(libraries, plcprojText) {
    /** @type {Map<string, {library: any, versions: string[]}>} */
    const groups = new Map();
    for (const library of libraries) {
        if (isReferenced(plcprojText, library)) continue;
        const key = [library.title, library.company, library.namespace, library.opaque]
            .map((part) => String(part || '').toLowerCase()).join('|');
        const group = groups.get(key);
        if (group) {
            if (library.version && !group.versions.includes(library.version)) group.versions.push(library.version);
        } else {
            groups.set(key, { library, versions: library.version ? [library.version] : [] });
        }
    }
    const rows = [...groups.values()];
    rows.sort((a, b) => a.library.title.localeCompare(b.library.title, undefined, { sensitivity: 'base' })
        || a.library.company.localeCompare(b.library.company, undefined, { sensitivity: 'base' }));
    for (const row of rows) row.versions.sort(compareVersions);
    return rows;
}

/**
 * The version QuickPick's rows: `*` (unpinned) first, then the installed versions newest first.
 * @param {string[]} versions
 * @returns {Array<{label: string, description: string, version: string}>}
 */
function versionChoices(versions) {
    const rows = [{ label: '*', description: 'Unpinned: XAE resolves the latest installed version when it builds', version: '*' }];
    for (const version of [...new Set(versions.filter(Boolean))].sort(compareVersions)) {
        rows.push({ label: version, description: 'Pinned: a LibraryReference naming this exact version', version });
    }
    return rows;
}

/** The settings' library roots. */
function rootsFromSettings() {
    const config = vscode.workspace.getConfiguration(SETTINGS);
    return {
        managedLibrariesPath: String(config.get('managedLibrariesPath', '') || ''),
        repositoryFolders: config.get('repositoryFolders', [])
    };
}

/** A project picker row's label: its name, with the folder when names repeat. */
function projectLabel(project) {
    return project.name;
}

/**
 * Runs *Add Library Reference…*.
 * @param {{libraryProvider?: {activeFsPath?: string, refresh?: () => void},
 *   getProjectMap?: () => Object|null}} deps
 * @returns {Promise<void>}
 */
async function addLibraryReference(deps = {}) {
    let discovery;
    try {
        discovery = discoverInstalledLibraries(rootsFromSettings());
    } catch (e) {
        vscode.window.showWarningMessage(`Installed libraries could not be read: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    if (discovery.unknown) {
        vscode.window.showInformationMessage('Installed libraries cannot be listed on this machine. '
            + 'Set tcToolkit.libraries.managedLibrariesPath or tcToolkit.libraries.repositoryFolders to a folder of library archives.');
        return;
    }
    if (discovery.libraries.length === 0) {
        vscode.window.showInformationMessage(`No installed libraries were found${discovery.roots.length > 0 ? ` in ${discovery.roots.join(', ')}` : ''}.`);
        return;
    }
    const map = deps.getProjectMap ? deps.getProjectMap() : null;
    const projects = projectList(map);
    if (projects.length === 0) {
        vscode.window.showWarningMessage('No PLC project (.plcproj) is in this workspace.');
        return;
    }
    const activePath = (deps.libraryProvider && deps.libraryProvider.activeFsPath)
        || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document && vscode.window.activeTextEditor.document.uri.fsPath)
        || '';
    let project = activeProject(map, activePath);
    if (!project) {
        if (projects.length === 1) {
            project = projects[0];
        } else {
            const picked = await vscode.window.showQuickPick(projects.map((candidate) => ({
                label: projectLabel(candidate),
                description: candidate.plcprojPath,
                project: candidate
            })), { placeHolder: 'PLC project to add the library reference to' });
            if (!picked) return;
            project = picked.project;
        }
    }
    const uri = vscode.Uri.file(project.plcprojPath);
    let document;
    try {
        document = await vscode.workspace.openTextDocument(uri);
    } catch (e) {
        vscode.window.showErrorMessage(`"${project.plcprojPath}" could not be opened: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    const currentText = document.getText();
    const groups = groupInstalledLibraries(discovery.libraries, currentText);
    if (groups.length === 0) {
        vscode.window.showInformationMessage(`Every installed library is already referenced by ${project.name}.`);
        return;
    }
    const picked = await vscode.window.showQuickPick(groups.map((group) => ({
        label: group.library.title,
        description: [group.library.company, group.versions.length > 0 ? `versions: ${group.versions.join(', ')}` : 'version unknown'].filter(Boolean).join(' — '),
        detail: [group.library.namespace ? `namespace ${group.library.namespace}` : 'no readable namespace', group.library.description].filter(Boolean).join(' · '),
        group
    })), { placeHolder: `Installed libraries not referenced by ${project.name}` });
    if (!picked) return;
    const chosen = picked.group;
    const version = await vscode.window.showQuickPick(versionChoices(chosen.versions), { placeHolder: `Version of ${chosen.library.title} to reference` });
    if (!version) return;
    const namespace = await vscode.window.showInputBox({
        value: chosen.library.namespace || chosen.library.title,
        prompt: `Namespace for ${chosen.library.title}`,
        placeHolder: 'The namespace the project uses, as XAE\'s Library Manager shows it',
        validateInput: (value) => (String(value || '').trim() ? '' : 'Enter the library namespace.')
    });
    if (namespace === undefined) return;
    // Re-read: the user may have saved edits while the pickers were open.
    const text = document.getText();
    let inserted;
    try {
        inserted = addReferenceToPlcProj(text, {
            title: chosen.library.title,
            company: chosen.library.company,
            version: version.version,
            namespace: String(namespace).trim()
        });
    } catch (e) {
        vscode.window.showWarningMessage(e instanceof Error ? e.message : String(e));
        return;
    }
    try {
        await writeDocumentText(uri, inserted.text);
    } catch (e) {
        vscode.window.showErrorMessage(`The reference was not written: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    if (deps.libraryProvider && typeof deps.libraryProvider.refresh === 'function') deps.libraryProvider.refresh();
    if (xaeIsRunning()) {
        vscode.window.showWarningMessage(`The reference was added to ${project.name}. TwinCAT XAE is running: reload the project there before editing it in XAE.`);
    }
    vscode.window.showInformationMessage(`Added ${chosen.library.title}${version.version !== '*' ? ` ${version.version}` : ''} to ${project.name}.`);
}

/**
 * Registers the command.
 * @param {import('vscode').ExtensionContext} context
 * @param {{libraryProvider?: Object, getProjectMap?: () => Object|null}} deps
 */
function registerLibraryReferenceCommands(context, deps) {
    context.subscriptions.push(vscode.commands.registerCommand(COMMAND, () => addLibraryReference(deps)));
}

module.exports = {
    COMMAND,
    registerLibraryReferenceCommands,
    addLibraryReference,
    groupInstalledLibraries,
    versionChoices,
    activeProject,
    projectList
};
