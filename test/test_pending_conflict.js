/**
 * @file test_pending_conflict.js
 * @description Pending Manual Sync edits survive a change on disk (roadmap R16, phase 3): the store's
 * block-level rules (src/pendingEditsStore.js) and the editor host's conflict flow
 * (src/customEditorProvider.js under a small `vscode` stub, with the real resolveCustomTextEditor).
 *
 * Pinned, store:
 *   - an entry keeps the text it was captured against; a change to OTHER blocks rebases it (nothing of
 *     either side lost); a change to a block it touches, or that block vanishing, is a conflict;
 *   - a conflict is kept (never dropped), `get`/`peek` do not hand it out, `conflict` does; typing on
 *     (`set`) keeps the conflict; `rebase` (apply) and `delete` (discard) resolve it; an entry from
 *     before `base` existed is a conflict on any change; `onChange` follows every write.
 * Pinned, host:
 *   - an outside change that leaves the edited blocks alone is an ordinary `update` (the edits stay);
 *   - one under the edited blocks posts `pendingState` (conflict, the edits kept) and warns once with
 *     Keep / Compare / Discard: Compare opens a diff of the disk text and the text with the edits,
 *     Keep re-captures them on the new text, Discard (after a modal) drops them;
 *   - an editor opened on a conflict (VS Code was closed while an agent wrote) shows the edits, marked;
 *   - a save in conflict asks first: no answer restores the edits in the webview and writes nothing;
 *     Save My Edits folds them over the blocks they touch and keeps the other changes on disk.
 * What a stub cannot prove — that VS Code reloads a clean custom-editor document when the file changes
 * on disk, and fires onDidChangeTextDocument for it — is a hand check in a real VS Code.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const REPO = path.join(__dirname, '..');
const SAMPLE_FB = path.join(REPO, 'sample', 'TcToolkitSample', 'TcToolkitSample_PLC', 'POUs', 'Machine', 'FB_Station.TcPOU');
if (!fs.existsSync(SAMPLE_FB)) {
    console.log('[SKIP] the committed sample is absent');
    process.exit(0);
}
const ORIGINAL = fs.readFileSync(SAMPLE_FB, 'utf8').replace(/^\uFEFF/, '');

// ── a small `vscode` stub ───────────────────────────────────────────────────────────────────────────
const calls = { warnings: [], executed: [], contentProviders: new Map(), shown: [] };
const answers = [];
const docListeners = [];
const uri = (p) => ({ fsPath: p, scheme: 'file', path: p, query: '', toString: () => 'file://' + p.split(path.sep).join('/') });
class Position { constructor(l, c) { this.line = l; this.character = c; } }
class Range { constructor(a, b) { this.start = a; this.end = b; } }
class WorkspaceEdit { constructor() { this.ops = []; } replace(u, r, text) { this.ops.push({ u, text }); } }
/** @type {any} */
let currentDoc = null;
const vscodeStub = {
    Uri: {
        file: uri,
        joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)),
        parse: (s) => ({ scheme: 'file', fsPath: s, toString: () => s }),
        from: (c) => ({ scheme: c.scheme, path: c.path, query: c.query, toString: () => `${c.scheme}:${c.path}?${c.query}` })
    },
    Position, Range, WorkspaceEdit,
    workspace: {
        textDocuments: [],
        onDidChangeTextDocument: (fn) => { docListeners.push(fn); return { dispose() {} }; },
        registerTextDocumentContentProvider: (scheme, p) => { calls.contentProviders.set(scheme, p); return { dispose() {} }; },
        openTextDocument: async (u) => ({ uri: u, text: calls.contentProviders.get(u.scheme).provideTextDocumentContent(u) }),
        applyEdit: async (edit) => {
            for (const op of edit.ops) currentDoc.setText(op.text);
            return true;
        },
        getConfiguration: () => ({ get: (k, d) => d })
    },
    window: {
        showWarningMessage: async (m, ...rest) => {
            const modal = rest.length && typeof rest[0] === 'object' && rest[0] && rest[0].modal;
            calls.warnings.push({ m, modal: !!modal, buttons: rest.filter(x => typeof x === 'string') });
            return answers.shift();
        },
        showErrorMessage: async () => undefined,
        showInformationMessage: async () => undefined,
        showTextDocument: async (d) => { calls.shown.push(d); return d; }
    },
    commands: { executeCommand: async (id, ...args) => { calls.executed.push({ id, args }); return undefined; } }
};
const realLoad = Module._load;
Module._load = function (request) {
    if (request === 'vscode') return vscodeStub;
    return realLoad.apply(this, arguments);
};

