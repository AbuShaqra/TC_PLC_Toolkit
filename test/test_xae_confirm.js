/**
 * @file test_xae_confirm.js
 * @description The XAE confirmation request/answer exchange: src/core/xaeConfirm.js. A fake clock
 * (`now`/`sleep`) drives askWindow; a fake window writes its files from inside `sleep`.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const x = require('../src/core/xaeConfirm');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const WIN = 4242;

/** A fake clock; `onTick(t)` runs after each sleep, as the "window". */
function clock(onTick) {
    let t = 1_000_000;
    return {
        now: () => t,
        sleep: async (ms) => { t += ms; if (onTick) onTick(t); }
    };
}

function opts(dir, c, extra) {
    return Object.assign({ dir, windowPid: WIN, sln: 'C:/p/S.sln', what: 'build', cancelled: () => false,
        serverPid: process.pid, newId: () => 'id1', now: c.now, sleep: c.sleep }, extra);
}

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc_xaeconfirm_'));
    assert(x.confirmDir({ TC_TOOLKIT_MCP_DIR: tmp }) === path.join(tmp, 'xae-confirm'), 'confirmDir under the mcp dir');
    assert(x.CONFIRM_VERSION === 1 && x.RECEIVED_TIMEOUT_MS === 15000 && x.ANSWER_TIMEOUT_MS === 600000 && x.POLL_MS === 250, 'constants');
    const fresh = () => fs.mkdtempSync(path.join(tmp, 'd_'));

    // received + shown + answer build
    {
        const dir = fresh(); let step = 0; let sawRequest = null;
        const c = clock(() => {
            step++;
            if (step === 1) { sawRequest = x.listRequestsFor(dir, WIN); x.writeReceived(dir, 'id1', WIN); }
            if (step === 2) x.writeShown(dir, 'id1', WIN);
            if (step === 3) x.writeAnswer(dir, 'id1', WIN, 'build');
        });
        const r = await x.askWindow(opts(dir, c));
        assert(r.outcome === 'build' && r.shown === true, 'answer build -> build, shown');
        assert(sawRequest.length === 1 && sawRequest[0].id === 'id1' && sawRequest[0].version === 1
            && sawRequest[0].expiresAt - sawRequest[0].createdAt === x.ANSWER_TIMEOUT_MS, 'request visible to its window with expiresAt');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after build');
    }
    // cancel
    {
        const dir = fresh(); let step = 0;
        const c = clock(() => { step++; if (step === 1) { x.writeReceived(dir, 'id1', WIN); x.writeAnswer(dir, 'id1', WIN, 'cancel'); } });
        const r = await x.askWindow(opts(dir, c));
        assert(r.outcome === 'cancel' && r.shown === false, 'answer cancel -> cancel, not shown');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after cancel');
    }
    // no-response
    {
        const dir = fresh(); const c = clock();
        const r = await x.askWindow(opts(dir, c));
        assert(r.outcome === 'no-response' && r.shown === false, 'nothing for 15 s -> no-response');
        assert(c.now() - 1_000_000 >= 15000 && c.now() - 1_000_000 < 16000, 'no-response at about 15 s');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after no-response');
    }
    // timeout after received
    {
        const dir = fresh(); let step = 0;
        const c = clock(() => { step++; if (step === 1) x.writeReceived(dir, 'id1', WIN); });
        const r = await x.askWindow(opts(dir, c));
        assert(r.outcome === 'timeout', 'received but unanswered -> timeout');
        assert(c.now() - 1_000_000 >= 600000, 'timeout at expiresAt');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after timeout');
    }
    // cancelled
    {
        const dir = fresh(); let step = 0; let flag = false;
        const c = clock(() => { step++; if (step === 1) x.writeReceived(dir, 'id1', WIN); if (step === 3) flag = true; });
        const r = await x.askWindow(opts(dir, c, { cancelled: () => flag }));
        assert(r.outcome === 'cancelled', 'cancelled() -> cancelled');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after cancelled');
    }
    // wrong windowPid ignored
    {
        const dir = fresh(); let step = 0;
        const c = clock(() => { step++; if (step === 1) { x.writeReceived(dir, 'id1', WIN); x.writeAnswer(dir, 'id1', WIN + 1, 'build'); } });
        const r = await x.askWindow(opts(dir, c, { answerTimeoutMs: 5000 }));
        assert(r.outcome === 'timeout', 'answer from another window ignored');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after ignored answer');
    }
    // write error: cleanup and rethrow
    {
        const dir = path.join(fresh(), 'file');
        fs.writeFileSync(dir, 'x');
        let threw = false;
        try { await x.askWindow(opts(dir, clock())); } catch (_) { threw = true; }
        assert(threw, 'unwritable dir rethrows');
    }
    // helpers
    {
        const dir = fresh();
        const now = 5_000_000;
        const put = (name, obj) => fs.writeFileSync(path.join(dir, name), JSON.stringify(obj));
        const req = (id, over) => Object.assign({ version: 1, id, serverPid: process.pid, windowPid: WIN, sln: 's', what: 'w', createdAt: now, expiresAt: now + 1000 }, over);
        put('b.request.json', req('b', { createdAt: now + 5 }));
        put('a.request.json', req('a'));
        put('c.request.json', req('c', { windowPid: 1 }));
        const l = x.listRequestsFor(dir, WIN);
        assert(l.map(r => r.id).join() === 'a,b', 'listRequestsFor: own window only, oldest first');
        assert(x.requestExists(dir, 'a') && !x.requestExists(dir, 'zz'), 'requestExists');
        // prune
        put('dead.request.json', req('dead', { serverPid: 99999999 }));
        put('dead.received.json', { id: 'dead' });
        put('old.request.json', req('old', { expiresAt: now - 1 }));
        put('orph.answer.json', { id: 'orph' });
        const n = x.pruneConfirm(dir, { now, isAlive: pid => pid === process.pid });
        const left = fs.readdirSync(dir).sort().join();
        assert(left === 'a.request.json,b.request.json,c.request.json', `prune removes dead/expired/orphans (left ${left})`);
        assert(n === 4, `prune count 4 (got ${n})`);
    }

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors) { console.error(`${errors} failure(s)`); process.exit(1); }
    console.log('All xae confirm tests passed.');
})();
