/**
 * @file commands/libraryReferenceCommands.js
 * @description R25 phase 1's *Add Library Reference…* command (`tcToolkit.libraries.addReference`): pick an
 * installed vendor library, an optional installed version and its namespace, then write the reference
 * into a PLC project's `.plcproj` through the text-document layer so the file on disk and any open
 * editor stay in step.
 *
 * Installed libraries come from `core/libraryReferences` (Beckhoff's Managed Libraries store, overridable
 * with `tcToolkit.libraries.managedLibrariesPath`, plus `tcToolkit.libraries.repositoryFolders`). The
 * target project is the active file's `.plcproj`, else the only project, else a QuickPick.
 *
 * *Change Library Version…* (`tcToolkit.libraries.changeVersion`), on a library in the PLC Libraries view, asks
 * the same version question for a library the project already references.
 *
 * The commands never install a library. When XAE is running it only warns that the project must be
 * reloaded there; it never blocks the edit.
 */

'use strict';

const path = require('path');
const vscode = require('vscode');
const {
    discoverInstalledLibraries, describeStore, addReferenceToPlcProj, referencedVersion, setReferenceVersion, isReferenced, isValidNamespace,
    maskXmlComments, xaeIsRunning, compareVersions
} = require('../core/libraryReferences');
const { parseLibraryReferences } = require('../lsp/plcprojRefs');
const { writeDocumentText } = require('../plcProjHelper');

/** The settings group this command reads. */
const SETTINGS = 'tcToolkit.libraries';
/** The command id. */
const COMMAND = 'tcToolkit.libraries.addReference';
/** Offers the real definitions after a library changed; switched off by the message itself. */
const SUGGEST_UPDATE_SETTING = 'suggestUpdateDefinitions';
/** The context-menu command that re-pins a referenced library. */
const CHANGE_VERSION_COMMAND = 'tcToolkit.libraries.changeVersion';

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
 * Where a vendor's libraries go in the picker: Beckhoff's first, then the other vendors, then the
 * compiler's own system libraries, which a project rarely references by hand.
 * @param {string} company
 * @returns {number}
 */
function vendorRank(company) {
    if (/^Beckhoff\b/i.test(company)) return 0;
    return /^(?:System|Intern)$/i.test(company) ? 2 : 1;
}

/**
 * Installed libraries not already referenced by a project, one row per title and company so the first pick
 * is a library and the second its version, in the picker's order. `library` is the newest installed
 * version and `byVersion` each one. Pure (no vscode), so the harness can drive it.
 * @param {Array<import('../core/libraryReferences').LibraryMetadata>} libraries
 * @param {string} plcprojText
 * @returns {Array<{library: import('../core/libraryReferences').LibraryMetadata, versions: string[],
 *   byVersion: Map<string, import('../core/libraryReferences').LibraryMetadata>}>}
 */
function groupInstalledLibraries(libraries, plcprojText) {
    // Commented-out references are inactive: mask them before parsing, or a library the user
    // commented out would be hidden from the picker (and the MCP would happily add it).
    const blocks = parseLibraryReferences(maskXmlComments(plcprojText));
    /** @type {Map<string, {library: any, versions: string[], byVersion: Map<string, any>}>} */
    const groups = new Map();
    for (const library of libraries) {
        if (isReferenced(blocks, library)) continue;
        const key = [library.title, library.company].map((part) => String(part || '').toLowerCase()).join('|');
        const group = groups.get(key) || { library, versions: [], byVersion: new Map() };
        groups.set(key, group);
        if (library.version && !group.byVersion.has(library.version)) {
            group.versions.push(library.version);
            group.byVersion.set(library.version, library);
        }
    }
    const rows = [...groups.values()];
    for (const row of rows) {
        row.versions.sort(compareVersions);
        row.library = row.byVersion.get(row.versions[0]) || row.library;
    }
    rows.sort((a, b) => vendorRank(a.library.company) - vendorRank(b.library.company)
        || a.library.company.localeCompare(b.library.company, undefined, { sensitivity: 'base' })
        || a.library.title.localeCompare(b.library.title, undefined, { sensitivity: 'base', numeric: true }));
    return rows;
}

