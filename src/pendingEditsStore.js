/**
 * @file pendingEditsStore.js
 * @description Persistence for Manual Sync's unsaved edits — the URI-keyed pending-edit records
 * the webview posts with `updatePendingEdits`, kept somewhere that survives a window reload.
 *
 * In Manual Sync mode the webview never posts `edit`, so the `TextDocument` is never touched and
 * stays CLEAN: VS Code's hot-exit backup never engages, and `retainContextWhenHidden` only covers
 * hide/show. While the host held these records in an in-memory `Map`, a Ctrl+R restarted the
 * extension host and every unsaved Manual-Sync edit was silently lost. They live in
 * `context.workspaceState` instead — per workspace, NOT global: the records are keyed by document
 * URI and mean nothing outside the workspace that holds those files.
 *
 * **Staleness is the risk persistence introduces.** An in-memory map could not outlive the file it
 * described; a persisted one can, and restoring an edit onto a document that changed on disk in
 * the meantime would splice text into the wrong CDATA block. So every entry carries a fingerprint
 * of the document text it was captured against, and a read whose fingerprint does not match
 * discards the entry instead of returning it.
 *
 * The fingerprint is `text.length + ':' + sha1(text)`: `crypto`'s SHA-1 is sub-millisecond on
 * files this size (TwinCAT objects are tens of KB), which matters because `updatePendingEdits`
 * fires on every content change. It is a change detector, not a security boundary — the length
 * prefix is there so that a length change alone decides without trusting the digest. A leading
 * U+FEFF is not part of it: TwinCAT writes its objects as UTF-8 with a BOM, VS Code's document text
 * has none, and a file read from disk with `'utf8'` keeps it, so both must fingerprint the same.
 *
 * **A changed document never loses the edits (roadmap R16, phase 3).** Every entry also keeps the
 * text it was captured against (`base`). When the document changed since:
 *   - and every block the edits touch is the same in both texts (an agent or a tree command changed
 *     another component), the entry is REBASED onto the new text: nothing of either side is lost;
 *   - otherwise it is a CONFLICT: the entry is kept as it was, `get` and `peek` do not hand it out as
 *     current, and `conflict` returns it so the editor can show it ("the file changed on disk since
 *     these edits were made") and offer to apply, compare or discard. A `set` while in conflict keeps
 *     the conflict (the new edits, still against the old base) until `rebase` (apply) or `delete`
 *     (discard) resolves it. An entry from before `base` existed is a conflict on any change.
 *   - an edit whose component is gone from the file (deleted, or renamed — a change of case included,
 *     since the editor matches members by exact name) is ORPHANED: it has no block to go into and no
 *     pane to show it. An entry holding one is a conflict whatever else changed, and orphans are never
 *     dropped by keeping or saving the others (`afterSave` keeps them); only a discard removes them.
 *     The editor shows their text in Compare.
 * Before phase 3 a mismatch dropped the entry, so an agent's write made while VS Code was closed
 * silently lost the user's unsaved work on the next open.
 *
 * `peek` never writes, for the readers that only ask whether something is pending (the online write
 * guard, the compile pre-check).
 *
 * Deliberately vscode-free: the only thing it needs is a `Memento`-shaped object (a synchronous
 * `get(key, default)` and a promise-returning `update(key, value)`), which is what makes
 * `test/test_pending_edits_persistence.js` able to run it under plain Node.
 */

const crypto = require('crypto');
const { componentCdataSpan, parseTwinCatXml } = require('./xmlParser');

/** The single `workspaceState` key holding every URI's entry. */
const STORAGE_KEY = 'twincat.pendingEdits';

/**
 * @typedef {Object} PendingEditsEntry
 * @property {string} fingerprint Fingerprint of the document text the edits were captured against.
 * @property {string} [base] That text itself (BOM-less), so a later change can be checked block by
 *   block. Absent in entries written before phase 3 of R16.
 * @property {Object} edits The webview's `snapshot()` object: `componentId_blockType` ->
 *   `{context, blockType, content}`.
 */

/**
 * Fingerprints a document's text.
 * @param {string} text The document text.
 * @returns {string} `<length>:<sha1 hex>`.
 */
