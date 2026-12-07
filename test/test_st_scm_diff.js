/**
 * @file test_st_scm_diff.js
 * @description R19 follow-up: a diff tab VS Code's git extension opens on a TwinCAT object (Source
 * Control's Changes and Staged Changes) is replaced with TC Toolkit's ST diff of the same two
 * versions, read with plain `git show` — no textconv filter, so it works where the git extension's
 * own `git show --textconv` read fails or shows XML. Drives src/commands/stDiffCommands.js under a
 * stubbed `vscode` against a real temporary repository.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const childProcess = require('child_process');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tc_st_scm_diff_')));
const git = (...args) => childProcess.execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const pou = (body) => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<TcPlcObject Version="1.1.0.1">',
    '  <POU Name="MAIN" Id="{a}" SpecialFunc="None">',
    '    <Declaration><![CDATA[PROGRAM MAIN\r\nVAR\r\n\tn : INT;\r\nEND_VAR]]></Declaration>',
    `    <Implementation><ST><![CDATA[${body}]]></ST></Implementation>`,
    '  </POU>',
    '</TcPlcObject>'
].join('\r\n');
const file = path.join(root, 'MAIN.TcPOU');

// ── vscode stub ────────────────────────────────────────────────────────────────────────────────
class Uri {
    constructor(scheme, p, query) { this.scheme = scheme; this.path = p; this.fsPath = p; this.query = query || ''; }
    static file(p) { return new Uri('file', p); }
    static parse(text) {
        const m = /^([^:]+):([^?]*)\?(.*)$/.exec(text);
        return new Uri(m[1], decodeURIComponent(m[2]), decodeURIComponent(m[3])); // vscode-uri decodes the query
    }
    toString() { return `${this.scheme}:${this.path}?${this.query}`; }
}
class TabInputTextDiff { constructor(original, modified) { this.original = original; this.modified = modified; } }
const gitUri = (p, ref) => new Uri('git', p, JSON.stringify({ path: p, ref }));
let provider;
const diffs = [];
const closed = [];
const shownErrors = [];
let settingOn = true;
const tabs = [];
const group = { viewColumn: 2, tabs };
let tabListener;
const disposable = { dispose() {} };
const vscodeStub = {
    Uri,
    TabInputTextDiff,
    window: {
        tabGroups: {
            get all() { return [group]; },
            activeTabGroup: group,
            close: async (tab) => { closed.push(tab); tabs.splice(tabs.indexOf(tab), 1); return true; },
            onDidChangeTabs: (fn) => { tabListener = fn; return disposable; }
        },
        showInformationMessage: () => undefined,
        showErrorMessage: (m) => { shownErrors.push(m); },
        showWarningMessage: async () => undefined,
        showQuickPick: async () => undefined
    },
    workspace: {
        workspaceFolders: [{ uri: Uri.file(root) }],
        getConfiguration: () => ({ get: (key) => (key === 'stDiffInSourceControl' ? settingOn : undefined) }),
        registerTextDocumentContentProvider: (scheme, p) => { provider = p; return disposable; },
        createFileSystemWatcher: () => ({ onDidCreate() {}, onDidChange() {}, onDidDelete() {}, dispose() {} }),
        onDidSaveTextDocument: () => disposable,
        onDidChangeConfiguration: () => disposable,
        onDidChangeWorkspaceFolders: () => disposable
    },
    scm: {
        createSourceControl: () => ({
            count: 0,
            createResourceGroup: () => ({ resourceStates: [], hideWhenEmpty: false }),
            dispose() {}
        })
    },
    commands: {
        registerCommand: () => disposable,
        executeCommand: async (id, ...args) => { if (id === 'vscode.diff') diffs.push(args); }
    }
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
    if (request === 'vscode') return vscodeStub;
    return originalLoad.call(this, request, ...rest);
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

(async () => {
    try {
        git('init', '-q');
        git('config', 'user.email', 't@example.com');
        git('config', 'user.name', 't');
        fs.writeFileSync(file, pou('n := 1;'));
        git('add', '.');
        git('commit', '-q', '-m', 'one');
        fs.writeFileSync(file, pou('n := 2;'));
        git('add', '.');
        fs.writeFileSync(file, pou('n := 3;'));

        const { registerStDiffCommands } = require('../src/commands/stDiffCommands');
        registerStDiffCommands({ subscriptions: [], extension: { packageJSON: { version: '0' } } });

        // Staged Changes: HEAD ↔ index.
        const stagedTab = { input: new TabInputTextDiff(gitUri(file, 'HEAD'), gitUri(file, '')), isPreview: true, isActive: true };
        tabs.push(stagedTab);
        tabListener({ opened: [stagedTab], changed: [], closed: [] });
        await settle();
        assert(closed.includes(stagedTab), "the git extension's Staged Changes tab is closed");
        assert(diffs.length === 1, 'one ST diff opens in its place');
        const [left, right, title, options] = diffs[0];
        const leftText = provider.provideTextDocumentContent(left);
        const rightText = provider.provideTextDocumentContent(right);
        assert(/n := 1;/.test(leftText) && !/<TcPlcObject|CDATA/.test(leftText), 'the left side is HEAD as ST');
        assert(/n := 2;/.test(rightText) && !/<TcPlcObject|CDATA/.test(rightText), 'the right side is the index as ST');
        assert(/\(HEAD ↔ Index\)$/.test(title), `the title names both sides (${title})`);
        assert(options && options.viewColumn === 2 && options.preview === true, 'it opens where the replaced tab was, as a preview');

        // Changes: index ('~') ↔ working tree.
        const changesTab = { input: new TabInputTextDiff(gitUri(file, '~'), Uri.file(file)), isPreview: false, isActive: true };
        tabs.push(changesTab);
        tabListener({ opened: [changesTab], changed: [], closed: [] });
        await settle();
        assert(closed.includes(changesTab) && diffs.length === 2, 'a Changes tab is replaced too');
        assert(/n := 2;/.test(provider.provideTextDocumentContent(diffs[1][0])), 'its left side is the index');
        assert(/n := 3;/.test(provider.provideTextDocumentContent(diffs[1][1])), 'its right side is the working tree');
        assert(/\(Index ↔ Working\)$/.test(diffs[1][2]), `its title (${diffs[1][2]})`);

        // Our own diff (tctoolkit-st on both sides) never triggers a replacement.
        tabs.push({ input: new TabInputTextDiff(diffs[1][0], diffs[1][1]), isPreview: false, isActive: true });
        tabListener({ opened: [tabs[tabs.length - 1]], changed: [], closed: [] });
        await settle();
        assert(diffs.length === 2 && closed.length === 2, "TC Toolkit's own ST diff is left alone");

        // The setting turns it off.
        settingOn = false;
        const offTab = { input: new TabInputTextDiff(gitUri(file, 'HEAD'), gitUri(file, '')), isPreview: false, isActive: true };
        tabs.push(offTab);
        tabListener({ opened: [offTab], changed: [], closed: [] });
        await settle();
        assert(!closed.includes(offTab) && diffs.length === 2, 'with tcToolkit.git.stDiffInSourceControl off, VS Code keeps its diff');
        assert(shownErrors.length === 0, `no error was shown (${shownErrors.join(' | ')})`);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
    if (errors > 0) {
        console.error(`\n${errors} Source Control ST diff assertion(s) failed.`);
        process.exit(1);
    }
    console.log('\nAll Source Control ST diff assertions passed.');
})().catch((e) => { console.error(e); process.exit(1); });
