/**
 * @file xaeLock.js
 * @description The XAE build lock the extension and the MCP server both respect (roadmap R16, phase
 * 5): one XAE run per solution at a time, whoever starts it. Each side also keeps its own in-process
 * "one run at a time"; this is what makes a VS Code build and an agent's `xae_build` of the same
 * solution exclude each other.
 *
 * One file per solution, `<mcpDir>/xae-locks/<hash>.json` (`core/mcpConfig.mcpDir`), the hash of the
 * solution's comparison key (`core/unsavedEdits.pathKey`: resolved, links followed, case-folded on
 * Windows). It holds the holder's process id, who it is (`vscode` or `mcp`), the solution and a
 * heartbeat.
 *
 * Atomicity (two starters must never both hold it, and a reader never sees it half-written):
 *   - **create**: the entry is written in full to a unique temporary file, then hard-linked to the
 *     lock's name (`link` fails with EEXIST when the lock exists: exactly one starter wins). Where the
 *     file system has no hard links, an exclusive create (`wx`) of the same text stands in;
 *   - **take over, heartbeat, release**: every change to an EXISTING lock file runs under a guard (a
 *     folder `<lock>.guard` with an owner line, renamed into place whole), and re-reads the file inside
 *     it: a stale lock is removed only if it is still the entry that was judged stale, a heartbeat or a
 *     release touches it only while it is still the caller's. A guard whose owner process is gone, or
 *     older than {@link GUARD_STALE_MS}, is moved away under a unique name, checked to be the guard
 *     that was judged, and only then removed (else put back). The heartbeat replaces the file with a
 *     rename (never empty).
 *   - **blocking**: the guard wait sleeps synchronously. The MCP server may block (3 s at most); the
 *     extension host passes `guardWaitMs` of a few tens of ms. A busy guard then refuses the acquire,
 *     skips a heartbeat, or retries a release on a timer.
 *
 * Residual: a guard is held for a few file operations; only a process that dies inside one leaves a
 * stale guard, and only a second stale-guard break racing a third waiter in the instant between
 * "moved away" and "put back" could let two processes into one guard.
 *
 * Stale is defined as for the unsaved-edit state: a lock counts only while its process is alive AND
 * its heartbeat is under {@link STALE_MS} old. The holder refreshes it every {@link HEARTBEAT_MS}
 * (an unref'd timer, so it never keeps a process alive).
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { mcpDir } = require('./mcpConfig');
const { isProcessAlive, pathKey, HEARTBEAT_MS, STALE_MS } = require('./unsavedEdits');

/** The lock format; a reader treats another version as stale. */
const LOCK_VERSION = 1;
/** A guard older than this was left by a process that died inside it. */
const GUARD_STALE_MS = 10000;
/** How long a caller waits for the guard before giving up (per acquire, heartbeat or release). The
 * wait blocks its thread, so the extension host passes a far smaller `guardWaitMs`. */
const GUARD_WAIT_MS = 3000;
/** Release retries when the guard was busy (each a short wait, on a timer in between). */
const RELEASE_RETRIES = 20;
const RELEASE_RETRY_MS = 250;

/**
 * @typedef {Object} XaeLockEntry
 * @property {number} version
 * @property {number} pid
 * @property {'vscode'|'mcp'} owner
 * @property {string} slnPath
 * @property {string} what Who holds it, for messages (a window's folders, or "an AI agent").
 * @property {number} started ms since the epoch.
 * @property {string} [token] Unique per acquire: what "still ours" compares.
 * @property {number} heartbeat ms since the epoch.
 */

/**
 * The folder of the lock files.
 * @param {NodeJS.ProcessEnv|Object<string, string|undefined>} [env]
 * @returns {string}
 */
const lockDir = (env = process.env) => path.join(mcpDir(env), 'xae-locks');

/**
 * The lock file of a solution.
 * @param {string} dir {@link lockDir}.
 * @param {string} slnPath
 * @returns {string}
 */
const lockFile = (dir, slnPath) => path.join(dir, `${crypto.createHash('sha1').update(pathKey(slnPath)).digest('hex').slice(0, 20)}.json`);

/**
 * Whether an entry still holds its lock.
 * @param {any} entry
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {boolean}
 */
function isLive(entry, opts = {}) {
    const now = opts.now === undefined ? Date.now() : opts.now;
    const isAlive = opts.isAlive || isProcessAlive;
    return !!entry && entry.version === LOCK_VERSION && Number.isFinite(entry.heartbeat)
        && now - entry.heartbeat < STALE_MS && entry.heartbeat - now < STALE_MS && isAlive(entry.pid);
}

/**
 * A file's text, or null when it cannot be read.
 * @param {string} file
 * @returns {string|null}
 */