function fingerprintOf(text) {
    const str = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : '';
    return `${str.length}:${crypto.createHash('sha1').update(str, 'utf8').digest('hex')}`;
}

/**
 * The text of one block an edit record targets, or null when the block is not there. `blockType` is
 * the record's (`Declaration`, or `ST` for the implementation), as the fold reads it.
 * @param {string} text BOM-less document text.
 * @param {{context: Object, blockType: string}} record
 * @returns {string|null}
 */
function blockText(text, record) {
    if (!record || !record.context) return null;
    const span = componentCdataSpan(text, record.context, record.blockType === 'Declaration' ? 'Declaration' : 'Implementation');
    return span ? text.slice(span.start, span.end) : null;
}

/** The key a record gets when it comes without one (a save's record list). */
const recordKey = (r) => `${(r.context && r.context.subType) || 'root'}_${(r.context && r.context.subName) || ''}_${(r.context && r.context.accessorType) || ''}_${r.blockType}`;

/** Whether two records target the same block. */
const sameBlock = (a, b) => !!(a && b && a.context && b.context && a.blockType === b.blockType
    && (a.context.subType || null) === (b.context.subType || null) && (a.context.subName || null) === (b.context.subName || null)
    && (a.context.accessorType || null) === (b.context.accessorType || null));

/**
 * The records of `edits` that have no place in `text`: no component with exactly their member type,
 * name and accessor (the triple the editor matches on). A record whose component is there but whose
 * pane has no element behind it (a transition's declaration pane) is NOT an orphan: nothing can ever
 * be written there, as before phase 3, and counting it would make every save ask.
 * @param {string} text BOM-less document text.
 * @param {Object} edits Keyed records.
 * @returns {Object} The orphaned records, keyed as in `edits` (`{}` for none).
 */
function orphanedEdits(text, edits) {
    const parsed = parseTwinCatXml(String(text || '').replace(/^\uFEFF/, ''));
    const components = parsed ? parsed.components : [];
    const out = {};
    for (const [key, record] of Object.entries(edits || {})) {
        const ctx = record && record.context;
        const match = ctx && components.some(c => (c.xmlContext.subType || null) === (ctx.subType || null)
            && (c.xmlContext.subName || null) === (ctx.subName || null) && (c.xmlContext.accessorType || null) === (ctx.accessorType || null));
        if (!match) out[key] = record;
    }
    return out;
}

/**
 * How an entry stands against the document's current text.
 *   - `fresh`: captured against this very text;
 *   - `rebasable`: the text changed, but every block the edits touch reads the same in both (and
 *     still exists), so the edits apply to the new text exactly as they did to the old;
 *   - `conflict`: a block the edits touch changed, an edit is orphaned ({@link orphanedEdits}), or the
 *     entry has no `base` to compare.
 * @param {PendingEditsEntry} entry
 * @param {string} docText
 * @returns {'fresh'|'rebasable'|'conflict'}
 */
function classify(entry, docText) {
    const text = typeof docText === 'string' ? docText.replace(/^\uFEFF/, '') : '';
    if (Object.keys(orphanedEdits(text, entry.edits)).length > 0) return 'conflict';
    if (entry.fingerprint === fingerprintOf(text)) return 'fresh';
    if (typeof entry.base !== 'string') return 'conflict';
    for (const record of Object.values(entry.edits || {})) {
        if (blockText(text, record) !== blockText(entry.base, record)) return 'conflict';
    }
    return 'rebasable';
}

/**
 * Creates the persisted pending-edit store over a `Memento`.
 * @param {Object} memento Anything with `get(key, defaultValue)` and `update(key, value)` —
 *   in production `context.workspaceState`.
 * @param {{onChange?: () => void}} [options] `onChange` runs after every write to the memento (the
 *   unsaved-edit state for the MCP server follows it).
 * @returns {Object} The store: `get(uriStr, docText)`, `peek(uriStr, docText)`, `conflict(uriStr, docText)`,
 *   `set(uriStr, edits, docText)`, `rebase(uriStr, docText)`, `delete(uriStr)`, `uris()`.
 */
