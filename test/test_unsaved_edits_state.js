/**
 * @file test_unsaved_edits_state.js
 * @description The unsaved-edit state the extension publishes and the MCP server reads (roadmap R16,
 * phase 3): src/core/unsavedEdits.js (the per-window files and the stale rule) and
 * src/unsavedEditsPublisher.js (when a window writes, refreshes and removes its entry).
 *
 * Pinned:
 *   - the folder: `~/.tc-toolkit/mcp/unsaved-edits`, or under TC_TOOLKIT_MCP_DIR;
 *   - an entry counts only while its process is alive AND its heartbeat is under two minutes old; a
 *     dead process, an expired heartbeat, a heartbeat from the future, another format version and an
 *     unreadable file are ignored (and counted);
 *   - findUnsaved: a listed file matches its own path (spelled differently: `..`, a symlinked folder),
 *     a folder matches every listed file below it, a sibling with a common prefix does not;
 *   - pruneDeadStates removes only dead processes' files;
 *   - the publisher: nothing unsaved writes nothing; a new set writes at once; an unchanged set does
 *     not rewrite; the heartbeat rewrites while something is listed; an emptied set and dispose()
 *     remove the file; a collect() that throws is logged, not fatal.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const u = require('../src/core/unsavedEdits');
const { createUnsavedEditsPublisher } = require('../src/unsavedEditsPublisher');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_unsaved_'));
    const dir = u.stateDir({ TC_TOOLKIT_MCP_DIR: tmp });
    assert(dir === path.join(tmp, 'unsaved-edits'), 'TC_TOOLKIT_MCP_DIR moves the state folder');
    assert(u.stateDir({}) === path.join(os.homedir(), '.tc-toolkit', 'mcp', 'unsaved-edits'), 'the default is ~/.tc-toolkit/mcp/unsaved-edits');
    assert(u.readLiveStates(dir).entries.length === 0, 'no folder yet: nothing listed');

    const proj = path.join(tmp, 'proj');
    fs.mkdirSync(path.join(proj, 'POUs', 'Sub'), { recursive: true });
    const fb = path.join(proj, 'POUs', 'FB_A.TcPOU');
    const sub = path.join(proj, 'POUs', 'Sub', 'FB_B.TcPOU');
    fs.writeFileSync(fb, 'x');
    fs.writeFileSync(sub, 'x');
    const deadPid = await new Promise((res) => { const ch = spawn(process.execPath, ['-e', '']); ch.on('exit', () => res(ch.pid)); });
    const now = 1_000_000_000_000;

    // ---- the stale rule ----
    u.writeWindowState(dir, { pid: process.pid, heartbeat: now, window: 'live', files: [{ path: fb, reason: 'pending' }] });
    u.writeWindowState(dir, { pid: deadPid, heartbeat: now, window: 'dead', files: [{ path: sub, reason: 'dirty' }] });
    let read = u.readLiveStates(dir, { now });
    assert(read.entries.length === 1 && read.entries[0].window === 'live' && read.ignored === 1, 'a live process\'s fresh entry counts; a dead process\'s is ignored');
    read = u.readLiveStates(dir, { now: now + u.STALE_MS - 1 });
    assert(read.entries.length === 1, 'a heartbeat just under two minutes old still counts');
    read = u.readLiveStates(dir, { now: now + u.STALE_MS });
    assert(read.entries.length === 0 && read.ignored === 2, 'a heartbeat two minutes old is expired, even for a live process');
    read = u.readLiveStates(dir, { now: now - u.STALE_MS });
    assert(read.entries.length === 0, 'a heartbeat far in the future (a wrong clock) is not trusted either');
    fs.writeFileSync(path.join(dir, '12345.json'), '{not json');
    fs.writeFileSync(path.join(dir, '23456.json'), JSON.stringify({ version: 99, pid: process.pid, heartbeat: now, files: [] }));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
    read = u.readLiveStates(dir, { now });
    assert(read.entries.length === 1 && read.ignored === 3, 'an unreadable file and another format version are ignored; other names are not read');
    assert(u.isProcessAlive(process.pid) && !u.isProcessAlive(deadPid) && !u.isProcessAlive(0) && !u.isProcessAlive(-1), 'isProcessAlive');

    // ---- matching ----
    const entries = [{ version: 1, pid: 1, heartbeat: now, window: 'W', files: [{ path: fb, reason: 'pending' }, { path: sub, reason: 'dirty' }] }];
    assert(u.findUnsaved(entries, [{ path: fb }]).length === 1, 'a listed file matches itself');
    assert(u.findUnsaved(entries, [{ path: path.join(proj, 'POUs', 'Sub', '..', 'FB_A.TcPOU') }]).length === 1, 'and its path spelled with ..');
    let linked = false;
    try { fs.symlinkSync(path.join(proj, 'POUs'), path.join(tmp, 'link'), 'dir'); linked = true; } catch (e) { /* no symlinks here */ }
    if (linked) assert(u.findUnsaved(entries, [{ path: path.join(tmp, 'link', 'FB_A.TcPOU') }]).length === 1, 'and through a symlinked folder');
    const inFolder = u.findUnsaved(entries, [{ path: path.join(proj, 'POUs', 'Sub'), isFolder: true }]);
    assert(inFolder.length === 1 && inFolder[0].file === sub && inFolder[0].reason === 'dirty' && inFolder[0].window === 'W', 'a folder matches the listed files below it, with reason and window');
    fs.mkdirSync(path.join(proj, 'POUs', 'Sub2'));
    assert(u.findUnsaved(entries, [{ path: path.join(proj, 'POUs', 'Su'), isFolder: true }]).length === 0, 'a folder whose name is a prefix of another\'s does not match it');
    assert(u.findUnsaved(entries, [{ path: sub, isFolder: false }, { path: path.join(proj, 'X.TcPOU') }]).length === 1, 'only listed files match');

    // ---- pruning ----
    const removed = u.pruneDeadStates(dir);
    assert(removed >= 2 && fs.existsSync(u.windowStateFile(dir, process.pid)) && !fs.existsSync(u.windowStateFile(dir, deadPid)),
        `pruneDeadStates removes dead processes' files only (${removed})`);
    fs.rmSync(dir, { recursive: true, force: true });

    // ---- the publisher ----
    let clock = now;
    let files = [];
    const logged = [];
    const pub = createUnsavedEditsPublisher({ dir, pid: 4242, window: () => 'C:\\Line', collect: () => files, now: () => clock, heartbeatMs: 1000000, log: (l) => logged.push(l) });
    const file = u.windowStateFile(dir, 4242);
    pub.changed();
    assert(!fs.existsSync(file), 'nothing unsaved: no file is written');
    files = [{ path: fb, reason: 'pending' }];
    pub.changed();
    const first = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(first.pid === 4242 && first.heartbeat === now && first.window === 'C:\\Line' && first.files.length === 1 && first.version === u.STATE_VERSION,
        'a new unsaved file is published at once, with pid, heartbeat and window');
    clock += 5000;
    pub.changed();
    assert(JSON.parse(fs.readFileSync(file, 'utf8')).heartbeat === now, 'an unchanged set is not rewritten on every event');
    files = [{ path: fb, reason: 'pending' }, { path: sub, reason: 'dirty' }];
    pub.changed();
    const second = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(second.files.length === 2 && second.heartbeat === clock, 'a changed set is rewritten with a fresh heartbeat');
    clock += 30000;
    pub.heartbeat();
    assert(JSON.parse(fs.readFileSync(file, 'utf8')).heartbeat === clock, 'the heartbeat rewrites a listed set');
    assert(pub.published().length === 2, 'published() says what is listed');
    files = [];
    pub.changed();
    assert(!fs.existsSync(file), 'nothing unsaved any more: the file is removed');
    files = [{ path: fb, reason: 'pending' }];
    pub.changed();
    assert(fs.existsSync(file), 'and written again when something is unsaved');
    files = () => { throw new Error('boom'); };
    const throwing = createUnsavedEditsPublisher({ dir, pid: 4343, window: () => 'w', collect: () => /** @type {any} */ (files)(), log: (l) => logged.push(l) });
    throwing.changed();
    assert(logged.some(l => /boom/.test(l)) && !fs.existsSync(u.windowStateFile(dir, 4343)), 'a collect() that throws is logged, nothing written');
    throwing.dispose();
    pub.dispose();
    assert(!fs.existsSync(file), 'dispose() removes the window\'s file');
    pub.changed();
    assert(!fs.existsSync(file), 'and nothing is written after dispose()');

    // ---- the heartbeat runs on its own timer, and an old write is refreshed by the next event ----
    {
        let t = 5000;
        const hbFile = u.windowStateFile(dir, 4545);
        const timed = createUnsavedEditsPublisher({ dir, pid: 4545, window: () => 'w', collect: () => [{ path: fb, reason: 'pending' }], now: () => t, heartbeatMs: 40 });
        timed.changed();
        const firstBeat = JSON.parse(fs.readFileSync(hbFile, 'utf8')).heartbeat;
        t = 9000;
        await new Promise((res) => setTimeout(res, 150));
        assert(firstBeat === 5000 && JSON.parse(fs.readFileSync(hbFile, 'utf8')).heartbeat === 9000, 'the heartbeat timer rewrites a listed set without any event');
        timed.dispose();
        let t2 = 0;
        const evented = createUnsavedEditsPublisher({ dir, pid: 4646, window: () => 'w', collect: () => [{ path: fb, reason: 'pending' }], now: () => t2, heartbeatMs: 1000000 });
        const evFile = u.windowStateFile(dir, 4646);
        evented.changed();
        t2 = 999999;
        evented.changed();
        assert(JSON.parse(fs.readFileSync(evFile, 'utf8')).heartbeat === 0, 'an unchanged set within the heartbeat period is not rewritten');
        t2 = 1000000;
        evented.changed();
        assert(JSON.parse(fs.readFileSync(evFile, 'utf8')).heartbeat === 1000000, 'an unchanged set is rewritten by an event once its last write is a heartbeat old');
        evented.dispose();
    }

    // ---- end to end: what the publisher writes, the reader finds ----
    const live = createUnsavedEditsPublisher({ dir, window: () => 'live window', collect: () => [{ path: sub, reason: 'dirty' }] });
    live.changed();
    const hits = u.findUnsaved(u.readLiveStates(dir).entries, [{ path: path.join(proj, 'POUs'), isFolder: true }]);
    assert(hits.length === 1 && hits[0].window === 'live window', 'the reader finds what this process published');
    live.dispose();
    assert(u.readLiveStates(dir).entries.length === 0, 'and nothing once it is disposed');

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors > 0) { console.error(`\n${errors} failure(s)`); process.exit(1); }
    console.log('\nAll unsaved-edit state checks passed.');
})().catch((e) => { console.error(`[FAIL] harness error: ${e && e.stack ? e.stack : e}`); process.exit(1); });
