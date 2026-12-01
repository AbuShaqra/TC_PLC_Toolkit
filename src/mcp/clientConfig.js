/**
 * @file clientConfig.js
 * @description What "TC Toolkit: Connect AI Agent…" writes (roadmap R16, phase 5): the MCP clients it
 * knows, where each keeps its server list, and the merge of a `tc-toolkit` entry into that file.
 *
 * Rules, every client alike:
 *   - only the `tc-toolkit` entry is added or replaced; every other server, and every other key of the
 *     file, is kept (JSON is re-serialized with the file's own indent, line ending and BOM);
 *   - writing the same entry again changes nothing (`unchanged`);
 *   - a file that cannot be read as its format is refused, never rewritten (`problem`): the user gets
 *     the entry to paste instead;
 *   - the entry names the stable launcher (`core/mcpConfig.launcherPath`), never a versioned
 *     extension folder.
 *
 * Config locations (as each client documents them, June 2026; re-check when a client moves them):
 *   Claude Code (user)   `~/.claude.json`, `mcpServers`            (what `claude mcp add --scope user` writes)
 *   Claude Code (project) `<folder>/.mcp.json`, `mcpServers`       (shared with the team through git)
 *   Cursor               `~/.cursor/mcp.json`, `mcpServers`
 *   Windsurf             `~/.codeium/windsurf/mcp_config.json`, `mcpServers`
 *   Claude Desktop       `%APPDATA%\Claude\` / `~/Library/Application Support/Claude/` / `~/.config/Claude/`
 *                        `claude_desktop_config.json`, `mcpServers` (no project of its own: the entry gets `--root`)
 *   Codex                `$CODEX_HOME/config.toml` (default `~/.codex/`), table `[mcp_servers.tc-toolkit]`
 *
 * vscode-free: test/test_mcp_connect.js drives it with plain strings.
 */

'use strict';

const path = require('path');

/** The server's name in every client config. */
const ENTRY_NAME = 'tc-toolkit';

/**
 * @typedef {Object} LaunchSpec How a client starts the server.
 * @property {string} command `node`, or VS Code's own executable.
 * @property {string[]} args The launcher first.
 * @property {Object<string, string>} [env] `ELECTRON_RUN_AS_NODE=1` when `command` is VS Code's executable.
 */

/**
 * @typedef {Object} ClientInfo
 * @property {string} id
 * @property {string} label
 * @property {string} detail What the entry does there, for the pick.
 * @property {'json'|'toml'} format
 * @property {boolean} needsFolder The file lives in a workspace folder, or the entry names one (`--root`).
 * @property {boolean} rootArg The entry passes `--root <folder>`.
 */

/** @type {ReadonlyArray<ClientInfo>} */
const CLIENTS = Object.freeze([
    { id: 'claude-code-user', label: 'Claude Code (user)', detail: 'Every Claude Code session on this machine; the server serves the folder Claude Code runs in.', format: 'json', needsFolder: false, rootArg: false },
    { id: 'claude-code-project', label: 'Claude Code (this project)', detail: 'A .mcp.json in the workspace folder, for this project only (it names this machine\'s paths).', format: 'json', needsFolder: true, rootArg: false },
    { id: 'cursor', label: 'Cursor', detail: 'Every Cursor workspace; the server serves the folder Cursor opened.', format: 'json', needsFolder: false, rootArg: false },
    { id: 'windsurf', label: 'Windsurf', detail: 'Every Windsurf workspace; the server serves the folder Windsurf names to it.', format: 'json', needsFolder: false, rootArg: false },
    { id: 'claude-desktop', label: 'Claude Desktop', detail: 'Claude Desktop has no project folder: the entry serves the chosen workspace folder.', format: 'json', needsFolder: true, rootArg: true },
    { id: 'codex', label: 'Codex', detail: 'Every Codex session (config.toml); the server serves the folder Codex runs in.', format: 'toml', needsFolder: false, rootArg: false }
].map(c => Object.freeze(/** @type {ClientInfo} */ (c))));

/**
 * The config file of a client.
 * @param {string} id {@link CLIENTS}.
 * @param {{home: string, platform: string, env: Object<string, string|undefined>, folder?: string}} where
 * @returns {string}
 */