const { createPendingEditsStore, classify, fingerprintOf } = require('../src/pendingEditsStore');
const { TwinCatCustomEditorProvider } = require('../src/customEditorProvider');
const { parseTwinCatXml, replaceComponentCdata } = require('../src/xmlParser');

const memento = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? m.get(k) : d), update: (k, v) => { if (v === undefined) m.delete(k); else m.set(k, v); return Promise.resolve(); } }; };
const settle = () => new Promise((res) => setTimeout(res, 20));
const comp = (text, id) => parseTwinCatXml(text).components.find(c => c.id === id);
/** The text with one component's implementation replaced (an outside change). */
const withImpl = (text, id, impl) => replaceComponentCdata(text, comp(text, id).xmlContext, 'ST', impl);
/** A Manual Sync edit record of one implementation, as the webview stashes it. */
const editOf = (id, content) => ({ [`${id}_ST`]: { context: comp(ORIGINAL, id).xmlContext, blockType: 'ST', content } });

(async () => {
    // ── the store ──────────────────────────────────────────────────────────────────────────────────
    {
        let changes = 0;
        const store = createPendingEditsStore(memento(), { onChange: () => changes++ });
        const U = 'file:///p/FB_Station.TcPOU';
        const edits = editOf('method_Cyclic', 'USER EDIT;');
        await store.set(U, edits, '\uFEFF' + ORIGINAL);
        assert(changes === 1, 'onChange follows a write');
        assert(JSON.stringify(store.get(U, ORIGINAL)) === JSON.stringify(edits), 'fresh: get returns the edits (a BOM does not change the fingerprint)');
        const other = withImpl(ORIGINAL, 'method_Reset', 'bOther := TRUE;\r\n');
        assert(classify({ fingerprint: fingerprintOf(ORIGINAL), base: ORIGINAL, edits }, other) === 'rebasable', 'a change to another block is rebasable');
        assert(store.conflict(U, other) === null && JSON.stringify(store.get(U, other)) === JSON.stringify(edits), 'get hands out rebasable edits');
        await settle();
        assert(store.peek(U, other).stale === false && classify(/** @type {any} */ ({ fingerprint: fingerprintOf(other), base: other, edits }), other) === 'fresh',
            'and rebases the entry onto the new text');
        const under = withImpl(other, 'method_Cyclic', 'AGENT EDIT;\r\n');
        assert(JSON.stringify(store.get(U, under)) === '{}' && store.peek(U, under).stale === true, 'a change to the edited block: get and peek do not hand the edits out');
        assert(JSON.stringify(store.conflict(U, under)) === JSON.stringify(edits), 'conflict() does, and the entry is kept');
        const edits2 = editOf('method_Cyclic', 'USER EDIT 2;');
        await store.set(U, edits2, under);
        assert(JSON.stringify(store.conflict(U, under)) === JSON.stringify(edits2), 'typing on keeps the conflict (the new edits, still against the old base)');
        await store.rebase(U, under);
        assert(store.conflict(U, under) === null && JSON.stringify(store.get(U, under)) === JSON.stringify(edits2), 'rebase (apply) resolves it: the edits apply to the new text');
        const gone = ORIGINAL.replace(/<Method Name="Cyclic"[\s\S]*?<\/Method>\s*/, '');
        assert(comp(gone, 'method_Cyclic') === undefined, 'precondition: the edited method is gone from the new text');
        const store2 = createPendingEditsStore(memento());
        await store2.set(U, edits, ORIGINAL);
        assert(store2.conflict(U, gone) !== null, 'the edited block vanishing is a conflict');
        await store2.delete(U);
        assert(store2.conflict(U, gone) === null && store2.uris().length === 0, 'delete (discard) resolves it');
        const legacy = memento();
        legacy.update('twincat.pendingEdits', { [U]: { fingerprint: fingerprintOf(ORIGINAL), edits } });
        const store3 = createPendingEditsStore(legacy);
        assert(JSON.stringify(store3.get(U, ORIGINAL)) === JSON.stringify(edits) && store3.conflict(U, other) !== null,
            'an entry from before `base` existed applies to its own text and is a conflict on any change');
    }

    // ── the host ───────────────────────────────────────────────────────────────────────────────────
    const context = { subscriptions: [], extensionPath: REPO, extensionUri: uri(REPO), globalState: memento(), workspaceState: memento() };
    let published = 0;
    const provider = new TwinCatCustomEditorProvider(context, { onPendingEditsChanged: () => published++ });
    const FILE = path.join(REPO, 'virtual', 'FB_Station.TcPOU');
    const U = uri(FILE).toString();
    /** A text document whose text an outside change sets (firing onDidChangeTextDocument). */
    const makeDoc = (text) => {
        const doc = {
            uri: uri(FILE), fileName: FILE, isDirty: false, saved: 0,
            text,
            getText() { return this.text; },
            get lineCount() { return this.text.split('\n').length; },
            lineAt(n) { const lines = this.text.split('\n'); return { range: { end: new Position(n, lines[n].length) } }; },
            save: async () => { doc.saved++; return true; },
            setText(t) { doc.text = t; docListeners.forEach(fn => fn({ document: doc, contentChanges: [{}] })); }
        };
        return doc;
    };
    const openEditor = (doc) => {
        currentDoc = doc;
        const toPanel = [];
        let onMessage = null;
        let onDispose = () => undefined;
        const panel = {
            active: true, visible: true,
            onDidChangeViewState: () => ({ dispose() {} }),
            onDidDispose: (fn) => { onDispose = fn; return { dispose() {} }; },
            webview: {
                options: {}, html: '', cspSource: 'vscode-webview://x', asWebviewUri: (x) => x,
                postMessage: (m) => { toPanel.push(m); return Promise.resolve(true); },
                onDidReceiveMessage: (fn) => { onMessage = fn; return { dispose() {} }; }
            }
        };
        provider.resolveCustomTextEditor(doc, panel, { isCancellationRequested: false });
        return { toPanel, send: (m) => onMessage(m), dispose: () => onDispose() };
    };

    const doc = makeDoc(ORIGINAL);
    const ed = openEditor(doc);
    await ed.send({ type: 'ready' });
    const init = ed.toPanel.find(m => m.type === 'init');
    assert(init && JSON.stringify(init.cachedEdits) === '{}' && init.pendingConflict === false, 'a clean open: no cached edits, no conflict');
    const edits = editOf('method_Cyclic', 'USER EDIT;');
    await ed.send({ type: 'updatePendingEdits', pendingEdits: edits });
    assert(published >= 1, 'a pending-edit change reaches the unsaved-edit publisher');

    ed.toPanel.length = 0;
    doc.setText(withImpl(doc.text, 'method_Reset', 'bOther := TRUE;\r\n'));
    await settle();
    assert(ed.toPanel.some(m => m.type === 'update' && m.isSelfEdit === false) && !ed.toPanel.some(m => m.type === 'pendingState') && calls.warnings.length === 0,
        'an outside change to another block: an ordinary update, no warning (the edits stay)');
    assert(provider.pendingEditsStore.conflict(U, doc.text) === null && JSON.stringify(provider.pendingEditsStore.get(U, doc.text)) === JSON.stringify(edits),
        'and the edits are rebased onto the new text');

    ed.toPanel.length = 0;
    answers.push('Compare', 'Keep My Edits');
    doc.setText(withImpl(doc.text, 'method_Cyclic', 'AGENT EDIT;\r\n'));
    await settle();
    const ps = ed.toPanel.find(m => m.type === 'pendingState');
    assert(ps && ps.conflict === true && JSON.stringify(ps.edits) === JSON.stringify(edits) && !ed.toPanel.some(m => m.type === 'update'),
        'an outside change under the edited block: pendingState with the edits kept, marked as a conflict');
    const warn = calls.warnings[0];
    assert(warn && !warn.modal && /changed on disk/.test(warn.m) && JSON.stringify(warn.buttons) === JSON.stringify(['Keep My Edits', 'Compare', 'Discard My Edits']),
        'the user is warned once, offered Keep / Compare / Discard');
    const diff = calls.executed.find(c => c.id === 'vscode.diff');
    const cp = calls.contentProviders.get('tc-toolkit-conflict');
    assert(diff && cp && /AGENT EDIT/.test(cp.provideTextDocumentContent(diff.args[0])) && /USER EDIT/.test(cp.provideTextDocumentContent(diff.args[1]))
        && /\.xml$/.test(diff.args[1].path), 'Compare diffs the disk text against the text with the edits (as .xml documents)');
    assert(calls.warnings.length === 2, 'after Compare the choice is offered again');
    const applied = ed.toPanel.filter(m => m.type === 'pendingState').pop();
    assert(applied && applied.conflict === false && JSON.stringify(applied.edits) === JSON.stringify(edits) && provider.pendingEditsStore.conflict(U, doc.text) === null,
        'Keep re-captures the edits on the new text: no conflict any more, the edits still pending');

    calls.warnings.length = 0;
    ed.toPanel.length = 0;
    answers.push('Discard My Edits', 'Discard');
    doc.setText(withImpl(doc.text, 'method_Cyclic', 'AGENT EDIT 2;\r\n'));
    await settle();
    const discarded = ed.toPanel.filter(m => m.type === 'pendingState').pop();
    assert(calls.warnings[1] && calls.warnings[1].modal && discarded && discarded.conflict === false && JSON.stringify(discarded.edits) === '{}' && discarded.replace === true
        && provider.pendingEditsStore.uris().length === 0, 'Discard asks (modal), then drops the edits and tells the webview');

    // ── opened on a conflict: VS Code was closed while an agent wrote the file ──
    calls.warnings.length = 0;
    await provider.pendingEditsStore.set(U, edits, doc.text);
    const written = withImpl(doc.text, 'method_Cyclic', 'AGENT WHILE CLOSED;\r\n');
    const doc2 = makeDoc(written);
    const ed2 = openEditor(doc2);
    answers.push(undefined);
    await ed2.send({ type: 'ready' });
    await settle();
    const init2 = ed2.toPanel.find(m => m.type === 'init');
    assert(init2 && init2.pendingConflict === true && JSON.stringify(init2.cachedEdits) === JSON.stringify(edits) && calls.warnings.length === 1,
        'an editor opened on a conflict shows the edits, marked, and warns');
    assert(provider.pendingEditsStore.conflict(U, doc2.text) !== null, 'dismissing the warning keeps the edits');

    // ── a save in conflict asks first ──
    calls.warnings.length = 0;
    ed2.toPanel.length = 0;
    answers.push(undefined);
    const records = Object.values(edits);
    await ed2.send({ type: 'save', edits: records });
    assert(calls.warnings[0] && calls.warnings[0].modal && doc2.text === written && doc2.saved === 0, 'a save in conflict asks (modal); no answer writes nothing');
    const restored = ed2.toPanel.find(m => m.type === 'pendingState');
    assert(restored && restored.conflict === true && JSON.stringify(restored.edits) === JSON.stringify(edits), 'and the webview gets its edits back, still marked');
    const agentOther = withImpl(doc2.text, 'method_Reset', 'bAgentOther := TRUE;\r\n');
    doc2.setText(agentOther);
    await settle();
    calls.warnings.length = 0;
    answers.push('Save My Edits');
    await ed2.send({ type: 'save', edits: records });
    assert(doc2.saved === 1 && /USER EDIT;/.test(comp(doc2.text, 'method_Cyclic').implementation) && /bAgentOther/.test(comp(doc2.text, 'method_Reset').implementation)
        && provider.pendingEditsStore.uris().length === 0, 'Save My Edits writes the edits over their block and keeps the other change on disk');

    // ── review of PR #58: orphaned edits, the switch to Auto Sync, versions, the conflict mark ──
    {
        const { orphanedEdits } = require('../src/pendingEditsStore');
        const renamed = (t, to) => t.replace('<Method Name="Cyclic"', `<Method Name="${to}"`);
        for (const [label, next] of [['renamed', renamed(ORIGINAL, 'Cyclic2')], ['renamed in case only', renamed(ORIGINAL, 'CYCLIC')],
            ['deleted', ORIGINAL.replace(/<Method Name="Cyclic"[\s\S]*?<\/Method>\s*/, '')]]) {
            const st = createPendingEditsStore(memento());
            await st.set('u', edits, ORIGINAL);
            assert(st.conflict('u', next) !== null && Object.keys(orphanedEdits(next, edits)).length === 1, `an edit whose method was ${label} is an orphan, and a conflict`);
            await st.rebase('u', next);
            assert(st.conflict('u', next) !== null, `  keeping the edits leaves the orphan marked (${label})`);
            const kept = await st.afterSave('u', next, Object.values(edits));
            assert(Object.keys(kept).length === 1 && st.conflict('u', next) !== null && /USER EDIT/.test(JSON.stringify(st.peek('u', next).stale ? st.conflict('u', next) : {})),
                `  a save keeps the orphan pending instead of dropping it (${label})`);
        }
        const st2 = createPendingEditsStore(memento());
        await st2.set('u', edits, ORIGINAL);
        assert(Object.keys(await st2.afterSave('u', ORIGINAL, Object.values(edits))).length === 0 && st2.uris().length === 0, 'a save with no orphan clears the entry');

        // The host: a rename under the edit, Compare shows the orphan's text, Keep and a save keep it.
        const doc3 = makeDoc(ORIGINAL);
        const ed3 = openEditor(doc3);
        await ed3.send({ type: 'ready' });
        await ed3.send({ type: 'updatePendingEdits', pendingEdits: edits, version: ed3.toPanel.find(m => m.type === 'init').version });
        calls.warnings.length = 0;
        calls.shown.length = 0;
        answers.push('Compare', 'Keep My Edits');
        doc3.setText(renamed(doc3.text, 'Cyclic2'));
        await settle();
        assert(calls.warnings[0] && /no longer in the file/.test(calls.warnings[0].m), 'the warning says an edit belongs to a member no longer in the file');
        assert(calls.shown.length === 1 && /USER EDIT/.test(calls.shown[0].text) && /\.st$/.test(calls.shown[0].uri.path), 'Compare also opens the orphaned edit\'s text on its own');
        const kept3 = ed3.toPanel.filter(m => m.type === 'pendingState').pop();
        assert(kept3 && kept3.conflict === true && /USER EDIT/.test(JSON.stringify(kept3.edits)), 'Keep leaves the orphan pending and still marked');
        calls.warnings.length = 0;
        answers.push('Save My Edits', undefined);
        await ed3.send({ type: 'save', edits: Object.values(edits) });
        await settle();
        assert(/no longer in the file/.test(calls.warnings[0].m) && provider.pendingEditsStore.conflict(U, doc3.text) !== null
            && /USER EDIT/.test(JSON.stringify(provider.pendingEditsStore.conflict(U, doc3.text))), 'Save My Edits keeps the orphan pending (only Discard drops it)');
        const afterSave3 = ed3.toPanel.filter(m => m.type === 'pendingState').pop();
        assert(afterSave3 && afterSave3.conflict === true && /USER EDIT/.test(JSON.stringify(afterSave3.edits)), 'and the webview gets it back, marked');
        await provider.pendingEditsStore.delete(U);

        // The switch to Auto Sync (sync-pending) asks like a save.
        const doc4 = makeDoc(ORIGINAL);
        const ed4 = openEditor(doc4);
        await ed4.send({ type: 'ready' });
        const v4 = ed4.toPanel.find(m => m.type === 'init').version;
        await ed4.send({ type: 'updatePendingEdits', pendingEdits: edits, version: v4 });
        answers.push(undefined);
        doc4.setText(withImpl(doc4.text, 'method_Cyclic', 'AGENT;\r\n'));
        await settle();
        calls.warnings.length = 0;
        ed4.toPanel.length = 0;
        answers.push(undefined);
        const before4 = doc4.text;
        await ed4.send({ type: 'sync-pending', edits: Object.values(edits) });
        assert(calls.warnings[0] && calls.warnings[0].modal && doc4.text === before4 && ed4.toPanel.some(m => m.type === 'pendingState' && m.conflict === true),
            'the switch to Auto Sync in conflict asks first; no answer writes nothing and gives the edits back');
        await provider.pendingEditsStore.delete(U);

        // An edit made on text the host has already replaced is compared with the text the user saw.
        const doc5 = makeDoc(ORIGINAL);
        const ed5 = openEditor(doc5);
        await ed5.send({ type: 'ready' });
        const v5 = ed5.toPanel.find(m => m.type === 'init').version;
        doc5.setText(withImpl(doc5.text, 'method_Cyclic', 'AGENT FIRST;\r\n'));
        await settle();
        calls.warnings.length = 0;
        ed5.toPanel.length = 0;
        answers.push(undefined);
        await ed5.send({ type: 'updatePendingEdits', pendingEdits: edits, version: v5 });
        await settle();
        assert(provider.pendingEditsStore.conflict(U, doc5.text) !== null && ed5.toPanel.some(m => m.type === 'pendingState' && m.conflict === true) && calls.warnings.length === 1,
            'a first edit typed before an outside change reached the webview is a conflict, not silently current');
        await provider.pendingEditsStore.delete(U);
        ed5.toPanel.length = 0;
        doc5.setText(withImpl(doc5.text, 'method_Reset', 'x := 1;\r\n'));
        const upd = ed5.toPanel.find(m => m.type === 'update');
        assert(upd && upd.conflict === false && typeof upd.version === 'number' && upd.version > v5, 'an outside update with no conflict tells the webview so, with a new version');
    }

    // ── PR #58 recheck: the host's own save is not an outside change; edits are handled in order ──
    {
        // A keystroke typed before the webview saw the update of its own save still carries the old version.
        calls.warnings.length = 0;
        docListeners.length = 0; // earlier editors of the same file stop listening
        const doc6 = makeDoc(ORIGINAL);
        const ed6 = openEditor(doc6);
        await ed6.send({ type: 'ready' });
        const v6 = ed6.toPanel.find(m => m.type === 'init').version;
        const first = editOf('method_Cyclic', 'USER 1;');
        await ed6.send({ type: 'updatePendingEdits', pendingEdits: first, version: v6 });
        await ed6.send({ type: 'save', edits: Object.values(first) });
        ed6.toPanel.length = 0;
        await ed6.send({ type: 'updatePendingEdits', pendingEdits: editOf('method_Cyclic', 'USER 12;'), version: v6 });
        await settle();
        assert(/USER 1;/.test(doc6.text) && calls.warnings.length === 0 && !ed6.toPanel.some(m => m.type === 'pendingState')
            && provider.pendingEditsStore.conflict(U, doc6.text) === null && /USER 12/.test(JSON.stringify(provider.pendingEditsStore.get(U, doc6.text))),
            'a keystroke carrying the version from before the user\'s own save is no conflict');
        await provider.pendingEditsStore.delete(U);

        // A keystroke that arrives while a save is still running is handled after it, and kept.
        docListeners.length = 0; // earlier editors of the same file stop listening
        const doc7 = makeDoc(ORIGINAL);
        const ed7 = openEditor(doc7);
        await ed7.send({ type: 'ready' });
        const v7 = ed7.toPanel.find(m => m.type === 'init').version;
        const one = editOf('method_Cyclic', 'USER 1;');
        await ed7.send({ type: 'updatePendingEdits', pendingEdits: one, version: v7 });
        const saving = ed7.send({ type: 'save', edits: Object.values(one) });
        const typing = ed7.send({ type: 'updatePendingEdits', pendingEdits: editOf('method_Reset', 'USER R;'), version: v7 });
        await Promise.all([saving, typing]);
        await settle();
        assert(/USER 1;/.test(doc7.text) && /USER R/.test(JSON.stringify(provider.pendingEditsStore.get(U, doc7.text))) && calls.warnings.length === 0,
            'a keystroke during a save is kept pending (not folded in, not deleted)');
        await provider.pendingEditsStore.delete(U);

        // A pane with no element behind it (an action has no declaration) is not an orphan: no conflict, no modal.
        docListeners.length = 0; // earlier editors of the same file stop listening
        const doc8 = makeDoc(ORIGINAL);
        const ed8 = openEditor(doc8);
        await ed8.send({ type: 'ready' });
        const v8 = ed8.toPanel.find(m => m.type === 'init').version;
        const noBlock = { action_Act_Home_Declaration: { context: comp(ORIGINAL, 'action_Act_Home').xmlContext, blockType: 'Declaration', content: 'VAR END_VAR' } };
        await ed8.send({ type: 'updatePendingEdits', pendingEdits: noBlock, version: v8 });
        assert(provider.pendingEditsStore.conflict(U, doc8.text) === null, 'an edit of a pane with no element behind it is not a conflict');
        await ed8.send({ type: 'save', edits: Object.values(noBlock) });
        assert(calls.warnings.length === 0 && provider.pendingEditsStore.uris().length === 0, 'and a save neither asks nor keeps it');

        ed8.dispose();
        assert(!provider.postedTexts.has(U), 'closing the editor forgets the texts it was shown');
    }

    if (errors > 0) { console.error(`\n${errors} failure(s)`); process.exit(1); }
    console.log('\nAll pending-edit conflict checks passed.');
})().catch((e) => { console.error(`[FAIL] harness error: ${e && e.stack ? e.stack : e}`); process.exit(1); });
