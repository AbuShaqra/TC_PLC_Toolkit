/**
 * @file resources.js
 * @description What the TC Toolkit MCP server tells an agent besides its tools (roadmap R16): the
 * instructions sent on connect, the resources (the project guide whole and per section, the build
 * guide, the object tree) and the prompts.
 *
 * The guide has one source, `templates/twincat-project-CLAUDE.md`, written for an agent that edits
 * the files by hand. It is served unchanged with a short preface that says to act through the tools
 * here; the guide explains why.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const TEMPLATES = path.join(__dirname, '..', '..', 'templates');
const GUIDE_FILE = path.join(TEMPLATES, 'twincat-project-CLAUDE.md');
const BUILD_GUIDE_FILE = path.join(TEMPLATES, 'build_plc_project.md');

/** @type {{guide: string, build: string, objects: string}} */
const URI = Object.freeze({
    guide: 'tc-toolkit://guide/project',
    build: 'tc-toolkit://guide/build',
    objects: 'tc-toolkit://project/objects'
});

/** Sent with the `initialize` result. */
const INSTRUCTIONS = [
    'TC Toolkit: the engine of the TC Toolkit editor, for Beckhoff TwinCAT 3 PLC projects (Structured Text inside XML object files).',
    '',
    'Rules:',
    '- Read and navigate PLC code through these tools: list_projects, list_objects, read_object (pane-local line numbers and the file version), diagnostics, find_symbol, references, hover.',
    '- Review changes through list_st_changes and st_diff: they show the Structured Text of the repository\'s changed objects (the working tree against HEAD, a revision or the index) with XML metadata stripped.',
    '- Tests: write them with write_test into sidecar *.test.st files (never .Tc* or the .plcproj), list them with list_tests, and run them with run_tests. run_tests compiles and runs them with g++, and is refused unless the user enabled tcToolkit.mcp.allowTestRun in their VS Code user settings; never change that setting yourself. The project guide\'s Unit tests section has the syntax.',
    '- Change PLC code only through write_object, create_object, create_member, create_folder and delete. Never write a .TcPOU, .TcGVL, .TcDUT, .TcIO or .plcproj file directly: TwinCAT owns the XML wrapper (GUIDs, LineIds, registration), and these tools keep it intact and the .plcproj in step.',
    '- write_object requires expected_version: pass the version read_object printed. A write refused because the file changed: read it again and redo the change on the current text.',
    '- A write refused because the user has unsaved edits in the editor: ask the user to save or discard them. Never write the file another way.',
    '- delete is permanent (no trash): be sure, and say what you deleted.',
    '- A name the checks cannot resolve is usually a library symbol, not a bug. list_libraries, find_library_symbol, get_library, get_library_symbol and suggest_libraries read the public library stub packs: declarations only, with no behaviour. For a library suggest_libraries marks as not installed, when tcpkg is located the answer also includes the tcpkg command that installs it (or the tcpkg list term when its package is unknown), and otherwise a note to set tcToolkit.libraries.tcpkgPath: show that command to the user and never run it yourself.',
    '- Add an installed library to a project with add_library_reference (title or namespace, an optional installed version to pin it, and a namespace when the archive has none). It only writes the .plcproj reference; it never installs anything and never runs tcpkg. Reload the project in XAE afterwards.',
    '- Rename is not available here. A rename is never a find-and-replace: it reaches visualizations, task configs and other projects.',
    '- Run diagnostics after a change. Its findings are advisory: the compiler check decides.',
    '- Run compile (the bundled compiler\'s language check; no C++, nothing built) before you say a change is done, and fix the errors it reports.',
    '- Build with XAE Shell (xae_build) only when the user asks for one: it is off unless the user turned on its setting, and it runs on Windows with TwinCAT XAE only. Never turn the setting on yourself. Where TC Toolkit or your client can ask, the user confirms each build: in a dialog in their VS Code window, otherwise in a "Build now" checkbox; if a build comes back not confirmed or declined, tell the user they can confirm it when asked, or turn off tcToolkit.mcp.confirmXaeBuild in their VS Code user settings; never change that one yourself either.',
    '- create_project makes a new solution with one PLC project from the bundled templates; install_agent_guide and install_build_script copy the project guide and the headless build script into the project. None of them overwrites a file.',
    '',
    `The project guide is the resource ${URI.guide} (also one resource per section, ${URI.guide}/<section>); the build guide is ${URI.build}; the object tree is ${URI.objects}.`
].join('\n');