function readOrNull(file) {
    try { return fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
}

/** @param {string|null} text @returns {any} */
function parseOrNull(text) {
    if (text === null) return null;
    try { return JSON.parse(text); } catch (_) { return null; }
}

/**
 * The live holder of a solution's lock, or null.
 * @param {string} dir
 * @param {string} slnPath
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {XaeLockEntry|null}
 */
function lockHolder(dir, slnPath, opts = {}) {
    const entry = parseOrNull(readOrNull(lockFile(dir, slnPath)));
    return isLive(entry, opts) ? entry : null;
}

/**
 * How a holder is named in a refusal.
 * @param {XaeLockEntry} h
 * @returns {string}
 */
function describeHolder(h) {
    const since = new Date(h.started).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
    return h.owner === 'mcp'
        ? `an AI agent through the TC Toolkit MCP server (process ${h.pid}, since ${since})`
        : `VS Code${h.what ? ` (the window on ${h.what})` : ''} (process ${h.pid}, since ${since})`;
}

/** Sleeps synchronously (the guard is held for a few file operations only). @param {number} ms */
function sleepSync(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** @param {string} file @returns {string} A unique temporary name beside `file`. */
const tempName = (file) => `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;

/** The file inside a guard folder naming its holder: `<pid> <token> <taken ms>`. */
const GUARD_OWNER = 'owner';

/**
 * Moves a guard folder away under a unique name and returns that name, or null when there was none.
 * Moving it first (never removing it in place) means two processes can never both remove one guard
 * and then both create theirs.
 * @param {string} guard
 * @returns {string|null}
 */
function moveGuardAway(guard) {
    const trash = `${guard}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.old`;
    try { fs.renameSync(guard, trash); return trash; } catch (_) { return null; }
}

/**
 * Removes a guard folder if it is still the one whose owner line was read (`expected`; null: a guard
 * with no owner line, left half-made), else puts it back: a guard taken by someone else in the
 * meantime is never removed.
 * @param {string} guard
 * @param {string|null} expected
 * @returns {void}
 */
function breakGuard(guard, expected) {
    const trash = moveGuardAway(guard);
    if (!trash) return;
    if (readOrNull(path.join(trash, GUARD_OWNER)) === expected) {
        try { fs.rmSync(trash, { recursive: true, force: true }); } catch (_) { /* best effort */ }
        return;
    }
    // Not the stale guard after all: back where it was (fails only if a new one already took its place).
    try { fs.renameSync(trash, guard); } catch (_) { try { fs.rmSync(trash, { recursive: true, force: true }); } catch (_e) { /* best effort */ } }
}

/**
 * Runs `fn` under the lock file's guard: a folder `<lock>.guard` holding an `owner` line, created
 * whole (made under a unique name, then renamed into place — a rename onto an existing, non-empty
 * guard fails). A guard whose owner process is gone, or that is older than {@link GUARD_STALE_MS}, is
 * broken by {@link breakGuard}. Waits at most `waitMs` (sleeping synchronously between tries).
 * @template T
 * @param {string} file
 * @param {() => T} fn
 * @param {number} waitMs
 * @returns {{ran: true, value: T} | {ran: false}}
 */
function withGuard(file, fn, waitMs) {
    const guard = `${file}.guard`;
    const me = `${process.pid} ${crypto.randomBytes(6).toString('hex')}`;
    const end = Date.now() + waitMs;
    /** @type {string} */
    let line;
    for (;;) {
        const fresh = `${guard}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.new`;
        line = `${me} ${Date.now()}`;
        fs.mkdirSync(fresh);
        fs.writeFileSync(path.join(fresh, GUARD_OWNER), line);
        try {
            fs.renameSync(fresh, guard);
            break;
        } catch (e) {
            try { fs.rmSync(fresh, { recursive: true, force: true }); } catch (_) { /* best effort */ }
            const code = /** @type {NodeJS.ErrnoException} */ (e).code;
            if (code !== 'EEXIST' && code !== 'ENOTEMPTY' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw e;
        }
        const owner = readOrNull(path.join(guard, GUARD_OWNER));
        if (owner === null) {
            // No owner line: an old-format or half-removed guard; broken once it is old.
            try { if (Date.now() - fs.statSync(guard).mtimeMs > GUARD_STALE_MS) breakGuard(guard, null); } catch (_) { /* gone meanwhile */ }
        } else {
            const [pid, , taken] = owner.split(' ');
            if (!isProcessAlive(Number(pid)) || Date.now() - Number(taken) > GUARD_STALE_MS) breakGuard(guard, owner);
        }
        if (Date.now() >= end) return { ran: false };
        sleepSync(Math.min(5 + Math.floor(Math.random() * 10), Math.max(1, end - Date.now())));
    }
    try {
        return { ran: true, value: fn() };
    } finally {
        // Ours only: moved away, checked, removed (or put back if it is not ours).
        breakGuard(guard, line);
    }
}

/**
 * Creates the lock file with `text`, all at once; false when it exists.
 * @param {string} file
 * @param {string} text
 * @returns {boolean}
 */
function createExclusive(file, text) {
    const tmp = tempName(file);
    fs.writeFileSync(tmp, text, { flag: 'wx' });
    try {
        fs.linkSync(tmp, file);
        return true;
    } catch (e) {
        const code = /** @type {NodeJS.ErrnoException} */ (e).code;
        if (code === 'EEXIST') return false;
        if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'ENOSYS') throw e;
        // No hard links here: an exclusive create (briefly visible while being written).
        try { fs.writeFileSync(file, text, { flag: 'wx' }); return true; } catch (e2) {
            if (/** @type {NodeJS.ErrnoException} */ (e2).code === 'EEXIST') return false;
            throw e2;
        }
    } finally {
        try { fs.rmSync(tmp, { force: true }); } catch (_) { /* best effort */ }
    }
}

/**
 * Takes a solution's lock.
 * @param {string} dir {@link lockDir}.
 * @param {{slnPath: string, owner: 'vscode'|'mcp', what?: string, pid?: number}} who
 * @param {{now?: () => number, isAlive?: (pid: number) => boolean, heartbeatMs?: number, guardWaitMs?: number,
 *   beforeRemoveStale?: (file: string) => void}} [opts] `guardWaitMs`: the most this acquire (and each
 *   heartbeat or release try) blocks waiting for the guard — the extension host passes a few tens of ms,
 *   since the wait blocks its thread; `beforeRemoveStale`: a test seam, called after a stale lock was
 *   read and before it is removed.
 * @returns {{ok: true, release: () => void} | {ok: false, holder: XaeLockEntry}}
 */
function acquireXaeLock(dir, who, opts = {}) {
    const waitMs = opts.guardWaitMs === undefined ? GUARD_WAIT_MS : opts.guardWaitMs;
    const deadline = Date.now() + waitMs;
    const now = opts.now || Date.now;
    const pid = who.pid || process.pid;
    fs.mkdirSync(dir, { recursive: true });
    const file = lockFile(dir, who.slnPath);
    const started = now();
    const token = crypto.randomBytes(8).toString('hex');
    /** @param {number} beat @returns {XaeLockEntry} */
    const entryAt = (beat) => ({ version: LOCK_VERSION, pid, owner: who.owner, slnPath: who.slnPath, what: who.what || '', started, token, heartbeat: beat });
    /** @param {any} e */
    const isOurs = (e) => !!e && e.token === token && e.pid === pid;
    for (let attempt = 0; attempt < 5; attempt++) {
        if (createExclusive(file, JSON.stringify(entryAt(started)))) {
            let released = false;
            const timer = setInterval(() => {
                if (released) return;
                // Busy guard: this beat is skipped; the next one comes long before the lock could go stale.
                withGuard(file, () => {
                    // Still ours, checked and replaced under the guard: a takeover cannot slip in between.
                    if (released || !isOurs(parseOrNull(readOrNull(file)))) return;
                    const tmp = tempName(file);
                    try { fs.writeFileSync(tmp, JSON.stringify(entryAt(now()))); fs.renameSync(tmp, file); } catch (_) {
                        try { fs.rmSync(tmp, { force: true }); } catch (_e) { /* best effort */ }
                    }
                }, waitMs);
            }, opts.heartbeatMs || HEARTBEAT_MS);
            if (typeof timer.unref === 'function') timer.unref();
            return {
                ok: true,
                release: () => {
                    if (released) return;
                    released = true;
                    clearInterval(timer);
                    const tryRelease = (/** @type {number} */ left) => {
                        const r = withGuard(file, () => {
                            if (isOurs(parseOrNull(readOrNull(file)))) fs.rmSync(file, { force: true });
                        }, waitMs);
                        // A busy guard: again shortly, off this call (never a long block); after that it goes stale.
                        if (!r.ran && left > 0) {
                            const t = setTimeout(() => tryRelease(left - 1), RELEASE_RETRY_MS);
                            if (typeof t.unref === 'function') t.unref();
                        }
                    };
                    tryRelease(RELEASE_RETRIES);
                }
            };
        }
        const seen = readOrNull(file);
        const entry = parseOrNull(seen);
        if (isLive(entry, { now: now(), isAlive: opts.isAlive })) return { ok: false, holder: entry };
        // Judged stale (or unreadable): removed only if it is still that very text, under the guard.
        if (opts.beforeRemoveStale) opts.beforeRemoveStale(file);
        withGuard(file, () => {
            const cur = readOrNull(file);
            if (cur !== null && cur === seen) fs.rmSync(file, { force: true });
        }, Math.max(0, deadline - Date.now()));
    }
    // Someone kept winning the races: whoever holds it now.
    const holder = lockHolder(dir, who.slnPath, { isAlive: opts.isAlive });
    return { ok: false, holder: holder || entryAt(started) };
}

module.exports = { LOCK_VERSION, lockDir, lockFile, lockHolder, acquireXaeLock, describeHolder, isLive };
