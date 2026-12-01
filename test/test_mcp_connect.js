/**
 * @file test_mcp_connect.js
 * @description Connecting agents to the TC Toolkit MCP server (roadmap R16, phase 5), under plain Node:
 *   - `config.json` (src/core/mcpConfig.js): written and read back, a bad file reported, never used;
 *     `settingsForConfig` records the gate from the user scope only and other keys only when set;
 *   - settings precedence (src/mcp/settings.js): config.json > environment > default, and the XAE gate
 *     from config.json alone whenever one exists (an environment `TC_TOOLKIT_MCP_ALLOW_XAE_BUILD=1`
 *     cannot open it), the origin named;
 *   - the launcher: it starts the server of the recorded install (a real MCP handshake over stdio,
 *     then create_project and list_projects through it); a recorded install that is gone, or no
 *     config.json, is one clear message and exit 1;
 *   - the Connect config writer (src/mcp/clientConfig.js): merges into existing JSON keeping every
 *     other server and key, idempotent, keeps indent / CRLF / BOM, refuses invalid JSON and leaves it
 *     as it is; the Codex TOML table added, replaced in place, idempotent, odd shapes refused;
 *   - the XAE lock shared with the extension (src/core/xaeLock.js), and `xae_build` honouring it and
 *     the config.json gate;
 *   - the setup tools (src/mcp/setupTools.js): create_project, install_agent_guide, install_build_script
 *     never overwrite and stay inside the root.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const {
    mcpDir, configPath, launcherPath, readMcpConfig, writeMcpConfig, installLauncher, settingsForConfig, launcherSource
} = require('../src/core/mcpConfig');
const { stateDir } = require('../src/core/unsavedEdits');
const { acquireXaeLock, lockHolder, lockFile, lockDir } = require('../src/core/xaeLock');
const { readServerSettings, configKeys, ALLOW_XAE_BUILD } = require('../src/mcp/settings');
const { CLIENTS, clientConfigPath, serverEntry, mergeJsonConfig, mergeTomlConfig, mergeClientConfig, ENTRY_NAME } = require('../src/mcp/clientConfig');
const { createBuildTools } = require('../src/mcp/buildTools');
const { createSetupTools, BUILD_FILES } = require('../src/mcp/setupTools');
const { createProjectCache } = require('../src/mcp/scope');
const { createFakeXaeSpawn } = require('./_fakeXaeDriver');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const REPO = path.join(__dirname, '..');
const SAMPLE = path.join(REPO, 'sample');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_mcp_connect_'));
const dir = path.join(tmp, 'mcp dir');

const baseConfig = (over = {}) => Object.assign({
    installPath: REPO, extensionVersion: '9.9.9', window: '/projects/plant', pid: process.pid, written: '2026-12-01T10:00:00.000Z',
    settings: { [ALLOW_XAE_BUILD]: false }, diagnostics: { memberAccess: true, callArguments: true, declarationTypes: false, typeCompatibility: true }
}, over);

/**
 * Runs `node <launcher> args` with an MCP handshake on stdin; resolves its exit and output.
 * @param {string[]} args
 * @param {Object} env
 * @param {Array<Object>} [messages] JSON-RPC messages to send, in order, each after the previous answer.
 */
function runLauncher(args, env, messages = []) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [launcherPath(dir), ...args], { cwd: tmp, env: Object.assign({}, process.env, env), stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        const answers = [];
        let i = 0;
        const next = () => {
            if (i < messages.length) child.stdin.write(JSON.stringify(messages[i++]) + '\n');
            else child.stdin.end();
        };
        child.stdout.on('data', (d) => {
            out += d;
            let nl;
            while ((nl = out.indexOf('\n')) >= 0) {
                const line = out.slice(0, nl);
                out = out.slice(nl + 1);
                if (!line.trim()) continue;
                const msg = JSON.parse(line);
                if (msg.id !== undefined && !msg.method) { answers.push(msg); next(); }
            }
        });
        child.stderr.on('data', (d) => { err += d; });
        const timer = setTimeout(() => child.kill(), 60000);
        child.on('exit', (code) => { clearTimeout(timer); resolve({ code, err, answers }); });
        next();
    });
}