function clientConfigPath(id, where) {
    const px = where.platform === 'win32' ? path.win32 : path.posix;
    const { home, env } = where;
    switch (id) {
        case 'claude-code-user': return px.join(home, '.claude.json');
        case 'claude-code-project':
            if (!where.folder) throw new Error('a workspace folder is needed for a project .mcp.json');
            return px.join(where.folder, '.mcp.json');
        case 'cursor': return px.join(home, '.cursor', 'mcp.json');
        case 'windsurf': return px.join(home, '.codeium', 'windsurf', 'mcp_config.json');
        case 'claude-desktop':
            if (where.platform === 'win32') return px.join(env.APPDATA || px.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
            if (where.platform === 'darwin') return px.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
            return px.join(env.XDG_CONFIG_HOME || px.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
        case 'codex': return px.join(env.CODEX_HOME || px.join(home, '.codex'), 'config.toml');
        default: throw new Error(`unknown client ${id}`);
    }
}

/**
 * The server entry a client gets.
 * @param {string} id
 * @param {LaunchSpec} launch
 * @param {string} [folder] The folder `--root` names, for a client with `rootArg`.
 * @returns {{command: string, args: string[], env?: Object<string, string>, type?: string}}
 */
function serverEntry(id, launch, folder) {
    const client = CLIENTS.find(c => c.id === id);
    if (!client) throw new Error(`unknown client ${id}`);
    const args = [...launch.args];
    if (client.rootArg) {
        if (!folder) throw new Error(`${client.label} needs a folder for --root`);
        args.push('--root', folder);
    }
    /** @type {{command: string, args: string[], env?: Object<string, string>, type?: string}} */
    const entry = id.startsWith('claude-code') ? { type: 'stdio', command: launch.command, args } : { command: launch.command, args };
    if (launch.env && Object.keys(launch.env).length > 0) entry.env = Object.assign({}, launch.env);
    return entry;
}

/**
 * @typedef {{ok: true, text: string, status: 'added'|'updated'|'unchanged'} | {ok: false, problem: string}} MergeResult
 */

/** Desktop apps: they may not see a shell's PATH (node's absolute path), and they run on the user's own machine. */
const DESKTOP_CLIENTS = new Set(['cursor', 'windsurf', 'claude-desktop']);
/** Paths that change when their tool is upgraded (version managers, VS Code's server). */
const VERSIONED_PATH = /[\\/](?:\.nvm|nvm|\.volta|volta|fnm|\.fnm|\.vscode-server|\.vscode-server-insiders|\.cursor-server|\.windsurf-server|n[\\/]versions)[\\/]/i;

/**
 * How a client starts the server, or why it cannot be given an entry from this window.
 * @param {{node: {path: string, major: number}|null, clientId: string, remoteName?: string, execPath: string,
 *   launcher: string, minMajor: number}} o `node`: the `node` found on PATH; `remoteName`: VS Code's
 *   `env.remoteName` (set in a remote window: WSL, SSH, dev container); `execPath`: this extension host's executable.
 * @returns {{launch: LaunchSpec, note?: string} | {problem: string}}
 */
function chooseLaunch(o) {
    const desktop = DESKTOP_CLIENTS.has(o.clientId);
    if (o.remoteName && desktop) {
        return { problem: `this window runs on a remote machine (${o.remoteName}); a desktop app's config written here would land on that machine, `
            + 'not where the app runs. Run Connect AI Agent from a local window.' };
    }
    const node = o.node && o.node.major >= o.minMajor && !(o.remoteName && /[\\/]\.vscode-server/i.test(o.node.path)) ? o.node : null;
    if (node) {
        const command = desktop ? node.path : 'node';
        const note = desktop && VERSIONED_PATH.test(node.path)
            ? `the entry names ${node.path}, a path that changes when that Node is upgraded; run Connect AI Agent again after an upgrade.` : undefined;
        return note ? { launch: { command, args: [o.launcher] }, note } : { launch: { command, args: [o.launcher] } };
    }
    if (o.remoteName) {
        return { problem: `no Node ${o.minMajor}+ on PATH on the remote machine (${o.remoteName}), and VS Code's own server runtime there changes `
            + 'with every VS Code update. Install Node there, then run Connect AI Agent again.' };
    }
    const launch = { command: o.execPath, args: [o.launcher], env: { ELECTRON_RUN_AS_NODE: '1' } };
    return VERSIONED_PATH.test(o.execPath)
        ? { launch, note: `the entry runs VS Code's own runtime at ${o.execPath}, which changes with VS Code updates; install Node ${o.minMajor}+ or run Connect AI Agent again after an update.` }
        : { launch };
}

/** The one variable of the entry's environment TC Toolkit owns (VS Code's runtime run as Node). */
const OWN_ENV = 'ELECTRON_RUN_AS_NODE';

/**
 * An existing entry updated with the new one: only `command`, `args` and `env.ELECTRON_RUN_AS_NODE`
 * are TC Toolkit's; every other key the user put there (`env` variables, `disabled`, `timeout`, …) is
 * kept. `type` is added only when the entry has none.
 * @param {any} before
 * @param {{command: string, args: string[], env?: Object<string, string>, type?: string}} entry
 * @returns {{ok: true, value: Object} | {ok: false, problem: string}}
 */
function updateEntry(before, entry) {
    if (!before || typeof before !== 'object' || Array.isArray(before)) return { ok: true, value: entry };
    const out = Object.assign({}, before);
    if (entry.type && out.type === undefined) out.type = entry.type;
    out.command = entry.command;
    out.args = entry.args.slice();
    const want = entry.env && entry.env[OWN_ENV];
    if (before.env !== undefined && (!before.env || typeof before.env !== 'object' || Array.isArray(before.env))) {
        if (want) return { ok: false, problem: `its "${ENTRY_NAME}" entry has an "env" that is not an object` };
        return { ok: true, value: out };
    }
    const env = Object.assign({}, before.env || {});
    if (want) env[OWN_ENV] = want;
    else delete env[OWN_ENV];
    if (Object.keys(env).length > 0) out.env = env;
    else delete out.env;
    return { ok: true, value: out };
}

/**
 * Merges the entry into a JSON config's `mcpServers`: added, or an existing `tc-toolkit` entry
 * updated by {@link updateEntry}.
 * @param {string|null} text The file's text, or null when it does not exist.
 * @param {Object} entry {@link serverEntry}.
 * @returns {MergeResult}
 */
function mergeJsonConfig(text, entry) {
    if (text === null || text.replace(/^\uFEFF/, '').trim() === '') {
        return { ok: true, status: 'added', text: JSON.stringify({ mcpServers: { [ENTRY_NAME]: entry } }, null, 2) + '\n' };
    }
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const body = text.slice(bom.length);
    let data;
    try { data = JSON.parse(body); } catch (e) {
        return { ok: false, problem: `it is not valid JSON (${e.message}); comments and trailing commas are not JSON` };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, problem: 'it does not hold a JSON object' };
    if (data.mcpServers !== undefined && (!data.mcpServers || typeof data.mcpServers !== 'object' || Array.isArray(data.mcpServers))) {
        return { ok: false, problem: '"mcpServers" in it is not an object' };
    }
    const before = data.mcpServers && data.mcpServers[ENTRY_NAME];
    const next = updateEntry(before, /** @type {any} */ (entry));
    if (!next.ok) return { ok: false, problem: /** @type {{problem: string}} */ (next).problem };
    const value = /** @type {{value: Object}} */ (next).value;
    if (before && JSON.stringify(before) === JSON.stringify(value)) return { ok: true, status: 'unchanged', text };
    if (!data.mcpServers) data.mcpServers = {};
    data.mcpServers[ENTRY_NAME] = value;
    const indentMatch = /\n([ \t]+)\S/.exec(body);
    const indent = indentMatch ? indentMatch[1] : 2;
    const eol = /\r\n/.test(body) ? '\r\n' : '\n';
    const trailing = /\r?\n$/.test(body) ? eol : '';
    const out = JSON.stringify(data, null, indent).replace(/\n/g, eol) + trailing;
    return { ok: true, status: before ? 'updated' : 'added', text: bom + out };
}

/**
 * A TOML table header's dotted key with quotes and spaces removed (`mcp_servers."tc-toolkit"` →
 * `mcp_servers.tc-toolkit`), or null when the line is no header.
 * @param {string} line
 * @returns {string|null}
 */
function tomlHeader(line) {
    const m = /^\s*\[\[?\s*([^\]]*?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
    if (!m) return null;
    return m[1].split('.').map(s => s.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')).join('.');
}

/**
 * The bracket depth change of one line of TOML outside strings and comments (`"…"` with escapes,
 * `'…'` literal; a `#` outside a string ends the line).
 * @param {string} line
 * @returns {number}
 */
function bracketDelta(line) {
    let d = 0;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '#') break;
        if (c === '"') { i++; while (i < line.length && line[i] !== '"') { if (line[i] === '\\') i++; i++; } continue; }
        if (c === "'") { i++; while (i < line.length && line[i] !== "'") i++; continue; }
        if (c === '[' || c === '{') d++;
        else if (c === ']' || c === '}') d--;
    }
    return d;
}

/**
 * @typedef {Object} TomlLine
 * @property {string|null} header The table a header line opens (only outside a multi-line value).
 * @property {string|null} key A key-value line's key, quotes removed (only outside a multi-line value).
 * @property {boolean} multiline The line starts a value that runs on to later lines, or continues one.
 */

/**
 * Classifies every line, so a line inside a multi-line array or inline table is never read as a
 * header or a key.
 * @param {string[]} lines
 * @returns {TomlLine[]}
 */
function classifyToml(lines) {
    /** @type {TomlLine[]} */
    const out = [];
    let depth = 0;
    for (const line of lines) {
        if (depth > 0) {
            depth += bracketDelta(line);
            out.push({ header: null, key: null, multiline: true });
            continue;
        }
        const h = tomlHeader(line);
        if (h !== null) { out.push({ header: h, key: null, multiline: false }); continue; }
        const m = /^\s*((?:"[^"]*"|'[^']*'|[A-Za-z0-9_-]+)(?:\s*\.\s*(?:"[^"]*"|'[^']*'|[A-Za-z0-9_-]+))*)\s*=(.*)$/.exec(line);
        if (!m) { out.push({ header: null, key: null, multiline: false }); continue; }
        const key = m[1].split('.').map(x => x.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')).join('.');
        depth = Math.max(0, bracketDelta(m[2]));
        out.push({ header: null, key, multiline: depth > 0 });
    }
    return out;
}

/** @param {{command: string}} e @returns {string} */
const tomlCommand = (e) => `command = ${JSON.stringify(e.command)}`;
/** @param {{args: string[]}} e @returns {string} */
const tomlArgs = (e) => `args = [${e.args.map(a => JSON.stringify(a)).join(', ')}]`;

/**
 * The TOML block of the entry.
 * @param {{command: string, args: string[], env?: Object<string, string>}} entry
 * @param {string} eol
 * @returns {string}
 */
function tomlBlock(entry, eol) {
    // JSON's string escapes are valid TOML basic-string escapes.
    const lines = [`[mcp_servers.${ENTRY_NAME}]`, tomlCommand(entry), tomlArgs(entry)];
    if (entry.env && Object.keys(entry.env).length > 0) {
        lines.push(`[mcp_servers.${ENTRY_NAME}.env]`);
        for (const [k, v] of Object.entries(entry.env)) lines.push(`${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${JSON.stringify(v)}`);
    }
    return lines.join(eol) + eol;
}

/**
 * Merges the entry into a Codex `config.toml`. A new `[mcp_servers.tc-toolkit]` table is appended;
 * in an existing one only `command`, `args` and `ELECTRON_RUN_AS_NODE` (in its `.env` sub-table) are
 * set, every other line kept. Not a full TOML parser, so it refuses what it cannot change safely: a
 * file holding a multi-line string (triple quotes), a multi-line value inside the entry's tables, the
 * entry as an inline table or dotted key, `mcp_servers` as an inline table or dotted key, an inline
 * `env` the change would touch. Multi-line arrays elsewhere are stepped over (their lines are never
 * taken for headers).
 * @param {string|null} text
 * @param {{command: string, args: string[], env?: Object<string, string>}} entry
 * @returns {MergeResult}
 */
function mergeTomlConfig(text, entry) {
    if (text === null || text.trim() === '') return { ok: true, status: 'added', text: tomlBlock(entry, '\n') };
    if (/"""|'''/.test(text)) return { ok: false, problem: 'it holds a multi-line string, which this merge cannot read safely' };
    const eol = /\r\n/.test(text) ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const info = classifyToml(lines);
    const main = `mcp_servers.${ENTRY_NAME}`;
    const envTable = `${main}.env`;
    const own = (/** @type {string} */ h) => h === main || h.startsWith(`${main}.`);
    let table = '';
    let start = -1;
    let end = -1;
    for (let i = 0; i < lines.length; i++) {
        const { header, key } = info[i];
        if (header !== null) {
            table = header;
            if (own(header)) {
                if (start === -1) start = i;
                else if (end !== -1 && end < i) return { ok: false, problem: `its [${main}] tables are not together` };
            } else if (start !== -1 && end === -1) {
                end = i;
            }
            continue;
        }
        if (key === null) continue;
        if (table === '' && (key === 'mcp_servers' || key.startsWith('mcp_servers.'))) return { ok: false, problem: 'it sets mcp_servers as an inline table or dotted key' };
        if (table === 'mcp_servers' && (key === ENTRY_NAME || key.startsWith(`${ENTRY_NAME}.`))) {
            return { ok: false, problem: `it defines ${ENTRY_NAME} inside [mcp_servers] as an inline table or dotted key` };
        }
    }
    if (start === -1) {
        const sep = /\r?\n$/.test(text) ? '' : eol;
        const gap = /(\r?\n){2}$/.test(text) ? '' : eol;
        return { ok: true, status: 'added', text: text + sep + gap + tomlBlock(entry, eol) };
    }
    if (end === -1) end = lines.length;
    if (info[start].header !== main) return { ok: false, problem: `its [${main}] tables do not start with [${main}]` };
    for (let i = start; i < end; i++) {
        if (info[i].multiline) return { ok: false, problem: `its [${main}] tables hold a multi-line value, which this merge cannot change safely` };
    }
    // The entry's tables as line ranges (header line → the next header or `end`).
    /** @type {Map<string, {from: number, to: number}>} */
    const sections = new Map();
    for (let i = start; i < end; i++) {
        if (info[i].header === null) continue;
        let to = i + 1;
        while (to < end && info[to].header === null) to++;
        sections.set(/** @type {string} */ (info[i].header), { from: i, to });
    }
    const mainSec = /** @type {{from: number, to: number}} */ (sections.get(main));
    const envSec = sections.get(envTable);
    const want = entry.env && entry.env[OWN_ENV];
    let commandAt = -1;
    let argsAt = -1;
    let inlineEnv = -1;
    for (let i = mainSec.from + 1; i < mainSec.to; i++) {
        const k = info[i].key;
        if (k === 'command') commandAt = i;
        else if (k === 'args') argsAt = i;
        else if (k === 'env' || (k !== null && k.startsWith('env.'))) inlineEnv = i;
    }
    if (inlineEnv !== -1 && (want || lines[inlineEnv].includes(OWN_ENV) || envSec)) {
        return { ok: false, problem: `its [${main}] table sets env inline, which this merge cannot change safely` };
    }
    /** @type {Array<string|null>} */
    const out = lines.slice();
    /** @type {Array<{after: number, text: string[]}>} */
    const inserts = [];
    if (commandAt !== -1) out[commandAt] = tomlCommand(entry);
    if (argsAt !== -1) out[argsAt] = tomlArgs(entry);
    const missing = [];
    if (commandAt === -1) missing.push(tomlCommand(entry));
    if (argsAt === -1) missing.push(tomlArgs(entry));
    if (missing.length > 0) inserts.push({ after: mainSec.from, text: missing });
    const ownLine = want ? `${OWN_ENV} = ${JSON.stringify(want)}` : null;
    if (envSec) {
        let ownAt = -1;
        for (let i = envSec.from + 1; i < envSec.to; i++) if (info[i].key === OWN_ENV) ownAt = i;
        const others = [];
        for (let i = envSec.from + 1; i < envSec.to; i++) if (i !== ownAt && lines[i].trim() !== '') others.push(i);
        if (ownAt !== -1 && !ownLine && others.length === 0) {
            // ELECTRON_RUN_AS_NODE was all the table held: the table goes too (with the blank lines before it).
            for (let i = envSec.from; i <= ownAt; i++) out[i] = null;
            for (let i = envSec.from - 1; i > start && lines[i].trim() === ''; i--) out[i] = null;
        } else if (ownAt !== -1) out[ownAt] = ownLine;
        else if (ownLine) inserts.push({ after: envSec.from, text: [ownLine] });
    } else if (ownLine) {
        let last = end;
        while (last > start && lines[last - 1].trim() === '') last--;
        inserts.push({ after: last - 1, text: [`[${envTable}]`, ownLine] });
    }
    inserts.sort((a, b) => b.after - a.after);
    for (const ins of inserts) out.splice(ins.after + 1, 0, ...ins.text);
    const result = out.filter(l => l !== null).join(eol);
    if (result === text) return { ok: true, status: 'unchanged', text };
    return { ok: true, status: 'updated', text: result };
}

/**
 * Merges the entry into a client's config text.
 * @param {string} id
 * @param {string|null} text
 * @param {Object} entry
 * @returns {MergeResult}
 */
function mergeClientConfig(id, text, entry) {
    const client = CLIENTS.find(c => c.id === id);
    if (!client) throw new Error(`unknown client ${id}`);
    return client.format === 'toml' ? mergeTomlConfig(text, /** @type {any} */ (entry)) : mergeJsonConfig(text, entry);
}

/**
 * The entry as the user would paste it, for a refusal.
 * @param {string} id
 * @param {Object} entry
 * @returns {string}
 */
function entrySnippet(id, entry) {
    const client = CLIENTS.find(c => c.id === id);
    if (client && client.format === 'toml') return tomlBlock(/** @type {any} */ (entry), '\n');
    return JSON.stringify({ mcpServers: { [ENTRY_NAME]: entry } }, null, 2);
}

module.exports = { ENTRY_NAME, CLIENTS, DESKTOP_CLIENTS, chooseLaunch, clientConfigPath, serverEntry, mergeJsonConfig, mergeTomlConfig, mergeClientConfig, entrySnippet, tomlHeader };
