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
    '- Read and navigate PLC code through these tools: list_projects, list_objects, read_object (pane-local line numbers), diagnostics, find_symbol, references, hover.',
    '- Never write a .TcPOU, .TcGVL, .TcDUT, .TcIO or .plcproj file directly: TwinCAT owns the XML wrapper (GUIDs, LineIds, registration). This server has no write tools yet; if a change is needed, tell the user what to change and where.',
    '- A name the checks cannot resolve is usually a library symbol, not a bug.',
    '- Rename is not available here. A rename is never a find-and-replace: it reaches visualizations, task configs and other projects.',
    '- Run diagnostics after a change. Its findings are advisory: the compiler check decides.',
    '- Build with XAE Shell only when the user asks for one.',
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
        description: 'Checks the PLC code after a change: language diagnostics on the changed objects, then a short summary.',
        arguments: [{ name: 'path', description: 'An object file that changed (optional; default: the whole project).', required: false }]
    }
];

/**
 * A prompt's messages.
 * @param {string} name
 * @param {Object} args
 * @returns {{description: string, messages: Array<Object>}|null}
 */
function getPrompt(name, args) {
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
                    '3. Summarize: what is wrong, where (file, component, pane, line), and the fix you propose. Do not edit the XML files directly.'
                ].join('\n')
            }
        }]
    };
}

module.exports = { URI, INSTRUCTIONS, GUIDE_PREFACE, sectionSlug, guideSections, listResources, readResource, PROMPTS, getPrompt };
