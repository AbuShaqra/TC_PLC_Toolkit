/**
 * @file test_mcp_server.js
 * @description The TC Toolkit MCP server (src/mcp/server.js, roadmap R16 phases 2 to 4) as a client sees it:
 * spawned over stdio on a copy of the committed sample, spoken to in newline-delimited JSON-RPC.
 *
 * Pinned:
 *   - the handshake: `initialize` echoes a supported protocol version and offers the newest for an
 *     unknown one, names the server `tc-toolkit`, sends the instructions; `notifications/initialized`;
 *     `ping`; every stdout line is a JSON-RPC message (logs go to stderr); bad JSON is a -32700;
 *   - `tools/list` is exactly the read, write, compile and library surface (`xae_build` on Windows only);
 *   - the compile and build tools (phase 4): `compile` with ZERO findings on the sample (the bundled
 *     compiler, where a Node >= 22 runs it: the optional gate `mcp-compile-real`), progress, the settings
 *     and their source named, a compiler path from the environment, out-of-root refused, a cancel and
 *     the end of the input stopping the compiler with nothing left behind; `xae_build` refused off
 *     Windows and while `tcToolkit.mcp.allowXaeBuild` is off, and in process against the scripted
 *     driver: placed problems, generated files, elicitation, cancel and force stop, the compile fallback;
 *   - the write tools on a fresh copy of the sample (phase 3): every tool's success and its result,
 *     the bytes outside the edited block identical (BOM and CRLF kept), the .plcproj in step; refusals
 *     for unsaved edits in a live window (a dead process or an expired heartbeat ignored), a path out of
 *     the root, bad names, an existing object or member, a file changed since it was read, content that
 *     cannot be stored; diagnostics still ZERO after a create / write / delete round trip;
 *   - resources (the guide with its preface, a guide section, the build guide, the object tree; an
 *     unknown uri is a JSON-RPC error) and prompts;
 *   - every tool on the sample copy, and `diagnostics` reports ZERO findings on the correct sample;
 *   - a file changed on disk after indexing is re-sent to the language server before the next check;
 *   - confinement: a relative escape, an absolute path outside and a symlink out of the root are refused;
 *   - a tool failure is a result with `isError: true`, an unknown tool a JSON-RPC error;
 *   - cancellation: a cancelled request gets no response, and the server keeps answering;
 *   - with no `--root` and a working directory that holds no project, the client's MCP roots are used.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { createProjectCache, isImplicitProjectRoot, isInsideRoot, DISCOVERY_TTL_MS } = require('../src/mcp/scope');
const { parseTwinCatXml, componentCdataSpan } = require('../src/xmlParser');
const { writeWindowState, stateDir } = require('../src/core/unsavedEdits');
const { createBuildTools, OUTSIDE, LOG_TAIL, showPath } = require('../src/mcp/buildTools');
const { readServerSettings } = require('../src/mcp/settings');
const { serveMcp } = require('../src/mcp/protocol');
const { checkSetup } = require('../src/compileCheck');
const { FALLBACK_INTRO } = require('../src/xaeBuild');
const { createFakeXaeSpawn } = require('./_fakeXaeDriver');
const { writePresence } = require('../src/core/windowPresence');
const { createXaeConfirmResponder } = require('../src/xaeConfirmResponder');
const { reportCoverage } = require('./_coverage');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const SAMPLE = path.join(__dirname, '..', 'sample');
if (!fs.existsSync(path.join(SAMPLE, 'TcToolkitSample'))) {
    console.log('[SKIP] the committed sample is absent');
    process.exit(0);
}

const SERVER = path.join(__dirname, '..', 'src', 'mcp', 'server.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_mcp_'));
// A space in the root's own name: every path the tools print and take must survive it.
const root = path.join(tmp, 'work space');
const outside = path.join(tmp, 'outside');
fs.cpSync(SAMPLE, root, { recursive: true });
fs.mkdirSync(outside);
fs.copyFileSync(path.join(root, 'TcToolkitSample', 'TcToolkitSample_PLC', 'POUs', 'MAIN.TcPOU'), path.join(outside, 'SECRET.TcPOU'));
let linkMade = false;
try {
    fs.symlinkSync(outside, path.join(root, 'escape'), 'dir');
    linkMade = true;
} catch (e) { /* no symlinks here (Windows without the right): that one check is skipped */ }

const PLC = 'TcToolkitSample/TcToolkitSample_PLC';
const MAIN = `${PLC}/POUs/MAIN.TcPOU`;
const STATION = `${PLC}/POUs/Machine/FB_Station.TcPOU`;
const GVL_SYSTEM = `${PLC}/GVLs/GVL_System.TcGVL`;

/**
 * Starts the server and returns a small client over its stdio.
 * @param {string[]} args
 * @param {{cwd?: string, env?: Object, onRequest?: (msg: any) => any}} [opts]
 */
