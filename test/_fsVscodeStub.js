/**
 * @file _fsVscodeStub.js
 * @description A `vscode` stub backed by the REAL filesystem, for the harnesses that drive the PLC
 * Objects commands (test/test_object_commands.js). It models the parts of VS Code those commands
 * touch: `workspace.fs` (readDirectory, createDirectory, delete, stat, writeFile), text documents
 * (`openTextDocument` → `getText()` without the UTF-8 BOM, `applyEdit` → dirty, `save()` → written
 * back WITH the BOM the file had, line endings as in the text), `WorkspaceEdit.renameFile`, quick
 * inputs answered from queues, and a recording of every message shown.
 *
 * What it cannot prove (check by hand in a real VS Code, .claude/memory/stubbed-vscode-is-not-vscode.md):
 * that VS Code's own document cache, encoding guess and save behave like this model; that an open
 * editor follows a renamed file; that `useTrash` really reaches the OS trash; how the tree redraws.
 * The stub records `useTrash` and deletes permanently.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const BOM = '\uFEFF';

/**
 * Builds a fresh stub. Each harness installs it with Module._load before requiring the code under test.
 * @param {{ workspaceRoot: string }} opts
 */
function createFsVscodeStub({ workspaceRoot }) {
    const calls = { errors: [], warnings: [], infos: [], deletes: [], applyEdits: 0, saves: [] };
    const answers = { input: [], warning: [], quickPick: [] };
    /** Injected failures: paths whose save throws (an unwritable file; the container runs as root). */
    const faults = { failSave: new Set() };
    const handlers = new Map();
    /** Open documents by absolute path: one shared object per file, as in VS Code. */
    const docs = new Map();

    const uri = (p) => ({
        fsPath: p, scheme: 'file', path: p.split(path.sep).join('/'),
        toString: () => 'file://' + p.split(path.sep).join('/')
    });
    class Position { constructor(line, character) { this.line = line; this.character = character; } }
    class Range { constructor(start, end) { this.start = start; this.end = end; } }
    class WorkspaceEdit {
        constructor() { this.ops = []; }
        replace(u, range, text) { this.ops.push({ kind: 'replace', uri: u, range, text }); }
        renameFile(oldUri, newUri) { this.ops.push({ kind: 'rename', oldUri, newUri }); }
    }
    class DataTransferItem {
        constructor(value) { this.value = value; }
        async asString() { return this.value; }
    }

    /** Reads a file as VS Code's document layer would: decoded UTF-8, BOM dropped. */
    function readDisk(p) {
        const text = fs.readFileSync(p, 'utf8');
        return text.startsWith(BOM) ? { text: text.slice(1), bom: true } : { text, bom: false };
    }

    /**
     * The one document object for a file. A clean document follows the disk (VS Code reloads it on an
     * external change); a dirty one keeps its edited text until saved.
     */
    function makeDocument(p) {
        const known = docs.get(p);
        if (known) {
            if (!known._state.dirty) Object.assign(known._state, readDisk(p));
            return known;
        }
        const state = Object.assign({ path: p, dirty: false }, readDisk(p));
        const lines = () => state.text.split('\n');
        const doc = {
            _state: state,
            uri: uri(p),
            getText: () => state.text,
            get lineCount() { return lines().length; },
            lineAt: (n) => {
                const all = lines();
                return { range: { end: new Position(n, all[n].length) } };
            },
            /** @param {string} text */
            _set: (text) => { state.text = text; state.dirty = true; },
            save: async () => {
                if (faults.failSave.has(p)) throw new Error(`EACCES: permission denied, open '${p}'`);
                fs.writeFileSync(p, (state.bom ? BOM : '') + state.text, 'utf8');
                state.dirty = false;
                calls.saves.push(p);
                return true;
            }
        };
        docs.set(p, doc);
        return doc;
    }

    const vscode = {
        Uri: {
            file: uri,
            joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)),
            parse: (s) => uri(decodeURIComponent(String(s).replace(/^file:\/\//, '')).split('/').join(path.sep))
        },
        FileType: { File: 1, Directory: 2 },
        Position, Range, WorkspaceEdit, DataTransferItem,
        workspace: {
            fs: {
                readDirectory: async (u) => fs.readdirSync(u.fsPath, { withFileTypes: true })
                    .map(d => [d.name, d.isDirectory() ? 2 : 1]),
                createDirectory: async (u) => { fs.mkdirSync(u.fsPath, { recursive: true }); },
                delete: async (u, opts) => {
                    calls.deletes.push({ path: u.fsPath, opts: Object.assign({}, opts) });
                    fs.rmSync(u.fsPath, { recursive: !!(opts && opts.recursive) });
                    docs.clear();
                },
                stat: async (u) => { const s = fs.statSync(u.fsPath); return { type: s.isDirectory() ? 2 : 1, size: s.size }; },
                writeFile: async (u, bytes) => { fs.writeFileSync(u.fsPath, bytes); }
            },
            openTextDocument: async (u) => makeDocument(u.fsPath),
            applyEdit: async (edit) => {
                calls.applyEdits++;
                for (const op of edit.ops) {
                    if (op.kind === 'replace') {
                        makeDocument(op.uri.fsPath)._set(op.text);
                    } else if (op.kind === 'rename') {
                        if (fs.existsSync(op.newUri.fsPath)) return false;
                        fs.renameSync(op.oldUri.fsPath, op.newUri.fsPath);
                        docs.clear(); // documents follow the rename; the stub just reopens them
                    }
                }
                return true;
            },
            getWorkspaceFolder: () => ({ uri: uri(workspaceRoot) })
        },
        window: {
            showInputBox: async (opts) => {
                const answer = answers.input.shift();
                if (answer !== undefined && opts && opts.validateInput) {
                    const problem = opts.validateInput(answer);
                    if (problem) throw new Error(`stub: input "${answer}" rejected: ${problem}`);
                }
                return answer;
            },
            showWarningMessage: async (m, ...rest) => { calls.warnings.push(m); return answers.warning.shift(); },
            showErrorMessage: async (m) => { calls.errors.push(m); return undefined; },
            showInformationMessage: async (m) => { calls.infos.push(m); return undefined; },
            createQuickPick: () => {
                const qp = {
                    items: [], activeItems: [], selectedItems: [], title: '', ignoreFocusOut: false,
                    _accept: null, _hide: null,
                    onDidAccept(fn) { qp._accept = fn; return { dispose() {} }; },
                    onDidHide(fn) { qp._hide = fn; return { dispose() {} }; },
                    show() {
                        const want = answers.quickPick.shift();
                        const item = typeof want === 'function' ? qp.items.find(want) : undefined;
                        setImmediate(() => {
                            if (item) { qp.selectedItems = [item]; qp._accept(); } else qp.hide();
                        });
                    },
                    hide() { if (qp._hide) { const h = qp._hide; qp._hide = null; h(); } },
                    dispose() {}
                };
                return qp;
            }
        },
        commands: {
            registerCommand: (id, fn) => { handlers.set(id, fn); return { dispose() {} }; },
            executeCommand: async (id, ...args) => handlers.has(id) ? handlers.get(id)(...args) : undefined
        }
    };
    /** Forgets every open document (a harness calls it when it rewrites the fixture). */
    const reset = () => docs.clear();
    return { vscode, calls, answers, handlers, uri, reset, faults };
}

module.exports = { createFsVscodeStub, BOM };
