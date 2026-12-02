/**
 * @file mcpCommands.js
 * @description The VS Code half of connecting AI agents to the TC Toolkit MCP server (roadmap R16,
 * phase 5):
 *   - **config.json and the launcher.** On activation, on every `tcToolkit.*` setting change and when
 *     the workspace folders change, the shared folder (`core/mcpConfig.mcpDir`, `~/.tc-toolkit/mcp`)
 *     gets the launcher `launch.js` and `config.json`: this install's path and version, this window,
 *     and the settings the server reads (`core/mcpConfig.settingsForConfig`: the XAE gate and the XAE
 *     confirmation from the user settings only). The last window to write wins; results name it.
 *   - **"TC Toolkit: Connect AI Agent…"** (`twincat.mcp.connect`): a pick of MCP clients
 *     (`src/mcp/clientConfig.js`), a modal naming every file it is about to change, then the
 *     `tc-toolkit` entry merged into each — no other server's entry touched, a file it cannot parse
 *     refused and left as it is (the entry offered for copying instead). What was written goes to the
 *     "TC Toolkit AI Agents" output channel, and each file can be opened.
 *   - **VS Code's own agent mode (Copilot)**: a server definition provider
 *     (`vscode.lm.registerMcpServerDefinitionProvider`, with `contributes.mcpServerDefinitionProviders`
 *     in package.json), feature-detected — older VS Code has neither and the rest works unchanged. It
 *     runs this install's server with VS Code's own runtime, in the first workspace folder.
 *
 * Nothing here ever throws into activation: a failed write is logged.
 */

'use strict';

const vscode = require('vscode');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mcpDir, writeMcpConfig, installLauncher, launcherPath, serverEntryOf, settingsForConfig, MIN_SERVER_NODE_MAJOR } = require('../core/mcpConfig');
const { writeUserFileAtomic } = require('../core/fsio');
const { configKeys, USER_SCOPE_SETTINGS } = require('../mcp/settings');
const { CLIENTS, clientConfigPath, serverEntry, mergeClientConfig, entrySnippet, chooseLaunch, ENTRY_NAME } = require('../mcp/clientConfig');

/** The provider id, as package.json's `mcpServerDefinitionProviders` declares it. */
const PROVIDER_ID = 'tc-toolkit';
const OUTPUT_CHANNEL_NAME = 'TC Toolkit AI Agents';

/**
 * The window as messages name it: its workspace folders.
 * @returns {string}
 */
function windowName() {
    const folders = vscode.workspace.workspaceFolders || [];
    return folders.length > 0 ? folders.map(f => f.uri.fsPath).join(', ') : '(no folder)';
}

/**
 * The `node` on PATH: its absolute path and major version, or null when there is none.
 * @param {typeof childProcess.execFile} execFile
 * @returns {Promise<{path: string, major: number}|null>}
 */
function probeNode(execFile) {
    return new Promise((resolve) => {
        try {
            execFile('node', ['-p', 'process.execPath + "\\n" + process.versions.node'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
                if (err) { resolve(null); return; }
                const [p, v] = String(stdout).trim().split(/\r?\n/);
                const major = Number(String(v || '').split('.')[0]);
                resolve(p && Number.isFinite(major) ? { path: p.trim(), major } : null);
            });
        } catch (_) { resolve(null); }
    });
}

/**
 * Registers the publisher, the Connect command and the Copilot provider.
 * @param {vscode.ExtensionContext} context
 * @param {{execFile?: typeof childProcess.execFile}} [deps]
 * @returns {{publish: () => void}}
 */
