/**
 * @file setupTools.js
 * @description The setup tools of the TC Toolkit MCP server (roadmap R16, phase 5):
 *   - `create_project`: a new solution with one PLC project, from the templates the extension's
 *     "Create New Project" uses (`projectTemplate.createProject`: fresh GUIDs, every file created
 *     exclusively, everything this call created removed again on failure);
 *   - `install_agent_guide`: `templates/twincat-project-CLAUDE.md` into the project as `CLAUDE.md` or
 *     `AGENTS.md`;
 *   - `install_build_script`: `templates/build_plc_project.{ps1,bat,md}` and
 *     `test-resolve-twincat-target.ps1` into a folder of the project (default `Scripts/`, where the
 *     script's own fallback expects to sit one level under the repository root).
 *
 * None of them overwrites anything. The guide that already exists is not touched: the tool returns
 * the template text for the agent to merge. A build-script file that exists is skipped and named.
 * Every path is confined to the root; `create_project` may also run before any project exists, in the
 * folder the server was started in (`creationRoot`, never the home directory or a filesystem root) —
 * then only with an explicit `location`, since nobody named that folder.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { TEMPLATE_VERSIONS, createProject, checkTarget, templateDirFor, PLC_SUFFIX } = require('../projectTemplate');
const { CoreError } = require('../core/errors');
const { confineToRoot } = require('../core/project');
const { displayPath } = require('./scope');

/** The extension's root (this file is `src/mcp/setupTools.js`). */
const EXTENSION_ROOT = path.join(__dirname, '..', '..');
/** The guide's file names an agent reads. */
const GUIDE_NAMES = ['CLAUDE.md', 'AGENTS.md'];
/** The build-script files, copied as named. */
const BUILD_FILES = ['build_plc_project.ps1', 'build_plc_project.bat', 'build_plc_project.md', 'test-resolve-twincat-target.ps1'];
/** Where the build script goes by default (it finds the repository root by walking up to `.git`). */
const DEFAULT_SCRIPT_FOLDER = 'Scripts';

/**
 * @typedef {import('./tools').ToolEnv & {
 *   creationRoot?: () => Promise<{root: string, named: boolean}|null>,
 *   projectsChanged?: () => void,
 *   extensionRoot?: string
 * }} SetupEnv The read tools' env, plus the folder `create_project` may write in when no project
 *   exists yet, a hook told when one was created, and (tests) another extension root.
 */

/**
 * A folder argument inside the root (default the root), created if missing.
 * @param {string} root
 * @param {unknown} folder
 * @param {string} [fallback] Relative default.
 * @returns {string}
 */
function folderIn(root, folder, fallback = '') {
    const rel = typeof folder === 'string' && folder.trim() !== '' ? folder.trim() : fallback;
    const abs = rel ? confineToRoot(root, rel) : root;
    if (fs.existsSync(abs) && !fs.statSync(abs).isDirectory()) throw new CoreError('bad-path', `${displayPath(root, abs)} is a file, not a folder.`);
    return abs;
}

