/**
 * @file mcpConfig.js
 * @description The per-user MCP folder the extension and the MCP server share (roadmap R16, phase 5):
 * `config.json`, which the extension writes, and the stable launcher `launch.js` that every MCP client
 * config points at.
 *
 * The folder is `~/.tc-toolkit/mcp`, or the `TC_TOOLKIT_MCP_DIR` environment variable when set (tests
 * point it at a temporary folder). It also holds the unsaved-edit state (`core/unsavedEdits`) and the
 * XAE build locks (`core/xaeLock`).
 *
 * `config.json` records the extension install the launcher loads the server from, the extension
 * version, the window that wrote it (its workspace folders, its process id, a timestamp) and the
 * settings the server reads (`src/mcp/settings.js`: in front of the server's environment). It is per
 * user: the last window to activate, or to change a setting, wins. Client configs never name the
 * versioned extension folder: they name the launcher, which reads `installPath` from here.
 *
 * The launcher is written by the extension (same text every time, rewritten only when it differs). It
 * is self-contained on purpose — it cannot require anything from an install it has not found yet.
 *
 * Trust: the launcher runs the JavaScript under `installPath`, so whoever can write this folder decides
 * what every connected agent runs. `~/.tc-toolkit` is the user's to protect, like the client configs.
 * `TC_TOOLKIT_MCP_DIR` moves the whole folder — config.json, the unsaved-edit state and the XAE locks
 * — so a server started with it pointed elsewhere has none of those protections.
 *
 * Deliberately free of `vscode`: the extension's publisher (src/commands/mcpCommands.js) and the
 * server both use it, and the harnesses run it under plain Node.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic } = require('./fsio');

/** The config format; a reader treats another version as no config. */
const CONFIG_VERSION = 1;
/** The file names inside {@link mcpDir}. */
const CONFIG_FILE = 'config.json';
const LAUNCHER_FILE = 'launch.js';
/** The server, relative to an extension install. */
const SERVER_REL = ['src', 'mcp', 'server.js'];
/** The oldest Node major the server is run with (the launcher checks it, Connect probes for it). */
const MIN_SERVER_NODE_MAJOR = 18;

/**
 * @typedef {Object} McpConfig
 * @property {number} version {@link CONFIG_VERSION}.
 * @property {string} installPath The extension install (its root folder).
 * @property {string} extensionVersion
 * @property {string} window The writing window's workspace folders, for messages.
 * @property {number} pid The writing extension host's process id.
 * @property {string} written ISO timestamp.
 * @property {Object<string, string|boolean|number|string[]>} settings `tcToolkit.*` key → value: the gate
 *   `tcToolkit.mcp.allowXaeBuild` and the confirmation `tcToolkit.mcp.confirmXaeBuild` always (from the
 *   user settings), every other key only when the user
 *   set it in VS Code (so a key left at its default does not hide the server's environment).
 * @property {{memberAccess: boolean, callArguments: boolean, declarationTypes: boolean, typeCompatibility: boolean}} [diagnostics]
 *   What the extension pushes to its language server (`custom/setDiagnosticsConfig`).
 */

/**
 * The shared folder.
 * @param {NodeJS.ProcessEnv|Object<string, string|undefined>} [env]
 * @returns {string}
 */
function mcpDir(env = process.env) {
    return env.TC_TOOLKIT_MCP_DIR ? path.resolve(env.TC_TOOLKIT_MCP_DIR) : path.join(os.homedir(), '.tc-toolkit', 'mcp');
}

/** @param {string} dir {@link mcpDir}. @returns {string} */
const configPath = (dir) => path.join(dir, CONFIG_FILE);
/** @param {string} dir {@link mcpDir}. @returns {string} */
const launcherPath = (dir) => path.join(dir, LAUNCHER_FILE);
/** @param {string} installPath @returns {string} */
const serverEntryOf = (installPath) => path.join(installPath, ...SERVER_REL);

/**
 * Reads `config.json`.
 * @param {string} dir {@link mcpDir}.
 * @returns {{config: McpConfig|null, problem?: string}} `config` null when there is none (no problem
 *   then) or it cannot be used (`problem` says why).
 */
function readMcpConfig(dir) {
    const file = configPath(dir);
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
        return /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? { config: null } : { config: null, problem: `${file} cannot be read (${e.message})` };
    }
    let data;
    try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return { config: null, problem: `${file} is not valid JSON (${e.message})` }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { config: null, problem: `${file} does not hold an object` };
    if (data.version !== CONFIG_VERSION) return { config: null, problem: `${file} is of format ${JSON.stringify(data.version)}, not ${CONFIG_VERSION}` };
    if (typeof data.installPath !== 'string' || !data.installPath) return { config: null, problem: `${file} names no install` };
    if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) data.settings = {};
    return { config: /** @type {McpConfig} */ (data) };
}