function registerMcpCommands(context, deps = {}) {
    const execFile = deps.execFile || childProcess.execFile;
    const dir = mcpDir();
    const version = String((context.extension && context.extension.packageJSON && context.extension.packageJSON.version)
        || readPackageVersion(context.extensionPath));
    /** @type {any} */
    let output = null;
    const channel = () => {
        if (!output) {
            output = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME);
            context.subscriptions.push(output);
        }
        return output;
    };

    /** Writes the launcher and config.json; never throws. */
    const publish = () => {
        try {
            installLauncher(dir);
            const cfg = vscode.workspace.getConfiguration();
            const diag = vscode.workspace.getConfiguration('tcToolkit.diagnostics');
            writeMcpConfig(dir, {
                installPath: context.extensionPath,
                extensionVersion: version,
                window: windowName(),
                pid: process.pid,
                written: new Date().toISOString(),
                settings: settingsForConfig(configKeys(), USER_SCOPE_SETTINGS, (k) => /** @type {any} */ (cfg.inspect(k)), (k) => cfg.get(k)),
                diagnostics: {
                    memberAccess: diag.get('memberAccess', true),
                    callArguments: diag.get('callArguments', true),
                    declarationTypes: diag.get('declarationTypes', false),
                    typeCompatibility: diag.get('typeCompatibility', true)
                }
            });
        } catch (e) {
            console.error('TC Toolkit: could not write the MCP config.json / launcher', e);
        }
    };
    publish();
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('tcToolkit')) publish(); }),
        vscode.workspace.onDidChangeWorkspaceFolders(() => publish())
    );

    context.subscriptions.push(vscode.commands.registerCommand('twincat.mcp.connect', async () => {
        publish();
        const where = { home: os.homedir(), platform: process.platform, env: process.env };
        const picked = await vscode.window.showQuickPick(CLIENTS.map(c => ({
            label: c.label, detail: c.detail, id: c.id,
            description: c.needsFolder && c.id === 'claude-code-project' ? '.mcp.json in a workspace folder' : clientConfigPath(c.id, Object.assign({ folder: '' }, where))
        })), { title: 'Connect AI Agent: the clients to give the TC Toolkit MCP server', canPickMany: true, placeHolder: 'Pick one or more' });
        if (!picked || picked.length === 0) return { ok: false, reason: 'cancelled' };

        let folder = '';
        if (picked.some(p => (CLIENTS.find(c => c.id === p.id) || {}).needsFolder)) {
            const folders = vscode.workspace.workspaceFolders || [];
            if (folders.length === 0) {
                vscode.window.showErrorMessage('Open the TwinCAT project folder first: Claude Code (this project) and Claude Desktop need a workspace folder.');
                return { ok: false, reason: 'no-folder' };
            }
            if (folders.length === 1) folder = folders[0].uri.fsPath;
            else {
                const f = await vscode.window.showWorkspaceFolderPick({ placeHolder: 'The project folder the agent works on' });
                if (!f) return { ok: false, reason: 'cancelled' };
                folder = f.uri.fsPath;
            }
        }

        const node = await probeNode(execFile);
        /** @type {Array<{id: string, label: string, file: string, entry: Object, status?: string, problem?: string, note?: string, noSnippet?: boolean}>} */
        const plans = [];
        for (const p of picked) {
            const file = clientConfigPath(p.id, Object.assign({ folder }, where));
            const how = chooseLaunch({
                node, clientId: p.id, remoteName: vscode.env.remoteName, execPath: process.execPath, launcher: launcherPath(dir), minMajor: MIN_SERVER_NODE_MAJOR
            });
            if (!('launch' in how)) { plans.push({ id: p.id, label: p.label, file, entry: {}, problem: how.problem, noSnippet: true }); continue; }
            const entry = serverEntry(p.id, how.launch, folder);
            let merged;
            try { merged = mergeClientConfig(p.id, readOrNull(file), entry); } catch (e) {
                merged = { ok: false, problem: `cannot be read (${e && e.message ? e.message : e})` };
            }
            plans.push(Object.assign({ id: p.id, label: p.label, file, entry, note: how.note }, merged.ok ? { status: merged.status } : { problem: merged.problem }));
        }
        const toWrite = plans.filter(p => p.status === 'added' || p.status === 'updated');
        const ch = channel();
        ch.appendLine(`[${new Date().toISOString()}] Connect AI Agent (launcher ${launcherPath(dir)}; settings from this window: ${windowName()})`);
        if (toWrite.length > 0) {
            const lines = toWrite.map(p => `${p.label}: ${p.status === 'added' ? 'add' : 'update'} the "${ENTRY_NAME}" entry in ${p.file}`);
            const go = await vscode.window.showWarningMessage(
                `Write the TC Toolkit MCP server entry? Other servers in these files are not changed.\n\n${lines.join('\n')}`, { modal: true }, 'Write');
            if (go !== 'Write') { ch.appendLine('  Cancelled; nothing was written.'); return { ok: false, reason: 'cancelled' }; }
        }
        /** @type {string[]} */
        const done = [];
        for (const p of plans) {
            if (p.problem && p.noSnippet) {
                ch.appendLine(`  ${p.label}: NOT written: ${p.problem}`);
                vscode.window.showErrorMessage(`${p.label}: not connected: ${p.problem}`);
                continue;
            }
            if (p.problem) {
                ch.appendLine(`  ${p.label}: NOT written. ${p.file} ${p.problem}; it was left as it is. Add this entry by hand:`);
                ch.appendLine(entrySnippet(p.id, p.entry).split('\n').map(l => `    ${l}`).join('\n'));
                Promise.resolve(vscode.window.showErrorMessage(`${p.label}: ${p.file} ${p.problem}. Nothing was written to it.`, 'Copy Entry'))
                    .then((c) => { if (c === 'Copy Entry') vscode.env.clipboard.writeText(entrySnippet(p.id, p.entry)); });
                continue;
            }
            if (p.status === 'unchanged') { ch.appendLine(`  ${p.label}: ${p.file} already holds this entry; not changed.`); done.push(p.file); continue; }
            try {
                // Merged again on what is there now: a client may have written the file meanwhile.
                const again = mergeClientConfig(p.id, readOrNull(p.file), p.entry);
                if (!again.ok) throw new Error(/** @type {{problem: string}} */ (again).problem);
                if (again.status !== 'unchanged') {
                    fs.mkdirSync(path.dirname(p.file), { recursive: true });
                    writeUserFileAtomic(p.file, again.text);
                }
                ch.appendLine(`  ${p.label}: ${again.status === 'added' ? 'added' : 'updated'} "${ENTRY_NAME}" in ${p.file}:`);
                ch.appendLine(JSON.stringify(p.entry, null, 2).split('\n').map(l => `    ${l}`).join('\n'));
                if (again.status === 'updated') ch.appendLine('    (only command, args and ELECTRON_RUN_AS_NODE were set; the entry\'s other keys were kept)');
                if (p.note) ch.appendLine(`    Note: ${p.note}`);
                done.push(p.file);
            } catch (e) {
                ch.appendLine(`  ${p.label}: could not write ${p.file} (${e && e.message ? e.message : e}).`);
                vscode.window.showErrorMessage(`${p.label}: could not write ${p.file} (${e && e.message ? e.message : e}).`);
            }
        }
        if (done.length > 0) {
            ch.appendLine('  Restart the client (or its MCP servers) to load the entry.');
            const show = await vscode.window.showInformationMessage(
                `TC Toolkit MCP server entry in ${done.length} file(s). Restart the client to load it.`, 'Show Details', 'Open File');
            if (show === 'Show Details') ch.show(true);
            else if (show === 'Open File') {
                const f = done.length === 1 ? done[0] : await vscode.window.showQuickPick(done, { placeHolder: 'File to open' });
                if (f) await vscode.window.showTextDocument(vscode.Uri.file(f));
            }
        }
        return { ok: done.length > 0, files: done, refused: plans.filter(p => p.problem).map(p => p.file) };
    }));

    // VS Code's own agent mode: feature-detected (the API arrived long after the engine floor).
    const lm = /** @type {any} */ (vscode).lm;
    const Definition = /** @type {any} */ (vscode).McpStdioServerDefinition;
    if (lm && typeof lm.registerMcpServerDefinitionProvider === 'function' && typeof Definition === 'function') {
        const changed = new vscode.EventEmitter();
        context.subscriptions.push(changed, vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire(undefined)));
        try {
            context.subscriptions.push(lm.registerMcpServerDefinitionProvider(PROVIDER_ID, {
                onDidChangeMcpServerDefinitions: changed.event,
                provideMcpServerDefinitions: () => {
                    const def = new Definition('TC Toolkit', process.execPath, [serverEntryOf(context.extensionPath)], { ELECTRON_RUN_AS_NODE: '1' }, version);
                    const first = (vscode.workspace.workspaceFolders || [])[0];
                    if (first) def.cwd = first.uri;
                    return [def];
                }
            }));
        } catch (e) {
            console.error('TC Toolkit: could not register the MCP server definition provider', e);
        }
    }

    return { publish };
}

/**
 * A file's text, or null when it does not exist.
 * @param {string} file
 * @returns {string|null}
 */
function readOrNull(file) {
    try { return fs.readFileSync(file, 'utf8'); } catch (e) {
        if (e && e.code === 'ENOENT') return null;
        throw e;
    }
}

/**
 * The version in package.json (VS Code before 1.55 has no `context.extension`).
 * @param {string} extensionPath
 * @returns {string}
 */
function readPackageVersion(extensionPath) {
    try { return JSON.parse(fs.readFileSync(path.join(extensionPath, 'package.json'), 'utf8')).version || '0.0.0'; } catch (_) { return '0.0.0'; }
}

module.exports = { registerMcpCommands, PROVIDER_ID, OUTPUT_CHANNEL_NAME };