/**
 * The setup tools.
 * @param {SetupEnv} env
 * @returns {Array<{name: string, description: string, inputSchema: Object, run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createSetupTools(env) {
    const extensionRoot = env.extensionRoot || EXTENSION_ROOT;
    const templatesRoot = path.join(extensionRoot, 'resources', 'templates');
    const guideTemplate = path.join(extensionRoot, 'templates', 'twincat-project-CLAUDE.md');
    /** @returns {Promise<{root: string, named: boolean}>} */
    const writableRoot = async () => {
        const r = env.creationRoot ? await env.creationRoot() : { root: await env.root(), named: true };
        if (!r) {
            throw new CoreError('no-root', 'No folder to create the project in. Start the server with --root <dir>, or in the folder the project should go in '
                + '(not the home directory or a filesystem root).');
        }
        return r;
    };

    return [
        {
            name: 'create_project',
            description: 'Creates a new solution with one PLC project (named <name>_PLC) from the templates of the TC Toolkit editor\'s "Create New Project": '
                + 'fresh GUIDs, a PLC project with MAIN, ready to open in TwinCAT XAE. It never writes into a folder that already holds a solution, and '
                + 'never overwrites a file. The solution goes into <location>/<name>/.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'Solution name: letters, digits and underscores, starting with a letter.' },
                    version: { type: 'string', enum: TEMPLATE_VERSIONS.map(v => v.id), description: `TwinCAT version. Default: ${TEMPLATE_VERSIONS[0].id}.` },
                    location: { type: 'string', description: 'Folder (inside the root) the solution folder is made in. Default: the root; required when the server has no project root (ask the user where).' }
                },
                required: ['name'],
                additionalProperties: false
            },
            run: async (args) => {
                const where = await writableRoot();
                const root = where.root;
                if (!where.named && !(typeof args.location === 'string' && args.location.trim() !== '')) {
                    throw new CoreError('needs-location', `This server has no project root (no --root, no MCP root, no project in its working directory ${root}). `
                        + 'Pass `location` (a folder inside the working directory, "." for the working directory itself) once the user has said where the project goes. Nothing was created.');
                }
                const name = typeof args.name === 'string' ? args.name.trim() : '';
                if (!name) throw new CoreError('bad-argument', '`name` is required.');
                const version = typeof args.version === 'string' && args.version ? args.version : TEMPLATE_VERSIONS[0].id;
                if (!TEMPLATE_VERSIONS.some(v => v.id === version)) {
                    throw new CoreError('bad-argument', `Unknown TwinCAT version "${version}". Choose one of ${TEMPLATE_VERSIONS.map(v => v.id).join(', ')}.`);
                }
                const location = folderIn(root, args.location);
                if (!fs.existsSync(location)) throw new CoreError('bad-path', `${displayPath(root, location)} does not exist.`);
                const check = checkTarget({ location, name });
                if (!check.ok) throw new CoreError('refused', `${(check.reason || 'The project cannot be created there.').split(root).join('<root>')} Nothing was created.`);
                // The target folder itself must stay inside the root too (a name cannot hold a separator, but a link could).
                confineToRoot(root, check.targetDir);
                let created;
                try {
                    created = createProject({ templateDir: templateDirFor(templatesRoot, version), location, name });
                } catch (e) {
                    throw new CoreError('create-failed', `The project could not be created (${e && e.message ? e.message : e}). Nothing was left behind.`);
                }
                if (env.projectsChanged) env.projectsChanged();
                const files = created.files.map(f => `  + ${displayPath(root, f)}`).sort();
                return [
                    `Created the solution ${displayPath(root, created.slnPath)} (${TEMPLATE_VERSIONS.find(v => v.id === version).label}) with the PLC project `
                        + `${name}${PLC_SUFFIX} (${displayPath(root, created.plcprojPath)}).`,
                    `Files created (${files.length}):`,
                    ...files,
                    'Next: list_objects shows its objects; create_object adds POUs. install_agent_guide and install_build_script add the guide and the build script.'
                ].join('\n');
            }
        },
        {
            name: 'install_agent_guide',
            description: 'Writes the TC Toolkit project guide (the file formats, the edit rules, the Structured Text facts that bite; the resource '
                + 'tc-toolkit://guide/project without its MCP preface) into the project as CLAUDE.md or AGENTS.md, so agents that edit by hand know them too. '
                + 'It never overwrites: when the file exists, nothing is written and the guide\'s text is returned for you to merge into that file '
                + '(through your own file editing, since it is not a PLC object file).',
            inputSchema: {
                type: 'object',
                properties: {
                    file: { type: 'string', enum: GUIDE_NAMES, description: 'CLAUDE.md (Claude Code) or AGENTS.md (most other agents). Default: CLAUDE.md.' },
                    folder: { type: 'string', description: 'Folder inside the root. Default: the root.' }
                },
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const name = typeof args.file === 'string' && args.file ? args.file : GUIDE_NAMES[0];
                if (!GUIDE_NAMES.includes(name)) throw new CoreError('bad-argument', `\`file\` must be one of ${GUIDE_NAMES.join(', ')}.`);
                const folder = folderIn(root, args.folder);
                const target = confineToRoot(root, path.join(folder, name));
                const text = fs.readFileSync(guideTemplate, 'utf8');
                if (fs.existsSync(target)) {
                    return [`${displayPath(root, target)} exists already; nothing was written. Merge the guide below into it, keeping what the file already says `
                        + '(the project\'s own rules win where they differ). The guide, verbatim:', '', text].join('\n');
                }
                fs.mkdirSync(folder, { recursive: true });
                try {
                    fs.writeFileSync(target, text, { flag: 'wx' });
                } catch (e) {
                    if (e && e.code === 'EEXIST') throw new CoreError('refused', `${displayPath(root, target)} appeared meanwhile; nothing was written. Call install_agent_guide again.`);
                    throw e;
                }
                return `Wrote ${displayPath(root, target)} (${text.split('\n').length} lines): the TC Toolkit project guide. Nothing else was changed.`;
            }
        },
        {
            name: 'install_build_script',
            description: 'Copies the headless XAE build script (build_plc_project.ps1, its .bat wrapper, its argument reference build_plc_project.md, and '
                + 'test-resolve-twincat-target.ps1, the COM-free tests of its version logic) into a folder of the project, so the user or CI can build '
                + 'without VS Code. It never overwrites: a file that exists is skipped and named. Copying it builds nothing.',
            inputSchema: {
                type: 'object',
                properties: { folder: { type: 'string', description: `Folder inside the root. Default: ${DEFAULT_SCRIPT_FOLDER}/ under the root.` } },
                additionalProperties: false
            },
            run: async (args) => {
                const root = await env.root();
                const folder = folderIn(root, args.folder, DEFAULT_SCRIPT_FOLDER);
                fs.mkdirSync(folder, { recursive: true });
                const written = [];
                const skipped = [];
                for (const f of BUILD_FILES) {
                    const target = confineToRoot(root, path.join(folder, f));
                    try {
                        fs.copyFileSync(path.join(extensionRoot, 'templates', f), target, fs.constants.COPYFILE_EXCL);
                        written.push(displayPath(root, target));
                    } catch (e) {
                        if (e && e.code === 'EEXIST') skipped.push(displayPath(root, target));
                        else throw e;
                    }
                }
                const out = [`Build script in ${displayPath(root, folder)}: ${written.length} file(s) written, ${skipped.length} skipped because they exist.`];
                for (const w of written) out.push(`  + ${w}`);
                for (const s of skipped) out.push(`  = ${s} (exists; not changed)`);
                out.push(`Use: powershell -NoProfile -ExecutionPolicy Bypass -File ${displayPath(root, path.join(folder, BUILD_FILES[0]))} [<solution>] `
                    + '(Windows with TwinCAT XAE; see build_plc_project.md). It finds the repository root by walking up to .git.');
                return out.join('\n');
            }
        }
    ];
}

module.exports = { createSetupTools, GUIDE_NAMES, BUILD_FILES, DEFAULT_SCRIPT_FOLDER };
