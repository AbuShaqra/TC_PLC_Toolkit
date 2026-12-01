/**
 * @file fsio.js
 * @description The single VS Code-free read/write path for project files (roadmap R16, phase 1):
 * read → modify → compare against what was read → atomic write. Text is handed to callers WITHOUT the
 * UTF-8 BOM, exactly as VS Code's document layer hands it to the extension (so the same xmlParser
 * modifiers run on both sides), and the BOM a file had is written back. Line endings are never touched:
 * they are part of the text.
 *
 * `createNodeIo()` is the `CoreIo` (see src/core/structureEdit.js) for callers outside VS Code: it
 * deletes permanently. The extension supplies its own `CoreIo` over `vscode.workspace`, which keeps
 * documents in step and deletes to the OS trash (src/plcProjHelper.js `createVscodeIo`).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CoreError } = require('./errors');

const BOM = '\uFEFF';

/**
 * Reads a text file as the document layer sees it.
 * @param {string} file Absolute path.
 * @returns {{text: string, bom: boolean}} The decoded text without a leading BOM, and whether it had one.
 */
function readTextFile(file) {
    const raw = fs.readFileSync(file, 'utf8');
    return raw.startsWith(BOM) ? { text: raw.slice(1), bom: true } : { text: raw, bom: false };
}

/**
 * Writes `data` to `file` atomically: a temporary file in the same directory, then a rename over the
 * target, so a reader never sees a half-written file and a failed write leaves the old one intact.
 * @param {string} file Absolute path.
 * @param {string|Buffer} data The full new content (a string is written as UTF-8 as given).
 * @returns {void}
 */
function writeFileAtomic(file, data) {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
        fs.writeFileSync(tmp, data);
        fs.renameSync(tmp, file);
    } catch (err) {
        try { fs.rmSync(tmp, { force: true }); } catch (_) { /* best effort */ }
        throw err;
    }
}

/**
 * Writes BOM-less `text` to an existing file, re-adding the BOM the file has now.
 * @param {string} file Absolute path.
 * @param {string} text Text without a BOM.
 * @returns {void}
 */
function writeTextKeepingBom(file, text) {
    let bom = false;
    try { bom = readTextFile(file).bom; } catch (_) { /* a new file gets none */ }
    writeFileAtomic(file, (bom ? BOM : '') + text);
}

/**
 * Read → modify → compare → atomic write for one file. The file is re-read just before the write and
 * must still be what `modify` saw; otherwise nothing is written and a `changed-on-disk` CoreError is
 * thrown (someone else's change is never overwritten). An unchanged result writes nothing.
 * @param {string} file Absolute path.
 * @param {(text: string) => string} modify Maps the current (BOM-less) text to the new text.
 * @returns {{changed: boolean}}
 */
function editTextFile(file, modify) {
    const before = readTextFile(file);
    const next = modify(before.text);
    if (next === before.text) return { changed: false };
    const now = readTextFile(file);
    if (now.text !== before.text || now.bom !== before.bom) {
        throw new CoreError('changed-on-disk', `"${path.basename(file)}" changed on disk while it was being edited.`, file);
    }
    writeFileAtomic(file, (before.bom ? BOM : '') + next);
    return { changed: true };
}

/**
 * The `CoreIo` over Node's `fs`. Deletes are permanent (recovery is through version control).
 * @returns {import('./structureEdit').CoreIo}
 */
function createNodeIo() {
    return {
        readText: async (file) => readTextFile(file).text,
        writeText: async (file, text) => writeTextKeepingBom(file, text),
        createFile: async (file, text) => {
            // 'wx': refuse to replace something that appeared since the caller checked.
            fs.writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' });
        },
        exists: async (file) => fs.existsSync(file),
        readDir: async (dir) => fs.readdirSync(dir, { withFileTypes: true })
            .map(d => ({ name: d.name, isDirectory: d.isDirectory() })),
        mkdir: async (dir) => { fs.mkdirSync(dir, { recursive: true }); },
        rename: async (from, to) => {
            if (fs.existsSync(to)) throw new CoreError('exists', `"${to}" already exists.`, to);
            fs.renameSync(from, to);
        },
        remove: async (target, opts) => { fs.rmSync(target, { recursive: !!(opts && opts.recursive) }); },
        discard: async (target, opts) => { fs.rmSync(target, { recursive: !!(opts && opts.recursive), force: true }); }
    };
}

module.exports = { BOM, readTextFile, writeFileAtomic, writeTextKeepingBom, editTextFile, createNodeIo };