function startClient(args, opts = {}) {
    const child = spawn(process.execPath, [SERVER, ...args], { cwd: opts.cwd || tmp, stdio: ['pipe', 'pipe', 'pipe'], env: Object.assign({}, process.env,
        // Never the developer's own ~/.tc-toolkit/mcp (a real config.json would change the settings and diagnostics).
        { TC_TOOLKIT_MCP_DIR: path.join(tmp, 'default mcp dir') }, opts.env || {}) });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    const pending = new Map();
    const received = [];
    const badLines = [];
    let buf = '';
    let nextId = 1;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            let msg;
            try { msg = JSON.parse(line); } catch (e) { badLines.push(line); continue; }
            if (!msg || msg.jsonrpc !== '2.0') { badLines.push(line); continue; }
            received.push(msg);
            if (typeof msg.method === 'string' && msg.id !== undefined) {
                // A request from the server (roots/list).
                const result = opts.onRequest ? opts.onRequest(msg) : null;
                child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
                continue;
            }
            const waiter = pending.get(`${typeof msg.id}:${msg.id}`);
            if (waiter) { pending.delete(msg.id); waiter(msg); }
        }
    });
    const writeRaw = (text) => child.stdin.write(text);
    const send = (method, params, id = nextId++) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(`${typeof id}:${id}`); reject(new Error(`timed out: ${method}`)); }, 120000);
        pending.set(`${typeof id}:${id}`, (m) => { clearTimeout(timer); resolve(m); });
        writeRaw(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const notify = (method, params) => writeRaw(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    const call = async (name, toolArgs) => {
        const m = await send('tools/call', { name, arguments: toolArgs || {} });
        const text = m.result && m.result.content && m.result.content[0] ? m.result.content[0].text : '';
        return { msg: m, text, isError: !!(m.result && m.result.isError) };
    };
    const close = () => new Promise((resolve) => {
        child.on('exit', resolve);
        child.stdin.end();
        setTimeout(() => child.kill(), 15000).unref();
    });
    return { child, send, notify, call, writeRaw, close, received, badLines, stderr: () => stderr, nextId: () => nextId++ };
}

/**
 * The write tools (phase 3) on a fresh copy of the sample, with the unsaved-edit state in a folder of
 * its own (TC_TOOLKIT_MCP_DIR).
 */
async function writeToolChecks() {
    const wroot = path.join(tmp, 'write root');
    fs.cpSync(SAMPLE, wroot, { recursive: true });
    const mcpDir = path.join(tmp, 'mcp state');
    const unsavedDir = stateDir({ TC_TOOLKIT_MCP_DIR: mcpDir });
    const w = startClient(['--root', wroot], { env: { TC_TOOLKIT_MCP_DIR: mcpDir } });
    await w.send('initialize', initParams('2025-06-18'));
    w.notify('notifications/initialized');
    const abs = (rel) => path.join(wroot, ...rel.split('/'));
    const plcprojAbs = abs(`${PLC}/TcToolkitSample_PLC.plcproj`);
    const snapshot = () => {
        const m = new Map();
        const walk = (d) => {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                const p = path.join(d, e.name);
                if (e.isDirectory()) walk(p); else m.set(p, fs.readFileSync(p));
            }
        };
        walk(wroot);
        return m;
    };
    const original = snapshot();
    const entriesOf = (text) => [...text.matchAll(/<(Compile|Folder) Include="([^"]+)"/g)].map(m => `${m[1]}:${m[2]}`).sort().join('|');
    const plcprojEntries0 = entriesOf(fs.readFileSync(plcprojAbs, 'utf8'));
    const deadPid = await new Promise((res) => { const ch = spawn(process.execPath, ['-e', '']); ch.on('exit', () => res(ch.pid)); });

    // ---- write_object ----
    const stationAbs = abs(STATION);
    const before = fs.readFileSync(stationAbs, 'utf8');
    const ro = await w.call('read_object', { path: STATION, component: 'method_Cyclic' });
    const version = (/Version: ([0-9a-f]{12})/.exec(ro.text) || [])[1];
    assert(!!version, 'read_object prints the file version');
    const ctx = parseTwinCatXml(before.replace(/^\uFEFF/, '')).components.find(x => x.id === 'method_Cyclic');
    const oldImpl = ctx.implementation;
    const newImpl = oldImpl.replace(/\r\n/g, '\n') + '// written by an agent\n';
    const wo = await w.call('write_object', { path: STATION, component: 'method_Cyclic', implementation: newImpl, expected_version: version });
    const after = fs.readFileSync(stationAbs, 'utf8');
    assert(!wo.isError && /Wrote .*FB_Station\.TcPOU: implementation of "method_Cyclic"/.test(wo.text) && /Language checks of .*: 0 finding\(s\)/.test(wo.text),
        `write_object writes one block and returns the file's language checks (${wo.text.split('\n')[0]})`);
    const spanB = componentCdataSpan(before, ctx.xmlContext, 'Implementation');
    const spanA = componentCdataSpan(after, ctx.xmlContext, 'Implementation');
    assert(before.slice(0, spanB.start) === after.slice(0, spanA.start) && before.slice(spanB.end) === after.slice(spanA.end),
        'every byte outside the edited CDATA block is unchanged (BOM, LineIds, other members)');
    const written = after.slice(spanA.start, spanA.end);
    assert(written.includes('// written by an agent\r\n') && !/[^\r]\n/.test(written), 'the new block takes the file\'s CRLF line endings');
    const stale = await w.call('write_object', { path: STATION, component: 'method_Cyclic', implementation: 'x := 1;', expected_version: version });
    assert(stale.isError && /changed-on-disk/.test(stale.text) && fs.readFileSync(stationAbs, 'utf8') === after, 'a file changed since its version was read is refused, unchanged');
    const cdata = await w.call('write_object', { path: STATION, component: 'method_Cyclic', implementation: 's := \']]>\';' });
    assert(cdata.isError && /bad-content/.test(cdata.text), 'content holding "]]>" is refused');
    const ver = async (p = STATION) => (/Version: ([0-9a-f]{12})/.exec((await w.call('read_object', { path: p })).text) || [])[1];
    const noVer = await w.call('write_object', { path: STATION, component: 'method_Cyclic', implementation: 'x := 1;' });
    assert(noVer.isError && /bad-argument/.test(noVer.text) && /expected_version/.test(noVer.text) && fs.readFileSync(stationAbs, 'utf8') === after,
        'a write without expected_version is refused, unchanged');
    const hdr = await w.call('write_object', { expected_version: await ver(), path: STATION, declaration: 'FUNCTION_BLOCK FB_Other\nVAR\nEND_VAR\n' });
    assert(hdr.isError && /bad-content/.test(hdr.text) && /FB_Other/.test(hdr.text), 'a declaration naming another object is refused (no rename here)');
    const noPane = await w.call('write_object', { expected_version: await ver(), path: STATION, component: 'prop_State', implementation: 'x := 1;' });
    assert(noPane.isError && /no-pane/.test(noPane.text), 'a pane the component lacks is refused');
    for (const [label, bad] of [['a control character', 'x := 1; (* \u0001 *)'], ['U+FFFF', 'x := 1; (* \uFFFF *)'], ['a lone surrogate', 'x := 1; (* \uD800 *)']]) {
        const r = await w.call('write_object', { expected_version: await ver(), path: STATION, component: 'method_Cyclic', implementation: bad });
        assert(r.isError && /bad-content/.test(r.text) && fs.readFileSync(stationAbs, 'utf8') === after, `content holding ${label} is refused (XML cannot hold it)`);
    }
    const twoPou = await w.call('write_object', { expected_version: await ver(), path: STATION, declaration: 'FUNCTION_BLOCK FB_Station\nVAR\nEND_VAR\nFUNCTION_BLOCK FB_Second\n' });
    assert(twoPou.isError && /more than one/.test(twoPou.text), 'a declaration holding a second POU is refused');
    const gvlBefore = fs.readFileSync(abs(GVL_SYSTEM));
    const inString = await w.call('write_object', { expected_version: await ver(GVL_SYSTEM), path: GVL_SYSTEM,
        declaration: fs.readFileSync(abs(GVL_SYSTEM), 'utf8').replace(/^\uFEFF/, '').match(/<Declaration><!\[CDATA\[([\s\S]*?)\]\]>/)[1].replace(/END_VAR/, "\tsNote\t: STRING := 'TYPE here (* not a comment';\r\nEND_VAR") });
    assert(!inString.isError, `a keyword or comment marker inside a string literal is not read as code (${inString.text.split('\n')[0].slice(0, 80)})`);
    fs.writeFileSync(abs(GVL_SYSTEM), gvlBefore);
    const outW = await w.call('write_object', { path: '../outside/SECRET.TcPOU', implementation: 'x := 1;' });
    assert(outW.isError && /outside-root/.test(outW.text), 'write_object refuses a path out of the root');
    const same = await w.call('write_object', { expected_version: await ver(), path: STATION, component: 'method_Cyclic', implementation: newImpl });
    assert(!same.isError && /^No change/.test(same.text) && fs.readFileSync(stationAbs, 'utf8') === after, 'writing the same text again changes nothing');

    // ---- in process: a change between the version check and the edit's own read is refused too ----
    {
        const { createWriteTools } = require('../src/mcp/writeTools');
        const inProc = createWriteTools({ root: async () => wroot, projects: async () => ({ projects: [] }), lsp: async () => { throw new Error('no language server here'); },
            unsavedDir: () => path.join(tmp, 'no state') });
        const writeTool = inProc.find(t => t.name === 'write_object');
        const realRead = fs.readFileSync;
        const v0 = await ver();
        const stationNow = fs.readFileSync(stationAbs, 'utf8');
        let reads = 0;
        fs.readFileSync = function (file, ...rest) {
            if (path.resolve(String(file)) === stationAbs && ++reads === 2) fs.writeFileSync(stationAbs, stationNow.replace('METHOD Cyclic', 'METHOD Cyclic (* someone else *)'));
            return realRead.call(this, file, ...rest);
        };
        let refused = null;
        try {
            await writeTool.run({ path: STATION, component: 'method_Cyclic', implementation: 'x := 1;', expected_version: v0 }, { cancelled: () => false });
        } catch (e) { refused = e; } finally { fs.readFileSync = realRead; }
        assert(refused && refused.code === 'changed-on-disk' && /someone else/.test(fs.readFileSync(stationAbs, 'utf8')) && !/x := 1;/.test(fs.readFileSync(stationAbs, 'utf8')),
            'a change after the version check but before the edit reads the file is refused, the other change kept');
        fs.writeFileSync(stationAbs, stationNow);
    }

    // ---- unsaved edits in a live window are refused; a dead or silent window is ignored ----
    const now = Date.now();
    writeWindowState(unsavedDir, { pid: process.pid, heartbeat: now, window: 'C:\\Work\\Line 1', files: [{ path: stationAbs, reason: 'pending' }] });
    const blocked = await w.call('write_object', { expected_version: await ver(), path: STATION, component: 'method_Cyclic', implementation: 'x := 1;' });
    assert(blocked.isError && /unsaved-edits/.test(blocked.text) && /Line 1/.test(blocked.text) && /save or discard/.test(blocked.text)
        && fs.readFileSync(stationAbs, 'utf8') === after, 'a file a live window lists as unsaved is refused, naming the window, unchanged');
    const blockedDel = await w.call('delete', { path: `${PLC}/POUs/Machine` });
    assert(blockedDel.isError && /unsaved-edits/.test(blockedDel.text) && fs.existsSync(stationAbs), 'deleting a folder that holds a listed file is refused');
    writeWindowState(unsavedDir, { pid: process.pid, heartbeat: now, window: 'w', files: [{ path: plcprojAbs, reason: 'dirty' }] });
    const blockedCreate = await w.call('create_object', { folder: `${PLC}/POUs`, kind: 'FUNCTION_BLOCK', name: 'FB_Blocked' });
    assert(blockedCreate.isError && /unsaved-edits/.test(blockedCreate.text) && !fs.existsSync(abs(`${PLC}/POUs/FB_Blocked.TcPOU`)),
        'a structure change is refused while the .plcproj is dirty in a window');
    writeWindowState(unsavedDir, { pid: process.pid, heartbeat: now - 3 * 60000, window: 'old', files: [{ path: plcprojAbs, reason: 'dirty' }, { path: stationAbs, reason: 'pending' }] });
    writeWindowState(unsavedDir, { pid: deadPid, heartbeat: now, window: 'dead', files: [{ path: plcprojAbs, reason: 'dirty' }, { path: stationAbs, reason: 'pending' }] });
    const staleOk = await w.call('write_object', { expected_version: await ver(), path: STATION, component: 'method_Cyclic', implementation: oldImpl });
    assert(!staleOk.isError && fs.readFileSync(stationAbs, 'utf8') === before, `an expired heartbeat and a dead process are ignored: the write goes through (and restores the file byte for byte)`);
    fs.rmSync(mcpDir, { recursive: true, force: true });

    // ---- create_object ----
    const decl = 'FUNCTION_BLOCK FB_Agent\nVAR_INPUT\n\tbEnable : BOOL;\nEND_VAR\nVAR_OUTPUT\n\tnCount : INT;\nEND_VAR\n';
    const co = await w.call('create_object', { folder: `${PLC}/POUs`, kind: 'FUNCTION_BLOCK', name: 'FB_Agent', declaration: decl, implementation: 'IF bEnable THEN\n\tnCount := nCount + 1;\nEND_IF\n' });
    const agentAbs = abs(`${PLC}/POUs/FB_Agent.TcPOU`);
    assert(!co.isError && fs.existsSync(agentAbs) && /registered it in .*TcToolkitSample_PLC\.plcproj/.test(co.text) && /0 finding\(s\)/.test(co.text),
        `create_object creates, registers and checks a function block (${co.text.split('\n')[0].slice(0, 100)})`);
    assert(fs.readFileSync(plcprojAbs, 'utf8').includes('<Compile Include="POUs\\FB_Agent.TcPOU">'), 'the .plcproj compiles it');
    const coAgain = await w.call('create_object', { folder: `${PLC}/POUs`, kind: 'FB', name: 'FB_Agent' });
    assert(coAgain.isError && /exists/.test(coAgain.text), 'an existing object file is refused');
    const coDup = await w.call('create_object', { folder: `${PLC}/DUTs`, kind: 'FB', name: 'fb_station' });
    assert(coDup.isError && /exists/.test(coDup.text) && /FB_Station/.test(coDup.text) && !fs.existsSync(abs(`${PLC}/DUTs/fb_station.TcPOU`)),
        'an object named like one elsewhere in the project (any case) is refused');
    for (const bad of ['1st', 'CON', 'FB-X', '']) {
        const r = await w.call('create_object', { folder: `${PLC}/POUs`, kind: 'FB', name: bad });
        assert(r.isError && /bad-name/.test(r.text), `the name "${bad}" is refused`);
    }
    const coKind = await w.call('create_object', { folder: `${PLC}/POUs`, kind: 'FB', name: 'FB_Kind', declaration: 'PROGRAM FB_Kind\nVAR\nEND_VAR\n' });
    assert(coKind.isError && /bad-content/.test(coKind.text) && !fs.existsSync(abs(`${PLC}/POUs/FB_Kind.TcPOU`)), 'a declaration of another kind is refused');
    const coOut = await w.call('create_object', { folder: '../outside', kind: 'FB', name: 'FB_Out' });
    assert(coOut.isError && /outside-root/.test(coOut.text), 'create_object refuses a folder out of the root');
    fs.mkdirSync(abs(`${PLC}/Loose`));
    const coLoose = await w.call('create_object', { folder: `${PLC}/Loose`, kind: 'FB', name: 'FB_Loose' });
    assert(coLoose.isError && /not-a-project-folder/.test(coLoose.text), 'a directory the .plcproj does not know is refused');
    fs.rmdirSync(abs(`${PLC}/Loose`));
    const coDut = await w.call('create_object', { folder: `${PLC}/DUTs`, kind: 'DUT', name: 'ST_Agent', declaration: 'TYPE ST_Agent :\nSTRUCT\n\tnValue : INT;\nEND_STRUCT\nEND_TYPE\n' });
    const coGvl = await w.call('create_object', { folder: `${PLC}/GVLs`, kind: 'GVL', name: 'GVL_Agent', declaration: '{attribute \'qualified_only\'}\nVAR_GLOBAL\n\tstAgent : ST_Agent;\n\tfbAgent : FB_Agent;\nEND_VAR\n' });
    const coItf = await w.call('create_object', { folder: `${PLC}/POUs/Interfaces`, kind: 'INTERFACE', name: 'I_Agent' });
    assert(!coDut.isError && !coGvl.isError && !coItf.isError && /0 finding\(s\)/.test(coGvl.text), 'a DUT, a GVL using it and an interface are created and check clean');

    // ---- create_folder, create_member ----
    const cf = await w.call('create_folder', { path: `${PLC}/POUs`, name: 'Agent Work' });
    assert(!cf.isError && fs.statSync(abs(`${PLC}/POUs/Agent Work`)).isDirectory() && fs.readFileSync(plcprojAbs, 'utf8').includes('<Folder Include="POUs\\Agent Work" />'),
        'create_folder makes a project folder (with a space) and registers it');
    const cfAgain = await w.call('create_folder', { path: `${PLC}/POUs`, name: 'Agent Work' });
    assert(cfAgain.isError && /exists/.test(cfAgain.text), 'an existing folder is refused');
    const cfBad = await w.call('create_folder', { path: `${PLC}/POUs`, name: 'a|b' });
    assert(cfBad.isError && /bad-name/.test(cfBad.text), 'a folder name Windows refuses is refused');
    const coSub = await w.call('create_object', { folder: `${PLC}/POUs/Agent Work`, kind: 'PROGRAM', name: 'PRG_Agent', implementation: 'GVL_Agent.fbAgent(bEnable := TRUE);\n' });
    assert(!coSub.isError && /0 finding\(s\)/.test(coSub.text), 'an object in the new folder, using the new GVL and FB, checks clean');
    const vf = await w.call('create_folder', { path: `${PLC}/POUs/FB_Agent.TcPOU`, name: 'Helpers' });
    assert(!vf.isError && /virtual folder "Helpers"/.test(vf.text), 'create_folder on an object file makes a virtual folder');
    const cm = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'Reset', folder: 'Helpers',
        declaration: 'METHOD Reset : BOOL\nVAR_INPUT\nEND_VAR\n', implementation: 'nCount := 0;\nReset := TRUE;\n' });
    assert(!cm.isError && /component\(s\) method_Reset/.test(cm.text) && /0 finding\(s\)/.test(cm.text), `create_member adds a method with its code in a virtual folder (${cm.text.split('\n')[0]})`);
    const cp = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'property', name: 'Count', accessors: 'get',
        declaration: 'PROPERTY Count : INT', get_implementation: 'Count := nCount;\n' });
    const agentParsed = parseTwinCatXml(fs.readFileSync(agentAbs, 'utf8'));
    assert(!cp.isError && agentParsed.components.some(x => x.id === 'prop_Count_get') && !agentParsed.components.some(x => x.id === 'prop_Count_set') && /0 finding\(s\)/.test(cp.text),
        'a get-only property is created with its getter');
    const ca = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'action', name: 'Act_Step', implementation: 'nCount := nCount + 2;\n' });
    assert(!ca.isError && /action_Act_Step/.test(ca.text), 'an action is created');
    const cmDup = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'count' });
    assert(cmDup.isError && /exists/.test(cmDup.text), 'a member named like an existing one (any case) is refused');
    const cmBad = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'Re set' });
    assert(cmBad.isError && /bad-name/.test(cmBad.text), 'a bad member name is refused');
    const cmGvl = await w.call('create_member', { path: GVL_SYSTEM, type: 'method', name: 'M' });
    assert(cmGvl.isError && /bad-target/.test(cmGvl.text), 'a GVL gets no members');
    const cmFun = await w.call('create_member', { path: `${PLC}/POUs/F_Scale.TcPOU`, type: 'method', name: 'M' });
    assert(cmFun.isError && /bad-target/.test(cmFun.text), 'a FUNCTION gets no members');
    const cmItfAction = await w.call('create_member', { path: `${PLC}/POUs/Interfaces/I_Agent.TcIO`, type: 'action', name: 'A' });
    assert(cmItfAction.isError && /no actions/.test(cmItfAction.text), 'an interface gets no actions');
    const cmOwn = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'fb_agent' });
    const cmKw = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'REAL' });
    assert(cmOwn.isError && /bad-name/.test(cmOwn.text) && cmKw.isError && /bad-name/.test(cmKw.text), 'a member named like its own object, or like a type, is refused');
    const cfCase = await w.call('create_folder', { path: `${PLC}/POUs`, name: 'agent work' });
    assert(cfCase.isError && /exists/.test(cfCase.text), 'a folder named like a sibling in another case is refused');
    const cmFolder = await w.call('create_member', { path: `${PLC}/POUs/FB_Agent.TcPOU`, type: 'method', name: 'M2', folder: 'Nope' });
    assert(cmFolder.isError && /not-found/.test(cmFolder.text), 'a missing virtual folder is refused');
    const cmItf = await w.call('create_member', { path: `${PLC}/POUs/Interfaces/I_Agent.TcIO`, type: 'property', name: 'Count', accessors: 'get', declaration: 'PROPERTY Count : INT' });
    assert(!cmItf.isError, 'an interface gets a get-only property');
    const dAllW = await w.call('diagnostics', {});
    assert(/^0 finding\(s\)/.test(dAllW.text), `diagnostics on every project after the creates: ZERO (${dAllW.text.split('\n')[0]})`);

    // ---- delete ----
    const dm = await w.call('delete', { path: `${PLC}/POUs/FB_Agent.TcPOU`, component: 'method_Reset' });
    assert(!dm.isError && /permanently/.test(dm.text) && !/method_Reset/.test(dm.text.split('Components now:')[1] || 'method_Reset'), 'delete removes a member and says it is permanent');
    const dvf = await w.call('delete', { path: `${PLC}/POUs/FB_Agent.TcPOU`, virtual_folder: 'Helpers' });
    assert(!dvf.isError && !/Helpers/.test(fs.readFileSync(agentAbs, 'utf8')), 'delete removes a virtual folder');
    const dPlc = await w.call('delete', { path: `${PLC}/TcToolkitSample_PLC.plcproj` });
    assert(dPlc.isError && /bad-target/.test(dPlc.text) && fs.existsSync(plcprojAbs), 'a .plcproj is never deleted');
    const dProj = await w.call('delete', { path: PLC });
    assert(dProj.isError && /bad-target/.test(dProj.text) && fs.existsSync(plcprojAbs), 'a folder holding a .plcproj is never deleted');
    const dRoot = await w.call('delete', { path: '.' });
    assert(dRoot.isError && /bad-target/.test(dRoot.text), 'the root is never deleted');
    const dOut = await w.call('delete', { path: '../outside/SECRET.TcPOU' });
    assert(dOut.isError && /outside-root/.test(dOut.text) && fs.existsSync(path.join(outside, 'SECRET.TcPOU')), 'delete refuses a path out of the root');
    fs.mkdirSync(abs(`${PLC}/Docs`));
    fs.writeFileSync(abs(`${PLC}/Docs/design.docx`), 'x');
    const dUnreg = await w.call('delete', { path: `${PLC}/Docs` });
    assert(dUnreg.isError && /not-in-project/.test(dUnreg.text) && fs.existsSync(abs(`${PLC}/Docs/design.docx`)), 'a folder the .plcproj does not register is not deleted');
    fs.rmSync(abs(`${PLC}/Docs`), { recursive: true });
    let linked = false;
    try { fs.symlinkSync('Agent Work', abs(`${PLC}/POUs/Alias`), 'dir'); linked = true; } catch (e) { /* no symlinks here */ }
    if (linked) {
        const dLink = await w.call('delete', { path: `${PLC}/POUs/Alias/PRG_Agent.TcPOU` });
        const dLinkDir = await w.call('delete', { path: `${PLC}/POUs/Alias` });
        assert(dLink.isError && /symbolic link/.test(dLink.text) && dLinkDir.isError && /symbolic link/.test(dLinkDir.text)
            && fs.existsSync(abs(`${PLC}/POUs/Agent Work/PRG_Agent.TcPOU`)), 'a delete through a symbolic link, or of one, is refused');
        fs.unlinkSync(abs(`${PLC}/POUs/Alias`));
    }
    const dFolder = await w.call('delete', { path: `${PLC}/POUs/Agent Work` });
    assert(!dFolder.isError && !fs.existsSync(abs(`${PLC}/POUs/Agent Work`)) && /PRG_Agent\.TcPOU/.test(dFolder.text) && /Removed 2 entries/.test(dFolder.text),
        `delete removes a folder with its objects and both .plcproj entries (${dFolder.text.split('\n')[1]})`);
    for (const f of [`${PLC}/GVLs/GVL_Agent.TcGVL`, `${PLC}/POUs/FB_Agent.TcPOU`, `${PLC}/DUTs/ST_Agent.TcDUT`, `${PLC}/POUs/Interfaces/I_Agent.TcIO`]) {
        const r = await w.call('delete', { path: f });
        assert(!r.isError && !fs.existsSync(abs(f)) && /Removed 1 entry/.test(r.text), `delete removes ${f.split('/').pop()} and its <Compile> entry`);
    }
    const dAfter = await w.call('diagnostics', {});
    assert(/^0 finding\(s\)/.test(dAfter.text), `the round trip leaves diagnostics at ZERO (${dAfter.text.split('\n')[0]})`);
    assert(entriesOf(fs.readFileSync(plcprojAbs, 'utf8')) === plcprojEntries0, 'the .plcproj has exactly its original entries again');
    const end = snapshot();
    const changed = [...original.keys()].filter(k => k !== plcprojAbs && (!end.has(k) || !end.get(k).equals(original.get(k))));
    const extra = [...end.keys()].filter(k => !original.has(k));
    assert(changed.length === 0 && extra.length === 0, `every other file is byte-identical and nothing is left behind (${changed.concat(extra).map(f => path.relative(wroot, f)).join(', ') || 'none'})`);
    assert(w.badLines.length === 0, 'stdout carried only JSON-RPC during the writes');
    await w.close();
}

