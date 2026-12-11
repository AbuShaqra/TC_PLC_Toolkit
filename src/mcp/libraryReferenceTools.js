/**
 * @file mcp/libraryReferenceTools.js
 * @description R25 phase 1's MCP tool: `add_library_reference` adds an installed vendor library to a
 * PLC project's `.plcproj` — the same operation as the extension's *Add Library Reference…* command.
 *
 * Installed only: the library must be found in the machine's Managed Libraries store (or a configured
 * repository folder) through `core/libraryReferences`; a version must be installed when one is named.
 * The tool never installs anything (no `tcpkg`).
 *
 * Before writing it respects the write tools' guard (`core/unsavedEdits`): a `.plcproj` with unsaved
 * or pending edits in a live VS Code window is never overwritten. The write itself goes through
 * `fsio.editTextFile`, so the BOM and line endings are preserved and a file that changed meanwhile is
 * refused rather than overwritten.
 */

'use strict';

const { CoreError } = require('../core/errors');
const { editTextFile } = require('../core/fsio');
const { readServerSettings } = require('./settings');
const { mcpDir, readMcpConfig } = require('../core/mcpConfig');
const { discoverInstalledLibraries, describeStore, addReferenceToPlcProj, isValidNamespace, compareVersions } = require('../core/libraryReferences');
const { selectProjects, displayPath } = require('./scope');
const { stateDir } = require('../core/unsavedEdits');
const { refuseUnsaved, refuseLinks } = require('./writeTools');

/**
 * The settings the tool reads, from config.json, the environment, else the defaults.
 * @param {Object} env
 * @returns {ReturnType<typeof readServerSettings>}
 */
function settingsOf(env) {
    const configDir = env.configDir || (() => mcpDir());
    const { config, problem } = readMcpConfig(configDir());
    return readServerSettings(env.settingsEnv || process.env, { config, configProblem: problem });
}

/**
 * The installed-library store this machine can read. A relative managed path is refused (the settings
 * problem names it) rather than resolved against the server's working directory.
 * @param {ReturnType<typeof readServerSettings>} settings
 * @param {Object} env
 * @returns {Promise<import('../core/libraryReferences').LibraryDiscovery>}
 */
async function installedLibraries(settings, env) {
    const problems = settings.problems(['tcToolkit.libraries.managedLibrariesPath']);
    if (problems.length > 0) throw new CoreError('bad-setting', problems.join(' '));
    return discoverInstalledLibraries({
        managedLibrariesPath: String(settings.get('tcToolkit.libraries.managedLibrariesPath') || ''),
        repositoryFolders: settings.get('tcToolkit.libraries.repositoryFolders'),
        platform: env.platform,
        env: env.processEnv || process.env
    });
}

/** The names a library answers to for a match, lower-cased. */
function libraryNames(library) {
    return [
        library.title,
        library.namespace,
        `${library.title},${library.version},${library.company}`,
        `${library.title}, * (${library.company})`
    ].map((name) => String(name || '').trim().toLowerCase()).filter(Boolean);
}

