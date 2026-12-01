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
 * @param {{cwd?: string, onRequest?: (msg: any) => any}} [opts]
 */
function startClient(args, opts = {}) {
    const child = spawn(process.execPath, [SERVER, ...args], { cwd: opts.cwd || tmp, stdio: ['pipe', 'pipe', 'pipe'] });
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
            const waiter = pending.get(msg.id);
            if (waiter) { pending.delete(msg.id); waiter(msg); }
        }
    });
    const writeRaw = (text) => child.stdin.write(text);
    const send = (method, params, id = nextId++) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timed out: ${method}`)); }, 120000);
        pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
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
