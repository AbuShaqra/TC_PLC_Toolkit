/**
 * @file structureEdit.js
 * @description A staged, all-or-nothing set of file and folder changes for the structure edits in
 * src/core/objects.js (create/delete/move an object or folder together with its `.plcproj` entry, or
 * edit one object's XML). It follows src/renameTransaction.js: everything is STAGED first (text
 * rewrites read their original then), then applied in staging order; on the first failure every step
 * already applied is undone in reverse order.
 *
 * Steps and their undo:
 *   - text rewrite: the file must still hold the staged original before the write (`changed-on-disk`
 *     otherwise); undone by writing the original back, but only while the file still holds OUR text
 *     (a file changed after our write is reported, never clobbered);
 *   - new file / new directory: undone by `io.discard` (permanent; it is our own creation);
 *   - move: undone by moving it back;
 *   - remove: not undoable (the extension's remove goes to the OS trash, the Node one is permanent), so
 *     callers stage removes LAST: a failing remove rolls back everything before it.
 *
 * Deliberately free of `vscode`: the caller injects a `CoreIo` (src/core/fsio.js `createNodeIo`, or
 * the extension's over `vscode.workspace`), so the state machine runs under plain Node.
 */

'use strict';

const { CoreError } = require('./errors');

/**
 * The file operations a structure edit needs. Paths are absolute filesystem paths. Text is BOM-less.
 * @typedef {Object} CoreIo
 * @property {(file: string) => Promise<string>} readText The file's text without a BOM.
 * @property {(file: string, text: string) => Promise<void>} writeText Replace an existing file's text, keeping its BOM.
 * @property {(file: string, text: string) => Promise<void>} createFile Write a new file exactly as given.
 * @property {(file: string) => Promise<boolean>} exists Whether something exists at the path.
 * @property {(dir: string) => Promise<Array<{name: string, isDirectory: boolean}>>} readDir A directory's entries.
 * @property {(dir: string) => Promise<void>} mkdir Create a directory (and missing parents).
 * @property {(from: string, to: string) => Promise<void>} rename Move a file or directory; must refuse an occupied target.
 * @property {(target: string, opts: {recursive: boolean}) => Promise<void>} remove The ACTUAL delete of a
 *   user's file or folder: the extension sends it to the OS trash, the Node io deletes permanently.
 * @property {(target: string, opts: {recursive: boolean}) => Promise<void>} discard Permanent delete of
 *   something this transaction created (rollback only).
 */

/**
 * @typedef {{ kind: 'text', file: string, originalText: string, newText: string }
 *   | { kind: 'createFile', file: string, text: string }
 *   | { kind: 'mkdir', file: string }
 *   | { kind: 'move', file: string, to: string }
 *   | { kind: 'remove', file: string, recursive: boolean }} Step
 */

/** @typedef {{ file: string, reason: string }} RollbackFailure */

/**
 * @typedef {{ ok: true, steps: Step[] }
 *   | { ok: false, failedFile: string, reason: string, error: Error, rolledBack: string[], rollbackFailures: RollbackFailure[] }} ApplyResult
 */

/** Case-insensitive key for a path on Windows, exact elsewhere. */
const keyOf = (file) => (process.platform === 'win32' ? file.toLowerCase() : file);

/**
 * Creates an empty structure edit over `io`.
 * @param {CoreIo} io
 */