/**
 * The `add_library_reference` tool.
 * @param {{root: () => Promise<string>, projects: () => Promise<import('./scope').Discovery>,
 *   settingsEnv?: Object, configDir?: () => string, unsavedDir?: () => string, platform?: string,
 *   processEnv?: Object<string, string|undefined>}} env
 * @returns {Array<{name: string, description: string, inputSchema: Object,
 *   run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createLibraryReferenceTools(env) {
    return [
        {
            name: 'add_library_reference',
            description: 'Adds a library installed on this machine to a PLC project\'s .plcproj: an unpinned PlaceholderReference, or a pinned LibraryReference when a version is named. '
                + 'Installed libraries only (Beckhoff\'s Managed Libraries store and configured repository folders); never installs anything and never runs tcpkg. Refused while the .plcproj has unsaved edits in the editor.',
            inputSchema: {
                type: 'object',
                properties: {
                    project: { type: 'string', description: 'Project name from list_projects, or its .plcproj path. Required when the root holds several projects.' },
                    library: { type: 'string', description: 'The installed library\'s title or namespace (case-insensitive).' },
                    version: { type: 'string', description: 'An installed version (pins the reference), or "*" / omitted for an unpinned one.' },
                    namespace: { type: 'string', description: 'The namespace to write. Required when the archive has no readable one (an opaque .compiled-library-v3).' }
                },
                required: ['library'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                if (typeof args.library !== 'string' || args.library.trim() === '') throw new CoreError('bad-argument', '`library` is required.');
                const settings = settingsOf(env);
                const discovery = await installedLibraries(settings, env);
                const storeReport = describeStore(discovery);
                if (discovery.unknown) {
                    throw new CoreError('installed-unknown', ['The installed-library store cannot be read on this machine.', ...storeReport].join('\n'));
                }
                if (discovery.libraries.length === 0) {
                    throw new CoreError('no-libraries', storeReport.join('\n') || `No library archives were found in ${discovery.roots.join(', ')}.`);
                }
                const wanted = args.library.trim().toLowerCase();
                const matches = discovery.libraries.filter((library) => libraryNames(library).includes(wanted));
                if (matches.length === 0) {
                    const close = [...new Set(discovery.libraries.map((library) => library.title))]
                        .filter((title) => title.toLowerCase().includes(wanted) || wanted.includes(title.toLowerCase()))
                        .slice(0, 5);
                    throw new CoreError('unknown-library', [`"${args.library}" is not installed on this machine.`,
                        ...(close.length > 0 ? [`Did you mean: ${close.join(', ')}?`] : ['See the installed libraries with the Add Library Reference… command.']),
                        ...(discovery.partial ? ['The library store walk was partial, so the library may exist outside the part that was read.'] : []),
                        `Searched: ${discovery.roots.join(', ')}.`,
                        ...storeReport].join('\n'));
                }
                const versionArg = String(args.version || '').trim();
                const pinned = versionArg !== '' && versionArg !== '*';
                let chosen;
                if (pinned) {
                    chosen = matches.find((library) => library.version.toLowerCase() === versionArg.toLowerCase());
                    if (!chosen) {
                        const versions = [...new Set(matches.map((library) => library.version).filter(Boolean))].sort(compareVersions);
                        throw new CoreError('unknown-version', `"${matches[0].title}" is installed${versions.length > 0 ? ` in: ${versions.join(', ')}` : ''}, not ${versionArg}.`);
                    }
                } else {
                    chosen = [...matches].sort((a, b) => compareVersions(a.version, b.version))[0];
                }
                const namespace = String(args.namespace || '').trim() || chosen.namespace;
                if (!namespace) {
                    throw new CoreError('namespace-required', `"${chosen.title}" has no readable namespace (an opaque .compiled-library-v3 archive or an archive without DefaultNamespace); pass namespace.`);
                }
                if (!isValidNamespace(namespace)) {
                    throw new CoreError('bad-argument', `The namespace "${namespace}" is not a dotted IEC identifier (letters, digits and underscores, parts separated by dots).`);
                }
                if (!chosen.company) {
                    throw new CoreError('bad-reference', `"${chosen.title}" has no readable company, so a reference cannot be written; set tcToolkit.libraries.managedLibrariesPath to the full store or pin it from XAE.`);
                }
                const root = await env.root();
                const selected = selectProjects(root, (await env.projects()).projects, args.project);
                if (selected.length === 0) throw new CoreError('no-project', `No PLC project under ${root}.`);
                if (selected.length > 1) {
                    throw new CoreError('no-project', `The root holds ${selected.length} PLC projects; pass project (${selected.map((project) => project.name).join(', ')}).`);
                }
                const project = selected[0];
                refuseLinks(root, project.plcprojPath);
                const unsavedDir = env.unsavedDir ? env.unsavedDir() : stateDir();
                refuseUnsaved(root, unsavedDir, [{ path: project.plcprojPath }]);
                if (ctx.cancelled()) return 'Cancelled.';
                const reference = {
                    title: chosen.title,
                    company: chosen.company,
                    version: pinned ? chosen.version : '*',
                    namespace
                };
                let block = '';
                let changed;
                try {
                    const result = editTextFile(project.plcprojPath, (text) => {
                        const inserted = addReferenceToPlcProj(text, reference);
                        block = inserted.block;
                        return inserted.text;
                    });
                    changed = result.changed;
                } catch (error) {
                    if (error instanceof CoreError) throw error;
                    throw new CoreError('write-failed', `${displayPath(root, project.plcprojPath)} could not be written (${error instanceof Error ? error.message : String(error)}).`, project.plcprojPath);
                }
                const lines = [
                    `${changed ? 'Added' : 'Already up to date:'} ${chosen.title}${pinned ? ` ${chosen.version}` : ''} in ${displayPath(root, project.plcprojPath)}.`,
                    `Namespace: ${namespace}`,
                    pinned ? 'Reference: pinned LibraryReference.' : 'Reference: unpinned PlaceholderReference (*).',
                    '',
                    block,
                    '',
                    'Reload the project in XAE if it is open. tcpkg was not run; this tool only writes the reference.',
                    ...(storeReport.length > 0 ? ['', ...storeReport] : [])
                ];
                return lines.join('\n');
            }
        }
    ];
}

module.exports = { createLibraryReferenceTools, compareVersions, libraryNames };