/** Prepended to the guide when it is served. */
const GUIDE_PREFACE = [
    '> **Served by the TC Toolkit MCP server.** This guide was written for an agent that edits the files by hand.',
    '> In this session, do what it describes through the server\'s tools instead, and never edit the XML or the',
    '> `.plcproj` directly; read the guide for *why* the rules exist. Where a tool does not exist yet, tell the user.',
    '',
    ''
].join('\n');

/**
 * A heading's resource slug: lower case, runs of anything but letters and digits made one `-`.
 * @param {string} heading
 * @returns {string}
 */
function sectionSlug(heading) {
    return heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/**
 * The guide's `##` sections, in order, each with its slug and full text (heading included).
 * @param {string} text
 * @returns {Array<{slug: string, title: string, text: string}>}
 */
function guideSections(text) {
    const lines = text.split('\n');
    const sections = [];
    let current = null;
    let inFence = false;
    for (const line of lines) {
        if (/^\s*```/.test(line)) inFence = !inFence;
        const m = !inFence && /^## (.+?)\s*$/.exec(line);
        if (m) {
            current = { slug: sectionSlug(m[1]), title: m[1], lines: [line] };
            sections.push(current);
        } else if (current) {
            current.lines.push(line);
        }
    }
    return sections.map(s => ({ slug: s.slug, title: s.title, text: s.lines.join('\n').trimEnd() + '\n' }));
}

/** @returns {string} The guide as served: preface plus the file. */
const readGuide = () => GUIDE_PREFACE + fs.readFileSync(GUIDE_FILE, 'utf8');

/**
 * The resources the server lists.
 * @returns {Array<{uri: string, name: string, title: string, description: string, mimeType: string}>}
 */
function listResources() {
    const resources = [
        { uri: URI.guide, name: 'project-guide', title: 'PLC project guide', description: 'The file formats, the XML anatomy, the edit rules and the Structured Text facts that bite. Read before changing code.', mimeType: 'text/markdown' },
        { uri: URI.build, name: 'build-guide', title: 'Building a PLC project', description: 'How a PLC project is built with XAE Shell from the command line, and what the build script does.', mimeType: 'text/markdown' },
        { uri: URI.objects, name: 'project-objects', title: 'Project object tree', description: 'Every PLC project under the root: folders, object files, virtual folders and components with their ids.', mimeType: 'text/plain' }
    ];
    for (const s of guideSections(fs.readFileSync(GUIDE_FILE, 'utf8'))) {
        resources.push({ uri: `${URI.guide}/${s.slug}`, name: `project-guide-${s.slug}`, title: `Guide: ${s.title}`, description: `One section of the PLC project guide: ${s.title}.`, mimeType: 'text/markdown' });
    }
    return resources;
}

/**
 * Reads a resource.
 * @param {string} uri
 * @param {() => Promise<string>} objectTreeText The object tree of every project under the root.
 * @returns {Promise<{mimeType: string, text: string}|null>} Null for an unknown uri.
 */
async function readResource(uri, objectTreeText) {
    if (uri === URI.guide) return { mimeType: 'text/markdown', text: readGuide() };
    if (uri === URI.build) return { mimeType: 'text/markdown', text: fs.readFileSync(BUILD_GUIDE_FILE, 'utf8') };
    if (uri === URI.objects) return { mimeType: 'text/plain', text: await objectTreeText() };
    if (uri.startsWith(URI.guide + '/')) {
        const slug = uri.slice(URI.guide.length + 1);
        const s = guideSections(fs.readFileSync(GUIDE_FILE, 'utf8')).find(x => x.slug === slug);
        return s ? { mimeType: 'text/markdown', text: GUIDE_PREFACE + s.text } : null;
    }
    return null;
}

/** The prompts the server offers. */
const PROMPTS = [
    {
        name: 'review-plc-change',
        title: 'Review a PLC change',
        description: 'Checks the PLC code after a change: language diagnostics on the changed objects, the compiler check, then a short summary.',
        arguments: [{ name: 'path', description: 'An object file that changed (optional; default: the whole project).', required: false }]
    },
    {
        name: 'add-function-block',
        title: 'Add a function block',
        description: 'Creates a function block in a PLC project, registered in the .plcproj, with its interface and code, then checks it.',
        arguments: [
            { name: 'name', description: 'The function block\'s name (FB_…).', required: true },
            { name: 'purpose', description: 'What it should do.', required: false },
            { name: 'folder', description: 'The project folder to put it in (optional; default: ask, or the POUs folder).', required: false }
        ]
    }
];

/**
 * A prompt's messages.
 * @param {string} name
 * @param {Object} args
 * @returns {{description: string, messages: Array<Object>}|null}
 */
function getPrompt(name, args) {
    if (name === 'add-function-block') return addFunctionBlockPrompt(args || {});
    if (name !== 'review-plc-change') return null;
    const target = args && typeof args.path === 'string' && args.path ? `the object file ${args.path}` : 'the whole project';
    return {
        description: PROMPTS[0].description,
        messages: [{
            role: 'user',
            content: {
                type: 'text',
                text: [
                    `Review the PLC change in ${target} with the tc-toolkit tools:`,
                    `1. Run \`diagnostics\` on ${target}.`,
                    '2. For each finding, read the code around it with `read_object` and use `hover` / `find_symbol` to check the names involved. Remember the findings are advisory: an unresolved name is usually a library symbol.',
                    '3. Run `compile` on the project that holds it: the compiler check decides. Its errors are real; a diagnostics finding it does not confirm is advisory only.',
                    '4. Summarize: what is wrong, where (file, component, pane, line), and the fix you propose. Do not edit the XML files directly.'
                ].join('\n')
            }
        }]
    };
}

