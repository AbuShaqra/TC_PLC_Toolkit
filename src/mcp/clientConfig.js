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

/**
 * Merges the entry into a JSON config's `mcpServers`.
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
    if (before && JSON.stringify(before) === JSON.stringify(entry)) return { ok: true, status: 'unchanged', text };
    if (!data.mcpServers) data.mcpServers = {};
    data.mcpServers[ENTRY_NAME] = entry;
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
 * The TOML block of the entry.
 * @param {{command: string, args: string[], env?: Object<string, string>}} entry
 * @param {string} eol
 * @returns {string}
 */
function tomlBlock(entry, eol) {
    // JSON's string escapes are valid TOML basic-string escapes.
    const lines = [`[mcp_servers.${ENTRY_NAME}]`, `command = ${JSON.stringify(entry.command)}`, `args = [${entry.args.map(a => JSON.stringify(a)).join(', ')}]`];
    if (entry.env && Object.keys(entry.env).length > 0) {
        lines.push(`[mcp_servers.${ENTRY_NAME}.env]`);
        for (const [k, v] of Object.entries(entry.env)) lines.push(`${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${JSON.stringify(v)}`);
    }
    return lines.join(eol) + eol;
}

/**
 * Merges the entry into a Codex `config.toml`: the `[mcp_servers.tc-toolkit]` table (and its
 * sub-tables) replaced in place, or appended. Not a TOML parser: it refuses the shapes it cannot
 * replace safely (the entry as an inline table or a dotted key, `mcp_servers` as an inline table).
 * @param {string|null} text
 * @param {{command: string, args: string[], env?: Object<string, string>}} entry
 * @returns {MergeResult}
 */
function mergeTomlConfig(text, entry) {
    if (text === null || text.trim() === '') return { ok: true, status: 'added', text: tomlBlock(entry, '\n') };
    const eol = /\r\n/.test(text) ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const own = (/** @type {string} */ h) => h === `mcp_servers.${ENTRY_NAME}` || h.startsWith(`mcp_servers.${ENTRY_NAME}.`);
    let table = '';
    let start = -1;
    let end = -1;
    for (let i = 0; i < lines.length; i++) {
        const h = tomlHeader(lines[i]);
        if (h !== null) {
            table = h;
            if (own(h)) {
                if (start === -1) start = i;
                else if (end !== -1 && end < i) return { ok: false, problem: `its [mcp_servers.${ENTRY_NAME}] tables are not together` };
            } else if (start !== -1 && end === -1) {
                end = i;
            }
            continue;
        }
        const line = lines[i].replace(/^\s+/, '');
        if (/^mcp_servers\s*[.=]/.test(line) && table === '') return { ok: false, problem: 'it sets mcp_servers as an inline table or dotted key' };
        if (table === 'mcp_servers' && new RegExp(`^["']?${ENTRY_NAME}["']?\\s*[.=]`).test(line)) {
            return { ok: false, problem: `it defines ${ENTRY_NAME} inside [mcp_servers] as an inline table` };
        }
    }
    const block = tomlBlock(entry, eol);
    if (start === -1) {
        const sep = /\r?\n$/.test(text) ? '' : eol;
        const gap = /(\r?\n){2}$/.test(text) ? '' : eol;
        return { ok: true, status: 'added', text: text + sep + gap + block };
    }
    if (end === -1) end = lines.length;
    // Keep the blank lines that separated the block from the next table.
    let last = end;
    while (last > start && lines[last - 1].trim() === '') last--;
    const current = lines.slice(start, last).join(eol) + eol;
    if (current === block) return { ok: true, status: 'unchanged', text };
    const head = lines.slice(0, start).join(eol);
    const tail = lines.slice(last).join(eol);
    return { ok: true, status: 'updated', text: (head ? head + eol : '') + block + tail };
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

module.exports = { ENTRY_NAME, CLIENTS, clientConfigPath, serverEntry, mergeJsonConfig, mergeTomlConfig, mergeClientConfig, entrySnippet, tomlHeader };