function createPendingEditsStore(memento, options = {}) {
    const onChange = typeof options.onChange === 'function' ? options.onChange : () => undefined;

    /**
     * Reads the whole stored map. Always returns an object, never the stored reference's contents
     * mutated in place — writers below build a fresh object so a Memento implementation that hands
     * back its own value cannot be edited behind its back.
     * @returns {Object} URI string -> PendingEditsEntry.
     */
    function readAll() {
        const all = memento.get(STORAGE_KEY, {});
        return (all && typeof all === 'object') ? all : {};
    }

    /**
     * Writes the map back, removing the key outright once nothing is pending (VS Code's documented
     * way to drop a Memento value).
     * @param {Object} next URI string -> PendingEditsEntry.
     * @returns {Promise<*>} The Memento update promise.
     */
    function writeAll(next) {
        return Promise.resolve(
            memento.update(STORAGE_KEY, Object.keys(next).length === 0 ? undefined : next))
            .then((v) => { try { onChange(); } catch (_) { /* a listener never fails a write */ } return v; });
    }

    /**
     * Replaces (or, with `entry` null, removes) one URI's entry.
     * @param {string} uriStr
     * @param {PendingEditsEntry|null} entry
     * @returns {Promise<*>}
     */
    function put(uriStr, entry) {
        const all = readAll();
        if (!entry && !Object.prototype.hasOwnProperty.call(all, uriStr)) return Promise.resolve();
        const next = {};
        for (const key of Object.keys(all)) {
            if (key !== uriStr) next[key] = all[key];
        }
        if (entry) next[uriStr] = entry;
        return writeAll(next);
    }

    /**
     * An entry captured against `docText`.
     * @param {Object} edits
     * @param {string} docText
     * @returns {PendingEditsEntry}
     */
    const entryFor = (edits, docText) => {
        const base = typeof docText === 'string' ? docText.replace(/^\uFEFF/, '') : '';
        return { fingerprint: fingerprintOf(base), base, edits };
    };

    /**
     * The entry for a URI with its standing, or null when nothing is stored.
     * @param {string} uriStr
     * @param {string} docText
     * @returns {{entry: PendingEditsEntry, state: 'fresh'|'rebasable'|'conflict'}|null}
     */
    function lookup(uriStr, docText) {
        const entry = readAll()[uriStr];
        if (!entry || !entry.edits || Object.keys(entry.edits).length === 0) return null;
        return { entry, state: classify(entry, docText) };
    }

    return {
        /**
         * The edits cached for a document, or `{}` if there are none or they are in conflict with it.
         * A rebasable entry is rebased onto `docText` (written fire-and-forget) and returned; a
         * conflicting one is KEPT and not returned (`conflict` hands it out).
         *
         * Synchronous on purpose: the `init` message the webview waits for is assembled inline.
         * @param {string} uriStr Document URI string.
         * @param {string} docText The document's CURRENT text, to check the entry against.
         * @returns {Object} The webview's cached-edits object, or `{}`.
         */
        get(uriStr, docText) {
            const found = lookup(uriStr, docText);
            if (!found || found.state === 'conflict') return {};
            if (found.state === 'rebasable') {
                Promise.resolve(put(uriStr, entryFor(found.entry.edits, docText))).catch(() => { /* best effort */ });
            }
            return found.entry.edits;
        },

        /**
         * The edits stored for a document, WITHOUT touching the store: `stale` is true when they are
         * in conflict with `docText`. A reader that only checks (online writes, the compile
         * pre-check) uses this; a conflicting entry is still somebody's unsaved work.
         * @param {string} uriStr Document URI string.
         * @param {string} docText The document's current text.
         * @returns {{edits: Object, stale: boolean}} `edits` is `{}` when nothing is stored or it is in conflict.
         */
        peek(uriStr, docText) {
            const found = lookup(uriStr, docText);
            if (!found) return { edits: {}, stale: false };
            if (found.state === 'conflict') return { edits: {}, stale: true };
            return { edits: found.entry.edits, stale: false };
        },

        /**
         * The edits of an entry in conflict with `docText` (the file changed underneath blocks they
         * touch), or null when there is no entry or it applies.
         * @param {string} uriStr Document URI string.
         * @param {string} docText The document's current text.
         * @returns {Object|null}
         */
        conflict(uriStr, docText) {
            const found = lookup(uriStr, docText);
            return found && found.state === 'conflict' ? found.entry.edits : null;
        },

        /**
         * Stores a document's pending edits. An empty edits object is a delete — nothing pending is
         * the absence of an entry, not an empty one. A new entry is captured against `docText` (the
         * text the webview showed when the edits were made); an existing one keeps its base, so typing
         * on never moves it — a conflict stays one until `rebase` or `delete`, and an edit made before
         * the host saw an outside change is still compared against the text it was made on.
         * @param {string} uriStr Document URI string.
         * @param {Object} edits The webview's `snapshot()` object.
         * @param {string} docText The document text the edits were captured against.
         * @returns {Promise<*>} The Memento update promise.
         */
        set(uriStr, edits, docText) {
            if (!edits || typeof edits !== 'object' || Object.keys(edits).length === 0) {
                return put(uriStr, null);
            }
            const entry = readAll()[uriStr];
            if (entry && entry.edits && Object.keys(entry.edits).length > 0) {
                const kept = { fingerprint: entry.fingerprint, edits };
                if (typeof entry.base === 'string') kept.base = entry.base;
                return put(uriStr, kept);
            }
            return put(uriStr, entryFor(edits, docText));
        },

        /**
         * The orphaned edits of a document's entry ({@link orphanedEdits}), `{}` for none.
         * @param {string} uriStr
         * @param {string} docText
         * @returns {Object}
         */
        orphans(uriStr, docText) {
            const entry = readAll()[uriStr];
            return entry && entry.edits ? orphanedEdits(docText, entry.edits) : {};
        },

        /**
         * After a save folded `records` into the document: the entry goes, except for orphaned
         * edits, which are kept (captured against the saved text) — a save never drops an edit it
         * could not write.
         * @param {string} uriStr
         * @param {string} docText The saved text.
         * @param {Array<Object>} [records] The records the save folded (the webview's list).
         * @returns {Promise<Object>} The orphans kept (`{}` for none).
         */
        async afterSave(uriStr, docText, records) {
            const entry = readAll()[uriStr];
            const keyed = Object.assign({}, entry && entry.edits ? entry.edits : {});
            for (const r of records || []) {
                const key = Object.keys(keyed).find(k => sameBlock(keyed[k], r)) || recordKey(r);
                keyed[key] = r;
            }
            const orphans = orphanedEdits(docText, keyed);
            await put(uriStr, Object.keys(orphans).length ? entryFor(orphans, docText) : null);
            return orphans;
        },

        /**
         * Resolves a conflict by keeping the edits: they are re-captured against `docText`, so they
         * are ordinary pending edits on the new text again (a save writes them over its blocks).
         * @param {string} uriStr Document URI string.
         * @param {string} docText The document's current text.
         * @returns {Promise<*>}
         */
        rebase(uriStr, docText) {
            const entry = readAll()[uriStr];
            if (!entry || !entry.edits) return Promise.resolve();
            return put(uriStr, entryFor(entry.edits, docText));
        },

        /**
         * Forgets a document's pending edits — called once they have been folded into the document
         * ('sync-pending' / 'save'), at which point the document itself carries them, or when the
         * user discards them.
         * @param {string} uriStr Document URI string.
         * @returns {Promise<*>} The Memento update promise.
         */
        delete(uriStr) {
            return put(uriStr, null);
        },

        /**
         * The URIs that have an entry, open in an editor or not, in conflict or not (online
         * monitoring's unsaved-edits guard and the MCP state ask about each).
         * @returns {string[]}
         */
        uris() {
            const all = readAll();
            return Object.keys(all).filter(k => all[k] && all[k].edits && Object.keys(all[k].edits).length > 0);
        }
    };
}

module.exports = { createPendingEditsStore, fingerprintOf, classify, orphanedEdits, STORAGE_KEY };
