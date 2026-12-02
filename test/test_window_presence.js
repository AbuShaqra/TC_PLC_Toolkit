/**
 * @file test_window_presence.js
 * @description The window presence the extension publishes and the MCP server reads to choose which
 * VS Code window to ask for the XAE build confirmation: src/core/windowPresence.js.
 *
 * Pinned:
 *   - the folder: `<mcp dir>/windows`; a write/read round trip;
 *   - the freshness rule of the unsaved-edit state (dead process, old heartbeat) plus: an entry
 *     without `confirms: 1` is ignored;
 *   - chooseWindow: equal folder, ancestor folder, a sibling with a common prefix does not match,
 *     case-insensitive on Windows, the most recently focused window wins (tie: later heartbeat);
 *   - the publisher writes at creation, on focused() (raising focusedAt), and removes on dispose();
 *   - prunePresence removes only a dead process's file.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const w = require('../src/core/windowPresence');
const { STALE_MS } = require('../src/core/unsavedEdits');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_presence_'));
    const dir = w.presenceDir({ TC_TOOLKIT_MCP_DIR: tmp });
    assert(dir === path.join(tmp, 'windows'), 'TC_TOOLKIT_MCP_DIR moves the presence folder');
    assert(w.PRESENCE_VERSION === 1, 'PRESENCE_VERSION is 1');
    const deadPid = await new Promise((res) => { const ch = spawn(process.execPath, ['-e', '']); ch.on('exit', () => res(ch.pid)); });
    const now = 1_000_000_000_000;
    const base = path.join(tmp, 'Sample');

    // ---- the freshness rule ----
    w.writePresence(dir, { pid: process.pid, heartbeat: now, folders: [base], focusedAt: now - 5 });
    let read = w.readLivePresence(dir, { now });
    assert(read.entries.length === 1 && read.entries[0].pid === process.pid && read.entries[0].folders[0] === base
        && read.entries[0].focusedAt === now - 5 && read.entries[0].confirms === 1 && read.entries[0].version === 1, 'write then read round trip');
    read = w.readLivePresence(dir, { now: now + 180000 });
    assert(read.entries.length === 0 && read.ignored === 1, 'a heartbeat 3 minutes old is ignored');
    w.writePresence(dir, { pid: deadPid, heartbeat: now, folders: [base], focusedAt: now });
    read = w.readLivePresence(dir, { now });
    assert(read.entries.length === 1 && read.ignored === 1, 'a dead pid is ignored');
    fs.writeFileSync(path.join(dir, '777.json'), JSON.stringify({ version: 1, pid: process.pid, heartbeat: now, folders: [base], focusedAt: now }));
    read = w.readLivePresence(dir, { now });
    assert(read.entries.length === 1 && read.ignored === 2, 'an entry without confirms is ignored');
    assert(STALE_MS === 120000, 'the shared stale window is two minutes');

    // ---- pruning ----
    const removed = w.prunePresence(dir);
    assert(removed >= 1 && !fs.existsSync(path.join(dir, `${deadPid}.json`)) && fs.existsSync(path.join(dir, `${process.pid}.json`)),
        'prunePresence removes a dead pid\'s file only');
    fs.rmSync(dir, { recursive: true, force: true });

    // ---- chooseWindow ----
    const mk = (pid, folders, focusedAt, heartbeat = 1) => ({ version: 1, pid, heartbeat, folders, focusedAt, confirms: 1 });
    fs.mkdirSync(path.join(tmp, 'Sample'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'Sample2'), { recursive: true });
    const sln = path.join(tmp, 'Sample', 'Sample.sln');
    const sln2 = path.join(tmp, 'Sample2', 'x.sln');
    assert(w.chooseWindow([mk(1, [path.join(tmp, 'Sample')], 1)], sln).pid === 1, 'an equal folder matches');
    assert(w.chooseWindow([mk(1, [tmp], 1)], sln).pid === 1, 'an ancestor folder matches');
    assert(w.chooseWindow([mk(1, [path.join(tmp, 'Sample')], 1)], sln2) === null, 'a sibling with a common prefix does not match');
    assert(w.chooseWindow([], sln) === null, 'no entries: null');
    if (process.platform === 'win32') {
        assert(w.chooseWindow([mk(1, [path.join(tmp, 'SAMPLE')], 1)], sln.toLowerCase()).pid === 1, 'chooseWindow matches case-insensitively on win32');
    }
    assert(w.chooseWindow([mk(1, [tmp], 5), mk(2, [tmp], 9), mk(3, [tmp], 7)], sln).pid === 2, 'the later focusedAt wins');
    assert(w.chooseWindow([mk(1, [tmp], 5, 10), mk(2, [tmp], 5, 20)], sln).pid === 2, 'a focusedAt tie goes to the later heartbeat');

    // ---- the publisher ----
    let clock = now;
    const logged = [];
    const file = path.join(dir, '4242.json');
    const pub = w.createPresencePublisher({ dir, pid: 4242, folders: () => [base], now: () => clock, heartbeatMs: 1000000, log: (l) => logged.push(l) });
    assert(fs.existsSync(file), 'the publisher writes at creation');
    const first = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(first.pid === 4242 && first.heartbeat === now && first.folders[0] === base && first.confirms === 1, 'with pid, heartbeat, folders, confirms');
    clock += 1000;
    pub.focused();
    const second = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(second.focusedAt === clock && second.focusedAt > first.focusedAt, 'focused() raises focusedAt');
    clock += 1000;
    pub.foldersChanged();
    const third = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(third.heartbeat === clock && third.focusedAt === second.focusedAt, 'foldersChanged() rewrites without touching focusedAt');
    pub.dispose();
    assert(!fs.existsSync(file), 'dispose() removes the file');
    pub.focused();
    assert(!fs.existsSync(file), 'and nothing is written after dispose()');

    // ---- the heartbeat timer ----
    {
        let t = 5000;
        const tf = path.join(dir, '4545.json');
        const timed = w.createPresencePublisher({ dir, pid: 4545, folders: () => [base], now: () => t, heartbeatMs: 40 });
        t = 9000;
        await new Promise((res) => setTimeout(res, 150));
        assert(JSON.parse(fs.readFileSync(tf, 'utf8')).heartbeat === 9000, 'the heartbeat timer rewrites the entry');
        timed.dispose();
    }

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors > 0) { console.error(`\n${errors} failure(s)`); process.exit(1); }
    console.log('\nAll window presence checks passed.');
})().catch((e) => { console.error(`[FAIL] harness error: ${e && e.stack ? e.stack : e}`); process.exit(1); });