/**
 * Writes `config.json` atomically (a reader never sees half a file), creating the folder.
 * @param {string} dir
 * @param {Omit<McpConfig, 'version'>} config
 * @returns {string} The file written.
 */
function writeMcpConfig(dir, config) {
    fs.mkdirSync(dir, { recursive: true });
    const file = configPath(dir);
    /** @type {McpConfig} */
    const data = Object.assign({ version: CONFIG_VERSION }, config);
    writeFileAtomic(file, JSON.stringify(data, null, 2) + '\n');
    return file;
}

/**
 * How results and messages name the settings' origin: the window that wrote `config.json` and when.
 * @param {McpConfig} config
 * @returns {string}
 */
function describeConfigOrigin(config) {
    const when = typeof config.written === 'string' ? config.written.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC') : 'an unknown time';
    return `the VS Code window on ${config.window || '(no folder)'} (TC Toolkit ${config.extensionVersion || '?'}), at ${when}`;
}

/**
 * The launcher's text. It finds `config.json` beside itself, checks that this Node is new enough and
 * that the recorded install still holds the server, and runs the server in this process with the
 * launcher's own arguments. When the recorded install is gone (an update replaced its versioned
 * folder), it uses a copy of the same extension (the recorded folder's `publisher.name-` prefix) of
 * the same or a newer version — never an older one: the newest in the recorded install's own
 * extensions folder, with a one-line stderr note; failing that, the newest in `$VSCODE_EXTENSIONS`,
 * `~/.vscode`, `~/.vscode-insiders`, `~/.cursor` or `~/.vscode-server` `/extensions` (another editor's
 * copy), with a loud WARNING naming it. Every failure is one clear stderr message and exit 1.
 * @returns {string}
 */
function launcherSource() {
    return `#!/usr/bin/env node
// TC Toolkit MCP launcher, written by the TC Toolkit VS Code extension. Do not edit: it is rewritten.
// MCP client configs point here, so they never name a versioned extension folder. It reads
// config.json beside this file (written by the extension on activation) and starts the server of
// the install recorded there:  node launch.js [--root <dir>]
'use strict';
const fs = require('fs');
const path = require('path');
const fail = (text) => { process.stderr.write('[tc-toolkit] ' + text + '\\n'); process.exit(1); };
const major = Number(String(process.versions.node).split('.')[0]);
if (!(major >= ${MIN_SERVER_NODE_MAJOR})) {
    fail('this runtime is Node ' + process.versions.node + '; the TC Toolkit MCP server needs Node ${MIN_SERVER_NODE_MAJOR} or newer. '
        + 'Point the client at a newer node, or use "TC Toolkit: Connect AI Agent..." in VS Code to write the entry again.');
}
const configFile = path.join(__dirname, '${CONFIG_FILE}');
let config;
try {
    config = JSON.parse(fs.readFileSync(configFile, 'utf8').replace(/^\\uFEFF/, ''));
} catch (e) {
    fail('cannot read ' + configFile + ' (' + e.message + '). Start VS Code with the TC Toolkit extension once '
        + '(open a TwinCAT project folder): it writes this file. Then restart this MCP server.');
}
if (!config || config.version !== ${CONFIG_VERSION} || typeof config.installPath !== 'string' || !config.installPath) {
    fail(configFile + ' is not a TC Toolkit config of format ${CONFIG_VERSION}. Start VS Code with the TC Toolkit extension once to rewrite it, then restart this MCP server.');
}
const serverOf = (dir) => path.join(dir, ${SERVER_REL.map(s => `'${s}'`).join(', ')});
// A copy of the same extension (same publisher.name folder prefix as the recorded install) that an
// update put in place of the recorded folder: never an older version; the recorded editor's own
// extensions folder first, another editor's only with a loud note.
const findReplacement = () => {
    const m = /^(.*-)(\\d+)\\.(\\d+)\\.(\\d+)(?:-[^\\\\/]*)?$/.exec(path.basename(config.installPath));
    if (!m) return null;
    const prefix = m[1];
    const recorded = [Number(m[2]), Number(m[3]), Number(m[4])];
    const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const own = path.dirname(config.installPath);
    const home = require('os').homedir();
    const roots = [own, process.env.VSCODE_EXTENSIONS, path.join(home, '.vscode', 'extensions'), path.join(home, '.vscode-insiders', 'extensions'),
        path.join(home, '.cursor', 'extensions'), path.join(home, '.vscode-server', 'extensions')].filter(Boolean);
    let best = null;
    let older = null;
    for (const root of roots) {
        let names = [];
        try { names = fs.readdirSync(root); } catch (e) { continue; }
        for (const name of names) {
            if (!name.startsWith(prefix)) continue;
            const v = /^(\\d+)\\.(\\d+)\\.(\\d+)(?:-[^\\\\/]*)?$/.exec(name.slice(prefix.length));
            if (!v) continue;
            const dir = path.join(root, name);
            if (!fs.existsSync(serverOf(dir))) continue;
            const key = [Number(v[1]), Number(v[2]), Number(v[3])];
            if (cmp(key, recorded) < 0) { older = older || dir; continue; }
            const sameEditor = path.resolve(root) === path.resolve(own);
            // The recorded editor's folder wins over any other; within one kind, the newest.
            if (!best || (sameEditor && !best.sameEditor) || (sameEditor === best.sameEditor && cmp(key, best.key) > 0)) best = { dir, key, sameEditor };
        }
    }
    return { best, older };
};
let server = serverOf(config.installPath);
if (!fs.existsSync(server)) {
    const found = findReplacement();
    const gone = 'the TC Toolkit install recorded in ' + configFile + ' is gone: ' + config.installPath + ' (version ' + (config.extensionVersion || '?') + ')';
    const fix = 'Start VS Code with the TC Toolkit extension once (open a TwinCAT project folder): it records its current install. Then restart this MCP server.';
    if (!found || !found.best) {
        fail(gone + ' holds no MCP server, and no copy of the same or a newer version was found'
            + (found && found.older ? ' (only an older one, ' + found.older + ', which is not used)' : '') + '. ' + fix);
    }
    if (found.best.sameEditor) {
        process.stderr.write('[tc-toolkit] ' + gone + '; using ' + found.best.dir + ' from the same extensions folder.\\n');
    } else {
        process.stderr.write('[tc-toolkit] WARNING: ' + gone + ', and its extensions folder has no newer copy. USING ANOTHER EDITOR\\'S COPY: '
            + found.best.dir + '. ' + fix + '\\n');
    }
    server = serverOf(found.best.dir);
}
require(server).run(process.argv.slice(2));
`;
}

