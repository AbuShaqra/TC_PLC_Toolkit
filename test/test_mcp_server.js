/**
 * @file test_mcp_server.js
 * @description The TC Toolkit MCP server (src/mcp/server.js, roadmap R16 phase 2) as a client sees it:
 * spawned over stdio on a copy of the committed sample, spoken to in newline-delimited JSON-RPC.
 *
 * Pinned:
 *   - the handshake: `initialize` echoes a supported protocol version and offers the newest for an
 *     unknown one, names the server `tc-toolkit`, sends the instructions; `notifications/initialized`;
 *     `ping`; every stdout line is a JSON-RPC message (logs go to stderr); bad JSON is a -32700;
 *   - `tools/list` is exactly the read-only surface (no write, compile or build tool yet);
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
const { createProjectCache, isImplicitProjectRoot, DISCOVERY_TTL_MS } = require('../src/mcp/scope');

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
    const child = spawn(process.execPath, [SERVER, ...args], { cwd: opts.cwd || tmp, stdio: ['pipe', 'pipe', 'pipe'], env: Object.assign({}, process.env, opts.env || {}) });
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
    assert(JSON.stringify(names) === JSON.stringify(['diagnostics', 'find_symbol', 'hover', 'list_objects', 'list_projects', 'read_object', 'references']),
        `tools/list is the read-only surface (${names.join(', ')})`);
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
    const unknownTool = await c.send('tools/call', { name: 'write_object', arguments: {} });
    assert(unknownTool.error && unknownTool.error.code === -32602, 'an unknown tool is a JSON-RPC error (there is no write tool)');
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