(async () => {
    // ── config.json ─────────────────────────────────────────────────────────────────────────────
    assert(mcpDir({ TC_TOOLKIT_MCP_DIR: dir }) === dir && mcpDir({}) === path.join(os.homedir(), '.tc-toolkit', 'mcp'),
        'CONFIG: the shared folder is ~/.tc-toolkit/mcp, or TC_TOOLKIT_MCP_DIR');
    assert(stateDir({ TC_TOOLKIT_MCP_DIR: dir }) === path.join(dir, 'unsaved-edits') && lockDir({ TC_TOOLKIT_MCP_DIR: dir }) === path.join(dir, 'xae-locks'),
        'CONFIG: the unsaved-edit state and the XAE locks live beside config.json');
    assert(readMcpConfig(dir).config === null && !readMcpConfig(dir).problem, 'CONFIG: no file: no config and no problem');
    writeMcpConfig(dir, baseConfig());
    let rc = readMcpConfig(dir);
    assert(rc.config && rc.config.version === 1 && rc.config.installPath === REPO && rc.config.settings[ALLOW_XAE_BUILD] === false,
        'CONFIG: written atomically and read back (format 1, the install, the settings)');
    assert(fs.readdirSync(dir).every(n => !n.endsWith('.tmp')), 'CONFIG: no temporary file is left behind');
    fs.writeFileSync(configPath(dir), '{ "version": 1, "installPath": ');
    rc = readMcpConfig(dir);
    assert(rc.config === null && /not valid JSON/.test(rc.problem || ''), 'CONFIG: a broken file is no config, and says why');
    fs.writeFileSync(configPath(dir), JSON.stringify({ version: 7, installPath: REPO }));
    assert(readMcpConfig(dir).config === null && /format 7/.test(readMcpConfig(dir).problem || ''), 'CONFIG: another format is no config, and says why');

    // settingsForConfig: what the extension records.
    const scopes = {
        [ALLOW_XAE_BUILD]: { workspaceValue: true },
        'tcToolkit.compiler.path': { globalValue: '/opt/c.cjs' },
        'tcToolkit.xaeBuild.configuration': { workspaceFolderValue: 'Debug' }
    };
    const eff = { 'tcToolkit.compiler.path': '/opt/c.cjs', 'tcToolkit.xaeBuild.configuration': 'Debug', [ALLOW_XAE_BUILD]: true };
    let rec = settingsForConfig(configKeys(), ALLOW_XAE_BUILD, (k) => scopes[k], (k) => eff[k]);
    assert(rec[ALLOW_XAE_BUILD] === false, 'CONFIG: the gate set only in a workspace (which an agent can edit) is recorded as off');
    assert(rec['tcToolkit.compiler.path'] === '/opt/c.cjs' && rec['tcToolkit.xaeBuild.configuration'] === 'Debug' && !('tcToolkit.xaeBuild.platform' in rec),
        'CONFIG: keys the user set are recorded with their effective value; a key left at its default is not');
    rec = settingsForConfig(configKeys(), ALLOW_XAE_BUILD, (k) => (k === ALLOW_XAE_BUILD ? { globalValue: true } : undefined), () => undefined);
    assert(rec[ALLOW_XAE_BUILD] === true && Object.keys(rec).length === 1, 'CONFIG: the gate on in the user settings is recorded as on');

    // ── precedence: config.json > environment > default; the gate from config.json alone ────────
    const cfg = baseConfig({ settings: { [ALLOW_XAE_BUILD]: false, 'tcToolkit.compiler.nodePath': '/usr/bin/node22' } });
    const env = { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1', TC_TOOLKIT_COMPILER_NODE_PATH: '/env/node', TC_TOOLKIT_COMPILER_PATH: '/env/c.cjs' };
    let st = readServerSettings(env, { config: cfg });
    assert(st.get('tcToolkit.compiler.nodePath') === '/usr/bin/node22' && /^VS Code \(config\.json\)$/.test(st.value('tcToolkit.compiler.nodePath').source),
        'PRECEDENCE: a value in config.json wins over the environment, and its source says so');
    assert(st.get('tcToolkit.compiler.path') === '/env/c.cjs' && st.value('tcToolkit.compiler.path').source === 'environment TC_TOOLKIT_COMPILER_PATH',
        'PRECEDENCE: a key config.json does not hold comes from the environment');
    assert(st.get('tcToolkit.xaeBuild.configuration') === 'Release' && st.value('tcToolkit.xaeBuild.configuration').source === 'default',
        'PRECEDENCE: neither: the default');
    assert(st.get(ALLOW_XAE_BUILD) === false && /environment TC_TOOLKIT_MCP_ALLOW_XAE_BUILD ignored/.test(st.value(ALLOW_XAE_BUILD).source),
        'PRECEDENCE: the gate off in config.json stays off with TC_TOOLKIT_MCP_ALLOW_XAE_BUILD=1, and says the variable was ignored');
    st = readServerSettings(env, { config: baseConfig({ settings: {} }) });
    assert(st.get(ALLOW_XAE_BUILD) === false && /config\.json holds no value; environment TC_TOOLKIT_MCP_ALLOW_XAE_BUILD ignored/.test(st.value(ALLOW_XAE_BUILD).source),
        'PRECEDENCE: a config.json without the gate is off; the environment still cannot open it');
    st = readServerSettings({}, { config: baseConfig({ settings: { [ALLOW_XAE_BUILD]: true } }) });
    assert(st.get(ALLOW_XAE_BUILD) === true, 'PRECEDENCE: the gate on in config.json is on');
    st = readServerSettings(env, { config: null });
    assert(st.get(ALLOW_XAE_BUILD) === true && /no TC Toolkit config\.json/.test(st.origin),
        'PRECEDENCE: with no config.json at all, the environment decides (phase 4 behaviour), and the origin says there is none');
    st = readServerSettings({}, { config: baseConfig({ settings: { 'tcToolkit.compiler.path': 'tools/c.cjs', 'tcToolkit.xaeBuild.timeoutMinutes': 'soon', 'tcToolkit.compiler.nodePath': '' } }) });
    assert(st.problems(['tcToolkit.compiler.path']).length === 1 && /is not a number/.test(st.value('tcToolkit.xaeBuild.timeoutMinutes').source)
        && st.get('tcToolkit.compiler.nodePath') === '' && st.problems(['tcToolkit.compiler.nodePath']).length === 0,
        'PRECEDENCE: config.json values follow the same rules (relative path refused, wrong type falls back, empty path = default)');
    st = readServerSettings({}, { config: baseConfig() });
    assert(/written by the VS Code window on \/projects\/plant \(TC Toolkit 9\.9\.9\), at 2026-12-01 10:00:00 UTC/.test(st.sourceLine(['tcToolkit.compiler.path'])),
        'PRECEDENCE: a result\'s settings line names the window that wrote config.json, and when');

    // ── the launcher ────────────────────────────────────────────────────────────────────────────
    const l1 = installLauncher(dir);
    const l2 = installLauncher(dir);
    assert(l1.changed && !l2.changed && fs.readFileSync(l1.path, 'utf8') === launcherSource(), 'LAUNCHER: written once, rewritten only when it differs');
    assert(!/\d+\.\d+\.\d+/.test(launcherSource().replace(/Node \d+/g, '')) && !launcherSource().includes(REPO),
        'LAUNCHER: it names no install and no version: it reads them from config.json');
    const emptyRoot = path.join(tmp, 'new plant');
    fs.mkdirSync(emptyRoot);
    writeMcpConfig(dir, baseConfig());
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
    const okRun = await runLauncher(['--root', emptyRoot], { TC_TOOLKIT_MCP_DIR: dir }, [
        init,
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_project', arguments: { name: 'Plant', version: '3.1.4024' } } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_projects', arguments: {} } },
        { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }
    ]);
    const a1 = okRun.answers.find(a => a.id === 1);
    assert(a1 && a1.result && a1.result.serverInfo.name === 'tc-toolkit', `LAUNCHER: the recorded install's server answers initialize (exit ${okRun.code})`);
    assert(a1 && /Settings for compile and xae_build: from TC Toolkit's config\.json, written by the VS Code window on \/projects\/plant/.test(a1.result.instructions),
        'LAUNCHER: the instructions name the window whose settings the server uses');
    const a2 = okRun.answers.find(a => a.id === 2);
    const a3 = okRun.answers.find(a => a.id === 3);
    assert(a2 && !a2.result.isError && /Created the solution Plant\/Plant\.sln/.test(a2.result.content[0].text) && fs.existsSync(path.join(emptyRoot, 'Plant', 'Plant.sln')),
        'LAUNCHER: create_project through the launcher makes a solution in an empty root');
    assert(a3 && !a3.result.isError && /Plant_PLC/.test(a3.result.content[0].text), 'LAUNCHER: list_projects sees the new project at once');
    const a4 = okRun.answers.find(a => a.id === 4);
    const names = a4 ? a4.result.tools.map(t => t.name) : [];
    assert(['create_project', 'install_agent_guide', 'install_build_script'].every(n => names.includes(n)), 'LAUNCHER: tools/list offers the three setup tools');

    writeMcpConfig(dir, baseConfig({ installPath: path.join(tmp, 'extensions', 'tc-toolkit-0.1.0'), extensionVersion: '0.1.0' }));
    const stale = await runLauncher([], { TC_TOOLKIT_MCP_DIR: dir });
    assert(stale.code === 1 && /install recorded in .*config\.json is gone: .*tc-toolkit-0\.1\.0 \(version 0\.1\.0\)/.test(stale.err) && /Start VS Code with the TC Toolkit extension once/.test(stale.err),
        `LAUNCHER: a recorded install that is gone: exit 1 and a message naming it and the fix (${stale.err.trim().split('\n')[0].slice(0, 90)}…)`);
    fs.rmSync(configPath(dir));
    const none = await runLauncher([], { TC_TOOLKIT_MCP_DIR: dir });
    assert(none.code === 1 && /cannot read .*config\.json/.test(none.err), 'LAUNCHER: no config.json: exit 1 and a message saying VS Code writes it');

    // ── the Connect config writer ───────────────────────────────────────────────────────────────
    const launch = { command: 'node', args: [launcherPath(dir)] };
    const entry = serverEntry('cursor', launch);
    assert(JSON.stringify(entry) === JSON.stringify({ command: 'node', args: [launcherPath(dir)] }), 'CONNECT: the entry runs the launcher, never an extension folder');
    assert(serverEntry('claude-code-user', launch).type === 'stdio' && JSON.stringify(serverEntry('claude-desktop', launch, '/p/plant').args.slice(1)) === JSON.stringify(['--root', '/p/plant']),
        'CONNECT: Claude Code entries say stdio; Claude Desktop (no project of its own) gets --root');
    assert(serverEntry('codex', { command: '/vsc/code', args: ['l.js'], env: { ELECTRON_RUN_AS_NODE: '1' } }).env.ELECTRON_RUN_AS_NODE === '1',
        'CONNECT: VS Code\'s own runtime runs as Node through ELECTRON_RUN_AS_NODE');
    const where = { home: '/home/u', platform: 'linux', env: {}, folder: '/p/plant' };
    assert(clientConfigPath('claude-code-user', where) === '/home/u/.claude.json' && clientConfigPath('claude-code-project', where) === '/p/plant/.mcp.json'
        && clientConfigPath('cursor', where) === '/home/u/.cursor/mcp.json' && clientConfigPath('windsurf', where) === '/home/u/.codeium/windsurf/mcp_config.json'
        && clientConfigPath('codex', where) === '/home/u/.codex/config.toml' && clientConfigPath('codex', Object.assign({}, where, { env: { CODEX_HOME: '/c' } })) === '/c/config.toml',
        'CONNECT: each client\'s config file');
    assert(clientConfigPath('claude-desktop', { home: 'C:\\Users\\u', platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' } }) === 'C:\\Users\\u\\AppData\\Roaming\\Claude\\claude_desktop_config.json'
        && clientConfigPath('claude-desktop', { home: '/Users/u', platform: 'darwin', env: {} }) === '/Users/u/Library/Application Support/Claude/claude_desktop_config.json',
        'CONNECT: Claude Desktop\'s file on Windows and macOS');
    assert(CLIENTS.every(c => !/TwinCAT/i.test(c.label + c.detail)), 'CONNECT: no client text names the product TwinCAT');

    let m = mergeJsonConfig(null, entry);
    assert(m.ok && m.status === 'added' && JSON.parse(m.text).mcpServers[ENTRY_NAME].command === 'node', 'CONNECT: a missing file gets just the entry');
    const existing = '{\r\n    "theme": "dark",\r\n    "mcpServers": {\r\n        "other": { "command": "x", "args": ["--y"] }\r\n    }\r\n}\r\n';
    m = mergeJsonConfig(existing, entry);
    const merged = m.ok ? JSON.parse(m.text) : {};
    assert(m.ok && m.status === 'added' && merged.theme === 'dark' && merged.mcpServers.other.args[0] === '--y' && merged.mcpServers[ENTRY_NAME],
        'CONNECT: merges into existing JSON, keeping every other server and key');
    assert(m.ok && /^\{\r\n {4}"theme"/.test(m.text) && m.text.endsWith('}\r\n') && !/[^\r]\n/.test(m.text), 'CONNECT: keeps the file\'s indent and CRLF line ends');
    const again = mergeJsonConfig(m.ok ? m.text : '', entry);
    assert(again.ok && again.status === 'unchanged' && again.text === (m.ok ? m.text : ''), 'CONNECT: writing the same entry again changes nothing');
    const moved = mergeJsonConfig(m.ok ? m.text : '', Object.assign({}, entry, { command: '/usr/bin/node' }));
    assert(moved.ok && moved.status === 'updated' && JSON.parse(moved.text).mcpServers.other.command === 'x', 'CONNECT: a changed entry is replaced, others kept');
    const bom = mergeJsonConfig('\uFEFF{"mcpServers":{}}', entry);
    assert(bom.ok && bom.text.startsWith('\uFEFF{'), 'CONNECT: a BOM is kept');
    const bad = '{ "mcpServers": { "other": { "command": "x" }, } // trailing comma\n}';
    m = mergeJsonConfig(bad, entry);
    assert(!m.ok && /not valid JSON/.test(m.problem), 'CONNECT: invalid JSON (a comment, a trailing comma) is refused, not rewritten');
    assert(!mergeJsonConfig('[]', entry).ok && !mergeJsonConfig('{"mcpServers": []}', entry).ok, 'CONNECT: a file of another shape is refused');

    // Codex TOML.
    const t0 = '# my codex config\r\nmodel = "o3"\r\n\r\n[mcp_servers.other]\r\ncommand = "x"\r\n';
    let t = mergeTomlConfig(t0, entry);
    assert(t.ok && t.status === 'added' && t.text.startsWith(t0) && /\r\n\[mcp_servers\.tc-toolkit\]\r\ncommand = "node"\r\nargs = \[".*launch\.js"\]\r\n$/.test(t.text),
        'CONNECT: TOML: the table is appended, the file before it unchanged, CRLF kept');
    const t1 = mergeTomlConfig(t.ok ? t.text : '', entry);
    assert(t1.ok && t1.status === 'unchanged', 'CONNECT: TOML: idempotent');
    const winEntry = { command: 'C:\\Program Files\\VS Code\\Code.exe', args: ['C:\\Users\\u\\.tc-toolkit\\mcp\\launch.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
    const withNext = (t.ok ? t.text : '') + '\r\n[profiles.x]\r\nmodel = "y"\r\n';
    const t2 = mergeTomlConfig(withNext, winEntry);
    assert(t2.ok && t2.status === 'updated' && /command = "C:\\\\Program Files\\\\VS Code\\\\Code\.exe"/.test(t2.text)
        && /\[mcp_servers\.tc-toolkit\.env\]\r\nELECTRON_RUN_AS_NODE = "1"\r\n\r\n\[profiles\.x\]/.test(t2.text) && /\[mcp_servers\.other\]\r\ncommand = "x"/.test(t2.text)
        && (t2.ok ? t2.text.match(/\[mcp_servers\.tc-toolkit\]/g) || [] : []).length === 1,
        'CONNECT: TOML: an existing table is replaced in place (Windows paths escaped, env sub-table), the tables around it kept');
    const t3 = mergeTomlConfig(t2.ok ? t2.text : '', entry);
    assert(t3.ok && !/ELECTRON_RUN_AS_NODE/.test(t3.text) && /\[profiles\.x\]/.test(t3.text), 'CONNECT: TOML: replacing drops the old env sub-table too');
    assert(!mergeTomlConfig('[mcp_servers]\n"tc-toolkit" = { command = "x" }\n', entry).ok && !mergeTomlConfig('mcp_servers.tc-toolkit.command = "x"\n', entry).ok,
        'CONNECT: TOML: an inline-table or dotted-key entry is refused, not rewritten');
    const quoted = mergeTomlConfig('[mcp_servers."tc-toolkit"]\ncommand = "old"\n', entry);
    assert(quoted.ok && quoted.status === 'updated' && !/old/.test(quoted.text), 'CONNECT: TOML: a quoted table name is recognised as the entry');
    assert(mergeClientConfig('codex', null, entry).ok && mergeClientConfig('cursor', null, entry).ok, 'CONNECT: each client merges by its format');

    // ── the XAE lock ────────────────────────────────────────────────────────────────────────────
    const locks = path.join(tmp, 'locks');
    const sln = path.join(tmp, 'A', 'A.sln');
    const first = acquireXaeLock(locks, { slnPath: sln, owner: 'vscode', what: '/p/A' });
    const second = acquireXaeLock(locks, { slnPath: sln, owner: 'mcp' });
    assert(first.ok && !second.ok && second.holder.owner === 'vscode', 'LOCK: a second starter is refused while the first holds the solution');
    assert(acquireXaeLock(locks, { slnPath: path.join(tmp, 'B', 'B.sln'), owner: 'mcp' }).ok, 'LOCK: another solution is not blocked');
    if (process.platform === 'win32') assert(lockFile(locks, sln) === lockFile(locks, sln.toUpperCase()), 'LOCK: the same solution spelled in another case is one lock (Windows)');
    /** @type {any} */ (first).release();
    assert(!fs.existsSync(lockFile(locks, sln)) && lockHolder(locks, sln) === null, 'LOCK: released: the file is gone');
    fs.writeFileSync(lockFile(locks, sln), JSON.stringify({ version: 1, pid: process.pid, owner: 'vscode', slnPath: sln, what: '', started: 1, heartbeat: Date.now() - 5 * 60000 }));
    assert(lockHolder(locks, sln) === null, 'LOCK: an expired heartbeat does not hold');
    const takeover = acquireXaeLock(locks, { slnPath: sln, owner: 'mcp' });
    assert(takeover.ok, 'LOCK: an expired lock is taken over');
    // A holder whose lock was taken over must not remove the new one.
    const old = JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8'));
    fs.writeFileSync(lockFile(locks, sln), JSON.stringify(Object.assign({}, old, { started: old.started + 1 })));
    /** @type {any} */ (takeover).release();
    assert(fs.existsSync(lockFile(locks, sln)), 'LOCK: release removes only its own lock');
    fs.rmSync(lockFile(locks, sln));
    const beat = acquireXaeLock(locks, { slnPath: sln, owner: 'mcp' }, { heartbeatMs: 20 });
    const t0b = JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8')).heartbeat;
    await new Promise(r => setTimeout(r, 80));
    assert(JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8')).heartbeat > t0b, 'LOCK: the holder refreshes its heartbeat');
    /** @type {any} */ (beat).release();

    // ── xae_build: the config.json gate and the shared lock ─────────────────────────────────────
    if (fs.existsSync(path.join(SAMPLE, 'TcToolkitSample'))) {
        const broot = path.join(tmp, 'build root');
        fs.cpSync(SAMPLE, broot, { recursive: true });
        const cache = createProjectCache(broot);
        const bdir = path.join(tmp, 'build mcp dir');
        const fake = createFakeXaeSpawn(() => ({ fixture: 'build-ok-headless' }));
        const driverTmp = path.join(tmp, 'driver tmp');
        fs.mkdirSync(driverTmp);
        const xae = (settingsEnv) => createBuildTools({
            root: async () => broot, projects: async () => cache.get(), lsp: async () => { throw new Error('not used'); },
            unsavedDir: () => path.join(bdir, 'unsaved-edits'), configDir: () => bdir, platform: 'win32', settingsEnv,
            driverSpawn: fake.spawn, driverExecFile: fake.execFile, tmpDir: driverTmp, minuteMs: 1000, graceMs: 200, stallCheckMs: 50
        }).find(x => x.name === 'xae_build');
        const ctx = { cancelled: () => false, onCancelled: () => undefined, progress: () => undefined, request: async () => null, clientCapabilities: {} };
        const tryRun = async (tool) => { try { return { text: await tool.run({ project: 'TcToolkitSample_PLC' }, ctx) }; } catch (e) { return { err: e }; } };
        writeMcpConfig(bdir, baseConfig({ settings: { [ALLOW_XAE_BUILD]: false } }));
        let r = await tryRun(xae({ TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1' }));
        assert(r.err && r.err.code === 'xae-build-off' && /environment TC_TOOLKIT_MCP_ALLOW_XAE_BUILD ignored/.test(r.err.message)
            && /VS Code's user settings/.test(r.err.message) && fake.calls.length === 0,
            'XAE: config.json says off: an environment that says on does not start a build');
        writeMcpConfig(bdir, baseConfig({ settings: { [ALLOW_XAE_BUILD]: true } }));
        const slnPath = path.join(broot, 'TcToolkitSample', 'TcToolkitSample.sln');
        const vs = acquireXaeLock(path.join(bdir, 'xae-locks'), { slnPath, owner: 'vscode', what: '/p/plant' });
        r = await tryRun(xae({}));
        assert(r.err && r.err.code === 'busy' && /started by VS Code \(the window on \/p\/plant\)/.test(r.err.message) && fake.calls.length === 0,
            'XAE: while VS Code builds the solution, xae_build is refused and names the window');
        /** @type {any} */ (vs).release();
        r = await tryRun(xae({}));
        assert(r.text && fake.calls.length === 1 && /tcToolkit\.mcp\.allowXaeBuild = true \[VS Code \(config\.json\)\]/.test(r.text)
            && /config\.json, written by the VS Code window on \/projects\/plant/.test(r.text) && !fs.existsSync(lockFile(path.join(bdir, 'xae-locks'), slnPath)),
            'XAE: config.json says on: the build runs, its settings line names config.json\'s window, and the lock is released');
    } else {
        console.log('[SKIP] xae_build against the sample: the committed sample is absent');
    }

    // ── the setup tools ─────────────────────────────────────────────────────────────────────────
    const sroot = path.join(tmp, 'setup root');
    fs.mkdirSync(sroot);
    let changed = 0;
    const setup = Object.fromEntries(createSetupTools({
        root: async () => sroot, creationRoot: async () => sroot, projects: async () => ({ projects: [] }), lsp: async () => { throw new Error('not used'); },
        projectsChanged: () => { changed++; }
    }).map(x => [x.name, x]));
    const call = async (name, args) => { try { return { text: await setup[name].run(args, /** @type {any} */ ({})) }; } catch (e) { return { err: e }; } };
    let s = await call('create_project', { name: 'Line 1' });
    assert(s.err && s.err.code === 'refused' && fs.readdirSync(sroot).length === 0, 'SETUP: an invalid project name is refused, nothing created');
    s = await call('create_project', { name: 'Line1', location: '../elsewhere' });
    assert(s.err && s.err.code === 'outside-root', 'SETUP: create_project refuses a location outside the root');
    s = await call('create_project', { name: 'Line1', location: 'sub folder' });
    assert(s.err && s.err.code === 'bad-path', 'SETUP: a location that does not exist is refused');
    s = await call('create_project', { name: 'Line1' });
    assert(s.text && /Created the solution Line1\/Line1\.sln \(TwinCAT 3\.1 Build 4026\) with the PLC project Line1_PLC/.test(s.text) && changed === 1
        && fs.existsSync(path.join(sroot, 'Line1', 'Line1.sln')), 'SETUP: create_project makes the solution (default version), and the discovery is told');
    s = await call('create_project', { name: 'Line1' });
    assert(s.err && s.err.code === 'refused' && /already contains a TwinCAT solution/.test(s.err.message), 'SETUP: never into a folder that holds a solution');

    s = await call('install_agent_guide', {});
    const guide = fs.readFileSync(path.join(REPO, 'templates', 'twincat-project-CLAUDE.md'), 'utf8');
    assert(s.text && /Wrote CLAUDE\.md/.test(s.text) && fs.readFileSync(path.join(sroot, 'CLAUDE.md'), 'utf8') === guide, 'SETUP: install_agent_guide writes CLAUDE.md, verbatim');
    fs.writeFileSync(path.join(sroot, 'AGENTS.md'), '# Our rules\n');
    s = await call('install_agent_guide', { file: 'AGENTS.md' });
    assert(s.text && /exists already; nothing was written/.test(s.text) && s.text.includes(guide.slice(0, 200)) && fs.readFileSync(path.join(sroot, 'AGENTS.md'), 'utf8') === '# Our rules\n',
        'SETUP: an existing guide is never overwritten; the text comes back for merging');
    s = await call('install_agent_guide', { file: 'README.md' });
    assert(s.err && s.err.code === 'bad-argument', 'SETUP: only CLAUDE.md or AGENTS.md');
    s = await call('install_agent_guide', { folder: '..' });
    assert(s.err && s.err.code === 'outside-root', 'SETUP: install_agent_guide stays inside the root');

    fs.mkdirSync(path.join(sroot, 'Scripts'));
    fs.writeFileSync(path.join(sroot, 'Scripts', 'build_plc_project.bat'), 'rem ours\r\n');
    s = await call('install_build_script', {});
    assert(s.text && /3 file\(s\) written, 1 skipped/.test(s.text) && /= Scripts\/build_plc_project\.bat \(exists; not changed\)/.test(s.text)
        && fs.readFileSync(path.join(sroot, 'Scripts', 'build_plc_project.bat'), 'utf8') === 'rem ours\r\n'
        && BUILD_FILES.filter(f => f !== 'build_plc_project.bat').every(f => fs.readFileSync(path.join(sroot, 'Scripts', f)).equals(fs.readFileSync(path.join(REPO, 'templates', f)))),
        'SETUP: install_build_script copies the four files into Scripts/, byte for byte, skipping one that exists');
    s = await call('install_build_script', { folder: 'tools/build' });
    assert(s.text && /4 file\(s\) written, 0 skipped/.test(s.text) && fs.existsSync(path.join(sroot, 'tools', 'build', 'build_plc_project.ps1')), 'SETUP: into another folder, created');
    s = await call('install_build_script', { folder: path.join(tmp, 'outside') });
    assert(s.err && s.err.code === 'outside-root', 'SETUP: install_build_script stays inside the root');

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll MCP connect tests passed.');
})().catch((e) => { console.error(e); process.exit(1); });