/**
 * The library picker's rows: a separator per vendor, then each library as its name, its installed
 * version(s), and its one-line description (with the namespace when that is not simply its name).
 * @param {ReturnType<typeof groupInstalledLibraries>} groups In {@link groupInstalledLibraries}'s order.
 * @param {number} separatorKind `vscode.QuickPickItemKind.Separator`.
 * @returns {Array<{label: string, kind?: number, description?: string, detail?: string, group?: ReturnType<typeof groupInstalledLibraries>[number]}>}
 */
function libraryPickItems(groups, separatorKind) {
    const items = [];
    let vendor = null;
    for (const group of groups) {
        const { title, company, namespace, description } = group.library;
        if (vendor === null || company.toLowerCase() !== vendor.toLowerCase()) {
            vendor = company;
            items.push({ label: company || 'Unknown vendor', kind: separatorKind });
        }
        const summary = String(description || '').split(/\r?\n/).map((line) => line.trim())
            .find((line) => line && !line.startsWith('..')) || ''; // '..' starts a reStructuredText directive
        items.push({
            label: title,
            description: group.versions.join(', '),
            detail: [summary, namespace && namespace.toLowerCase() !== title.toLowerCase() ? `namespace ${namespace}` : '']
                .filter(Boolean).join(' · '),
            group
        });
    }
    return items;
}

/**
 * The version QuickPick's rows: `*` (unpinned) first, then the installed versions newest first.
 * @param {string[]} versions
 * @param {string} [current] The version a project uses now, marked in its row.
 * @returns {Array<{label: string, description: string, version: string}>}
 */
function versionChoices(versions, current = '') {
    const rows = [{ label: '*', description: 'Unpinned: XAE resolves the latest installed version when it builds', version: '*' }];
    for (const version of [...new Set(versions.filter(Boolean))].sort(compareVersions)) {
        rows.push({ label: version, description: 'Pinned to this exact version', version });
    }
    for (const row of rows) if (row.version === current) row.description = `Current. ${row.description}`;
    return rows;
}

/**
 * The settings' library roots, with relative paths refused (the managed path) or filtered (repository
 * folders) rather than guessed at. `problem` is shown when it is not empty.
 */
function rootsFromSettings() {
    const config = vscode.workspace.getConfiguration(SETTINGS);
    const managed = String(config.get('managedLibrariesPath', '') || '').trim();
    const managedInvalid = managed !== '' && !path.isAbsolute(managed);
    const raw = config.get('repositoryFolders', []);
    const folders = (Array.isArray(raw) ? raw : []).map((folder) => String(folder || '').trim()).filter(Boolean);
    const relative = folders.filter((folder) => !path.isAbsolute(folder));
    return {
        // Kept (never cleared) so discovery does not fall back to auto-detection: a relative setting is
        // warned about and ignored, not guessed at.
        managedLibrariesPath: managed,
        repositoryFolders: folders.filter((folder) => path.isAbsolute(folder)),
        managedInvalid,
        problem: [
            ...(managedInvalid
                ? [`tcToolkit.libraries.managedLibrariesPath must be an absolute path; "${managed}" is relative and is ignored.`]
                : []),
            ...(relative.length > 0
                ? [`tcToolkit.libraries.repositoryFolders: relative folder(s) ignored: ${relative.join(', ')}.`]
                : [])
        ].join(' ')
    };
}

/**
 * Reports a reference that was written, and offers to fetch the library's definitions from XAE, which the
 * change made out of date. The offer is never the first button (the one VS Code highlights), because it starts
 * XAE and can take minutes; its "Don't show again" switches the setting off (a notification has no checkbox).
 * Not awaited by the commands: they are done, and the message stays until the user answers it.
 * @param {string} message
 * @param {{xaeRunning?: boolean, platform?: string}} [options]
 * @returns {Promise<void>}
 */
async function reportReferenceWritten(message, { xaeRunning = false, platform = process.platform } = {}) {
    const text = xaeRunning ? `${message} TwinCAT XAE is running: reload the project there before editing it in XAE.` : message;
    const show = (...buttons) => (xaeRunning
        ? vscode.window.showWarningMessage(text, ...buttons)
        : vscode.window.showInformationMessage(text, ...buttons));
    const config = vscode.workspace.getConfiguration(SETTINGS);
    if (platform !== 'win32' || !config.get(SUGGEST_UPDATE_SETTING, true)) {
        await show();
        return;
    }
    const update = 'Update Library Definitions';
    const never = 'Don\'t show again';
    const answer = await show('OK', update, never);
    if (answer === update) await vscode.commands.executeCommand('twincat.updateLibraryDefinitions');
    else if (answer === never) await config.update(SUGGEST_UPDATE_SETTING, false, vscode.ConfigurationTarget.Global);
}