/**
 * The add-function-block prompt's messages.
 * @param {Object} args
 * @returns {{description: string, messages: Array<Object>}}
 */
function addFunctionBlockPrompt(args) {
    const name = typeof args.name === 'string' && args.name ? args.name : 'FB_New';
    const purpose = typeof args.purpose === 'string' && args.purpose ? args.purpose : 'ask the user what it should do before writing any code';
    const folder = typeof args.folder === 'string' && args.folder ? `the folder ${args.folder}` : 'the folder the user names (else the project\'s POUs folder, as list_objects shows it)';
    return {
        description: PROMPTS[1].description,
        messages: [{
            role: 'user',
            content: {
                type: 'text',
                text: [
                    `Add the function block ${name} with the tc-toolkit tools. Purpose: ${purpose}.`,
                    '1. Run `list_projects`, then `list_objects` on the project, to find the folder and see the naming in use. Read the guide resource section on Structured Text if unsure of a rule.',
                    `2. Use \`find_symbol\` to check that ${name} does not exist yet.`,
                    `3. \`create_object\` with kind FUNCTION_BLOCK, name ${name}, in ${folder}: give the declaration (FUNCTION_BLOCK ${name}, its VAR_INPUT / VAR_OUTPUT / VAR) and the implementation in the same call.`,
                    '4. Add methods and properties with `create_member` when the design needs them (a get-only property is `accessors: get`).',
                    '5. Run `diagnostics` on the new file and fix what it finds with `write_object` (pass the version read_object printed). Its findings are advisory: an unresolved name is usually a library symbol.',
                    '6. Run `compile` on the project and fix every error it reports the same way.',
                    '7. Summarize what you created (file, members, .plcproj entry) and anything the user must still do (call it from a program, add it to a task).'
                ].join('\n')
            }
        }]
    };
}

module.exports = { URI, INSTRUCTIONS, GUIDE_PREFACE, sectionSlug, guideSections, listResources, readResource, PROMPTS, getPrompt };
