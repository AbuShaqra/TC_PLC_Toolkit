/**
 * @file test_mcp_connect.js
 * @description Connecting agents to the TC Toolkit MCP server (roadmap R16, phase 5), under plain Node:
 *   - `config.json` (src/core/mcpConfig.js): written and read back, a bad file reported, never used;
 *     `settingsForConfig` records the gate from the user scope only and other keys only when set;
 *   - settings precedence (src/mcp/settings.js): config.json > environment > default, and the XAE gate
 *     from config.json alone whenever one exists (an environment `TC_TOOLKIT_MCP_ALLOW_XAE_BUILD=1`
 *     cannot open it), the origin named; the XAE confirmation likewise from the user scope only, and
 *     the environment able only to turn it on once a config.json exists;
 *   - the launcher: it starts the server of the recorded install (a real MCP handshake over stdio,
 *     then create_project and list_projects through it); a recorded install that is gone, or no
 *     config.json, is one clear message and exit 1;
 *   - the Connect config writer (src/mcp/clientConfig.js): merges into existing JSON keeping every
 *     other server and key, idempotent, keeps indent / CRLF / BOM, refuses invalid JSON and leaves it
 *     as it is; the Codex TOML table added, replaced in place, idempotent, odd shapes refused;
 *   - the XAE lock shared with the extension (src/core/xaeLock.js), and `xae_build` honouring it, the
 *     config.json gate and the confirmation setting (off: no question; the environment cannot skip it);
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
const { readServerSettings, configKeys, envName, ALLOW_XAE_BUILD, CONFIRM_XAE_BUILD, ALLOW_TEST_RUN, USER_SCOPE_SETTINGS } = require('../src/mcp/settings');
const { CLIENTS, clientConfigPath, serverEntry, mergeJsonConfig, mergeTomlConfig, mergeClientConfig, chooseLaunch, ENTRY_NAME } = require('../src/mcp/clientConfig');
const { writeUserFileAtomic } = require('../src/core/fsio');
const { createBuildTools } = require('../src/mcp/buildTools');
const { createSetupTools, BUILD_FILES } = require('../src/mcp/setupTools');
const { createProjectCache, isCreationRoot } = require('../src/mcp/scope');
const { createFakeXaeSpawn } = require('./_fakeXaeDriver');

let errors = 0;
/** The launcher refuses Node < 18 by design; its live runs are skipped on such a runtime (CI's Node 16 leg). */
const NODE_OK = Number(process.versions.node.split('.')[0]) >= 18;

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
    assert(rec[ALLOW_XAE_BUILD] === true && rec[CONFIRM_XAE_BUILD] === true && Object.keys(rec).length === 2, 'CONFIG: the gate on in the user settings is recorded as on (a bare key also records the confirmation, on)');
    rec = settingsForConfig(configKeys(), ALLOW_XAE_BUILD, (k) => (k === CONFIRM_XAE_BUILD ? { workspaceValue: false } : undefined), (k) => (k === CONFIRM_XAE_BUILD ? false : undefined));
    assert(rec[CONFIRM_XAE_BUILD] === true, 'CONFIG: with a bare key a workspace cannot turn the XAE confirmation off either');
    // The confirmation: off only from the user scope; a workspace (which an agent can edit) cannot skip it.
    const recWith = (ins) => settingsForConfig(configKeys(), USER_SCOPE_SETTINGS, (k) => ins[k], () => undefined);
    rec = recWith({});
    assert(rec[ALLOW_XAE_BUILD] === false && rec[CONFIRM_XAE_BUILD] === true && rec[ALLOW_TEST_RUN] === false && Object.keys(rec).length === 3,
        'CONFIG: with nothing set, both user-scope keys are recorded at their safe values (gate off, confirmation on)');
    rec = recWith({ [CONFIRM_XAE_BUILD]: { workspaceValue: false, workspaceFolderValue: false } });
    assert(rec[CONFIRM_XAE_BUILD] === true, 'CONFIG: the confirmation turned off only in a workspace is recorded as on');
    rec = recWith({ [CONFIRM_XAE_BUILD]: { globalValue: false }, [ALLOW_XAE_BUILD]: { globalValue: true } });
    assert(rec[CONFIRM_XAE_BUILD] === false && rec[ALLOW_XAE_BUILD] === true, 'CONFIG: the confirmation off in the user settings is recorded as off');
    rec = recWith({ [CONFIRM_XAE_BUILD]: { globalValue: 'no' } });
    assert(rec[CONFIRM_XAE_BUILD] === true, 'CONFIG: a user value that is not the boolean false keeps the confirmation on');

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
    // The confirmation: config.json wins; the environment can only turn it on once config.json exists.
    const confOff = baseConfig({ settings: { [CONFIRM_XAE_BUILD]: false } });
    st = readServerSettings({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' }, { config: baseConfig({ settings: { [CONFIRM_XAE_BUILD]: true } }) });
    assert(st.get(CONFIRM_XAE_BUILD) === true && /VS Code \(config\.json\); environment TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD ignored/.test(st.value(CONFIRM_XAE_BUILD).source),
        'PRECEDENCE: the confirmation on in config.json stays on with TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD=0, and says the variable was ignored');
    st = readServerSettings({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: 'off' }, { config: baseConfig({ settings: {} }) });
    assert(st.get(CONFIRM_XAE_BUILD) === true && /config\.json holds no value; environment TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD ignored/.test(st.value(CONFIRM_XAE_BUILD).source),
        'PRECEDENCE: a config.json without the confirmation keeps it on; the environment cannot turn it off');
    st = readServerSettings({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' }, { config: null, configProblem: 'not valid JSON' });
    assert(st.get(CONFIRM_XAE_BUILD) === true && /config\.json cannot be used/.test(st.value(CONFIRM_XAE_BUILD).source),
        'PRECEDENCE: a broken config.json keeps the confirmation on, whatever the environment says');
    st = readServerSettings({}, { config: confOff });
    assert(st.get(CONFIRM_XAE_BUILD) === false && st.value(CONFIRM_XAE_BUILD).source === 'VS Code (config.json)',
        'PRECEDENCE: the confirmation off in config.json is off');
    st = readServerSettings({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '1' }, { config: confOff });
    assert(st.get(CONFIRM_XAE_BUILD) === true && /environment TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD \(it can only turn this on; config\.json holds false\)/.test(st.value(CONFIRM_XAE_BUILD).source),
        'PRECEDENCE: the environment can turn the confirmation back on over a config.json that turned it off');
    st = readServerSettings({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' }, { config: null });
    assert(st.get(CONFIRM_XAE_BUILD) === false && st.value(CONFIRM_XAE_BUILD).source === 'environment TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD',
        'PRECEDENCE: with no config.json at all, the environment decides the confirmation too');
    st = readServerSettings({}, { config: null });
    assert(st.get(CONFIRM_XAE_BUILD) === true && st.value(CONFIRM_XAE_BUILD).source === 'default', 'PRECEDENCE: the confirmation is on by default');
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
    if (NODE_OK) {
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
    } else console.log('[SKIP] LAUNCHER runs: this Node is older than 18, which the launcher refuses by design');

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
    const other = JSON.stringify(Object.assign({}, old, { token: 'someone-else' }));
    fs.writeFileSync(lockFile(locks, sln), other);
    /** @type {any} */ (takeover).release();
    assert(fs.readFileSync(lockFile(locks, sln), 'utf8') === other, 'LOCK: release removes only its own lock');
    fs.rmSync(lockFile(locks, sln));
    const beat = acquireXaeLock(locks, { slnPath: sln, owner: 'mcp' }, { heartbeatMs: 20 });
    const t0b = JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8')).heartbeat;
    await new Promise(r => setTimeout(r, 80));
    assert(JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8')).heartbeat > t0b, 'LOCK: the holder refreshes its heartbeat');
    // A holder whose lock was replaced must not write its heartbeat over the new one.
    const replaced = JSON.stringify(Object.assign({}, JSON.parse(fs.readFileSync(lockFile(locks, sln), 'utf8')), { token: 'new-holder', heartbeat: Date.now() }));
    fs.writeFileSync(lockFile(locks, sln), replaced);
    await new Promise(r => setTimeout(r, 80));
    assert(fs.readFileSync(lockFile(locks, sln), 'utf8') === replaced, 'LOCK: the heartbeat never overwrites a lock that is no longer its own');
    /** @type {any} */ (beat).release();
    assert(fs.readFileSync(lockFile(locks, sln), 'utf8') === replaced, 'LOCK: nor does its release remove it');
    fs.rmSync(lockFile(locks, sln));
    assert(fs.readdirSync(locks).every(n => !/\.tmp$|\.guard$/.test(n)), 'LOCK: no temporary file or guard is left behind');

    // Many processes at once, with and without a stale lock in the way: exactly one holder per round.
    {
        const worker = path.join(__dirname, '_lockWorker.js');
        const rounds = [];
        for (let i = 0; i < 12; i++) {
            const rd = path.join(tmp, 'race', `r${i}`);
            fs.mkdirSync(rd, { recursive: true });
            const rsln = path.join(tmp, 'race', 'Sol.sln');
            if (i % 2 === 1) fs.writeFileSync(lockFile(rd, rsln), JSON.stringify({ version: 1, pid: 2 ** 22 + 4321, owner: 'mcp', slnPath: rsln, started: 0, heartbeat: Date.now() }));
            const at = Date.now() + 500;
            const outs = await Promise.all(Array.from({ length: 8 }, () => new Promise((resolve) => {
                const c = spawn(process.execPath, [worker, rd, rsln, String(at), '300'], { stdio: ['ignore', 'pipe', 'inherit'] });
                let o = '';
                c.stdout.on('data', (d) => { o += d; });
                c.on('close', () => resolve(o.trim()));
            })));
            // A process that started late may win after the first winner released: that is fine. Two at once is not.
            const spans = outs.filter(x => x.startsWith('WON')).map(x => x.split(' ').slice(1).map(Number)).sort((a, b) => a[0] - b[0]);
            const overlap = spans.some((sp, k) => k > 0 && sp[0] < spans[k - 1][1]);
            rounds.push(overlap ? 'X' : String(spans.length));
        }
        assert(rounds.every(w => w !== 'X' && w !== '0'), `LOCK RACE: 8 processes, 12 rounds (half over a stale lock): never two holders at once, always a winner (winners per round: ${rounds.join(',')})`);
    }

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
        let asked = 0;
        const askingCtx = Object.assign({}, ctx, { clientCapabilities: { elicitation: {} }, request: async () => { asked++; return { action: 'accept', content: { build: true } }; } });
        r = await (async () => { try { return { text: await xae({}).run({ project: 'TcToolkitSample_PLC' }, askingCtx) }; } catch (e) { return { err: e }; } })();
        assert(r.err && r.err.code === 'busy' && /started by VS Code \(the window on \/p\/plant\)/.test(r.err.message) && fake.calls.length === 0 && asked === 0,
            'XAE: while VS Code builds the solution, xae_build is refused up front (the user is not even asked) and names the window');
        /** @type {any} */ (vs).release();
        // VS Code starts its build while the user is being asked: the lock taken after the yes refuses it.
        /** @type {any} */
        let late = null;
        const lateCtx = Object.assign({}, ctx, {
            clientCapabilities: { elicitation: {} },
            request: async () => { late = acquireXaeLock(path.join(bdir, 'xae-locks'), { slnPath, owner: 'vscode', what: '/p/late' }); return { action: 'accept', content: { build: true } }; }
        });
        r = await (async () => { try { return { text: await xae({}).run({ project: 'TcToolkitSample_PLC' }, lateCtx) }; } catch (e) { return { err: e }; } })();
        assert(late && late.ok && r.err && r.err.code === 'busy' && /\/p\/late/.test(r.err.message) && fake.calls.length === 0,
            'XAE: a VS Code build that took the lock while the user was being asked still stops xae_build before anything starts');
        late.release();
        r = await tryRun(xae({}));
        assert(r.text && fake.calls.length === 1 && /tcToolkit\.mcp\.allowXaeBuild = true \[VS Code \(config\.json\)\]/.test(r.text)
            && /config\.json, written by the VS Code window on \/projects\/plant/.test(r.text) && !fs.existsSync(lockFile(path.join(bdir, 'xae-locks'), slnPath)),
            'XAE: config.json says on: the build runs, its settings line names config.json\'s window, and the lock is released');
        // The confirmation setting: off in config.json skips the question; the environment cannot skip it.
        let questions = 0;
        const askCtx = Object.assign({}, ctx, { clientCapabilities: { elicitation: {} }, request: async () => { questions++; return { action: 'decline' }; } });
        writeMcpConfig(bdir, baseConfig({ settings: { [ALLOW_XAE_BUILD]: true, [CONFIRM_XAE_BUILD]: false } }));
        const n0 = fake.calls.length;
        r = await (async () => { try { return { text: await xae({}).run({ project: 'TcToolkitSample_PLC' }, askCtx) }; } catch (e) { return { err: e }; } })();
        assert(r.text && questions === 0 && fake.calls.length === n0 + 1 && /tcToolkit\.mcp\.confirmXaeBuild = false \[VS Code \(config\.json\)\]/.test(r.text),
            'XAE: the confirmation off in the user settings: no question is asked, the build runs, and the result names the setting and its source');
        writeMcpConfig(bdir, baseConfig({ settings: { [ALLOW_XAE_BUILD]: true } }));
        r = await (async () => { try { return { text: await xae({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' }).run({ project: 'TcToolkitSample_PLC' }, askCtx) }; } catch (e) { return { err: e }; } })();
        assert(r.err && r.err.code === 'declined' && questions === 1 && fake.calls.length === n0 + 1,
            'XAE: TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD=0 cannot skip the question once config.json exists (asked, declined, nothing started)');
        writeMcpConfig(bdir, baseConfig({ settings: { [ALLOW_XAE_BUILD]: true, [CONFIRM_XAE_BUILD]: false } }));
        r = await (async () => { try { return { text: await xae({ TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '1' }).run({ project: 'TcToolkitSample_PLC' }, askCtx) }; } catch (e) { return { err: e }; } })();
        assert(r.err && r.err.code === 'declined' && questions === 2 && fake.calls.length === n0 + 1,
            'XAE: TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD=1 asks even when the user turned the question off');
    } else {
        console.log('[SKIP] xae_build against the sample: the committed sample is absent');
    }

    // ── the setup tools ─────────────────────────────────────────────────────────────────────────
    const sroot = path.join(tmp, 'setup root');
    fs.mkdirSync(sroot);
    let changed = 0;
    const setup = Object.fromEntries(createSetupTools({
        root: async () => sroot, creationRoot: async () => ({ root: sroot, named: true }), projects: async () => ({ projects: [] }), lsp: async () => { throw new Error('not used'); },
        projectsChanged: () => { changed++; }
    }).map(x => [x.name, x]));
    assert(!isCreationRoot(os.homedir()) && !isCreationRoot(path.parse(tmp).root) && isCreationRoot(sroot),
        'SETUP: a working directory nobody named may hold a new project, but never the home folder or a filesystem root');
    {
        const unnamed = createSetupTools({ root: async () => sroot, creationRoot: async () => ({ root: sroot, named: false }), projects: async () => ({ projects: [] }),
            lsp: async () => { throw new Error('not used'); } }).find(x => x.name === 'create_project');
        let e = null;
        try { await unnamed.run({ name: 'Nowhere' }, /** @type {any} */ ({})); } catch (err) { e = err; }
        assert(e && e.code === 'needs-location' && !fs.existsSync(path.join(sroot, 'Nowhere')),
            'SETUP: with no project root (only a working directory nobody named), create_project needs an explicit location');
        const named = await unnamed.run({ name: 'Here', location: '.' }, /** @type {any} */ ({}));
        assert(/Created the solution Here\/Here\.sln/.test(named) && fs.existsSync(path.join(sroot, 'Here', 'Here.sln')), 'SETUP: …and with one, it creates the project');
        fs.rmSync(path.join(sroot, 'Here'), { recursive: true });
    }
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

    // ── review round 1 (PR #60) ─────────────────────────────────────────────────────────────────
    // Connect's writes keep a user file what it is: its mode, and a symbolic link stays a link.
    if (process.platform !== 'win32') {
        const ud = path.join(tmp, 'user files');
        fs.mkdirSync(ud);
        const secret = path.join(ud, '.claude.json');
        fs.writeFileSync(secret, '{"oauth":"x"}', { mode: 0o600 });
        fs.chmodSync(secret, 0o600);
        writeUserFileAtomic(secret, '{"oauth":"x","mcpServers":{}}');
        assert((fs.statSync(secret).mode & 0o777) === 0o600 && /mcpServers/.test(fs.readFileSync(secret, 'utf8')), 'WRITE: a 0600 config stays 0600');
        const dot = path.join(ud, 'dotfiles', 'mcp.json');
        fs.mkdirSync(path.dirname(dot));
        fs.writeFileSync(dot, '{}', { mode: 0o640 });
        fs.chmodSync(dot, 0o640);
        const link = path.join(ud, 'mcp.json');
        fs.symlinkSync(dot, link);
        writeUserFileAtomic(link, '{"mcpServers":{}}');
        assert(fs.lstatSync(link).isSymbolicLink() && fs.readFileSync(dot, 'utf8') === '{"mcpServers":{}}' && (fs.statSync(dot).mode & 0o777) === 0o640,
            'WRITE: a symlinked config stays a link; its target is updated and keeps its mode');
        const fresh = path.join(ud, 'new.json');
        writeUserFileAtomic(fresh, '{}');
        assert((fs.statSync(fresh).mode & 0o777) === 0o600, 'WRITE: a new client config is created 0600');
        assert(fs.readdirSync(ud).every(n => !n.endsWith('.tmp')) && fs.readdirSync(path.dirname(dot)).every(n => !n.endsWith('.tmp')), 'WRITE: no temporary file left');
    } else {
        console.log('[SKIP] file modes and symbolic links (POSIX checks)');
    }

    // The gate: once a config.json file exists in any state, only a valid config's JSON true opens it.
    {
        const gd = path.join(tmp, 'gate dir');
        const gate = (text) => {
            fs.mkdirSync(gd, { recursive: true });
            fs.writeFileSync(configPath(gd), text);
            const { config, problem } = readMcpConfig(gd);
            return readServerSettings({ TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1' }, { config, configProblem: problem }).value(ALLOW_XAE_BUILD);
        };
        const good = (v) => JSON.stringify(Object.assign({ version: 1 }, baseConfig({ settings: { [ALLOW_XAE_BUILD]: v } })));
        for (const [label, text] of [['broken JSON', '{ "version": 1, '], ['another format', JSON.stringify({ version: 2, installPath: REPO, settings: { [ALLOW_XAE_BUILD]: true } })],
            ['no installPath', JSON.stringify({ version: 1, settings: { [ALLOW_XAE_BUILD]: true } })], ['the string "yes"', good('yes')], ['the string "true"', good('true')], ['1', good(1)]]) {
            const v = gate(text);
            assert(v.value === false && /ignored/.test(v.source), `GATE: a config.json with ${label} keeps the gate off, the environment's 1 ignored (${v.source})`);
        }
        assert(gate(good(true)).value === true, 'GATE: a valid config.json holding JSON true opens it');
    }

    // The test-run gate follows the same rule: the environment cannot open it while config.json exists.
    {
        const gd = path.join(tmp, 'test gate dir');
        const gate = (text) => {
            fs.mkdirSync(gd, { recursive: true });
            fs.writeFileSync(configPath(gd), text);
            const { config, problem } = readMcpConfig(gd);
            return readServerSettings({ [envName(ALLOW_TEST_RUN)]: '1' }, { config, configProblem: problem }).value(ALLOW_TEST_RUN);
        };
        const good = (settings) => JSON.stringify(Object.assign({ version: 1 }, baseConfig({ settings })));
        for (const [label, text] of [
            ['broken JSON', '{ "version": 1, '],
            ['no value', good({})],
            ['the string "yes"', good({ [ALLOW_TEST_RUN]: 'yes' })]
        ]) {
            const v = gate(text);
            assert(v.value === false && /ignored/.test(v.source), `TEST GATE: a config.json with ${label} keeps run_tests off (${v.source})`);
        }
        assert(gate(good({ [ALLOW_TEST_RUN]: true })).value === true, 'TEST GATE: a valid config.json holding JSON true opens it');
    }

    // Connect keeps what the user put in the tc-toolkit entry; only command, args and ELECTRON_RUN_AS_NODE are ours.
    {
        const userJson = JSON.stringify({ mcpServers: { [ENTRY_NAME]: { command: 'node', args: ['/old'], env: { TC_TOOLKIT_COMPILER_PATH: '/my/c.cjs', ELECTRON_RUN_AS_NODE: '1' }, disabled: false, timeout: 9 } } }, null, 2);
        const mj = mergeJsonConfig(userJson, entry);
        const ej = mj.ok ? JSON.parse(mj.text).mcpServers[ENTRY_NAME] : {};
        assert(mj.ok && mj.status === 'updated' && ej.command === 'node' && ej.args[0] === launcherPath(dir) && ej.env.TC_TOOLKIT_COMPILER_PATH === '/my/c.cjs'
            && !('ELECTRON_RUN_AS_NODE' in ej.env) && ej.disabled === false && ej.timeout === 9,
            'CONNECT: an update keeps the entry\'s own env variables and keys, and drops only an ELECTRON_RUN_AS_NODE no longer wanted');
        const mj2 = mergeJsonConfig(mj.ok ? mj.text : '', { command: '/vsc/code', args: ['/l.js'], env: { ELECTRON_RUN_AS_NODE: '1' } });
        assert(mj2.ok && JSON.parse(mj2.text).mcpServers[ENTRY_NAME].env.TC_TOOLKIT_COMPILER_PATH === '/my/c.cjs' && JSON.parse(mj2.text).mcpServers[ENTRY_NAME].env.ELECTRON_RUN_AS_NODE === '1',
            'CONNECT: …and adds ELECTRON_RUN_AS_NODE beside them when VS Code\'s runtime is the command');
        const userToml = '[mcp_servers.tc-toolkit]\ncommand = "node"\nargs = ["/old"]\nstartup_timeout_sec = 60\nenabled = true\ncwd = "/w"\nenv_vars = ["A"]\n\n[mcp_servers.tc-toolkit.env]\nTC_TOOLKIT_COMPILER_PATH = "/x"\n\n[profiles.fast]\nmodel = "o3"\n';
        const mt = mergeTomlConfig(userToml, { command: '/vsc/code', args: ['/l.js'], env: { ELECTRON_RUN_AS_NODE: '1' } });
        assert(mt.ok && mt.status === 'updated' && /command = "\/vsc\/code"\nargs = \["\/l\.js"\]\nstartup_timeout_sec = 60\nenabled = true\ncwd = "\/w"\nenv_vars = \["A"\]/.test(mt.text)
            && /\[mcp_servers\.tc-toolkit\.env\]\nELECTRON_RUN_AS_NODE = "1"\nTC_TOOLKIT_COMPILER_PATH = "\/x"\n\n\[profiles\.fast\]/.test(mt.text),
            'CONNECT: TOML: an update sets command, args and ELECTRON_RUN_AS_NODE and keeps every other line of the entry\'s tables');
        const back = mergeTomlConfig(mt.ok ? mt.text : '', entry);
        assert(back.ok && !/ELECTRON_RUN_AS_NODE/.test(back.text) && /TC_TOOLKIT_COMPILER_PATH = "\/x"/.test(back.text) && /startup_timeout_sec = 60/.test(back.text)
            && mergeTomlConfig(back.ok ? back.text : '', entry).status === 'unchanged', 'CONNECT: TOML: back to node: only ELECTRON_RUN_AS_NODE goes; idempotent after');
        const inlineEnv = mergeTomlConfig('[mcp_servers.tc-toolkit]\ncommand = "node"\nargs = ["/old"]\nenv = { "A" = "1" }\n', entry);
        assert(inlineEnv.ok && /env = \{ "A" = "1" \}/.test(inlineEnv.text), 'CONNECT: TOML: an inline env the change does not touch is kept');
        assert(!mergeTomlConfig('[mcp_servers.tc-toolkit]\ncommand = "node"\nenv = { "A" = "1" }\n', { command: '/c', args: [], env: { ELECTRON_RUN_AS_NODE: '1' } }).ok,
            'CONNECT: TOML: an inline env the change would touch is refused');
        // Shapes a line-based merge would corrupt are refused (or stepped over), never rewritten wrongly.
        const triple = mergeTomlConfig('instructions = """\nfoo\n[mcp_servers.tc-toolkit]\nbar\n"""\n\n[mcp_servers.other]\ncommand = "x"\n', entry);
        assert(!triple.ok && /multi-line string/.test(triple.problem), 'CONNECT: TOML: a multi-line string anywhere is refused');
        assert(!mergeTomlConfig("x = '''\n[a]\n'''\n", entry).ok, 'CONNECT: TOML: a multi-line literal string too');
        const nested = mergeTomlConfig('[mcp_servers.tc-toolkit]\ncommand = "node"\nargs = [\n  ["nested"]\n]\n\n[mcp_servers.after]\ncommand = "y"\n', entry);
        assert(!nested.ok && /multi-line value/.test(nested.problem), 'CONNECT: TOML: a multi-line value inside the entry is refused');
        const elsewhere = 'paths = [\n  ["[mcp_servers.tc-toolkit]"],\n  "x",\n]\n[mcp_servers.other]\ncommand = "x"\n';
        const ew = mergeTomlConfig(elsewhere, entry);
        assert(ew.ok && ew.status === 'added' && ew.text.startsWith(elsewhere) && (ew.text.match(/^\[mcp_servers\.tc-toolkit\]$/mg) || []).length === 1,
            'CONNECT: TOML: a multi-line array elsewhere (even one holding a table-like line) is stepped over; the entry is appended');
    }

    // The launch command: never a desktop app's config from a remote window, never VS Code's server runtime, a note on versioned paths.
    {
        const base = { launcher: '/h/.tc-toolkit/mcp/launch.js', minMajor: 18, execPath: '/usr/share/code/code' };
        assert('problem' in chooseLaunch(Object.assign({}, base, { node: { path: '/usr/bin/node', major: 22 }, clientId: 'cursor', remoteName: 'ssh-remote' })),
            'LAUNCH: in a remote window a desktop client (Cursor) is refused: its config would land on the remote machine');
        const rn = chooseLaunch(Object.assign({}, base, { node: { path: '/home/u/.vscode-server/bin/abc/node', major: 22 }, clientId: 'codex', remoteName: 'wsl', execPath: '/home/u/.vscode-server/bin/abc/node' }));
        assert('problem' in rn && /Install Node there/.test(/** @type {any} */ (rn).problem), 'LAUNCH: remote, only VS Code\'s server node: refused (it changes with every update)');
        const rok = chooseLaunch(Object.assign({}, base, { node: { path: '/usr/bin/node', major: 22 }, clientId: 'codex', remoteName: 'wsl' }));
        assert('launch' in rok && rok.launch.command === 'node', 'LAUNCH: remote with a real node on PATH: bare node for a terminal client');
        const nvm = chooseLaunch(Object.assign({}, base, { node: { path: '/home/u/.nvm/versions/node/v22.1.0/bin/node', major: 22 }, clientId: 'claude-desktop' }));
        assert('launch' in nvm && nvm.launch.command === '/home/u/.nvm/versions/node/v22.1.0/bin/node' && /changes when that Node is upgraded/.test(nvm.note || ''),
            'LAUNCH: a desktop client gets node\'s absolute path, with a note when it is a version-manager path');
        const oldNode = chooseLaunch(Object.assign({}, base, { node: { path: '/usr/bin/node', major: 16 }, clientId: 'codex' }));
        assert('launch' in oldNode && oldNode.launch.command === base.execPath && oldNode.launch.env.ELECTRON_RUN_AS_NODE === '1' && !oldNode.note,
            'LAUNCH: no Node 18+: VS Code\'s own runtime as Node');
    }

    // The launcher: a Node too old is refused; a recorded install that is gone falls back to the newest installed copy.
    {
        installLauncher(dir);
        writeMcpConfig(dir, baseConfig());
        const pre = path.join(tmp, 'old-node.js');
        fs.writeFileSync(pre, "Object.defineProperty(process, 'versions', { value: Object.assign({}, process.versions, { node: '16.20.0' }) });\n");
        const runIt = (args, extraEnv) => new Promise((resolve) => {
            const c = spawn(process.execPath, args, { env: Object.assign({}, process.env, extraEnv), stdio: ['pipe', 'pipe', 'pipe'] });
            let out = '';
            let err = '';
            c.stdout.on('data', (d) => { out += d; });
            c.stderr.on('data', (d) => { err += d; });
            c.on('exit', (code) => resolve({ code, out, err }));
            c.stdin.end();
        });
        const tooOld = await runIt(['-r', pre, launcherPath(dir)], { TC_TOOLKIT_MCP_DIR: dir });
        assert(tooOld.code === 1 && /Node 16\.20\.0; the TC Toolkit MCP server needs Node 18 or newer/.test(tooOld.err), 'LAUNCHER: a Node older than 18 is refused with a clear message');

        if (NODE_OK) {
        const home = path.join(tmp, 'fake home');
        const exts = path.join(home, '.vscode', 'extensions');
        const cursorExts = path.join(home, '.cursor', 'extensions');
        const mk = (root, name, withServer) => {
            const d = path.join(root, name);
            fs.mkdirSync(path.join(d, 'src', 'mcp'), { recursive: true });
            if (withServer) fs.writeFileSync(path.join(d, 'src', 'mcp', 'server.js'), `exports.run = () => { process.stdout.write('RAN ${name}\\n'); };\n`);
            return d;
        };
        mk(exts, 'pub.twincat-plc-toolkit-0.10.0', true);
        mk(exts, 'pub.twincat-plc-toolkit-0.12.0', true);
        mk(exts, 'pub.twincat-plc-toolkit-0.13.2-win32-x64', true);
        mk(exts, 'pub.twincat-plc-toolkit-0.20.0', false);
        mk(exts, 'pub.twincat-plc-toolkit-extra-9.9.9', true);
        mk(exts, 'otherpub.twincat-plc-toolkit-9.9.9', true);
        mk(exts, 'xyz.twincat-plc-toolkit-9.9.9', true);
        mk(exts, 'other.thing-9.9.9', true);
        const cursorNewer = mk(cursorExts, 'pub.twincat-plc-toolkit-0.14.0', true);
        const launchEnv = { TC_TOOLKIT_MCP_DIR: dir, HOME: home, USERPROFILE: home, VSCODE_EXTENSIONS: '' };
        writeMcpConfig(dir, baseConfig({ installPath: path.join(exts, 'pub.twincat-plc-toolkit-0.11.1'), extensionVersion: '0.11.1' }));
        let fb = await runIt([launcherPath(dir)], launchEnv);
        assert(fb.code === 0 && /RAN pub\.twincat-plc-toolkit-0\.13\.2-win32-x64/.test(fb.out) && /is gone: .*; using .*0\.13\.2.* from the same extensions folder/.test(fb.err)
            && fb.err.trim().split('\n').length === 1,
            `LAUNCHER: the recorded install gone: the newest copy with a server in the same editor's folder is used (not another editor's newer one, not another extension sharing the name's start), said in one line (${fb.err.trim()})`);
        // Only older copies in its own folder: another editor's same-or-newer copy, with a loud warning.
        writeMcpConfig(dir, baseConfig({ installPath: path.join(exts, 'pub.twincat-plc-toolkit-0.13.5'), extensionVersion: '0.13.5' }));
        fb = await runIt([launcherPath(dir)], launchEnv);
        assert(fb.code === 0 && /RAN pub\.twincat-plc-toolkit-0\.14\.0/.test(fb.out) && /WARNING: .*USING ANOTHER EDITOR'S COPY: .*\.cursor.*0\.14\.0/.test(fb.err),
            `LAUNCHER: no same-or-newer copy in its own folder: another editor's is used, with a WARNING naming it (${fb.err.trim().slice(0, 120)}…)`);
        // Only older copies anywhere: refused, never downgraded.
        fs.rmSync(cursorNewer, { recursive: true });
        fb = await runIt([launcherPath(dir)], launchEnv);
        assert(fb.code === 1 && /no copy of the same or a newer version was found \(only an older one, .*0\.1[0-3]/.test(fb.err) && !/RAN/.test(fb.out),
            'LAUNCHER: only older copies: refused (exit 1), naming the older one it did not use');
        } else console.log('[SKIP] LAUNCHER fallback runs: this Node is older than 18, which the launcher refuses by design');
    }

    // The lock's stale takeover removes only the very entry it judged stale: another writer that
    // replaces the lock between the read and the removal keeps its lock.
    {
        const tl = path.join(tmp, 'takeover locks');
        const tsln = path.join(tmp, 'T', 'T.sln');
        fs.mkdirSync(tl, { recursive: true });
        fs.writeFileSync(lockFile(tl, tsln), JSON.stringify({ version: 1, pid: 2 ** 22 + 99, owner: 'mcp', slnPath: tsln, what: '', started: 1, token: 'dead', heartbeat: Date.now() }));
        const live = JSON.stringify({ version: 1, pid: process.pid, owner: 'vscode', slnPath: tsln, what: '/p/new', started: Date.now(), token: 'newcomer', heartbeat: Date.now() });
        const r = acquireXaeLock(tl, { slnPath: tsln, owner: 'mcp' }, { beforeRemoveStale: (f) => { fs.writeFileSync(f, live); } });
        assert(!r.ok && /** @type {any} */ (r).holder.token === 'newcomer' && fs.readFileSync(lockFile(tl, tsln), 'utf8') === live,
            'LOCK: a lock written between the stale read and the removal is not removed; the acquire is refused naming it');
        fs.rmSync(lockFile(tl, tsln));
        // A guard left by a dead process, and an old-format empty one, are broken (moved away, then removed).
        const g = `${lockFile(tl, tsln)}.guard`;
        fs.writeFileSync(lockFile(tl, tsln), JSON.stringify({ version: 1, pid: 2 ** 22 + 99, owner: 'mcp', slnPath: tsln, started: 1, token: 'dead', heartbeat: 1 }));
        fs.mkdirSync(g);
        fs.writeFileSync(path.join(g, 'owner'), `${2 ** 22 + 98} x ${Date.now()}`);
        const r2 = acquireXaeLock(tl, { slnPath: tsln, owner: 'mcp' });
        assert(r2.ok && fs.readdirSync(tl).every(n => !/\.guard|\.old$|\.new$|\.tmp$/.test(n)), 'LOCK: a guard whose owner process is gone is broken, nothing left behind');
        /** @type {any} */ (r2).release();
        fs.writeFileSync(lockFile(tl, tsln), JSON.stringify({ version: 1, pid: 2 ** 22 + 99, owner: 'mcp', slnPath: tsln, started: 1, token: 'dead', heartbeat: 1 }));
        fs.mkdirSync(g);
        const longAgo = new Date(Date.now() - 20000);
        fs.utimesSync(g, longAgo, longAgo);
        const r3 = acquireXaeLock(tl, { slnPath: tsln, owner: 'mcp' });
        assert(r3.ok, 'LOCK: an old-format (empty) guard older than its limit is broken');
        /** @type {any} */ (r3).release();
        // A live guard: the extension host's short wait is kept (it blocks the host's thread).
        fs.writeFileSync(lockFile(tl, tsln), JSON.stringify({ version: 1, pid: 2 ** 22 + 99, owner: 'mcp', slnPath: tsln, started: 1, token: 'dead', heartbeat: 1 }));
        fs.mkdirSync(g);
        fs.writeFileSync(path.join(g, 'owner'), `${process.pid} live ${Date.now()}`);
        const tStart = Date.now();
        const r4 = acquireXaeLock(tl, { slnPath: tsln, owner: 'vscode' }, { guardWaitMs: 40 });
        const took = Date.now() - tStart;
        // Far under the 3000 ms default wait; a tighter bound flaked on a loaded Windows runner (273 ms).
        assert(!r4.ok && took < 1500 && fs.existsSync(path.join(g, 'owner')), `LOCK: a held guard makes a short-wait acquire give up within its budget (${took} ms), the guard left alone`);
        fs.rmSync(g, { recursive: true });
    }

    // Switching ELECTRON_RUN_AS_NODE off leaves no empty env table behind.
    {
        const on = mergeTomlConfig('model = "x"\n', { command: '/c', args: ['/l.js'], env: { ELECTRON_RUN_AS_NODE: '1' } });
        const off = mergeTomlConfig((on.ok ? on.text : '') + '\n[profiles.p]\nm = 1\n', entry);
        assert(off.ok && !/tc-toolkit\.env/.test(off.text) && /args = \[[^\]]*\]\n\n\[profiles\.p\]/.test(off.text),
            'CONNECT: TOML: an env table that held only ELECTRON_RUN_AS_NODE is removed with it');
    }

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll MCP connect tests passed.');
})().catch((e) => { console.error(e); process.exit(1); });