/** Polls `cond` every 50 ms until it holds or `ms` pass; resolves with its last value. */
async function waitFor(cond, ms) {
    const end = Date.now() + ms;
    for (;;) {
        const v = cond();
        if (v || Date.now() > end) return v;
        await new Promise(r => setTimeout(r, 50));
    }
}

/**
 * Whether a process still runs. A zombie (killed, not yet reaped: the parent server may have exited
 * first, leaving init to reap it) counts as gone.
 * @param {number} pid
 * @returns {boolean}
 */
const alive = (pid) => {
    try {
        const st = /^State:\s+(\S)/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
        if (st) return st[1] !== 'Z';
    } catch (e) { /* no /proc, or gone */ }
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

/**
 * A compile that never ends unless killed: TC_TOOLKIT_COMPILER_NODE_PATH points at a script that
 * reports Node 22 and then sleeps, writing its PID first. Checked: a cancel kills it (the request gets
 * no response, the server keeps answering), the end of the input and SIGTERM each stop it before the
 * server exits (the exit waits for the run: "every run stopped"), and the run's temporary folder is gone.
 * @param {string} broot
 */
async function slowCompilerChecks(broot) {
    const dir = path.join(tmp, 'slow');
    fs.mkdirSync(dir);
    const pidFile = path.join(dir, 'pids');
    const node = path.join(dir, 'slownode');
    fs.writeFileSync(node, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo v22.9.0; exit 0; fi\necho $$ >> '${pidFile}'\nexec sleep 60\n`);
    fs.chmodSync(node, 0o755);
    const runTmp = path.join(dir, 'tmp');
    fs.mkdirSync(runTmp);
    const pids = () => (fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number) : []);
    const start = async () => {
        const c = startClient(['--root', broot], { env: { TC_TOOLKIT_COMPILER_NODE_PATH: node, TMPDIR: runTmp, TMP: runTmp, TEMP: runTmp, TC_TOOLKIT_MCP_DIR: path.join(dir, 'state') } });
        await c.send('initialize', initParams('2025-06-18'));
        c.notify('notifications/initialized');
        return c;
    };
    /** Starts a compile and waits until the slow "compiler" runs; resolves with its PID. */
    const startCompile = async (c, id) => {
        const known = pids().length;
        c.writeRaw(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'compile', arguments: { project: 'TcToolkitSample_PLC' }, _meta: { progressToken: id } } }) + '\n');
        await waitFor(() => pids().length > known, 20000);
        return pids()[known];
    };
    // 'close', not 'exit': the server's last stderr lines are read by then.
    const exited = (c) => new Promise((resolve) => { c.child.on('close', () => resolve(true)); });

    // A cancel.
    const c = await start();
    const pid = await startCompile(c, 'slow-1');
    const tempDuring = fs.readdirSync(runTmp).length;
    const progressBefore = c.received.filter(x => x.method === 'notifications/progress').length;
    c.notify('notifications/cancelled', { requestId: 'slow-1', reason: 'test' });
    const killed = await waitFor(() => !alive(pid) && fs.readdirSync(runTmp).length === 0, 5000);
    const pong = await c.send('ping');
    await new Promise(r => setTimeout(r, 300));
    assert(!!pid && tempDuring > 0 && killed && pong.result && !c.received.some(x => x.id === 'slow-1'),
        `a cancelled compile: its compiler process (pid ${pid}) is killed, its temporary folder removed, no response, the server keeps answering`);
    assert(c.received.filter(x => x.method === 'notifications/progress').length === progressBefore, 'no progress is sent for a request after its cancel');
    await c.close();

    // The end of the input.
    const d = await start();
    const pid2 = await startCompile(d, 'slow-2');
    const t0 = Date.now();
    d.child.stdin.end();
    await Promise.race([exited(d), new Promise(r => setTimeout(r, 15000))]);
    await waitFor(() => !alive(pid2), 5000);
    assert(d.child.exitCode !== null && !alive(pid2) && fs.readdirSync(runTmp).length === 0 && /every run stopped/.test(d.stderr()),
        `the end of the input mid-compile kills the compiler and the server exits after the run stopped, nothing left (${Date.now() - t0} ms)`);

    // SIGTERM, the input still open.
    const e = await start();
    const pid3 = await startCompile(e, 'slow-3');
    e.child.kill('SIGTERM');
    await Promise.race([exited(e), new Promise(r => setTimeout(r, 15000))]);
    await waitFor(() => !alive(pid3), 5000);
    assert((e.child.exitCode !== null || e.child.signalCode !== null) && !alive(pid3) && fs.readdirSync(runTmp).length === 0 && /every run stopped/.test(e.stderr()),
        'SIGTERM mid-compile cancels the run, kills the compiler and exits after it stopped');
    for (const p of pids()) { if (alive(p)) { try { process.kill(p, 'SIGKILL'); } catch (err) { /* gone */ } } }
}

/**
 * The protocol layer's progress and cancellation, in process over a pair of streams: a numeric (even
 * fractional) progress token, no progress without a token or after a cancel, a cancel runs the
 * handler's callbacks at once, the end of the input cancels every request before onClose, and
 * cancelAll cancels what is in flight.
 */
async function protocolChecks() {
    const { PassThrough } = require('stream');
    const input = new PassThrough();
    const output = new PassThrough();
    const sent = [];
    let outBuf = '';
    output.setEncoding('utf8');
    output.on('data', (chunk) => {
        outBuf += chunk;
        let nl;
        while ((nl = outBuf.indexOf('\n')) >= 0) { sent.push(JSON.parse(outBuf.slice(0, nl))); outBuf = outBuf.slice(nl + 1); }
    });
    const events = [];
    /** @type {Map<string, (v: any) => void>} */
    const release = new Map();
    const registry = {
        serverInfo: { name: 't', version: '1' }, instructions: '',
        listTools: () => [], listResources: () => [], readResource: async () => null, listPrompts: () => [], getPrompt: () => null,
        callTool: (name, args, ctx) => new Promise((resolve) => {
            ctx.onCancelled(() => events.push(`cancelled ${name}`));
            ctx.progress(`${name} step 1`);
            release.set(name, () => { ctx.progress(`${name} step 2`); resolve({ text: 'done' }); });
        })
    };
    let closedAfter = null;
    const conn = serveMcp({ input, output, registry, log: () => undefined, onClose: () => { closedAfter = events.slice(); } });
    const write = (m) => input.write(JSON.stringify(m) + '\n');
    const tick = () => new Promise(r => setTimeout(r, 20));
    write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
    await tick();
    write({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'frac', arguments: {}, _meta: { progressToken: 1.5 } } });
    write({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'none', arguments: {} } });
    write({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cut', arguments: {}, _meta: { progressToken: 'c' } } });
    await tick();
    const progress = () => sent.filter(m => m.method === 'notifications/progress');
    assert(progress().some(m => m.params.progressToken === 1.5 && m.params.message === 'frac step 1'), 'PROTOCOL: a fractional numeric progress token is accepted');
    assert(!progress().some(m => /^none/.test(m.params.message)), 'PROTOCOL: no progress for a request without a token');
    write({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 4 } });
    await tick();
    assert(events.includes('cancelled cut'), 'PROTOCOL: a cancel runs the handler\'s onCancelled callbacks at once');
    release.get('cut')();
    await tick();
    assert(!progress().some(m => m.params.message === 'cut step 2') && !sent.some(m => m.id === 4), 'PROTOCOL: nothing is sent for a request after its cancel, progress or response');
    release.get('frac')();
    await tick();
    assert(progress().filter(m => m.params.progressToken === 1.5).map(m => m.params.progress).join(',') === '1,2' && sent.some(m => m.id === 2),
        'PROTOCOL: progress counts up per request and the request is answered');
    write({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'all', arguments: {} } });
    await tick();
    conn.cancelAll();
    assert(events.includes('cancelled all'), 'PROTOCOL: cancelAll cancels every request in flight');
    write({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'atend', arguments: {} } });
    await tick();
    input.end();
    await tick();
    assert(closedAfter && closedAfter.includes('cancelled atend') && closedAfter.includes('cancelled none'),
        `PROTOCOL: the end of the input cancels every request in flight before onClose (${closedAfter})`);
}

/**
 * The compile and build tools (phase 4): `compile` on a fresh copy of the sample (ZERO findings with
 * the bundled compiler where a Node >= 22 runs it), the settings source named, a path out of the root
 * refused, progress and cancellation (the compiler killed, its temporary folder gone), the end of the
 * input stopping a run; `xae_build` refused off Windows and while its setting is off, and run in
 * process against the scripted driver (problems placed, generated files, cancel, elicitation).
 */
async function buildToolChecks() {
    const broot = path.join(tmp, 'build root');
    fs.cpSync(SAMPLE, broot, { recursive: true });
    await protocolChecks();

    // ---- Windows path forms (simulated with path.win32): an 8.3 short name in the root, another
    // drive-letter case and forward slashes compare equal to the canonical long form XAE reports ----
    const win = {
        path: path.win32, platform: 'win32',
        // What fs.realpathSync.native does there: the long name of an 8.3 component, the drive upper-cased.
        realpath: (p) => p.replace(/^[a-z]:/i, (d) => d.toUpperCase()).replace(/\\Users\\RUNNER~1(?=\\|$)/i, '\\Users\\runneradmin')
    };
    const winRoot = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\tc_mcp_x\\build root';
    const longFile = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\tc_mcp_x\\build root\\TcToolkitSample\\PLC\\POUs\\FB_Station.TcPOU';
    assert(isInsideRoot(winRoot, longFile, win) && showPath(winRoot, longFile, win) === 'TcToolkitSample/PLC/POUs/FB_Station.TcPOU',
        `WINDOWS PATHS: the long form of a file under an 8.3-spelled root is inside, shown relative (${showPath(winRoot, longFile, win)})`);
    const lowerSlashes = 'c:/users/RUNNER~1/AppData/Local/Temp/tc_mcp_x/BUILD ROOT/TcToolkitSample/x.TcPOU';
    assert(isInsideRoot(winRoot, lowerSlashes, win) && showPath(winRoot, lowerSlashes, win) === 'TcToolkitSample/x.TcPOU',
        'WINDOWS PATHS: drive-letter and name case and forward slashes do not matter');
    assert(isInsideRoot(winRoot.replace('RUNNER~1', 'runneradmin'), 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\tc_mcp_x\\build root\\a.TcPOU', win),
        'WINDOWS PATHS: the reverse (long root, short file) is inside too');
    for (const out of ['C:\\Users\\runneradmin\\AppData\\Local\\Temp\\tc_mcp_x\\build root-sibling\\a.TcPOU', 'D:\\a\\a.TcPOU', 'C:\\Users\\RUNNER~1\\Secret.TcPOU']) {
        assert(!isInsideRoot(winRoot, out, win) && showPath(winRoot, out, win) === OUTSIDE, `WINDOWS PATHS: ${out} is outside`);
    }

    // ---- settings (in process) ----
    let st = readServerSettings({});
    assert(st.value('tcToolkit.compiler.path').source === 'default' && st.get('tcToolkit.mcp.allowXaeBuild') === false, 'SETTINGS: nothing set: defaults, the XAE gate off');
    st = readServerSettings({ TC_TOOLKIT_COMPILER_PATH: '', TC_TOOLKIT_COMPILER_NODE_PATH: '   ' });
    assert(st.value('tcToolkit.compiler.path').source === 'default' && st.get('tcToolkit.compiler.path') === '', 'SETTINGS: an empty variable counts as unset');
    assert(/^default \(environment TC_TOOLKIT_COMPILER_NODE_PATH is blank\)$/.test(st.value('tcToolkit.compiler.nodePath').source) && st.problems(['tcToolkit.compiler.nodePath']).length === 0,
        'SETTINGS: a blank variable falls back to the default and says so');
    st = readServerSettings({ TC_TOOLKIT_COMPILER_NODE_PATH: 'node', TC_TOOLKIT_COMPILER_PATH: 'C:\\tools\\c.cjs', TC_TOOLKIT_ADS_DLL_NATIVE_DLL_FOLDER: 'bin' },
        { isAbsolute: path.win32.isAbsolute });
    assert(st.problems(['tcToolkit.compiler.nodePath', 'tcToolkit.compiler.path']).length === 0 && st.problems(['tcToolkit.adsDll.nativeDllFolder']).length === 1,
        'SETTINGS: a bare Node command name and an absolute path are fine; a relative folder is a problem');
    st = readServerSettings({ TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: 'on', TC_TOOLKIT_XAE_BUILD_TIMEOUT_MINUTES: 'soon' });
    assert(st.get('tcToolkit.mcp.allowXaeBuild') === true && st.xaeBuild().timeoutMinutes === 30 && /is not a number/.test(st.value('tcToolkit.xaeBuild.timeoutMinutes').source),
        'SETTINGS: a boolean word is read; a number that is not one falls back to its default, said so');
    const setup = await checkSetup({ compilerPath: '', nodePath: '' });
    const compilerReady = setup.ok;
    if (!compilerReady) {
        console.log(`[SKIP] the real compile checks: ${setup.problems.map(p => p.message).join(' ')}`);
        reportCoverage('mcp-compile-real', 'skipped', setup.problems.map(p => p.message).join(' '));
    }

    // ---- compile over stdio ----
    const b = startClient(['--root', broot], { env: { TC_TOOLKIT_MCP_DIR: path.join(tmp, 'build state') } });
    await b.send('initialize', initParams('2025-06-18'));
    b.notify('notifications/initialized');
    const list = await b.send('tools/list');
    const listedNames = list.result.tools.map(t => t.name);
    assert(listedNames.includes('compile'), 'tools/list offers compile');
    if (process.platform !== 'win32') {
        assert(!listedNames.includes('xae_build'), 'xae_build is not listed where XAE cannot run (not Windows)');
        const xr = await b.call('xae_build', {});
        assert(xr.isError && /not-supported/.test(xr.text) && /Windows/.test(xr.text) && /Nothing was started/.test(xr.text),
            `xae_build called off Windows is refused cleanly (${xr.text.split('.')[0]})`);
    }
    const outC = await b.call('compile', { project: '../outside' });
    assert(outC.isError && /outside-root/.test(outC.text), 'compile refuses a project path out of the root');
    const noP = await b.call('compile', { project: 'NoSuchProject' });
    assert(noP.isError && /no-project/.test(noP.text), 'compile refuses an unknown project');
    if (compilerReady) {
        const before = b.received.length;
        const m = await b.send('tools/call', { name: 'compile', arguments: {}, _meta: { progressToken: 'compile-1' } });
        const text = m.result.content[0].text;
        assert(!m.result.isError && /TcToolkitSample_PLC .*: 0 error\(s\), 0 warning\(s\)/.test(text) && /TcToolkitSample2_PLC .*: 0 error\(s\), 0 warning\(s\)/.test(text),
            `compile: ZERO errors and warnings on both sample projects (${text.split('\n').filter(l => /^Project/.test(l)).join(' | ')})`);
        assert(/the bundled one \(.*compiler\.cjs\)/.test(text) && /Generated files: none/.test(text),
            'compile names the compiler it ran (bundled) and that it generated no file');
        assert(/tcToolkit\.compiler\.path = \(empty\) \[default\]/.test(text) && /tcToolkit\.compiler\.nodePath = \(empty\) \[default\]/.test(text),
            'compile names each setting and its source (defaults here)');
        const progress = b.received.slice(before).filter(x => x.method === 'notifications/progress' && x.params.progressToken === 'compile-1');
        assert(progress.length === 2 && progress[0].params.progress < progress[1].params.progress && /Checking/.test(progress[0].params.message),
            `compile reports progress per project, increasing (${progress.map(p => p.params.message).join(' | ')})`);
        const single = await b.call('compile', { project: 'TcToolkitSample2_PLC' });
        assert(!single.isError && !/TcToolkitSample_PLC /.test(single.text) && /TcToolkitSample2_PLC/.test(single.text), 'compile checks only the project named');

        assert(/Update Library Definitions" in the TC Toolkit editor/.test(text) && !/Run "TC Toolkit: Update Library Definitions"/.test(text),
            'the library hint is worded for an agent (what the user can do), not as a VS Code command to run');

        // A file with unsaved edits in a live window is named: the check read the saved file.
        const stateUnsaved = stateDir({ TC_TOOLKIT_MCP_DIR: path.join(tmp, 'build state') });
        writeWindowState(stateUnsaved, { pid: process.pid, heartbeat: Date.now(), window: 'W', files: [{ path: path.join(broot, ...MAIN.split('/')), reason: 'pending' }] });
        const n0 = b.received.length;
        const noted = await b.call('compile', { project: 'TcToolkitSample_PLC' });
        assert(!noted.isError && /Note: 1 file\(s\) have edits in a VS Code window that are not saved \(TcToolkitSample\/TcToolkitSample_PLC\/POUs\/MAIN\.TcPOU\)/.test(noted.text),
            'compile names a file with unsaved edits in a live window (the check used the saved file)');
        fs.rmSync(stateUnsaved, { recursive: true, force: true });
        assert(!b.received.slice(n0).some(x => x.method === 'notifications/progress'), 'a request without a progress token gets no progress notification');
    }
    assert(b.badLines.length === 0, 'stdout carried only JSON-RPC during the compile and build calls');
    await b.close();

    // The settings come from the environment, and the result says so.
    const e = startClient(['--root', broot], { env: { TC_TOOLKIT_COMPILER_PATH: path.join(tmp, 'no-compiler.cjs'), TC_TOOLKIT_MCP_DIR: path.join(tmp, 'build state') } });
    await e.send('initialize', initParams('2025-06-18'));
    e.notify('notifications/initialized');
    const er = await e.call('compile', {});
    assert(er.isError && /compiler-setup/.test(er.text) && /no-compiler\.cjs/.test(er.text) && /\[environment TC_TOOLKIT_COMPILER_PATH\]/.test(er.text),
        `a compiler path set in the environment is used, and the refusal names that source (${(/tcToolkit\.compiler\.path = [^;]*/.exec(er.text) || [''])[0]})`);
    await e.close();

    // A relative path setting is refused, not guessed at.
    const rel = startClient(['--root', broot], { env: { TC_TOOLKIT_COMPILER_PATH: 'tools/compiler.cjs', TC_TOOLKIT_MCP_DIR: path.join(tmp, 'build state') } });
    await rel.send('initialize', initParams('2025-06-18'));
    rel.notify('notifications/initialized');
    const relR = await rel.call('compile', {});
    assert(relR.isError && /bad-setting/.test(relR.text) && /must be an absolute path/.test(relR.text) && /TC_TOOLKIT_COMPILER_PATH/.test(relR.text),
        'a relative compiler path from the environment is refused, naming the variable');
    await rel.close();

    // The kill path, with a "Node" that answers --version and then hangs (POSIX shells only): a cancel,
    // the end of the input and SIGTERM each stop it, remove the run's temporary folder, and the request
    // gets no response.
    if (process.platform !== 'win32') await slowCompilerChecks(broot);
    else console.log('[SKIP] the slow-compiler kill checks (POSIX shell script)');

    // ---- xae_build in process, against the scripted driver ----
    const cache = createProjectCache(broot);
    const unsavedDir = path.join(tmp, 'build state');
    const driverTmp = path.join(tmp, 'driver tmp');
    fs.mkdirSync(driverTmp);
    let script = () => ({ fixture: 'errors-typed' });
    const fake = createFakeXaeSpawn((call) => script(call));
    const toolsFor = (over) => Object.fromEntries(createBuildTools(Object.assign({
        root: async () => broot, projects: async () => cache.get(), lsp: async () => { throw new Error('not used'); }, unsavedDir: () => unsavedDir,
        configDir: () => path.join(tmp, 'config dir'),
        platform: 'win32', settingsEnv: { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1' }, driverSpawn: fake.spawn, driverExecFile: fake.execFile,
        tmpDir: driverTmp, minuteMs: 1000, graceMs: 200, stallCheckMs: 50
    }, over)).map(t => [t.name, t]));
    const ctxFor = (o = {}) => {
        let cancelled = false;
        const listeners = [];
        const progress = [];
        return {
            ctx: {
                cancelled: () => cancelled, onCancelled: (fn) => { if (cancelled) fn(); else listeners.push(fn); },
                progress: (m) => progress.push(m), request: o.request || (async () => { throw new Error('no client'); }), clientCapabilities: o.caps || {}
            },
            cancel: () => { cancelled = true; listeners.splice(0).forEach(fn => fn()); },
            progress
        };
    };
    const refusal = async (tool, args, ctx) => { try { await tool.run(args, ctx); return null; } catch (err) { return err; } };

    let r = await refusal(toolsFor({ settingsEnv: {} }).xae_build, { project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    assert(r && r.code === 'xae-build-off' && /tcToolkit\.mcp\.allowXaeBuild is not on \[default\]/.test(r.message) && fake.calls.length === 0,
        'xae_build is refused while tcToolkit.mcp.allowXaeBuild is off (the default), nothing started, the source named');
    r = await refusal(toolsFor({ settingsEnv: { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: 'maybe' } }).xae_build, {}, ctxFor().ctx);
    assert(r && r.code === 'xae-build-off' && /is not a boolean/.test(r.message), 'an unreadable gate value counts as off, and says why');
    r = await refusal(toolsFor({ platform: 'linux' }).xae_build, {}, ctxFor().ctx);
    assert(r && r.code === 'not-supported' && fake.calls.length === 0, 'xae_build is refused on a platform other than Windows even with the setting on');
    r = await refusal(toolsFor({}).xae_build, { project: '../outside' }, ctxFor().ctx);
    assert(r && r.code === 'outside-root' && fake.calls.length === 0, 'xae_build refuses a project path out of the root');
    const declined = ctxFor({ caps: { elicitation: {} }, request: async (method) => (method === 'elicitation/create' ? { action: 'decline' } : null) });
    r = await refusal(toolsFor({}).xae_build, { project: 'TcToolkitSample_PLC' }, declined.ctx);
    assert(r && r.code === 'declined' && fake.calls.length === 0, 'with elicitation, a user who declines stops the build before anything starts');
    // Every answer but an accept with build: true is refused, each saying what the client answered and
    // the two ways forward (confirm when asked, or turn the question off in the user settings).
    const ways = (m) => /tick "Build now", then accept/.test(m) && /turns off tcToolkit\.mcp\.confirmXaeBuild in VS Code's user settings/.test(m);
    const answers = [
        [{ action: 'decline' }, 'declined', /declined .*the client answered "decline"/],
        [{ action: 'cancel' }, 'not-confirmed', /dismissed the confirmation .*the client answered "cancel"/],
        [{ action: 'accept', content: {} }, 'not-confirmed', /answered "accept" without "Build now" ticked \(no build field\)/],
        [{ action: 'accept', content: { build: false } }, 'not-confirmed', /answered "accept" without "Build now" ticked \(build = false\)/],
        [{ action: 'accept', content: { build: 'true' } }, 'not-confirmed', /without "Build now" ticked \(build = "true"\)/],
        [{ action: 'accept' }, 'not-confirmed', /without "Build now" ticked \(no form content\)/],
        [null, 'not-confirmed', /no usable answer .*\(action null\)/],
        [{ action: 'maybe' }, 'not-confirmed', /no usable answer .*\(action "maybe"\)/]
    ];
    const texts = new Set();
    for (const [answer, code, why] of answers) {
        const c = ctxFor({ caps: { elicitation: {} }, request: async () => answer });
        r = await refusal(toolsFor({}).xae_build, { project: 'TcToolkitSample_PLC' }, c.ctx);
        assert(r && r.code === code && why.test(r.message) && ways(r.message) && fake.calls.length === 0,
            `the answer ${JSON.stringify(answer)} is refused (${code}), says what the client answered and the two ways forward, nothing started`);
        if (r) texts.add(r.message);
    }
    assert(texts.size === answers.length, `the refusals for decline, cancel, accept without the tick and no answer read differently (${texts.size})`);
    const failing = ctxFor({ caps: { elicitation: {} }, request: async () => { throw new Error('Client does not support forms'); } });
    r = await refusal(toolsFor({}).xae_build, { project: 'TcToolkitSample_PLC' }, failing.ctx);
    assert(r && r.code === 'not-confirmed' && /answered with an error: Client does not support forms/.test(r.message) && ways(r.message) && fake.calls.length === 0,
        'a client that errors on the question is refused, naming the error and the two ways forward');
    // The setting off: no question, even from a client that can ask.
    let skipped = 0;
    const noAsk = ctxFor({ caps: { elicitation: {} }, request: async () => { skipped++; return { action: 'decline' }; } });
    script = () => ({ fixture: 'build-ok-headless' });
    const unasked = await toolsFor({ settingsEnv: { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1', TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' } }).xae_build.run({ project: 'TcToolkitSample_PLC' }, noAsk.ctx);
    assert(skipped === 0 && fake.calls.length === 1 && /tcToolkit\.mcp\.confirmXaeBuild = false \[environment TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD\]/.test(unasked),
        'with tcToolkit.mcp.confirmXaeBuild off the build runs without a question, and the result names the setting and its source');

    let asked = '';
    /** @type {any} */
    let schema = null;
    const accepted = ctxFor({ caps: { elicitation: {} }, request: async (method, params) => { asked = params.message; schema = params.requestedSchema; return { action: 'accept', content: { build: true } }; } });
    const slnDir = path.join(broot, 'TcToolkitSample');
    script = () => {
        // What a build leaves next to the solution.
        fs.mkdirSync(path.join(slnDir, 'TcToolkitSample_PLC', '_CompileInfo'), { recursive: true });
        fs.writeFileSync(path.join(slnDir, 'TcToolkitSample_PLC', '_CompileInfo', 'build.compileinfo'), 'x');
        return { fixture: 'errors-typed' };
    };
    const built = await toolsFor({}).xae_build.run({ project: 'TcToolkitSample_PLC', configuration: 'Debug' }, accepted.ctx);
    const call = fake.calls[fake.calls.length - 1];
    assert(/Build .*TcToolkitSample\.sln \(Debug \| TwinCAT RT \(x64\)\)/.test(asked), `with elicitation the user is asked to confirm each run (${asked})`);
    const field = schema && schema.properties && schema.properties.build;
    assert(!!schema && schema.type === 'object' && JSON.stringify(Object.keys(schema.properties)) === '["build"]' && JSON.stringify(schema.required) === '["build"]'
        && field.type === 'boolean' && field.title === 'Build now' && field.default === false && /TcToolkitSample\.sln \(Debug \| TwinCAT RT \(x64\)\)/.test(field.description)
        && Object.keys(field).every(k => ['type', 'title', 'description', 'default'].includes(k)),
        `the question is a one-field form a client can render: a required boolean "build" titled "Build now", default false, naming the solution (${JSON.stringify(schema)})`);
    assert(/tcToolkit\.mcp\.confirmXaeBuild = true \[default\]/.test(built), 'an accepted build names the confirmation setting and its source');
    assert(call.command === 'powershell.exe' && call.args.includes('-Json') && !call.args.includes('-ShowWindow') && call.args.includes('Debug'),
        'the driver runs headless with the configuration given');
    assert(/XAE build of TcToolkitSample\/TcToolkitSample\.sln \(Debug \| TwinCAT RT \(x64\)\)/.test(built) && /FB_Station\.TcPOU\s+root\s+implementation\s+2:\d+\s+error\s+C0046\s+Identifier 'nNope'/.test(built),
        `xae_build names what was built and places XAE's error on file, component, pane and line (${(built.split('\n').find(l => /C0046/.test(l)) || '').trim()})`);
    assert(/Files the build created or changed under TcToolkitSample: 1 created/.test(built) && /\+ TcToolkitSample\/TcToolkitSample_PLC\/_CompileInfo\/build\.compileinfo/.test(built),
        'xae_build lists the files the build generated');
    assert(/tcToolkit\.mcp\.allowXaeBuild = true \[environment TC_TOOLKIT_MCP_ALLOW_XAE_BUILD\]/.test(built) && /tcToolkit\.xaeBuild\.platform = "TwinCAT RT \(x64\)" \[default\]/.test(built),
        'xae_build names each setting and its source');
    assert(accepted.progress.some(p => /^XAE build: /.test(p)), `xae_build reports the driver's phases as progress (${accepted.progress.join(' | ')})`);
    assert(!fs.readdirSync(driverTmp).some(f => f.startsWith('tc-toolkit-xae-cancel-')), 'no cancel file is left after a run');

    // A cancel: the cancel file, the driver's own exit; nothing killed, nothing left.
    script = () => ({ lines: [{ v: 1, t: 'phase', name: 'build' }], hang: true, onCancelFile: {} });
    const cc = ctxFor();
    const pending = toolsFor({}).xae_build.run({ project: 'TcToolkitSample_PLC' }, cc.ctx);
    await waitFor(() => fake.calls.length > 0 && fake.calls[fake.calls.length - 1].args.includes('-CancelFile') && cc.progress.length > 1, 2000);
    cc.cancel();
    const cancelledText = await pending;
    const last = fake.calls[fake.calls.length - 1];
    assert(cancelledText === 'Cancelled.' && last.cancelFileSeen && !last.killed && !fs.readdirSync(driverTmp).some(f => f.startsWith('tc-toolkit-xae-cancel-')),
        'a cancelled xae_build writes the cancel file, the driver exits on its own, no cancel file is left');
    script = () => ({ lines: [{ v: 1, t: 'phase', name: 'build' }], hang: true, onCancelFile: { ignore: true } });
    const ck = ctxFor();
    const stuck = toolsFor({}).xae_build.run({ project: 'TcToolkitSample_PLC' }, ck.ctx);
    await waitFor(() => ck.progress.length > 1, 2000);
    ck.cancel();
    await stuck;
    assert(fake.calls[fake.calls.length - 1].killed, 'a driver that ignores the cancel file is force-stopped after the grace period');

    // One XAE build at a time.
    script = () => ({ lines: [{ v: 1, t: 'phase', name: 'build' }], hang: true, onCancelFile: {} });
    const shared = toolsFor({}).xae_build;
    const first = ctxFor();
    const n1 = fake.calls.length;
    const firstRun = shared.run({ project: 'TcToolkitSample_PLC' }, first.ctx);
    await waitFor(() => fake.calls.length > n1, 2000);
    r = await refusal(shared, { project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    assert(r && r.code === 'busy' && fake.calls.length === n1 + 1, 'a second xae_build while one runs is refused (busy), nothing more started');
    first.cancel();
    await firstRun;
    script = () => ({ fixture: 'build-ok-headless' });
    const again = await shared.run({ project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    assert(/succeeded/.test(again.split('\n')[0]), 'once it has ended, the next xae_build runs');

    // An elicitation the client never answers: a cancel ends the call, nothing started.
    const hung = ctxFor({ caps: { elicitation: {} }, request: () => new Promise(() => undefined) });
    const n2 = fake.calls.length;
    const hungRun = shared.run({ project: 'TcToolkitSample_PLC' }, hung.ctx);
    setTimeout(() => hung.cancel(), 50);
    const hungResult = await Promise.race([hungRun, new Promise(res => setTimeout(() => res('still pending'), 2000))]);
    assert(hungResult === 'Cancelled.' && fake.calls.length === n2, `a cancel during an unanswered elicitation ends the call, nothing started (${hungResult})`);

    // ---- xae_build asks the VS Code window first (design 2026-12-02-xae-confirm-in-vscode) ----
    {
        const cfg = path.join(tmp, 'config dir');
        const presDir = path.join(cfg, 'windows');
        const confDir = path.join(cfg, 'xae-confirm');
        const timing = { receivedTimeoutMs: 200, answerTimeoutMs: 5000, pollMs: 10 };
        const present = () => writePresence(presDir, { pid: process.pid, heartbeat: Date.now(), folders: [broot], focusedAt: Date.now() });
        const gone = () => { fs.rmSync(presDir, { recursive: true, force: true }); fs.rmSync(confDir, { recursive: true, force: true }); };
        // The responder polls only (no fs.watch: a watcher on a folder that is later deleted aborts libuv on Windows).
        const window = (showModal) => createXaeConfirmResponder({ dir: confDir, showModal, notify: () => undefined, pid: process.pid, pollMs: 10 });
        const elicit = () => { const o = { n: 0 }; o.request = async () => { o.n++; return { action: 'accept', content: { build: true } }; }; return o; };
        script = () => ({ fixture: 'build-ok-headless' });

        // The window says Build: the driver runs once, the client is never asked.
        present();
        let modals = 0;
        let responder = window(async (message) => { modals++; assert(/TcToolkitSample\.sln/.test(message), 'the dialog names the solution'); return true; });
        let el = elicit();
        let n0 = fake.calls.length;
        let out = await toolsFor({ confirmTiming: timing }).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor({ caps: { elicitation: {} }, request: el.request }).ctx);
        assert(modals === 1 && fake.calls.length === n0 + 1 && el.n === 0 && /succeeded/.test(out.split('\n')[0]) && !/did not respond/.test(out),
            'a window that answers Build starts the build once and the client is not asked');
        await responder.idle(); responder.dispose();

        // The window says Cancel: declined, nothing started, the client is not asked.
        responder = window(async () => false);
        el = elicit(); n0 = fake.calls.length;
        r = await refusal(toolsFor({ confirmTiming: timing }).xae_build, { project: 'TcToolkitSample_PLC' }, ctxFor({ caps: { elicitation: {} }, request: el.request }).ctx);
        assert(r && r.code === 'declined' && /declined the XAE build of .*TcToolkitSample\.sln .* in VS Code\. Nothing was started\./.test(r.message) && fake.calls.length === n0 && el.n === 0,
            `Cancel in the window is refused (declined), nothing started, the client not asked (${r && r.message})`);
        await responder.idle(); responder.dispose();

        // A window that stays silent: the client is asked instead (with a note), or the call is refused.
        el = elicit(); n0 = fake.calls.length;
        out = await toolsFor({ confirmTiming: timing }).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor({ caps: { elicitation: {} }, request: el.request }).ctx);
        assert(el.n === 1 && fake.calls.length === n0 + 1 && out.includes('The VS Code window did not respond, so the client was asked instead.'),
            'a silent window falls back to asking the client, and the result says so');
        n0 = fake.calls.length;
        r = await refusal(toolsFor({ confirmTiming: timing }).xae_build, { project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
        assert(r && r.code === 'not-confirmed' && /did not respond\. Nothing was started\./.test(r.message) && ways(r.message) && fake.calls.length === n0,
            `a silent window and a client that cannot ask is refused (not-confirmed) with the ways forward (${r && r.message})`);

        // A window that receives the request and then dies: not-confirmed at once, nothing started.
        responder = window(() => new Promise(() => undefined));
        n0 = fake.calls.length;
        r = await refusal(toolsFor({ confirmTiming: { receivedTimeoutMs: 200, answerTimeoutMs: 5000, pollMs: 10, aliveCheckMs: 20, isAlive: () => false } }).xae_build, { project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
        assert(r && r.code === 'not-confirmed' && /closed before answering. Nothing was started./.test(r.message) && ways(r.message) && fake.calls.length === n0,
            `a window that dies after receiving is refused (not-confirmed), nothing started (${r && r.message})`);
        responder.dispose();
        responder = window(() => new Promise(() => undefined));
        el = elicit(); n0 = fake.calls.length;
        out = await toolsFor({ confirmTiming: { receivedTimeoutMs: 200, answerTimeoutMs: 5000, pollMs: 10, aliveCheckMs: 20, isAlive: () => false } }).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor({ caps: { elicitation: {} }, request: el.request }).ctx);
        assert(el.n === 1 && fake.calls.length === n0 + 1 && out.includes('The VS Code window closed before answering, so the client was asked instead.'),
            'a window that dies falls back to asking the client, and the result says so');
        responder.dispose();

        // A window that receives the request and never answers: not-confirmed after the answer timeout.
        responder = window(() => new Promise(() => undefined));
        n0 = fake.calls.length;
        r = await refusal(toolsFor({ confirmTiming: { receivedTimeoutMs: 200, answerTimeoutMs: 300, pollMs: 10 } }).xae_build, { project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
        assert(r && r.code === 'not-confirmed' && /No answer in VS Code within 10 minutes/.test(r.message) && fake.calls.length === n0,
            `a window that never answers is refused (not-confirmed, no answer within 10 minutes), nothing started (${r && r.message})`);
        responder.dispose();

        // A cancel while the dialog is open: 'Cancelled.', and a Build answered afterwards starts nothing.
        let release = () => undefined;
        let opened = false;
        responder = window(() => new Promise((res) => { opened = true; release = () => res(true); }));
        const mid = ctxFor();
        n0 = fake.calls.length;
        const midRun = toolsFor({ confirmTiming: timing }).xae_build.run({ project: 'TcToolkitSample_PLC' }, mid.ctx);
        await waitFor(() => opened, 2000);
        mid.cancel();
        assert(await midRun === 'Cancelled.', 'a cancel while the dialog is open ends the call');
        release();
        await responder.idle(); responder.dispose();
        assert(fake.calls.length === n0 && (!fs.existsSync(confDir) || fs.readdirSync(confDir).length === 0), 'a late Build starts nothing and leaves no confirm files');

        // Setting off: the window is not asked.
        modals = 0;
        responder = window(async () => { modals++; return true; });
        n0 = fake.calls.length;
        await toolsFor({ confirmTiming: timing, settingsEnv: { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1', TC_TOOLKIT_MCP_CONFIRM_XAE_BUILD: '0' } }).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
        await responder.idle(); responder.dispose();
        assert(modals === 0 && fake.calls.length === n0 + 1, 'with confirmXaeBuild off the window is not asked');
        gone();
    }

    // Paths outside the root never appear; the log is the tail; the generated-files scan skips
    // vendor and tooling folders and is bounded; unsaved edits are named; the wording is for an agent.
    const logLines = Array.from({ length: LOG_TAIL + 40 }, (_, i) => ({ log: `L${String(i).padStart(3, '0')}` }));
    script = () => {
        for (const sub of ['.git', '_Libraries', 'node_modules', 'Gen']) {
            fs.mkdirSync(path.join(slnDir, sub), { recursive: true });
            fs.writeFileSync(path.join(slnDir, sub, 'made.txt'), 'x');
        }
        return { lines: [
            { v: 1, t: 'hello', mode: 'build', showWindow: false }, { v: 1, t: 'phase', name: 'build' },
            { log: 'Loading C:\\Users\\alice smith\\AppData\\token.dll' }, ...logLines,
            { v: 1, t: 'buildResult', failedProjects: 1 }, { v: 1, t: 'phase', name: 'errors' },
            { v: 1, t: 'errorItem', file: '..\\..\\..\\outside\\Secret.TcPOU', line: 3, column: 1, description: 'C0001: in an outside file', project: 'TcToolkitSample_PLC', level: 'vsBuildErrorLevelHigh' },
            { v: 1, t: 'errorItem', file: 'C:\\Users\\alice\\Private\\Lib.TcPOU', line: 9, column: 1, description: 'C0002: absolute outside', project: 'TcToolkitSample_PLC', level: 'vsBuildErrorLevelHigh' },
            { v: 1, t: 'errorItem', file: 'TcToolkitSample_PLC\\POUs\\Machine\\FB_Station.TcPOU', line: 2, column: 5, description: 'C0046: Identifier \'nNope\' not defined', project: 'TcToolkitSample_PLC', level: 'vsBuildErrorLevelHigh' },
            { v: 1, t: 'errorDetails', errorItems: 3, outputPanes: 0, reasons: [], route: 'typed', errorListRoute: 'typed', outputRoute: 'typed' },
            { v: 1, t: 'done', exitCode: 1, ui: { requested: 'headless', buildPhase: { suppressUI: true, mainWindowVisible: null }, versionSwitchKeptVisible: false, activationShown: false } }], exit: 1 };
    };
    writeWindowState(unsavedDir, { pid: process.pid, heartbeat: Date.now(), window: 'W', files: [{ path: path.join(broot, ...STATION.split('/')), reason: 'dirty' }] });
    const big = await toolsFor({}).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    fs.rmSync(path.join(unsavedDir, `${process.pid}.json`), { force: true });
    assert(!/alice|Secret|Private|token\.dll/.test(big) && big.includes(OUTSIDE), 'paths outside the root (drive paths, ..-relative ones) are shown as "<outside the project root>"');
    assert(new RegExp(`Run log \\(last ${LOG_TAIL} of \\d+ lines\\)`).test(big) && big.includes('L099') && !big.includes('L000'), 'the run log is its tail, said as such');
    assert(/under TcToolkitSample: 1 created/.test(big) && /\+ TcToolkitSample\/Gen\/made\.txt/.test(big) && !/\.git|_Libraries|node_modules/.test(big.split('Run log')[0]),
        'the generated-files scan skips .git, _Libraries and node_modules');
    assert(/Note: 1 file\(s\) have edits in a VS Code window that are not saved \(.*FB_Station\.TcPOU\)/.test(big), 'xae_build names a file with unsaved edits');
    assert(/placed in the list below/.test(big) && !/placed in Problems|See '|see '/.test(big), 'xae_build says where its problems are in this result, not in a Problems panel or an output channel');
    for (const sub of ['.git', '_Libraries', 'node_modules', 'Gen']) fs.rmSync(path.join(slnDir, sub), { recursive: true, force: true });
    script = () => ({ fixture: 'build-ok-headless' });
    const capped = await toolsFor({ scanMaxFiles: 5 }).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    assert(/\(only the first 5 files were compared\)/.test(capped), 'the generated-files comparison is bounded, and says so');
    r = await refusal(toolsFor({ settingsEnv: { TC_TOOLKIT_MCP_ALLOW_XAE_BUILD: '1', TC_TOOLKIT_ADS_DLL_NATIVE_DLL_FOLDER: 'rel/dir' } }).xae_build, {}, ctxFor().ctx);
    assert(r && r.code === 'bad-setting' && /must be an absolute path/.test(r.message), 'xae_build refuses a relative path setting');

    // No error details: TC Toolkit's own check stands in, and says so.
    script = () => ({ fixture: 'errors-no-details-headless' });
    const nd = await toolsFor({}).xae_build.run({ project: 'TcToolkitSample_PLC' }, ctxFor().ctx);
    assert(/See the run log at the end of this result\./.test(nd) && !/in Problems/.test(nd), 'with no error details the result points at its own run log, not a channel or Problems');
    assert(nd.includes(FALLBACK_INTRO) && (compilerReady ? /TC Toolkit's own compile check \(not XAE's.*TcToolkitSample_PLC: no errors/.test(nd) : /own compile check/.test(nd)),
        `a failed build with no error details runs TC Toolkit's own check on the solution's projects (${(nd.split('\n').find(l => /own compile check \(/.test(l)) || '').slice(0, 120)})`);
    fs.rmSync(path.join(slnDir, 'TcToolkitSample_PLC', '_CompileInfo'), { recursive: true, force: true });
    if (compilerReady) reportCoverage('mcp-compile-real', 'ran');
}

const initParams = (version, capabilities = {}) => ({ protocolVersion: version, capabilities, clientInfo: { name: 'test', version: '1' } });

(async () => {
    const c = startClient(['--root', root]);

    // ---- handshake ----
    const init = await c.send('initialize', initParams('2025-06-18'));
    const r = init.result || {};
    assert(r.protocolVersion === '2025-06-18', 'initialize echoes a supported protocol version');
    assert(r.serverInfo && r.serverInfo.name === 'tc-toolkit', 'the server is named tc-toolkit');
    assert(r.capabilities && r.capabilities.tools && r.capabilities.resources && r.capabilities.prompts, 'tools, resources and prompts are offered');
    assert(typeof r.instructions === 'string' && /read_object/.test(r.instructions) && /Never write/.test(r.instructions),
        'the instructions name the tools and the never-write-the-XML rule');
    assert(!/TwinCAT (MCP|server)/i.test(r.instructions), 'the instructions never name the server "TwinCAT …" (trademark rule)');
    c.notify('notifications/initialized');
    const ping = await c.send('ping');
    assert(ping.result && Object.keys(ping.result).length === 0, 'ping answers an empty result');

    // ---- tools/list ----
    const tl = await c.send('tools/list');
    const names = (tl.result.tools || []).map(t => t.name).sort();
    assert(JSON.stringify(names) === JSON.stringify(['add_library_reference', 'compile', 'create_folder', 'create_member', 'create_object', 'create_project', 'delete', 'diagnostics', 'find_library_symbol',
        'find_symbol', 'get_library', 'get_library_symbol', 'hover',
        'install_agent_guide', 'install_build_script', 'list_libraries', 'list_objects', 'list_projects', 'list_st_changes', 'list_tests',
        'read_object', 'references', 'run_tests', 'st_diff', 'suggest_libraries', 'write_object', 'write_test',
        ...(process.platform === 'win32' ? ['xae_build'] : [])]),
        `tools/list is the read, write, compile and setup surface, xae_build on Windows only (${names.join(', ')})`);
    assert(tl.result.tools.every(t => t.description && t.inputSchema && t.inputSchema.type === 'object'), 'every tool has a description and an object input schema');

    // ---- resources ----
    const rl = await c.send('resources/list');
    const uris = rl.result.resources.map(x => x.uri);
    assert(['tc-toolkit://guide/project', 'tc-toolkit://guide/build', 'tc-toolkit://project/objects'].every(u => uris.includes(u)),
        'resources/list has the guide, the build guide and the object tree');
    assert(uris.includes('tc-toolkit://guide/project/xml-anatomy'), 'each guide section is its own resource');
    const guide = await c.send('resources/read', { uri: 'tc-toolkit://guide/project' });
    const guideText = guide.result.contents[0].text;
    assert(/^> \*\*Served by the TC Toolkit MCP server/.test(guideText) && guideText.includes('## XML anatomy'),
        'the guide is served with its preface, from the one template file');
    const section = await c.send('resources/read', { uri: 'tc-toolkit://guide/project/xml-anatomy' });
    const sectionText = section.result.contents[0].text;
    assert(sectionText.includes('## XML anatomy') && !sectionText.includes('## The rule that matters most'), 'a section resource holds that section only');
    const build = await c.send('resources/read', { uri: 'tc-toolkit://guide/build' });
    assert(build.result.contents[0].text === fs.readFileSync(path.join(__dirname, '..', 'templates', 'build_plc_project.md'), 'utf8'),
        'the build guide is templates/build_plc_project.md');
    const tree = await c.send('resources/read', { uri: 'tc-toolkit://project/objects' });
    const treeText = tree.result.contents[0].text;
    assert(treeText.includes('FB_Station.TcPOU') && treeText.includes('id=method_Cyclic') && treeText.includes('TcToolkitSample2_PLC'),
        'the object tree lists both projects, their files and component ids');
    const missing = await c.send('resources/read', { uri: 'tc-toolkit://nope' });
    assert(missing.error && missing.error.code === -32002, 'an unknown resource is a JSON-RPC error');

    // ---- prompts ----
    const pl = await c.send('prompts/list');
    assert(pl.result.prompts.some(p => p.name === 'review-plc-change'), 'prompts/list offers review-plc-change');
    const pg = await c.send('prompts/get', { name: 'review-plc-change', arguments: { path: MAIN } });
    assert(pg.result.messages[0].content.text.includes('diagnostics') && pg.result.messages[0].content.text.includes(MAIN), 'prompts/get fills in the path');
    const pbad = await c.send('prompts/get', { name: 'nope' });
    assert(pbad.error && pbad.error.code === -32602, 'an unknown prompt is a JSON-RPC error');

    // ---- read-only tools ----
    const lp = await c.call('list_projects');
    assert(!lp.isError && lp.text.includes('2 PLC project(s)') && lp.text.includes('3.1.4026.22') && lp.text.includes('3.1.4024.62'),
        'list_projects: both projects with their TwinCAT versions');
    const lo = await c.call('list_objects', { project: 'TcToolkitSample_PLC' });
    assert(!lo.isError && lo.text.includes('FB_Station.TcPOU') && !lo.text.includes('TcToolkitSample2_PLC') && lo.text.includes('id=method_Cyclic') && !lo.text.includes('_Libraries'),
        'list_objects: one project, its files and component ids, no vendor folders');
    const ro = await c.call('read_object', { path: STATION, component: 'method_Cyclic' });
    assert(!ro.isError && /--- declaration ---\n1\| METHOD Cyclic/.test(ro.text) && ro.text.includes('--- implementation ---'),
        'read_object: one component, both panes, pane-local line numbers');
    const roAll = await c.call('read_object', { path: path.join(root, ...MAIN.split('/')) });
    assert(!roAll.isError && roAll.text.includes('1| PROGRAM MAIN'), 'read_object takes an absolute path inside the root');

    const dAll = await c.call('diagnostics', {});
    assert(!dAll.isError && /^0 finding\(s\) in \d+ object file\(s\) checked\./.test(dAll.text) && /Advisory/.test(dAll.text),
        `diagnostics: ZERO findings on the correct sample, every object of both projects (${dAll.text.split('\n')[0]})`);
    const dOne = await c.call('diagnostics', { path: STATION });
    assert(!dOne.isError && dOne.text.startsWith('0 finding(s) in 1 object file(s)'), 'diagnostics on one file: zero');

    const fs1 = await c.call('find_symbol', { name: 'FB_Cylinder' });
    assert(!fs1.isError && /Function Block FB_Cylinder: TcToolkitSample\/TcToolkitSample_PLC\/POUs\/Actuators\/FB_Cylinder\.TcPOU {2}root {2}declaration {2}1:16/.test(fs1.text),
        `find_symbol: an object, with its declaration position (${fs1.text.split('\n')[1]})`);
    const fs2 = await c.call('find_symbol', { name: 'GVL_System.fbCylinder' });
    assert(!fs2.isError && /Global variable GVL_System\.fbCylinder: .*GVL_System\.TcGVL {2}root {2}declaration {2}3:2/.test(fs2.text),
        `find_symbol: a global variable (${fs2.text.split('\n')[1]})`);
    const fs3 = await c.call('find_symbol', { name: 'NoSuchThing' });
    assert(!fs3.isError && /not declared in the project/.test(fs3.text), 'find_symbol: an unknown name says it may be a library symbol');

    const refName = await c.call('references', { name: 'FB_Station.Cyclic', project: 'TcToolkitSample_PLC' });
    assert(!refName.isError && refName.text.includes('MAIN.TcPOU  root  implementation  4:') && refName.text.includes('FB_Station.TcPOU  root  implementation  1:1'),
        'references by name: the uses in MAIN and in the FB itself, pane-local');
    const refPos = await c.call('references', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(!refPos.isError && refPos.text.includes('GVL_System.TcGVL  root  declaration  3:2') && refPos.text.includes('MAIN.TcPOU  root  implementation  3:'),
        'references by position: the declaration in the GVL and the use in MAIN');

    const hv = await c.call('hover', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(!hv.isError && hv.text.includes('GVL_System.TcGVL  root  declaration  3:2') && hv.text.includes('fbCylinder\t: FB_Cylinder'),
        'hover on an identifier: where it is declared, and the declaration line');
    const hvPragma = await c.call('hover', { path: GVL_SYSTEM, pane: 'declaration', line: 1, column: 3 });
    assert(!hvPragma.isError && /qualified_only/.test(hvPragma.text), 'hover on a pragma: the pragma help');
    const hvLib = await c.call('hover', { path: MAIN, pane: 'implementation', line: 10, word: 'LREAL_TO_INT' });
    assert(!hvLib.isError && /No declaration of "LREAL_TO_INT"/.test(hvLib.text), 'hover on a built-in: not in the project, said plainly');

    // ---- a file changed on disk is re-indexed before the next check ----
    const gvlAbs = path.join(root, ...GVL_SYSTEM.split('/'));
    const gvlOrig = fs.readFileSync(gvlAbs, 'utf8');
    fs.writeFileSync(gvlAbs, gvlOrig.replace(/\tfbStation\t: FB_Station;\r?\n/, ''));
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(gvlAbs, future, future);
    const dStale = await c.call('diagnostics', { path: STATION });
    const dMain = await c.call('diagnostics', { path: MAIN });
    assert(/fbStation/.test(dMain.text) && dStale.text.startsWith('0 finding(s)'),
        `an edit on disk reaches the index: MAIN's use of the removed GVL_System.fbStation is reported (${dMain.text.split('\n')[0]})`);
    fs.writeFileSync(gvlAbs, gvlOrig);
    const later = new Date(Date.now() + 10000);
    fs.utimesSync(gvlAbs, later, later);
    const dBack = await c.call('diagnostics', { path: MAIN });
    assert(dBack.text.startsWith('0 finding(s)'), 'and restoring it clears the finding again');

    // ---- confinement and error results ----
    const esc1 = await c.call('read_object', { path: '../outside/SECRET.TcPOU' });
    assert(esc1.isError && /outside-root/.test(esc1.text), 'a relative path out of the root is refused (isError)');
    const esc2 = await c.call('read_object', { path: path.join(outside, 'SECRET.TcPOU') });
    assert(esc2.isError && /outside-root/.test(esc2.text), 'an absolute path outside the root is refused');
    if (linkMade) {
        const esc3 = await c.call('read_object', { path: 'escape/SECRET.TcPOU' });
        assert(esc3.isError && /outside-root/.test(esc3.text), 'a symlink out of the root is refused');
    }
    const esc4 = await c.call('diagnostics', { path: '../outside/SECRET.TcPOU' });
    assert(esc4.isError && /outside-root/.test(esc4.text), 'diagnostics refuses a path outside the root too');
    const esc5 = await c.call('list_objects', { project: '../outside' });
    assert(esc5.isError && /outside-root/.test(esc5.text), 'a project path outside the root is refused');
    const nf = await c.call('read_object', { path: `${PLC}/POUs/Nope.TcPOU` });
    assert(nf.isError && /does not exist/.test(nf.text), 'a missing file is an isError result');
    const badLine = await c.call('hover', { path: MAIN, pane: 'implementation', line: 0, column: 1 });
    assert(badLine.isError && /line/.test(badLine.text), 'a bad argument is an isError result');
    const unknownTool = await c.send('tools/call', { name: 'compile_cpp', arguments: {} });
    assert(unknownTool.error && unknownTool.error.code === -32602, 'an unknown tool is a JSON-RPC error');
    const unknownMethod = await c.send('nope/nope');
    assert(unknownMethod.error && unknownMethod.error.code === -32601, 'an unknown method is -32601');
    const parseErrorsBefore = c.received.filter(m => m.error && m.error.code === -32700).length;
    c.writeRaw('{not json\n');
    await c.send('ping');
    assert(c.received.filter(m => m.error && m.error.code === -32700 && m.id === null).length === parseErrorsBefore + 1, 'a line that is not JSON gets a -32700 with id null');

    // ---- cancellation ----
    const cancelId = 9001;
    c.writeRaw(JSON.stringify({ jsonrpc: '2.0', id: cancelId, method: 'tools/call', params: { name: 'diagnostics', arguments: {} } }) + '\n'
        + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: cancelId, reason: 'test' } }) + '\n');
    const afterCancel = await c.send('ping');
    const another = await c.call('diagnostics', {});
    await new Promise((res) => setTimeout(res, 500));
    assert(afterCancel.result && another.text.startsWith('0 finding(s)'), 'the server keeps answering after a cancellation');
    assert(!c.received.some(m => m.id === cancelId), 'a cancelled request gets no response');

    // ---- a crashed language server is restarted, once at once, then after a wait ----
    const lspPid = () => {
        const all = [...c.stderr().matchAll(/language server started \(pid (\d+)\)/g)];
        return all.length ? Number(all[all.length - 1][1]) : 0;
    };
    const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return false; } };
    const killLsp = async () => {
        const pid = lspPid();
        process.kill(pid, 'SIGKILL');
        for (let i = 0; i < 100 && isAlive(pid); i++) await new Promise((res) => setTimeout(res, 50));
        // The server sees the exit through its child handle; give that event a moment.
        await new Promise((res) => setTimeout(res, 200));
        return pid;
    };
    const firstPid = await killLsp();
    const afterKill = await c.call('diagnostics', { path: MAIN });
    assert(!afterKill.isError && /^Note: the language server stopped unexpectedly \((SIGKILL|exit code \d+)\)/.test(afterKill.text) && afterKill.text.includes('0 finding(s) in 1 object'),
        `after the language server is killed, the next check restarts it and says so once (${afterKill.text.split('\n')[0]})`);
    assert(lspPid() !== firstPid && isAlive(lspPid()), 'a new language server process runs');
    const afterKill2 = await c.call('references', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(!afterKill2.isError && !/^Note:/.test(afterKill2.text) && afterKill2.text.includes('4 reference(s)'), 'the notice is given once; references work again');
    await killLsp();
    const backoff = await c.call('hover', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(backoff.isError && /lsp-unavailable/.test(backoff.text), `a second crash in a row waits before the next start (${backoff.text.split('\n').slice(-1)[0].slice(0, 80)})`);
    const roStill = await c.call('read_object', { path: MAIN });
    assert(!roStill.isError, 'tools that need no language server keep working meanwhile');
    await new Promise((res) => setTimeout(res, 1200));
    const afterWait = await c.call('hover', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(!afterWait.isError && afterWait.text.includes('GVL_System.TcGVL'), 'after the wait the language server starts again');

    // ---- files a .plcproj names outside the root are never read, printed or counted ----
    const plcDir = path.join(root, ...PLC.split('/'));
    const mainXml = fs.readFileSync(path.join(plcDir, 'POUs', 'MAIN.TcPOU'), 'utf8');
    fs.writeFileSync(path.join(outside, 'PRG_Secret.TcPOU'), mainXml.replace(/MAIN/g, 'PRG_Secret').replace('<ST><![CDATA[', '<ST><![CDATA[(* TOPSECRET_TOKEN *) '));
    const gvlXml = fs.readFileSync(path.join(plcDir, 'GVLs', 'GVL_Hmi.TcGVL'), 'utf8')
        .replace(/GVL_Hmi/g, 'GVL_Secret').replace(/VAR_GLOBAL[\s\S]*?END_VAR/, 'VAR_GLOBAL\n\tnSecretVar : INT; // TOPSECRET_TOKEN\nEND_VAR');
    fs.writeFileSync(path.join(outside, 'GVL_Secret.TcGVL'), gvlXml);
    fs.writeFileSync(path.join(plcDir, 'POUs', 'PRG_UsesSecret.TcPOU'), mainXml.replace(/MAIN/g, 'PRG_UsesSecret')
        .replace(/<ST><!\[CDATA\[[\s\S]*?\]\]><\/ST>/, '<ST><![CDATA[GVL_Secret.nSecretVar := 1;\n]]></ST>'));
    const plcprojFile = path.join(plcDir, 'TcToolkitSample_PLC.plcproj');
    const plcprojOrig = fs.readFileSync(plcprojFile, 'utf8');
    const relOut = (f) => path.relative(plcDir, path.join(outside, f)).split(path.sep).join('\\');
    fs.writeFileSync(plcprojFile, plcprojOrig.replace('<ItemGroup>', '<ItemGroup>\r\n'
        + `    <Compile Include="${relOut('PRG_Secret.TcPOU')}">\r\n      <SubType>Code</SubType>\r\n    </Compile>\r\n`
        + `    <Compile Include="${relOut('GVL_Secret.TcGVL')}">\r\n      <SubType>Code</SubType>\r\n    </Compile>\r\n`
        + '    <Compile Include="POUs\\PRG_UsesSecret.TcPOU">\r\n      <SubType>Code</SubType>\r\n    </Compile>'));
    const leaks = (t) => /TOPSECRET_TOKEN|PRG_Secret\.TcPOU|GVL_Secret\.TcGVL|outside/.test(t.replace(/outside the (project )?root/g, ''));
    const oLp = await c.call('list_projects');
    assert(/objects compiled: 20 \(\+2 outside the root, not served\)/.test(oLp.text) && /2 file\(s\) the \.plcproj names outside the project root are not served/.test(oLp.text),
        'list_projects counts only the objects inside the root, and says how many outside it are not served');
    const oFind = await c.call('find_symbol', { name: 'PRG_Secret' });
    assert(/not declared in the project/.test(oFind.text) && /not served/.test(oFind.text) && !leaks(oFind.text), 'find_symbol does not read an object outside the root');
    const oFindVar = await c.call('find_symbol', { name: 'nSecretVar' });
    assert(/not declared in the project/.test(oFindVar.text) && !leaks(oFindVar.text), 'find_symbol does not read a GVL outside the root');
    const oDiag = await c.call('diagnostics', { project: 'TcToolkitSample_PLC' });
    assert(/^0 finding\(s\) in 20 object file\(s\)/.test(oDiag.text) && /not served/.test(oDiag.text) && !leaks(oDiag.text),
        `diagnostics checks only the objects inside the root (${oDiag.text.split('\n')[0]})`);
    const oRefs = await c.call('references', { path: MAIN, pane: 'implementation', line: 3, word: 'fbCylinder' });
    assert(oRefs.text.includes('4 reference(s)') && /reference\(s\) in 1 file\(s\) outside the project root are not served/.test(oRefs.text) && !leaks(oRefs.text),
        'references leaves out, and counts, the uses in a file outside the root');
    const oHover = await c.call('hover', { path: `${PLC}/POUs/PRG_UsesSecret.TcPOU`, pane: 'implementation', line: 1, word: 'nSecretVar' });
    assert(/declared in a file outside the project root, which is not served/.test(oHover.text) && !leaks(oHover.text),
        `hover does not print a declaration outside the root (${oHover.text.slice(0, 90)})`);
    const oTree = await c.send('resources/read', { uri: 'tc-toolkit://project/objects' });
    assert(!leaks(oTree.result.contents[0].text), 'the object tree does not list files outside the root');
    fs.writeFileSync(plcprojFile, plcprojOrig);
    fs.rmSync(path.join(plcDir, 'POUs', 'PRG_UsesSecret.TcPOU'));

    // ---- stdout carries protocol only ----
    assert(c.badLines.length === 0, `every stdout line is a JSON-RPC message (${c.badLines.length} other)`);
    assert(/project root:/.test(c.stderr()), 'logs go to stderr');
    await c.close();

    // ---- version negotiation, and MCP roots when there is no --root ----
    const emptyCwd = path.join(tmp, 'empty');
    fs.mkdirSync(emptyCwd);
    let rootsAsked = 0;
    const c2 = startClient([], {
        cwd: emptyCwd,
        onRequest: (msg) => {
            if (msg.method !== 'roots/list') return null;
            rootsAsked++;
            return { roots: [{ uri: pathToFileURL(emptyCwd).href, name: 'empty' }, { uri: pathToFileURL(root).href, name: 'sample' }] };
        }
    });
    const init2 = await c2.send('initialize', initParams('1999-01-01', { roots: { listChanged: false } }));
    assert(init2.result.protocolVersion === '2025-06-18', 'an unknown protocol version is answered with the newest supported one');
    c2.notify('notifications/initialized');
    const lp2 = await c2.call('list_projects');
    assert(rootsAsked === 1 && lp2.text.includes('2 PLC project(s)'), 'with no --root and no project in the working directory, the MCP root holding one is used');
    const esc6 = await c2.call('read_object', { path: path.join(emptyCwd, 'x.TcPOU') });
    assert(esc6.isError && /outside-root/.test(esc6.text), 'and paths are confined to that root');
    await c2.close();

    // ---- protocol edges: ids, initialize once, versions, batches ----
    const c3 = startClient(['--root', root]);
    const pre = await c3.send('tools/list');
    assert(pre.error && pre.error.code === -32600 && /initialize/.test(pre.error.message), 'a request before initialize is refused (-32600)');
    const prePing = await c3.send('ping');
    assert(prePing.result, 'ping is answered before initialize');
    const init3 = await c3.send('initialize', initParams('2024-11-05'));
    assert(init3.result.protocolVersion === '2024-11-05', '2024-11-05 is echoed');
    const again = await c3.send('initialize', initParams('2024-11-05'));
    assert(again.error && again.error.code === -32600, 'a second initialize is refused');
    c3.notify('notifications/initialized');
    const before = c3.received.length;
    c3.writeRaw(JSON.stringify([{ jsonrpc: '2.0', id: 'b1', method: 'ping' }, { jsonrpc: '2.0', id: 'b2', method: 'ping' }]) + '\n');
    for (const id of [null, 1.5, true, {}]) c3.writeRaw(JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' }) + '\n');
    await c3.send('ping');
    const fresh = c3.received.slice(before);
    assert(fresh.filter(m => m.id === null && m.error && m.error.code === -32600).length === 5, 'a batch and the ids null, 1.5, true and {} each get -32600 with id null');
    assert(!fresh.some(m => m.id === 'b1' || m.id === 'b2'), 'no member of a batch is answered');
    const z = await c3.send('ping', undefined, 0);
    const emptyStr = await c3.send('ping', undefined, '');
    assert(z.result && emptyStr.result, 'the ids 0 and "" are valid');
    c3.writeRaw(JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }) + '\n'
        + JSON.stringify({ jsonrpc: '2.0', id: '77', method: 'tools/call', params: { name: 'diagnostics', arguments: {} } }) + '\n'
        + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: '77' } }) + '\n');
    await c3.call('diagnostics', { path: MAIN });
    await new Promise((res) => setTimeout(res, 500));
    assert(c3.received.some(m => m.id === 77 && m.result) && !c3.received.some(m => m.id === '77'),
        'the ids 77 and "77" are two requests: cancelling "77" leaves 77 answered');
    await c3.close();
    const c4 = startClient(['--root', root]);
    const init4 = await c4.send('initialize', initParams('2025-03-26'));
    assert(init4.result.protocolVersion === '2024-11-05', '2025-03-26 (the batching version) is not negotiated: 2024-11-05, which its SDKs also speak, is offered');
    await c4.close();

    // ---- no root: never walk a directory the user did not name ----
    const c5 = startClient([], { cwd: emptyCwd });
    await c5.send('initialize', initParams('2025-06-18'));
    c5.notify('notifications/initialized');
    const noRoot = await c5.call('list_projects');
    assert(noRoot.isError && /no-root/.test(noRoot.text) && /--root/.test(noRoot.text), 'no --root, no project in the working directory and no MCP roots: tools say to pass --root');
    const noRootTree = await c5.send('resources/read', { uri: 'tc-toolkit://project/objects' });
    assert(/--root/.test(noRootTree.result.contents[0].text), 'and the object tree resource says the same');
    await c5.close();
    const c6 = startClient([], { cwd: root, env: { HOME: root, USERPROFILE: root } });
    await c6.send('initialize', initParams('2025-06-18'));
    c6.notify('notifications/initialized');
    const homeRoot = await c6.call('list_projects');
    assert(homeRoot.isError && /no-root/.test(homeRoot.text), 'the home directory is never an implicit root, even when it holds a project');
    await c6.close();

    // ---- discovery is cached and bounded (in process) ----
    let clock = 1000;
    const cache = createProjectCache(root, { now: () => clock });
    const d1 = cache.get();
    assert(cache.get() === d1, 'a second discovery within the window and with no .plcproj change is the cached one');
    const t = new Date(Date.now() + 20000);
    fs.utimesSync(plcprojFile, t, t);
    const d2 = cache.get();
    assert(d2 !== d1 && d2.projects.length === 2, 'a changed .plcproj makes the next call walk again');
    clock += DISCOVERY_TTL_MS + 1;
    assert(cache.get() !== d2, 'after the window the root is walked again (new projects are found)');
    const deep = path.join(tmp, 'deep');
    let cur = deep;
    for (let i = 0; i < 8; i++) cur = path.join(cur, `d${i}`);
    fs.mkdirSync(cur, { recursive: true });
    fs.writeFileSync(path.join(cur, 'X.plcproj'), '<Project/>');
    assert(!isImplicitProjectRoot(deep), 'the implicit-root search stops at its depth limit');
    assert(isImplicitProjectRoot(root), 'and finds a project within it');

    const bad = spawn(process.execPath, [SERVER, '--root', path.join(tmp, 'no-such-dir')], { stdio: ['pipe', 'pipe', 'pipe'] });
    const badCode = await new Promise((res) => bad.on('exit', res));
    assert(badCode === 2, 'a --root that is not a directory exits with code 2');

    await writeToolChecks();
    await buildToolChecks();

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll MCP server checks passed.');
})().catch((e) => {
    console.error(`[FAIL] harness error: ${e && e.stack ? e.stack : e}`);
    process.exit(1);
});