/**
 * Writes the launcher when it is missing or differs.
 * @param {string} dir {@link mcpDir}.
 * @returns {{path: string, changed: boolean}}
 */
function installLauncher(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const file = launcherPath(dir);
    const text = launcherSource();
    let current = null;
    try { current = fs.readFileSync(file, 'utf8'); } catch (_) { /* missing */ }
    if (current === text) return { path: file, changed: false };
    writeFileAtomic(file, text);
    return { path: file, changed: true };
}

/**
 * The `settings` object of `config.json`, from VS Code's configuration: each user-scope key always,
 * from the user (global) scope alone — its safe value unless that scope holds the other boolean (a
 * workspace's settings, which an agent can edit, never loosen it): the gate `tcToolkit.mcp.allowXaeBuild`
 * is on only for a user `true`, the confirmation `tcToolkit.mcp.confirmXaeBuild` off only for a user
 * `false`. Every other key only when the user set it somewhere, with its effective value.
 * @param {string[]} keys The keys the server reads (`src/mcp/settings.js` `configKeys`).
 * @param {string|Readonly<Record<string, boolean>>} userScope The user-scope keys with their safe values
 *   (`src/mcp/settings.js` `USER_SCOPE_SETTINGS`); a single key name means that key, safe value `false`.
 * @param {(key: string) => ({globalValue?: unknown, workspaceValue?: unknown, workspaceFolderValue?: unknown}|undefined)} inspect
 * @param {(key: string) => unknown} get The effective value.
 * @returns {Object<string, string|boolean|number|string[]>}
 */
function settingsForConfig(keys, userScope, inspect, get) {
    /** @type {Readonly<Record<string, boolean>>} */
    // A bare key (the old form) still keeps the XAE confirmation user-scope, on unless the user turns it off.
    const safe = typeof userScope === 'string' ? { [userScope]: false, 'tcToolkit.mcp.confirmXaeBuild': true } : userScope;
    /** @type {Object<string, string|boolean|number|string[]>} */
    const out = {};
    for (const key of keys) {
        const ins = inspect(key) || {};
        if (Object.prototype.hasOwnProperty.call(safe, key)) {
            out[key] = ins.globalValue === !safe[key] ? !safe[key] : safe[key];
            continue;
        }
        if (ins.globalValue === undefined && ins.workspaceValue === undefined && ins.workspaceFolderValue === undefined) continue;
        const v = get(key);
        if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number'
            || (Array.isArray(v) && v.every((item) => typeof item === 'string'))) out[key] = v;
    }
    return out;
}

module.exports = {
    CONFIG_VERSION,
    CONFIG_FILE,
    LAUNCHER_FILE,
    MIN_SERVER_NODE_MAJOR,
    mcpDir,
    configPath,
    launcherPath,
    serverEntryOf,
    readMcpConfig,
    writeMcpConfig,
    describeConfigOrigin,
    launcherSource,
    installLauncher,
    settingsForConfig
};