/** Shows a written reference's message without holding the command up; a failure after it is reported too. */
function notifyReferenceWritten(message, xaeRunning) {
    reportReferenceWritten(message, { xaeRunning }).catch((e) => {
        vscode.window.showErrorMessage(e instanceof Error ? e.message : String(e));
    });
}

/**
 * Asks for another version of a library the project already references, and writes it.
 * @param {{libraryProvider?: {activeFsPath?: string, refresh?: () => void}, getProjectMap?: () => Object|null}} deps
 * @param {{kind?: string, entry?: {kind: 'placeholder'|'reference', include: string, title: string, company: string, version: string}}} [node]
 *   The library's row in the PLC Libraries view.
 * @returns {Promise<void>}
 */
async function changeLibraryVersion(deps = {}, node) {
    const entry = node && node.kind === 'library' ? node.entry : null;
    if (!entry) {
        vscode.window.showInformationMessage('Right-click a library in the PLC Libraries view to change its version.');
        return;
    }
    const map = deps.getProjectMap ? deps.getProjectMap() : null;
    const active = activeProject(map, (deps.libraryProvider && deps.libraryProvider.activeFsPath) || '');
    // The projects that hold this very reference: the view may show every project's libraries together.
    const holders = [];
    for (const candidate of active ? [active] : projectList(map)) {
        try {
            const document = await vscode.workspace.openTextDocument(vscode.Uri.file(candidate.plcprojPath));
            const blocks = parseLibraryReferences(maskXmlComments(document.getText()));
            if (blocks.some((block) => block.kind === entry.kind && block.include.trim() === entry.include)) holders.push({ project: candidate, document });
        } catch {
            // an unreadable project cannot be changed; the others still can
        }
    }
    if (holders.length === 0) {
        vscode.window.showWarningMessage(`No open PLC project references "${entry.title}".`);
        return;
    }
    let holder = holders[0];
    if (holders.length > 1) {
        const picked = await vscode.window.showQuickPick(holders.map((candidate) => ({
            label: projectLabel(candidate.project), description: candidate.project.plcprojPath, holder: candidate
        })), { placeHolder: `PLC project to change ${entry.title} in` });
        if (!picked) return;
        holder = picked.holder;
    }
    const { project, document } = holder;
    const reference = { kind: entry.kind, include: entry.include };
    // From this project's own text: the view's row may be another project's, and it does not know an override.
    let used;
    try {
        used = referencedVersion(document.getText(), reference);
    } catch (e) {
        vscode.window.showWarningMessage(e instanceof Error ? e.message : String(e));
        return;
    }

    const roots = rootsFromSettings();
    if (roots.problem) vscode.window.showWarningMessage(roots.problem);
    const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    /** @type {string[]} */
    let versions = [];
    let storeReport = '';
    try {
        const discovery = await discoverInstalledLibraries(roots);
        versions = discovery.libraries.filter((library) => same(library.title, used.title) && same(library.company, used.company)).map((library) => library.version);
        if (discovery.unknown || (versions.length === 0 && discovery.partial)) storeReport = describeStore(discovery).join('\n');
    } catch (e) {
        storeReport = e instanceof Error ? e.message : String(e);
    }
    if (storeReport) vscode.window.showWarningMessage(`The installed versions could not be read, so only "*" is offered. ${storeReport}`);
    const version = await vscode.window.showQuickPick(versionChoices(versions, used.version), {
        placeHolder: `Version of ${used.title} in ${project.name} (now ${used.version})${versions.length === 0 ? ': no installed version was found' : ''}`
    });
    if (!version) return;
    try {
        // The document's text now: it may have changed while the picks were open, even to another library, whose
        // versions are not the ones that were offered.
        const text = document.getText();
        const now = referencedVersion(text, reference);
        if (!same(now.title, used.title) || !same(now.company, used.company)) {
            throw new Error(`the project now uses ${now.title} for it. Try again.`);
        }
        const changed = setReferenceVersion(text, reference, version.version);
        if (!changed.changed) {
            vscode.window.showInformationMessage(`${used.title} in ${project.name} already uses ${version.version}.`);
            return;
        }
        await writeDocumentText(document.uri, changed.text);
    } catch (e) {
        vscode.window.showErrorMessage(`The version was not changed: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    if (deps.libraryProvider && typeof deps.libraryProvider.refresh === 'function') deps.libraryProvider.refresh();
    const done = `${used.title} in ${project.name} now uses ${version.version === '*' ? 'the latest installed version (*)' : `version ${version.version}`}.`;
    notifyReferenceWritten(done, await xaeIsRunning());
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
    const roots = rootsFromSettings();
    if (roots.problem && roots.managedInvalid && roots.repositoryFolders.length === 0) {
        vscode.window.showWarningMessage(roots.problem);
        return;
    }
    if (roots.problem) vscode.window.showWarningMessage(roots.problem);
    let discovery;
    try {
        discovery = await discoverInstalledLibraries(roots);
    } catch (e) {
        vscode.window.showWarningMessage(`Installed libraries could not be read: ${e instanceof Error ? e.message : String(e)}`);
        return;
    }
    const storeReport = describeStore(discovery);
    if (discovery.unknown) {
        vscode.window.showWarningMessage(storeReport.join('\n') || 'Installed libraries cannot be listed on this machine.');
        return;
    }
    if (discovery.libraries.length === 0) {
        vscode.window.showInformationMessage(storeReport.join('\n')
            || `No library archives were found${discovery.roots.length > 0 ? ` in ${discovery.roots.join(', ')}` : ''}.`);
        return;
    }
    // The store walk is partial, or no store was found or configured at all.
    if (discovery.partial || (discovery.detection.source === 'none' && discovery.roots.length === 0)) {
        vscode.window.showWarningMessage(storeReport.join('\n'));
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
    const picked = await vscode.window.showQuickPick(libraryPickItems(groups, vscode.QuickPickItemKind.Separator), {
        placeHolder: `Library to add to ${project.name} (installed, not referenced yet)`,
        matchOnDescription: true,
        matchOnDetail: true
    });
    if (!picked || !picked.group) return;
    const chosen = picked.group;
    const version = await vscode.window.showQuickPick(versionChoices(chosen.versions), { placeHolder: `Version of ${chosen.library.title} to reference` });
    if (!version) return;
    const library = chosen.byVersion.get(version.version) || chosen.library;
    const namespace = await vscode.window.showInputBox({
        // Never guessed from the title: a library without DefaultNamespace has none.
        value: library.namespace || '',
        prompt: `Namespace for ${chosen.library.title}`,
        placeHolder: 'The namespace the project uses, as XAE\'s Library Manager shows it',
        validateInput: (value) => {
            const text = String(value || '').trim();
            if (!text) return 'Enter the library namespace.';
            if (!isValidNamespace(text)) return 'A namespace is a dotted IEC identifier: letters, digits and underscores, parts separated by dots.';
            return '';
        }
    });
    if (namespace === undefined) return;
    // Re-read: the user may have saved edits while the pickers were open.
    const text = document.getText();
    let inserted;
    try {
        inserted = addReferenceToPlcProj(text, {
            title: library.title,
            placeholder: library.placeholder,
            company: library.company,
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
    notifyReferenceWritten(`Added ${chosen.library.title}${version.version !== '*' ? ` ${version.version}` : ''} to ${project.name}.`, await xaeIsRunning());
}

/**
 * Registers the commands.
 * @param {import('vscode').ExtensionContext} context
 * @param {{libraryProvider?: Object, getProjectMap?: () => Object|null}} deps
 */
function registerLibraryReferenceCommands(context, deps) {
    context.subscriptions.push(vscode.commands.registerCommand(COMMAND, () => addLibraryReference(deps)),
        vscode.commands.registerCommand(CHANGE_VERSION_COMMAND, (node) => changeLibraryVersion(deps, node)));
}

module.exports = {
    COMMAND,
    CHANGE_VERSION_COMMAND,
    registerLibraryReferenceCommands,
    addLibraryReference,
    changeLibraryVersion,
    reportReferenceWritten,
    groupInstalledLibraries,
    libraryPickItems,
    versionChoices,
    rootsFromSettings,
    activeProject,
    projectList
};
