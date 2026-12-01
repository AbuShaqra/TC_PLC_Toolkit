/**
 * @file xaeLock.js
 * @description The XAE build lock the extension and the MCP server both respect (roadmap R16, phase
 * 5): one XAE run per solution at a time, whoever starts it. Each side also keeps its own in-process
 * "one run at a time"; this is what makes a VS Code build and an agent's `xae_build` of the same
 * solution exclude each other.
 *
 * One file per solution, `<mcpDir>/xae-locks/<hash>.json` (`core/mcpConfig.mcpDir`), the hash of the
 * solution's comparison key (`core/unsavedEdits.pathKey`: resolved, links followed, case-folded on
 * Windows). It is created exclusively (`wx`), so two starters cannot both win. It holds the holder's
 * process id, who it is (`vscode` or `mcp`), the solution and a heartbeat.
 *
 * Stale is defined as for the unsaved-edit state: a lock counts only while its process is alive AND
 * its heartbeat is under {@link STALE_MS} old. The holder refreshes it every {@link HEARTBEAT_MS}
 * (an unref'd timer, so it never keeps a process alive). A stale lock is removed and the acquire
 * tried once more. A holder that crashed leaves a file whose process is gone: ignored.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./fsio');
const { mcpDir } = require('./mcpConfig');
const { isProcessAlive, pathKey, HEARTBEAT_MS, STALE_MS } = require('./unsavedEdits');

/** The lock format; a reader treats another version as stale. */
const LOCK_VERSION = 1;

/**
 * @typedef {Object} XaeLockEntry
 * @property {number} version
 * @property {number} pid
 * @property {'vscode'|'mcp'} owner
 * @property {string} slnPath
 * @property {string} what Who holds it, for messages (a window's folders, or "an AI agent").
 * @property {number} started ms since the epoch.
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
 * The live holder of a solution's lock, or null.
 * @param {string} dir
 * @param {string} slnPath
 * @param {{now?: number, isAlive?: (pid: number) => boolean}} [opts]
 * @returns {XaeLockEntry|null}
 */
function lockHolder(dir, slnPath, opts = {}) {
    let entry;
    try { entry = JSON.parse(fs.readFileSync(lockFile(dir, slnPath), 'utf8')); } catch (_) { return null; }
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
    /** @param {number} beat @returns {XaeLockEntry} */
    const entryAt = (beat) => ({ version: LOCK_VERSION, pid, owner: who.owner, slnPath: who.slnPath, what: who.what || '', started, heartbeat: beat });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            fs.writeFileSync(file, JSON.stringify(entryAt(started)), { flag: 'wx' });
        } catch (e) {
            if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
            let entry = null;
            try { entry = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* half-written or gone: stale */ }
            if (isLive(entry, { now: now(), isAlive: opts.isAlive })) return { ok: false, holder: /** @type {XaeLockEntry} */ (entry) };
            try { fs.rmSync(file, { force: true }); } catch (_) { /* someone else removed it */ }
            continue;
        }
        let released = false;
        /** Whether the file is still ours (a stale-lock takeover by someone else must not be undone). */
        const ours = () => {
            try {
                const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
                return !!cur && cur.pid === pid && cur.started === started;
            } catch (_) { return false; }
        };
        const timer = setInterval(() => {
            if (released || !ours()) return;
            try { writeFileAtomic(file, JSON.stringify(entryAt(now()))); } catch (_) { /* the next beat tries again */ }
        }, opts.heartbeatMs || HEARTBEAT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        return {
            ok: true,
            release: () => {
                if (released) return;
                released = true;
                clearInterval(timer);
                if (ours()) { try { fs.rmSync(file, { force: true }); } catch (_) { /* gone already */ } }
            }
        };
    }
    // Lost the race for a stale lock twice: whoever won holds it now.
    const holder = lockHolder(dir, who.slnPath, { isAlive: opts.isAlive });
    return holder ? { ok: false, holder } : { ok: false, holder: entryAt(started) };
}

module.exports = { LOCK_VERSION, lockDir, lockFile, lockHolder, acquireXaeLock, describeHolder, isLive };
