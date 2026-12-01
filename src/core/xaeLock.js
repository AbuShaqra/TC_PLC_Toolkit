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
 *   - **take over, heartbeat, release**: every change to an EXISTING lock file runs under a guard (an
 *     exclusive `mkdir` of `<lock>.guard`), and re-reads the file inside it: a stale lock is removed
 *     only if it is still the entry that was judged stale, a heartbeat or a release touches it only
 *     while it is still the caller's. A guard left by a crashed process expires after
 *     {@link GUARD_STALE_MS}. The heartbeat replaces the file with a rename (never empty).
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
/** How long a caller waits for the guard before giving up on the step. */
const GUARD_WAIT_MS = 3000;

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

/**
 * Runs `fn` under the lock file's guard. Null when the guard could not be had in time.
 * @template T
 * @param {string} file
 * @param {() => T} fn
 * @returns {{ran: true, value: T} | {ran: false}}
 */
function withGuard(file, fn) {
    const guard = `${file}.guard`;
    const end = Date.now() + GUARD_WAIT_MS;
    for (;;) {
        try {
            fs.mkdirSync(guard);
            break;
        } catch (e) {
            if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
            try {
                if (Date.now() - fs.statSync(guard).mtimeMs > GUARD_STALE_MS) { fs.rmdirSync(guard); continue; }
            } catch (_) { continue; }
            if (Date.now() > end) return { ran: false };
            sleepSync(5 + Math.floor(Math.random() * 10));
        }
    }
    try {
        return { ran: true, value: fn() };
    } finally {
        try { fs.rmdirSync(guard); } catch (_) { /* best effort */ }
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
 * @param {{now?: () => number, isAlive?: (pid: number) => boolean, heartbeatMs?: number}} [opts]
 * @returns {{ok: true, release: () => void} | {ok: false, holder: XaeLockEntry}}
 */
function acquireXaeLock(dir, who, opts = {}) {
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
                withGuard(file, () => {
                    // Still ours, checked and replaced under the guard: a takeover cannot slip in between.
                    if (released || !isOurs(parseOrNull(readOrNull(file)))) return;
                    const tmp = tempName(file);
                    try { fs.writeFileSync(tmp, JSON.stringify(entryAt(now()))); fs.renameSync(tmp, file); } catch (_) {
                        try { fs.rmSync(tmp, { force: true }); } catch (_e) { /* best effort */ }
                    }
                });
            }, opts.heartbeatMs || HEARTBEAT_MS);
            if (typeof timer.unref === 'function') timer.unref();
            return {
                ok: true,
                release: () => {
                    if (released) return;
                    released = true;
                    clearInterval(timer);
                    withGuard(file, () => {
                        if (isOurs(parseOrNull(readOrNull(file)))) fs.rmSync(file, { force: true });
                    });
                }
            };
        }
        const seen = readOrNull(file);
        const entry = parseOrNull(seen);
        if (isLive(entry, { now: now(), isAlive: opts.isAlive })) return { ok: false, holder: entry };
        // Judged stale (or unreadable): removed only if it is still that very text, under the guard.
        withGuard(file, () => {
            const cur = readOrNull(file);
            if (cur !== null && cur === seen) fs.rmSync(file, { force: true });
        });
    }
    // Someone kept winning the races: whoever holds it now.
    const holder = lockHolder(dir, who.slnPath, { isAlive: opts.isAlive });
    return { ok: false, holder: holder || entryAt(started) };
}

module.exports = { LOCK_VERSION, lockDir, lockFile, lockHolder, acquireXaeLock, describeHolder, isLive };