function createStructureEdit(io) {
    /** @type {Step[]} */
    const steps = [];
    /** Text steps by file key, so re-staging a file composes onto one step. */
    const textSteps = new Map();
    let state = 'staging';

    const assertStaging = () => {
        if (state !== 'staging') throw new Error(`cannot stage: the structure edit is already ${state}`);
    };

    return {
        get state() { return state; },
        get steps() { return steps.slice(); },

        /**
         * Stages a rewrite of an existing file. Re-staging composes (the modifier sees the previous
         * output); a modifier that changes nothing stages nothing.
         * @param {string} file
         * @param {(text: string) => string} modify
         */
        async stageText(file, modify) {
            assertStaging();
            const existing = textSteps.get(keyOf(file));
            const input = existing ? existing.newText : await io.readText(file);
            const output = modify(input);
            if (existing) { existing.newText = output; return; }
            if (output === input) return;
            /** @type {Step} */
            const step = { kind: 'text', file, originalText: input, newText: output };
            textSteps.set(keyOf(file), step);
            steps.push(step);
        },

        /** @param {string} file @param {string} text Exact content of the new file. */
        stageCreateFile(file, text) { assertStaging(); steps.push({ kind: 'createFile', file, text }); },

        /** Stages a directory to create; nothing happens (and nothing is undone) if it exists. */
        async stageMkdir(file) {
            assertStaging();
            if (!(await io.exists(file))) steps.push({ kind: 'mkdir', file });
        },

        /** @param {string} from @param {string} to */
        stageMove(from, to) { assertStaging(); steps.push({ kind: 'move', file: from, to }); },

        /** Stages the actual delete. Not undoable: stage it after everything else. */
        stageRemove(file, recursive) { assertStaging(); steps.push({ kind: 'remove', file, recursive: !!recursive }); },

        /**
         * Applies every staged step in order; on the first failure undoes the applied ones, newest
         * first. Callable once.
         * @returns {Promise<ApplyResult>}
         */
        async apply() {
            assertStaging();
            /** @type {Step[]} */
            const done = [];
            for (const step of steps) {
                try {
                    await applyStep(io, step);
                } catch (err) {
                    const rollback = await undo(io, done);
                    state = 'failed';
                    return {
                        ok: false,
                        failedFile: step.file,
                        reason: err instanceof CoreError ? err.code : `${step.kind}-failed`,
                        error: err,
                        rolledBack: rollback.rolledBack,
                        rollbackFailures: rollback.failures
                    };
                }
                done.push(step);
            }
            state = 'applied';
            return { ok: true, steps: done };
        }
    };
}

/**
 * Performs one step.
 * @param {CoreIo} io
 * @param {Step} step
 */
async function applyStep(io, step) {
    switch (step.kind) {
        case 'text': {
            const current = await io.readText(step.file);
            if (current !== step.originalText) {
                throw new CoreError('changed-on-disk', `"${step.file}" changed on disk since it was read.`, step.file);
            }
            await io.writeText(step.file, step.newText);
            return;
        }
        case 'createFile':
            if (await io.exists(step.file)) throw new CoreError('exists', `"${step.file}" already exists.`, step.file);
            await io.createFile(step.file, step.text);
            return;
        case 'mkdir':
            await io.mkdir(step.file);
            return;
        case 'move':
            if (await io.exists(step.to)) throw new CoreError('exists', `"${step.to}" already exists.`, step.to);
            await io.rename(step.file, step.to);
            return;
        case 'remove':
            await io.remove(step.file, { recursive: step.recursive });
            return;
    }
}

/**
 * Undoes applied steps, newest first. A step that cannot be undone safely is reported, not forced.
 * @param {CoreIo} io
 * @param {Step[]} done
 * @returns {Promise<{rolledBack: string[], failures: RollbackFailure[]}>}
 */
async function undo(io, done) {
    /** @type {string[]} */
    const rolledBack = [];
    /** @type {RollbackFailure[]} */
    const failures = [];
    for (let i = done.length - 1; i >= 0; i--) {
        const step = done[i];
        try {
            if (step.kind === 'text') {
                const current = await io.readText(step.file);
                if (current !== step.newText) { failures.push({ file: step.file, reason: 'changed-after-write' }); continue; }
                await io.writeText(step.file, step.originalText);
            } else if (step.kind === 'createFile') {
                await io.discard(step.file, { recursive: false });
            } else if (step.kind === 'mkdir') {
                await io.discard(step.file, { recursive: true });
            } else if (step.kind === 'move') {
                await io.rename(step.to, step.file);
            } else {
                failures.push({ file: step.file, reason: 'remove-not-undoable' });
                continue;
            }
            rolledBack.push(step.file);
        } catch (err) {
            failures.push({ file: step.file, reason: `restore-failed: ${err.message}` });
        }
    }
    return { rolledBack, failures };
}

/**
 * Turns a failed apply into one thrown CoreError whose message names the file that failed, why, and
 * whether the project was restored, so an adapter can show it as is.
 * @param {ApplyResult} result
 * @returns {void}
 */
function throwIfFailed(result) {
    if (result.ok) return;
    const failed = /** @type {{ failedFile: string, reason: string, error: Error, rollbackFailures: RollbackFailure[] }} */ (
        /** @type {unknown} */ (result));
    const restored = failed.rollbackFailures.length === 0
        ? 'Nothing was changed.'
        : `These could not be restored: ${failed.rollbackFailures.map(f => `"${f.file}" (${f.reason})`).join(', ')}.`;
    const err = new CoreError(failed.reason, `Could not update "${failed.failedFile}": ${failed.error.message} ${restored}`, failed.failedFile);
    /** @type {any} */ (err).result = result;
    throw err;
}

module.exports = { createStructureEdit, throwIfFailed };
