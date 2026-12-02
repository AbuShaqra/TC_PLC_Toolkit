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
        serverPid: process.pid, newId: () => 'id1', now: c.now, sleep: c.sleep, isAlive: () => true }, extra);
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
    // a window that dies after `received`
    {
        const dir = fresh(); let alive = true; const checks = [];
        const c = clock((t) => { if (t === 1_000_250) x.writeReceived(dir, 'id1', WIN); if (t >= 1_005_000) alive = false; });
        const r = await x.askWindow(opts(dir, c, { isAlive: (pid) => { checks.push([pid, c.now()]); return alive; } }));
        assert(r.outcome === 'window-gone' && r.shown === false, 'window pid dead after received -> window-gone');
        assert(c.now() - 1_000_000 < 8000 && checks.every(([p]) => p === WIN), 'window-gone is noticed within seconds, on the window pid');
        assert(checks.length >= 2 && checks[1][1] - checks[0][1] >= 2000, 'liveness is checked on a slow cadence (2 s)');
        assert(fs.readdirSync(dir).length === 0, 'dir empty after window-gone');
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

    // responder
    {
        const { createXaeConfirmResponder } = require('../src/xaeConfirmResponder');
        const NOW = 5_000_000;
        const MSG = 'An AI agent asks to build the solution with the XAE Shell.';
        const DETAIL = 'Headless; it may take several minutes. It never activates or downloads to a PLC.';
        const WITHDRAWN = 'That build request was already withdrawn; nothing was built.';
        const put = (dir, id, over) => fs.writeFileSync(path.join(dir, `${id}.request.json`), JSON.stringify(Object.assign(
            { version: 1, id, serverPid: process.pid, windowPid: WIN, sln: 'S.sln', what: 'the solution', createdAt: NOW, expiresAt: NOW + 600000 }, over)));
        const has = (dir, id, kind) => fs.existsSync(path.join(dir, `${id}.${kind}.json`));
        const answerOf = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.answer.json`), 'utf8')).answer;
        const make = (dir, showModal, notes, extra) => createXaeConfirmResponder(Object.assign({
            dir, showModal, notify: m => notes.push(m), pid: WIN, now: () => NOW, pollMs: 3600000 }, extra));

        // build / cancel, exact copy
        for (const [ret, want] of [[true, 'build'], [false, 'cancel']]) {
            const dir = fresh(); put(dir, 'a'); const calls = []; const notes = [];
            const r = make(dir, async (m, d) => { calls.push([m, d]); return ret; }, notes);
            await r.scan(); await r.idle();
            assert(calls.length === 1 && calls[0][0] === MSG && calls[0][1] === DETAIL, 'responder: exact modal copy');
            assert(has(dir, 'a', 'received') && has(dir, 'a', 'shown') && answerOf(dir, 'a') === want, `responder: ${ret} -> ${want}`);
            for (const k of ['received', 'shown', 'answer']) assert(Number.isFinite(JSON.parse(fs.readFileSync(path.join(dir, `a.${k}.json`), 'utf8')).at), `responder: ${k} file carries at`);
            await r.scan(); await r.idle();
            assert(calls.length === 1, 'responder: a request is shown once across scans');
            r.dispose();
        }
        // a second scan picks up a later request; the open one is not shown again
        {
            const dir = fresh(); put(dir, 'a'); const notes = []; const shownIds = []; const rel = [];
            const r = make(dir, (m) => new Promise(res => { shownIds.push(shownIds.length); rel.push(res); }), notes);
            await r.scan();
            await new Promise(res => setImmediate(res));
            put(dir, 'b', { createdAt: NOW + 1 });
            await r.scan();
            assert(has(dir, 'b', 'received') && shownIds.length === 1, 'responder: later request received by a second scan; first not shown again');
            rel[0](true);
            for (let i = 0; i < 20 && rel.length < 2; i++) await new Promise(res => setImmediate(res));
            assert(rel.length === 2 && has(dir, 'b', 'shown'), 'responder: later request shown after the first');
            rel[1](true); await r.idle();
            assert(answerOf(dir, 'b') === 'build', 'responder: later request answered');
            r.dispose();
        }
        // a request whose server is dead is not shown
        {
            const dir = fresh(); put(dir, 'a', { serverPid: 999999 }); const calls = [];
            const r = make(dir, async () => { calls.push(1); return true; }, [], { isAlive: (pid) => pid !== 999999 });
            await r.scan(); await r.idle();
            assert(calls.length === 0 && !has(dir, 'a', 'shown') && !has(dir, 'a', 'answer'), 'responder: a request of a dead server is not shown');
            r.dispose();
        }
        // timer trigger
        {
            const dir = fresh(); put(dir, 'a');
            const r = make(dir, async () => true, [], { pollMs: 20 });
            for (let i = 0; i < 100 && !has(dir, 'a', 'answer'); i++) await new Promise(res => setTimeout(res, 20));
            assert(has(dir, 'a', 'answer'), 'responder: the poll timer picks a request up without scan()');
            r.dispose();
        }
        // withdrawn while open
        {
            const dir = fresh(); put(dir, 'a'); const notes = []; let release;
            const r = make(dir, () => new Promise(res => { release = res; }), notes);
            await r.scan();
            fs.rmSync(path.join(dir, 'a.request.json'));
            release(true); await r.idle();
            assert(!has(dir, 'a', 'answer') && notes.length === 1 && notes[0] === WITHDRAWN, 'responder: withdrawn -> notice, no answer');
            r.dispose();
        }
        // queued
        {
            const dir = fresh(); put(dir, 'a'); put(dir, 'b', { createdAt: NOW + 1 }); const notes = []; const rel = []; let n = 0;
            const r = make(dir, () => new Promise(res => { n++; rel.push(res); }), notes);
            await r.scan();
            assert(has(dir, 'a', 'received') && has(dir, 'b', 'received'), 'responder: queued request is received at once');
            await new Promise(res => setImmediate(res));
            assert(n === 1 && !has(dir, 'b', 'shown'), 'responder: second not shown while first is open');
            rel[0](true);
            for (let i = 0; i < 20 && n < 2; i++) await new Promise(res => setImmediate(res));
            assert(n === 2 && has(dir, 'b', 'shown'), 'responder: second asked after the first resolves');
            rel[1](false); await r.idle();
            assert(answerOf(dir, 'a') === 'build' && answerOf(dir, 'b') === 'cancel', 'responder: both answered');
            r.dispose();
        }
        // other pid, expired
        {
            const dir = fresh(); put(dir, 'o', { windowPid: WIN + 1 }); put(dir, 'e', { expiresAt: NOW - 1 }); let n = 0;
            const r = make(dir, async () => { n++; return true; }, []);
            await r.scan(); await r.idle();
            assert(n === 0 && !has(dir, 'o', 'received') && !has(dir, 'e', 'received'), 'responder: other pid and expired ignored');
            r.dispose();
        }
        // showModal throws -> cancel
        {
            const dir = fresh(); put(dir, 'a'); const logs = [];
            const r = make(dir, async () => { throw new Error('boom'); }, [], { log: l => logs.push(l) });
            await r.scan(); await r.idle();
            assert(answerOf(dir, 'a') === 'cancel' && logs.length >= 1, 'responder: showModal throw -> cancel, logged');
            r.dispose();
        }
        // dispose: no answer written afterwards
        {
            const dir = fresh(); put(dir, 'a'); let release;
            const r = make(dir, () => new Promise(res => { release = res; }), []);
            await r.scan(); r.dispose(); release(true); await r.idle();
            assert(!has(dir, 'a', 'answer'), 'responder: no answer after dispose');
        }
    }

    fs.rmSync(tmp, { recursive: true, force: true });
    if (errors) { console.error(`${errors} failure(s)`); process.exit(1); }
    console.log('All xae confirm tests passed.');
})();
