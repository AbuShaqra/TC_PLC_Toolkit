/**
 * @file customEditorProvider.js
 * @description TwinCAT Custom Text Editor Provider managing webview setup and Monaco integrations.
 */

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { parseTwinCatXml, replaceComponentCdata } = require('./xmlParser');
const { updateDocument } = require('./plcProjHelper');
const { convertXmlToSt, collectStructDefinitions } = require('./stConverter');
const { stOutputPath, isUnderStFiles } = require('./stOutputPath');
const { assembleSt, localToAbsolute, createStResolver, mapDefinition, collectPeekReferences, listExternalReferences, mapDiagnosticsToLocal, mapHoverToLocal } = require('./livePath');
const pendingEditsCore = require('../media/pendingEdits');
const { isDocumentationUrl } = require('./lsp/pragmas');
const { createPendingEditsStore, orphanedEdits } = require('./pendingEditsStore');
const { breadcrumbFor } = require('./editorBreadcrumb');
const { brandMarkSvg } = require('./brandMark');
const EXT_VERSION = (() => { try { return require('../package.json').version; } catch (e) { return '?'; } })();

/** Codicon-style glyphs (16px grid, currentColor), inline because the webview is offline. */
// A hammer (the build icon other IDEs use): filled head with a tapered peen, the handle on the
// diagonal. The Build action, in the header's icon button and on the menu's Build item.
const GLYPH_BUILD = '<svg class="btn-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
    + '<path fill="currentColor" stroke="currentColor" stroke-width=".7" stroke-linejoin="round" '
    + 'd="M7.67 1.83 14.66 7.84 11.84 10.66 5.83 3.67zM9.37 8.19 3.36 14.2 1.8 12.64 7.81 6.63z"/></svg>';
// "▾": the Actions button's chevron.
const GLYPH_CHEVRON = '<svg class="btn-icon actions-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">'
    + '<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="m4 6 4 4 4-4"/></svg>';
// "</>": Generate ST.
const GLYPH_ST = '<svg class="btn-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">'
    + '<path fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="M5 4.5 1.8 8 5 11.5M11 4.5 14.2 8 11 11.5M9.3 3l-2.6 10"/></svg>';
// "⋯": the Actions button when the header is too narrow for its label.
const GLYPH_MORE = '<svg class="btn-icon actions-more" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
    + '<circle fill="currentColor" cx="3.5" cy="8" r="1.25"/><circle fill="currentColor" cx="8" cy="8" r="1.25"/><circle fill="currentColor" cx="12.5" cy="8" r="1.25"/></svg>';
// Two arrows in a circle: the sync state in the header.
const GLYPH_SYNC = '<svg class="hdr-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">'
    + '<path fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="M13 6.2A5.2 5.2 0 0 0 3.8 4.5M3 9.8a5.2 5.2 0 0 0 9.2 1.7M3.6 1.9v2.8h2.8M12.4 14.1v-2.8H9.6"/></svg>';
const GLYPH_PLC_START = '<svg class="btn-icon plc-icon-start" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">'
    + '<path fill="currentColor" d="M4 2.5v11a.5.5 0 0 0 .77.42l8.5-5.5a.5.5 0 0 0 0-.84l-8.5-5.5A.5.5 0 0 0 4 2.5z"/></svg>';
const GLYPH_PLC_STOP = '<svg class="btn-icon plc-icon-stop" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">'
    + '<rect fill="currentColor" x="3.5" y="3.5" width="9" height="9" rx="1"/></svg>';

/**
 * The toolbar's one Actions menu (user request 2026-11-16): Generate ST, Build and its options, the
 * XAE build, Start/Stop PLC and Auto Sync, grouped, in a `role="menu"` dropdown. The element ids are
 * the ones the separate toolbar controls had, so the dev-host hook and the host side are unchanged;
 * media/editor.js drives it (`placeSplitMenu`, the keyboard, the indicators next to the button).
 * Items use `aria-disabled` rather than `disabled` so a disabled entry stays focusable and its
 * reason (the `.menu-item-detail` line, referenced by `aria-describedby`) is read out.
 */
const ACTIONS_MENU_HTML = `<div id="actions-group" class="actions-group">
                    <button id="actions-btn" class="actions-btn" type="button" aria-label="Actions" aria-haspopup="menu" aria-expanded="false" aria-controls="actions-menu" title="Actions: Generate ST, Build, PLC and sync settings">${GLYPH_MORE}<span class="btn-label">Actions</span>${GLYPH_CHEVRON}</button>
                    <div id="actions-menu" class="split-menu actions-menu" role="menu" aria-labelledby="actions-btn" hidden>
                        <div role="group" aria-labelledby="menu-title-generate">
                            <div class="split-menu-title" id="menu-title-generate">Generate ST</div>
                            <button type="button" role="menuitem" tabindex="-1" class="menu-item" id="generate-st-btn" aria-describedby="generate-st-detail" title="Generate ST: export every PLC project to .st files">${GLYPH_ST}<span class="menu-item-text"><span class="btn-label">Generate ST</span><span class="menu-item-detail" id="generate-st-detail">Export every PLC project to .st files</span></span></button>
                            <button type="button" role="menuitem" tabindex="-1" class="menu-item" id="generate-st-caret" aria-expanded="false" aria-controls="generate-st-menu" title="Choose which projects to generate" hidden><span class="menu-item-text"><span class="btn-label">Choose projects…</span></span><span class="menu-item-chevron" aria-hidden="true">▸</span></button>
                            <div id="generate-st-menu" class="menu-subsection" role="group" aria-label="Projects to generate" hidden>
                                <label class="split-menu-item split-menu-all"><input type="checkbox" role="menuitemcheckbox" tabindex="-1" id="generate-st-all" checked><span>Select all</span></label>
                                <div id="generate-st-projects" class="split-menu-list"><!-- checkboxes injected --></div>
                                <button type="button" role="menuitem" tabindex="-1" class="menu-item split-menu-run" id="generate-st-run"><span class="menu-item-text"><span class="btn-label">Generate selected</span></span></button>
                            </div>
                        </div>
                        <div class="split-menu-separator" role="separator"></div>
                        <div role="group" aria-labelledby="menu-title-build">
                            <div class="split-menu-title" id="menu-title-build">Build</div>
                            <button type="button" role="menuitem" tabindex="-1" class="menu-item" id="compile-btn" aria-describedby="compile-btn-detail" title="Build Project: check this PLC project with the IEC 61131-3 compiler">${GLYPH_BUILD}<span class="menu-item-text"><span class="btn-label">Build</span><span class="menu-item-detail" id="compile-btn-detail">Check this PLC project with the IEC 61131-3 compiler</span></span></button>
                            <div class="menu-caption" id="compile-menu-title">After a check with no errors</div>
                            <label class="split-menu-item" title="Write the project as C++ into its CPP_Files folder"><input type="checkbox" role="menuitemcheckbox" tabindex="-1" id="compile-opt-cpp"><span>Generate C++</span></label>
                            <label class="split-menu-item" title="Also compile that C++ with g++ (optional; turns Generate C++ on)"><input type="checkbox" role="menuitemcheckbox" tabindex="-1" id="compile-opt-gpp"><span>Build with g++</span></label>
                            <!-- Build through XAE (R14): Windows with TwinCAT XAE only; hidden until the host says it is available. -->
                            <div id="xae-menu-section" role="group" aria-labelledby="xae-menu-title" hidden>
                                <div class="menu-caption" id="xae-menu-title">Through XAE</div>
                                <button type="button" role="menuitem" tabindex="-1" class="menu-item" id="xae-build" title="Build the solution with XAE's own compiler and libraries (requires TwinCAT XAE)"><span class="menu-item-text"><span class="btn-label">Build through XAE</span></span></button>
                                <button type="button" role="menuitem" tabindex="-1" class="menu-item" id="xae-activate" title="Build, then activate the configuration on a runtime of this machine you pick and confirm (requires TwinCAT XAE)"><span class="menu-item-text"><span class="btn-label">Build and Activate through XAE…</span></span></button>
                                <div class="menu-caption menu-reason" id="xae-busy-detail" hidden>An XAE build is running.</div>
                                <label class="split-menu-item" title="Show the XAE Shell window for the whole build instead of building headless (it is always shown during activation)"><input type="checkbox" role="menuitemcheckbox" tabindex="-1" id="xae-opt-window"><span>Show the XAE window</span></label>
                            </div>
                        </div>
                        <!-- Start / Stop PLC (R15, user request 2026-11-16): only while online; one item that follows
                             the PLC state the host posts ("online/plc"). A click only asks: the host checks the state
                             and confirms with a modal. -->
                        <div id="plc-menu-section" role="group" aria-labelledby="menu-title-plc" hidden>
                            <div class="split-menu-separator" role="separator"></div>
                            <div class="split-menu-title" id="menu-title-plc">PLC</div>
                            <button type="button" role="menuitem" tabindex="-1" class="menu-item plc-run-btn" id="plc-run-btn" aria-disabled="true" aria-describedby="plc-run-detail" title="Start PLC">${GLYPH_PLC_START}${GLYPH_PLC_STOP}<span class="menu-item-text"><span class="btn-label">Start PLC</span><span class="menu-item-detail" id="plc-run-detail"></span></span></button>
                        </div>
                        <div class="split-menu-separator" role="separator"></div>
                        <div role="group" aria-labelledby="menu-title-editor">
                            <div class="split-menu-title" id="menu-title-editor">Editor</div>
                            <label class="split-menu-item" title="On: every edit is written to the file as you type. Off: edits are kept until Ctrl+S."><input type="checkbox" role="menuitemcheckbox" tabindex="-1" id="sync-mode-toggle" checked><span>Auto Sync</span></label>
                        </div>
                        <div class="menu-footer" id="menu-version">TC Toolkit v${EXT_VERSION}</div>
                    </div>
                </div>`;

/**
 * Reads a file's raw text given its URI string, for injection into createStResolver.
 * @param {string} uri File URI.
 * @returns {Promise<string>} The file's text, decoded as UTF-8.
 */
async function readFile(uri) {
    return Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.parse(uri))).toString('utf8');
}

/**
 * Reports the outcome of a Generate ST run in one notification: the success/failure counts and where
 * the files went, plus the members the converter could not export (SFC transitions), named, when
 * there are any.
 * @param {number} successCount Files written.
 * @param {number} failCount Files that failed to convert.
 * @param {string[]} warnings Converter warnings collected across the run.
 * @param {string} where Where the files were written, as it reads after "in": `MyPlc/ST_Files`,
 *   `each project's ST_Files folder`, or `the "ST_Files" folder`.
 * @param {any} [firstError] The first failure, so the notification says WHY without the console.
 */
function reportGenerateResult(successCount, failCount, warnings, where, firstError) {
    const reason = firstError ? `: ${firstError && firstError.message ? firstError.message : firstError}` : '';
    const summary = failCount === 0
        ? `Successfully generated ${successCount} ST files in ${where}.`
        : `Generated ${successCount} ST files in ${where}. Failed to convert ${failCount} files${reason}.`;
    if (warnings.length > 0) {
        for (const w of warnings) console.warn(`Generate ST: ${w}`);
        const shown = warnings.slice(0, 5).map(w => w.replace(/ is not exported:.*$/, '')).join('; ');
        const more = warnings.length > 5 ? `; and ${warnings.length - 5} more` : '';
        vscode.window.showWarningMessage(`${summary} ${warnings.length} SFC transition(s) were not exported ` +
            `(no Structured Text equivalent; marked by a comment in the .st file): ${shown}${more}.`);
    } else if (failCount === 0) {
        vscode.window.showInformationMessage(summary);
    } else {
        vscode.window.showWarningMessage(summary);
    }
}

/** Webview messages that touch the document or its pending edits: handled one at a time, in order. */
const SERIAL_MESSAGES = new Set(['ready', 'updatePendingEdits', 'edit', 'sync-pending', 'save']);

/** The scheme of the read-only documents a pending-edit Compare shows (R16, phase 3). */
const CONFLICT_SCHEME = 'tc-toolkit-conflict';

/**
 * Custom text editor provider that acts as a wrapper around TwinCAT XML files
 * and serves the Monaco webview editor.
 */
class TwinCatCustomEditorProvider {
    /**
     * @param {vscode.ExtensionContext} context The extension context.
     * @param {Object} [options] References sink plus onActiveFileChange(uri, componentId) tree/status callback.
     */
    constructor(context, options = {}) {
        this.context = context;
        this.options = options;
        this.pendingSelections = new Map(); // URI string -> componentId
        this.activePanels = new Map(); // URI string -> WebviewPanel
        // Manual Sync's unsaved edits. Persisted in workspaceState rather than held in memory: in
        // Manual mode the document is never modified, so nothing else carries them across a window
        // reload (see src/pendingEditsStore.js).
        // A write to it also refreshes this window's unsaved-edit state for the MCP server (R16 phase 3).
        this.pendingEditsStore = createPendingEditsStore(context.workspaceState, {
            onChange: () => { if (this.options && typeof this.options.onPendingEditsChanged === 'function') this.options.onPendingEditsChanged(); }
        });
        /** URIs whose pending-edit conflict notification is showing (one at a time per file). */
        this.conflictNotified = new Set();
        /** The two sides of each Compare (R16 phase 3), served under {@link CONFLICT_SCHEME}. */
        this.conflictDocs = new Map();
        this.conflictDocsRegistered = false;
        /**
         * The document texts each webview was last shown, by the version it was sent with (R16 phase 3):
         * a pending edit is captured against the text the user was looking at, even when the host has
         * already seen a newer one. URI string → { next, texts: Map<version, text> }.
         */
        this.postedTexts = new Map();
        // URI string of the panel the user was last in. A TwinCAT file is a *webview*, so
        // vscode.window.activeTextEditor is undefined for it and there is no other way to know which
        // document an Explorer-initiated insert should land in. Cleared when that panel is disposed.
        this.lastActivePanelUri = null;
        /**
         * Compile Project's results, as far as the editor needs them (src/commands/compileCommands.js
         * sets this). Null until that command is registered; every use tolerates null.
         * @type {{paneDiagnostics: (uriStr: string) => Array<Object>,
         *   onComponentEdited: (uriStr: string, componentId: string) => void,
         *   openTarget: (uriStr: string) => ({componentId: string, range: Object, targetWord: string|null}|null)}|null}
         */
        this.compileSource = null;
        /**
         * Every source of compile markers, by key: `compile` (Compile Project and its g++ build) and
         * `xae` (Build through XAE, R14). `compileSource` above is their union, so one source's new
         * results never erase another's markers.
         * @type {Map<string, NonNullable<TwinCatCustomEditorProvider['compileSource']>>}
         */
        this.compileSources = new Map();
        /** Build through XAE (R14): whether the dropdown offers it, and its window switch. */
        this.xaeOptions = { available: false, showWindow: false, running: false };
        /** @type {{options: () => {available: boolean, showWindow: boolean, running: boolean},
         *   set: (key: string, value: boolean) => Promise<boolean>, run: (activate: boolean, fsPath: string) => Promise<any>}|null} */
        this.xaeSource = null;
        /** Whether a Compile Project run is in progress (the Actions menu's Build item is disabled meanwhile). */
        this.compileRunning = false;
        /** The Compile dropdown's two switches as the settings have them (R13). */
        this.compileOptions = { generateCpp: false, buildWithGpp: false };
        /** @type {{options: () => {generateCpp: boolean, buildWithGpp: boolean}, set: (key: string, value: boolean) => Promise<boolean>}|null} */
        this.compileOptionsSource = null;
        /**
         * Online monitoring (R15, src/commands/onlineCommands.js sets this): the webview reports what
         * its panes show and asks for writes and watches at a pane position; the host answers. Null
         * until that command module is registered; every use tolerates null.
         * @type {{isOnline: () => boolean, visible: (uriStr: string, document: any, msg: any) => Promise<void>,
         *   panelVisible: (uriStr: string, visible: boolean) => void, panelClosed: (uriStr: string) => void,
         *   write: (uriStr: string, document: any, msg: any) => Promise<any>, addWatch: (uriStr: string, document: any, msg: any) => Promise<any>,
         *   plcState: () => Object, plcControl: (action: any) => Promise<any>}|null}
         */
        this.onlineSource = null;
    }

    /**
     * Online monitoring went on or off: every open editor shows or drops its online actions and values.
     * @param {boolean} online
     */
    broadcastOnlineState(online) {
        for (const panel of this.activePanels.values()) {
            panel.webview.postMessage({ type: 'online/state', online, note: '' });
        }
    }

    /**
     * The Compile dropdown's two switches changed (or were written by a dropdown): every open editor's
     * checkboxes follow.
     * @param {{generateCpp: boolean, buildWithGpp: boolean}} options
     */
    setCompileOptions(options) {
        this.compileOptions = { generateCpp: !!(options && options.generateCpp), buildWithGpp: !!(options && options.buildWithGpp) };
        for (const panel of this.activePanels.values()) {
            panel.webview.postMessage({ type: 'compileOptions', options: this.compileOptions });
        }
    }

    /**
     * Where the Compile dropdown's checkboxes are written (src/commands/compileCommands.js).
     * @param {{options: () => {generateCpp: boolean, buildWithGpp: boolean}, set: (key: string, value: boolean) => Promise<boolean>}} source
     */
    setCompileOptionsSource(source) {
        this.compileOptionsSource = source;
        this.compileOptions = source.options();
    }

    /**
     * Compile Project starts or ends a run: every open editor's Build item follows.
     * @param {boolean} running
     */
    setCompileRunning(running) {
        this.compileRunning = !!running;
        for (const panel of this.activePanels.values()) {
            panel.webview.postMessage({ type: 'compileRunning', running: this.compileRunning });
        }
    }

    /**
     * Runs Compile Project for the PLC project that owns a file — the Actions menu's Build item. A file
     * owned by exactly one project names it; otherwise (a loose file, or one linked into several
     * projects) the command asks, as it does from the palette. Setup problems (no compiler, no Node)
     * are explained by the command itself.
     * @param {string} fsPath The editor's file.
     * @returns {Promise<any>} The command's result.
     */
    compileProjectFor(fsPath) {
        const projectMap = this.options && this.options.getProjectMap && this.options.getProjectMap();
        const owners = projectMap && typeof projectMap.ownersOf === 'function' ? projectMap.ownersOf(fsPath) : [];
        return Promise.resolve(vscode.commands.executeCommand('twincat.compileProject', owners.length === 1 ? { projectKey: owners[0] } : {}));
    }

    /**
     * Connects one source of compile results to the editors. Each source is kept under its own key
     * (Compile Project: `compile`, the default; Build through XAE: `xae`); the editors see the union.
     * @param {TwinCatCustomEditorProvider['compileSource']} source Null removes the key.
     * @param {string} [key]
     */
    setCompileSource(source, key = 'compile') {
        if (source) this.compileSources.set(key, source);
        else this.compileSources.delete(key);
        const sources = () => [...this.compileSources.values()];
        this.compileSource = this.compileSources.size === 0 ? null : {
            paneDiagnostics: (uriStr) => sources().flatMap(s => s.paneDiagnostics(uriStr)),
            onComponentEdited: (uriStr, componentId) => { for (const s of sources()) s.onComponentEdited(uriStr, componentId); },
            openTarget: (uriStr) => {
                for (const s of sources()) {
                    const t = s.openTarget(uriStr);
                    if (t) return t;
                }
                return null;
            }
        };
    }

    /**
     * Connects Build through XAE (R14) to the Compile dropdown.
     * @param {NonNullable<TwinCatCustomEditorProvider['xaeSource']>} source
     */
    setXaeSource(source) {
        this.xaeSource = source;
        this.xaeOptions = source.options();
    }

    /**
     * Build through XAE's dropdown state changed: every open editor follows.
     * @param {{available: boolean, showWindow: boolean, running: boolean}} options
     */
    setXaeOptions(options) {
        this.xaeOptions = { available: !!(options && options.available), showWindow: !!(options && options.showWindow), running: !!(options && options.running) };
        for (const panel of this.activePanels.values()) {
            panel.webview.postMessage({ type: 'xaeOptions', options: this.xaeOptions });
        }
    }

    /**
     * Sends every open TwinCAT editor its file's current compile markers (an empty list clears them).
     * The webview keeps them under their own marker owner, apart from the language server's.
     */
    refreshCompileDiagnostics() {
        for (const [uriStr, panel] of this.activePanels.entries()) {
            panel.webview.postMessage({
                type: 'compileDiagnostics',
                diagnostics: this.compileSource ? this.compileSource.paneDiagnostics(uriStr) : []
            });
        }
    }

    /**
     * Inserts text at the caret of the TwinCAT webview the user was last editing.
     *
     * The insert is *posted*, not applied here: the caret lives inside Monaco, in the webview, and the
     * extension host cannot see it. The webview replies to the edit through its existing change
     * pipeline (executeEdits fires onDidChangeModelContent → the pending-edit/dirty path), so nothing
     * special has to be done to mark the document modified.
     * @param {string} text Text to insert at the caret (replacing any selection).
     * @param {boolean} [triggerSuggest] Open the completion list afterwards (used for `Namespace.`).
     * @returns {boolean} True if a panel took the message; false if no TwinCAT webview is open, in
     *          which case the caller must fall back rather than silently drop the insert.
     */
    insertTextIntoActivePanel(text, triggerSuggest) {
        if (!text) return false;
        const panel = this.lastActivePanelUri ? this.activePanels.get(this.lastActivePanelUri) : null;
        if (!panel) return false;
        panel.webview.postMessage({
            type: 'insertText',
            text: text,
            triggerSuggest: !!triggerSuggest
        });
        return true;
    }

    /**
     * Forgets the last-active TwinCAT webview. Called when a plain text editor becomes the active
     * one, so that an insert then goes to *that* editor instead of a webview the user has left.
     */
    clearLastActivePanel() {
        this.lastActivePanelUri = null;
    }

    /**
     * Registers a pending selection for a file to focus a specific component upon load.
     * @param {string} uriStr File URI string.
     * @param {string} componentId Selected component identifier.
     * @param {object} range Optional range object.
     * @param {string} targetWord Optional target word.
     */
    setPendingSelection(uriStr, componentId, range, targetWord) {
        this.pendingSelections.set(uriStr, { componentId, range, targetWord });

        const panel = this.activePanels.get(uriStr);
        if (panel) {
            // Webview already open: switch view directly and highlight.
            panel.webview.postMessage({
                type: 'selectComponent',
                id: componentId,
                range: range,
                targetWord: targetWord
            });
        }

        // The pending selection is NOT dropped here. A webview that is open but *hidden* has had its
        // context torn down by VS Code, so the message above goes nowhere — and deleting the selection
        // meant that when the editor was then revealed and re-initialised, it had nothing left to jump
        // to and simply opened wherever it last was. Keeping it lets the `init` path apply it. The
        // webview acks with `selectionApplied` once it has actually highlighted, and that is what
        // clears it (see resolveCustomTextEditor), so a stale entry cannot linger and hijack a later
        // open of the same file.
    }

    /**
     * Resets a webview's pending edits (R16, phase 3): the file's current components, the edits to
     * keep over them, and whether they are in conflict with the file.
     * @param {string} uriStr
     * @param {any} document
     * @param {Object} edits The keyed pending-edit map (`{}` for none).
     * @param {boolean} conflict
     * @param {boolean} [replace] True to replace what the webview holds (a discard); otherwise edits it has not
     *   sent yet are kept over these.
     */
    postPendingState(uriStr, document, edits, conflict, replace = false) {
        const panel = this.activePanels.get(uriStr);
        const text = document.getText();
        const parsed = parseTwinCatXml(text);
        if (panel && parsed) {
            panel.webview.postMessage({ type: 'pendingState', data: parsed, edits: edits || {}, conflict: !!conflict, replace: !!replace, version: this.stampText(uriStr, text) });
        }
    }

    /**
     * Records the text a webview is about to be shown and returns its version (sent with the message).
     * @param {string} uriStr
     * @param {string} text
     * @param {boolean} [ownWrite] The text comes from the host's own write of the webview's edits.
     * @returns {number}
     */
    stampText(uriStr, text, ownWrite = false) {
        let slot = this.postedTexts.get(uriStr);
        if (!slot) { slot = { next: 1, texts: new Map() }; this.postedTexts.set(uriStr, slot); }
        const version = slot.next++;
        // The host's own write (a save, a sync, an Auto Sync edit) is not an outside change: an edit typed
        // on an earlier text is an edit of this one, so every earlier version now means this text.
        if (ownWrite) for (const v of slot.texts.keys()) slot.texts.set(v, text);
        slot.texts.set(version, text);
        for (const v of slot.texts.keys()) if (v < version - 16) slot.texts.delete(v);
        return version;
    }

    /**
     * The text a webview was shown with `version`, or null when unknown (too old, or never sent).
     * @param {string} uriStr
     * @param {unknown} version
     * @returns {string|null}
     */
    textAt(uriStr, version) {
        const slot = this.postedTexts.get(uriStr);
        const text = slot && typeof version === 'number' ? slot.texts.get(version) : undefined;
        return typeof text === 'string' ? text : null;
    }

    /**
     * The text of pending edits that have no place in the file any more (their member was deleted or
     * renamed), for the user to see and copy: one section per edit.
     * @param {Object} orphans Keyed records.
     * @returns {string}
     */
    static orphanText(orphans) {
        return Object.values(orphans).map((r) => {
            const ctx = r.context || {};
            const what = ctx.subType ? `${ctx.subType} ${ctx.subName}${ctx.accessorType ? ` (${ctx.accessorType})` : ''}` : 'the object itself';
            return `(* ${what}, ${r.blockType === 'Declaration' ? 'declaration' : 'implementation'}: not in the file any more (renamed or deleted?). Your text: *)\n${r.content}\n`;
        }).join('\n');
    }

    /**
     * Shows the file as it is on disk next to the file with the pending edits folded in (R16, phase 3).
     * The two sides are read-only documents of their own scheme, named `.xml` so no custom editor
     * claims them.
     * @param {any} document
     * @param {Object} edits The keyed pending-edit map.
     * @returns {Promise<void>}
     */
    async comparePendingEdits(document, edits) {
        if (!this.conflictDocsRegistered) {
            this.conflictDocsRegistered = true;
            this.context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(CONFLICT_SCHEME, {
                provideTextDocumentContent: (uri) => this.conflictDocs.get(uri.toString()) || ''
            }));
        }
        const name = path.basename(document.uri.fsPath);
        const stamp = Date.now();
        const disk = vscode.Uri.from({ scheme: CONFLICT_SCHEME, path: `/${name}.on-disk.xml`, query: String(stamp) });
        const mine = vscode.Uri.from({ scheme: CONFLICT_SCHEME, path: `/${name}.with-your-edits.xml`, query: String(stamp) });
        const text = document.getText();
        this.conflictDocs.set(disk.toString(), text);
        this.conflictDocs.set(mine.toString(), pendingEditsCore.foldEdits(text, Object.values(edits || {}), replaceComponentCdata));
        await vscode.commands.executeCommand('vscode.diff', disk, mine, `${name}: on disk ↔ with your unsaved edits`);
        // Edits whose member is gone cannot be folded in: their text is shown on its own, never lost.
        const orphans = orphanedEdits(text, edits);
        if (Object.keys(orphans).length > 0) {
            const lost = vscode.Uri.from({ scheme: CONFLICT_SCHEME, path: `/${name}.edits-without-a-place.st`, query: String(stamp) });
            this.conflictDocs.set(lost.toString(), TwinCatCustomEditorProvider.orphanText(orphans));
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(lost), { preview: false });
        }
    }

    /**
     * The file changed on disk under pending edits (R16, phase 3): the edits are kept, and the user is
     * told and offered to apply them over the new file, compare the two, or discard them. Never
     * decides for the user; one notification per file at a time.
     * @param {any} document
     * @returns {Promise<void>}
     */
    async notifyPendingConflict(document) {
        const uriStr = document.uri.toString();
        if (this.conflictNotified.has(uriStr)) return;
        this.conflictNotified.add(uriStr);
        const name = path.basename(document.uri.fsPath);
        try {
            for (;;) {
                const edits = this.pendingEditsStore.conflict(uriStr, document.getText());
                if (!edits) return;
                const orphanCount = Object.keys(orphanedEdits(document.getText(), edits)).length;
                const orphanNote = orphanCount
                    ? ` ${orphanCount} of them belong to members no longer in the file (renamed or deleted): Compare shows their text, and they stay until you discard them.`
                    : '';
                const choice = await vscode.window.showWarningMessage(
                    `"${name}" changed on disk since your unsaved edits were made. Your edits are kept; nothing was overwritten.${orphanNote}`,
                    'Keep My Edits', 'Compare', 'Discard My Edits');
                if (choice === 'Compare') {
                    await this.comparePendingEdits(document, edits);
                    continue;
                }
                if (choice === 'Keep My Edits') {
                    // Pending again over the new text (a save writes them over the blocks they touch);
                    // edits with no place in the file stay marked until they are discarded.
                    await this.pendingEditsStore.rebase(uriStr, document.getText());
                    this.postPendingState(uriStr, document, edits, orphanCount > 0);
                } else if (choice === 'Discard My Edits') {
                    const sure = await vscode.window.showWarningMessage(`Discard your unsaved edits to "${name}"?`, { modal: true }, 'Discard');
                    if (sure !== 'Discard') continue;
                    await this.pendingEditsStore.delete(uriStr);
                    this.postPendingState(uriStr, document, {}, false, true);
                }
                return;
            }
        } finally {
            this.conflictNotified.delete(uriStr);
        }
    }

    /**
     * Asks before a save writes pending edits that are in conflict with the file (R16, phase 3).
     * @param {any} document
     * @param {Object} edits The keyed pending-edit map.
     * @returns {Promise<boolean>} True to save them.
     */
    async confirmConflictSave(document, edits) {
        const name = path.basename(document.uri.fsPath);
        const orphanCount = Object.keys(orphanedEdits(document.getText(), edits)).length;
        const orphanNote = orphanCount ? ` ${orphanCount} edit(s) belong to members no longer in the file: they are not written, and stay pending.` : '';
        const choice = await vscode.window.showWarningMessage(
            `"${name}" changed on disk since these edits were made. Saving writes your edits over the blocks they touch; the other changes on disk are kept.${orphanNote}`,
            { modal: true }, 'Save My Edits', 'Compare');
        if (choice === 'Compare') await this.comparePendingEdits(document, edits);
        return choice === 'Save My Edits';
    }

    /**
     * After a save: the pending entry goes, except edits with no place in the file (their member was
     * renamed or deleted), which stay pending and are shown again as a conflict — a save never drops
     * an edit it could not write (R16 phase 3).
     * @param {string} uriStr
     * @param {any} document
     * @param {Array<Object>} records The records the save folded.
     * @returns {Promise<void>}
     */
    async keepOrphansAfterSave(uriStr, document, records) {
        const orphans = await this.pendingEditsStore.afterSave(uriStr, document.getText(), Array.isArray(records) ? records : []);
        if (Object.keys(orphans).length > 0) {
            this.postPendingState(uriStr, document, orphans, true);
            this.notifyPendingConflict(document);
        }
    }

    /**
     * Orchestrates webview panel configuration, loader initialization, and message handling.
     */
    resolveCustomTextEditor(document, webviewPanel, token) {
        const uriStr = document.uri.toString();
        let activeComponentId = 'root';
        this.activePanels.set(uriStr, webviewPanel);
        this.lastActivePanelUri = uriStr;

        // Notify that this file is now active
        if (this.options && typeof this.options.onActiveFileChange === 'function') {
            this.options.onActiveFileChange(document.uri);
        }

        const changeViewStateSubscription = webviewPanel.onDidChangeViewState(e => {
            if (this.onlineSource) this.onlineSource.panelVisible(uriStr, webviewPanel.visible);
            if (webviewPanel.active) {
                this.lastActivePanelUri = uriStr;
                if (this.options && typeof this.options.onActiveFileChange === 'function') {
                    // A retained webview does not reload its component when its tab becomes active
                    // again, so no fresh activeComponentChanged message follows this callback. Keep
                    // the last confirmed id here or tab-away/tab-back would reselect the file root.
                    this.options.onActiveFileChange(document.uri, activeComponentId);
                }
            }
        });

        // Keep webview context alive when hidden (switching tabs) - configured via provider registration options
        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.context.extensionUri, 'media')
            ]
        };

        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

        let isEditingFromWebview = false;

        // Track document changes to update webview
        const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.uri.toString() === document.uri.toString()) {
                const text = e.document.getText();
                if (!isEditingFromWebview && e.contentChanges.length > 0) {
                    // Changed from outside the webview (on disk by an agent or another tool, or by a
                    // tree command): pending edits whose blocks changed are kept as a conflict, never
                    // dropped or written over (R16, phase 3); edits on untouched blocks are rebased.
                    const conflictEdits = this.pendingEditsStore.conflict(uriStr, text);
                    if (conflictEdits) {
                        this.postPendingState(uriStr, e.document, conflictEdits, true);
                        this.notifyPendingConflict(e.document);
                        return;
                    }
                    this.pendingEditsStore.get(uriStr, text);
                }
                const parsed = parseTwinCatXml(text);
                if (parsed) {
                    /** @type {Object} */
                    const update = { type: 'update', data: parsed, isSelfEdit: isEditingFromWebview, version: this.stampText(uriStr, text, isEditingFromWebview) };
                    // Not a conflict (any more): the webview drops its conflict mark.
                    if (!isEditingFromWebview) update.conflict = false;
                    webviewPanel.webview.postMessage(update);
                }
            }
        });

        webviewPanel.onDidDispose(() => {
            this.activePanels.delete(uriStr);
            this.postedTexts.delete(uriStr);
            if (this.lastActivePanelUri === uriStr) this.lastActivePanelUri = null;
            changeDocumentSubscription.dispose();
            changeViewStateSubscription.dispose();
            if (this.onlineSource) this.onlineSource.panelClosed(uriStr);
        });

        // Handle messages from the webview
        const handleMessage = async message => {
            switch (message.type) {
                case 'ready': {
                    // Send initial document state to the webview
                    const text = document.getText();
                    const parsed = parseTwinCatXml(text);
                    if (parsed) {
                        // A file with compile problems that is opened fresh (a click on a Problems
                        // entry does exactly that) starts on its first problem — unless something
                        // asked for a specific place, which always wins.
                        const pending = this.pendingSelections.get(uriStr)
                            || (this.compileSource ? this.compileSource.openTarget(uriStr) : null);
                        const isAutoSync = this.context.globalState.get('twincat.isAutoSync', true);
                        // Edits in conflict with the file are shown as they were made, marked as a
                        // conflict (R16, phase 3: an agent wrote the file while this window was closed).
                        const conflictEdits = this.pendingEditsStore.conflict(uriStr, text);
                        const cachedEdits = conflictEdits || this.pendingEditsStore.get(uriStr, text);
                        const splitterRatio = this.context.globalState.get('twincat.splitterRatio', 50);
                        webviewPanel.webview.postMessage({
                            type: 'init',
                            filename: path.basename(document.fileName),
                            breadcrumb: breadcrumbFor(document.uri.fsPath, this.options && this.options.getProjectMap && this.options.getProjectMap()),
                            data: parsed,
                            selectId: pending ? (typeof pending === 'string' ? pending : pending.componentId) : 'root',
                            pendingRange: pending && typeof pending === 'object' ? pending.range : null,
                            pendingTargetWord: pending && typeof pending === 'object' ? pending.targetWord : null,
                            isAutoSync: isAutoSync,
                            cachedEdits: cachedEdits,
                            pendingConflict: !!conflictEdits,
                            version: this.stampText(uriStr, text),
                            splitterRatio: splitterRatio,
                            fileUri: uriStr,
                            compileDiagnostics: this.compileSource ? this.compileSource.paneDiagnostics(uriStr) : [],
                            compileRunning: this.compileRunning,
                            compileOptions: this.compileOptions,
                            xaeOptions: this.xaeOptions
                        });
                        if (conflictEdits) this.notifyPendingConflict(document);
                        if (this.onlineSource && this.onlineSource.isOnline()) {
                            webviewPanel.webview.postMessage({ type: 'online/state', online: true, note: '' });
                            // The Start/Stop PLC toggle next to Build follows the PLC state from here on.
                            webviewPanel.webview.postMessage({ type: 'online/plc', ...this.onlineSource.plcState() });
                        }
                        // Cleared by the webview's `selectionApplied` ack, not here: if the highlight
                        // never lands (the panes were not populated yet), dropping it now would leave
                        // nothing to retry with.
                    }
                    break;
                }
                case 'selectionApplied':
                    // The webview has actually highlighted the location, so the pending selection has
                    // done its job and must not be re-applied on a later open of the same file.
                    this.pendingSelections.delete(uriStr);
                    break;
                case 'compileDiagnosticsStale':
                    // The user edited a component: what the compiler said about it no longer holds.
                    if (this.compileSource && typeof message.componentId === 'string') {
                        this.compileSource.onComponentEdited(uriStr, message.componentId);
                    }
                    break;
                case 'activeComponentChanged':
                    // The webview is authoritative about which component actually loaded. In
                    // particular, openWith first activates the file (which reveals its root) and
                    // only then applies a pending definition/reference target. Revealing here makes
                    // the final Objects-tree selection the method/property/action/accessor rather
                    // than letting the earlier file activation win that race.
                    activeComponentId = message.componentId || 'root';
                    if (this.options && typeof this.options.onActiveFileChange === 'function') {
                        this.options.onActiveFileChange(document.uri, activeComponentId);
                    }
                    break;
                case 'saveSplitterRatio':
                    await this.context.globalState.update('twincat.splitterRatio', message.ratio);
                    for (const [panelUri, panel] of this.activePanels.entries()) {
                        if (panelUri !== uriStr) {
                            panel.webview.postMessage({
                                type: 'setSplitterRatio',
                                ratio: message.ratio
                            });
                        }
                    }
                    break;
                case 'toggleSyncMode':
                    // Save to globalState (persisted across restarts)
                    await this.context.globalState.update('twincat.isAutoSync', message.isAutoSync);
                    // Broadcast the change to all other active webviews
                    for (const panel of this.activePanels.values()) {
                        panel.webview.postMessage({
                            type: 'setSyncMode',
                            isAutoSync: message.isAutoSync
                        });
                    }
                    break;
                case 'updatePendingEdits':
                    // Cache unsaved edits for this file, fingerprinted against the document text
                    // they were captured from, so a window reload can restore them safely.
                    // A new entry is captured against the text the webview showed (its `version`), so an
                    // edit typed before an outside change reached the webview is still compared with it.
                    {
                        const current = document.getText();
                        const seen = this.textAt(uriStr, message.version) || current;
                        await this.pendingEditsStore.set(uriStr, message.pendingEdits, seen);
                        if (seen !== current) {
                            const conflictEdits = this.pendingEditsStore.conflict(uriStr, current);
                            if (conflictEdits) {
                                this.postPendingState(uriStr, document, conflictEdits, true);
                                this.notifyPendingConflict(document);
                            } else {
                                this.pendingEditsStore.get(uriStr, current);
                            }
                        }
                    }
                    break;
                case 'edit': {
                    // Update document content on change
                    const currentText = document.getText();
                    const newText = replaceComponentCdata(
                        currentText,
                        message.context,
                        message.blockType,
                        message.content
                    );
                    if (newText !== currentText) {
                        isEditingFromWebview = true;
                        try {
                            await updateDocument(document, newText);
                            const isAutoSync = this.context.globalState.get('twincat.isAutoSync', true);
                            if (isAutoSync) {
                                await document.save();
                            }
                        } catch (err) {
                            console.error(err);
                        } finally {
                            isEditingFromWebview = false;
                        }
                    }
                    break;
                }
                case 'sync-pending': {
                    // Apply all pending edits at once — after asking, when the file changed under them.
                    const conflictEdits = this.pendingEditsStore.conflict(uriStr, document.getText());
                    if (conflictEdits && Array.isArray(message.edits) && message.edits.length > 0 && !(await this.confirmConflictSave(document, conflictEdits))) {
                        this.postPendingState(uriStr, document, conflictEdits, true);
                        break;
                    }
                    let pendingText = pendingEditsCore.foldEdits(document.getText(), message.edits, replaceComponentCdata);
                    if (pendingText !== document.getText()) {
                        isEditingFromWebview = true;
                        try {
                            await updateDocument(document, pendingText);
                            await document.save();
                        } catch (err) {
                            console.error(err);
                        } finally {
                            isEditingFromWebview = false;
                        }
                    }
                    await this.keepOrphansAfterSave(uriStr, document, message.edits);
                    break;
                }
                case 'save': {
                    // Apply pending edits and save document — after asking, when the file changed under them.
                    const conflictEdits = this.pendingEditsStore.conflict(uriStr, document.getText());
                    if (conflictEdits && Array.isArray(message.edits) && message.edits.length > 0 && !(await this.confirmConflictSave(document, conflictEdits))) {
                        this.postPendingState(uriStr, document, conflictEdits, true);
                        break;
                    }
                    let saveText = pendingEditsCore.foldEdits(document.getText(), message.edits, replaceComponentCdata);
                    if (saveText !== document.getText()) {
                        isEditingFromWebview = true;
                        try {
                            await updateDocument(document, saveText);
                        } catch (err) {
                            console.error(err);
                        } finally {
                            isEditingFromWebview = false;
                        }
                    }
                    await this.keepOrphansAfterSave(uriStr, document, message.edits);
                    // Trigger native document save
                    try {
                        await document.save();
                    } catch (err) {
                        vscode.window.showErrorMessage(`Failed to save document: ${err.message}`);
                    }
                    break;
                }
                case 'custom/completions':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        let suggestions = [];
                        if (ctx) {
                            const abs = localToAbsolute(ctx.lineMap, message.componentId, message.pane, message.position.lineNumber, message.position.column);
                            if (abs) {
                                suggestions = await vscode.commands.executeCommand('twincat.lsp.queryCompletions', {
                                    code: ctx.stText,
                                    position: abs,
                                    fileUri: message.fileUri
                                });
                            }
                        }
                        webviewPanel.webview.postMessage({
                            type: 'custom/completionsResponse',
                            requestId: message.requestId,
                            suggestions: suggestions || []
                        });
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'custom/definition':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        let definition = null;
                        if (ctx) {
                            const abs = localToAbsolute(ctx.lineMap, message.componentId, message.pane, message.position.lineNumber, message.position.column);
                            if (abs) {
                                definition = await vscode.commands.executeCommand('twincat.lsp.queryDefinition', {
                                    code: ctx.stText,
                                    position: abs,
                                    fileUri: message.fileUri
                                });
                            }
                            // Resolve the answer to an exact (component, pane, local line) — see
                            // mapDefinition's doc comment in livePath.js for why.
                            definition = await mapDefinition(definition, createStResolver({ activeUri: message.fileUri, activeUnit: ctx, readFile }));
                        }
                        webviewPanel.webview.postMessage({
                            type: 'custom/definitionResponse',
                            requestId: message.requestId,
                            definition: definition
                        });
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'custom/references':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        let mapped = [];
                        let panes = [];
                        if (ctx) {
                            const abs = localToAbsolute(ctx.lineMap, message.componentId, message.pane, message.position.lineNumber, message.position.column);
                            if (abs) {
                                /** @type {any} */
                                const refs = await vscode.commands.executeCommand('twincat.lsp.queryReferences', {
                                    code: ctx.stText,
                                    position: abs,
                                    fileUri: message.fileUri
                                });

                                // Every reference — in this component, another component of this file, or
                                // another file entirely — is resolved to a (file, component, pane, local
                                // line) so the webview can render it in the peek. See
                                // collectPeekReferences's doc comment in livePath.js for the two-pass
                                // rationale shared with showExternalReferences.
                                const result = await collectPeekReferences(refs, {
                                    activeUri: message.fileUri,
                                    resolveSt: createStResolver({ activeUri: message.fileUri, activeUnit: ctx, readFile })
                                });
                                mapped = result.references;
                                panes = result.panes;
                            }
                        }
                        webviewPanel.webview.postMessage({
                            type: 'custom/referencesResponse',
                            requestId: message.requestId,
                            references: mapped,
                            panes: panes
                        });
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'custom/hover':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        let hover = null;
                        if (ctx) {
                            const abs = localToAbsolute(ctx.lineMap, message.componentId, message.pane, message.position.lineNumber, message.position.column);
                            if (abs) {
                                const raw = await vscode.commands.executeCommand('twincat.lsp.queryHover', {
                                    code: ctx.stText,
                                    position: abs,
                                    fileUri: message.fileUri
                                });
                                hover = mapHoverToLocal(/** @type {any} */ (raw), abs, message.position.lineNumber);
                            }
                        }
                        webviewPanel.webview.postMessage({
                            type: 'custom/hoverResponse',
                            requestId: message.requestId,
                            hover: hover
                        });
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                // Online monitoring (R15): see src/commands/onlineCommands.js. The webview never talks
                // ADS; it only reports its panes and asks.
                case 'online/visible':
                    if (this.onlineSource) await this.onlineSource.visible(uriStr, document, message).catch(err => console.error(err));
                    break;
                case 'online/write':
                    if (this.onlineSource) await this.onlineSource.write(uriStr, document, message).catch(err => console.error(err));
                    break;
                case 'online/addWatch':
                    if (this.onlineSource) await this.onlineSource.addWatch(uriStr, document, message).catch(err => console.error(err));
                    break;
                // Start / Stop PLC from the toolbar: the host checks the state and asks (a modal) itself.
                case 'online/plcControl':
                    if (this.onlineSource) await this.onlineSource.plcControl(message.action).catch(err => console.error(err));
                    break;
                case 'openDocumentationLink':
                    // Only the pragma catalogue's own documentation pages: the hover's links. Anything
                    // else a webview asks to open is ignored.
                    if (typeof message.url === 'string' && isDocumentationUrl(message.url)) {
                        vscode.env.openExternal(vscode.Uri.parse(message.url));
                    }
                    break;
                case 'custom/diagnostics':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        let mapped = [];
                        if (ctx) {
                            /** @type {any} */
                            const diagnostics = await vscode.commands.executeCommand('twincat.lsp.queryDiagnostics', {
                                code: ctx.stText,
                                fileUri: message.fileUri
                            });
                            // Map full-unit diagnostics back to per-component panes/lines.
                            mapped = mapDiagnosticsToLocal(diagnostics || [], ctx.lineMap);
                        }
                        webviewPanel.webview.postMessage({
                            type: 'custom/diagnosticsResponse',
                            requestId: message.requestId,
                            diagnostics: mapped
                        });
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'showExternalReferences':
                    try {
                        const ctx = assembleSt(document.getText(), message);
                        if (!ctx) break;
                        const abs = localToAbsolute(ctx.lineMap, message.componentId, message.pane, message.position.lineNumber, message.position.column);
                        if (!abs) break;
                        /** @type {any} */
                        const refs = await vscode.commands.executeCommand('twincat.lsp.queryReferences', {
                            code: ctx.stText,
                            position: abs,
                            fileUri: message.fileUri
                        }) || [];

                        // Resolve each reference to a file, component, line text and target word so it
                        // can be listed and navigated to — see listExternalReferences's doc comment in
                        // livePath.js for the per-reference line-split caching rationale.
                        const { items, searchedWord } = await listExternalReferences(
                            refs, createStResolver({ activeUri: message.fileUri, activeUnit: ctx, readFile }));

                        if (this.options && typeof this.options.showReferences === 'function') {
                            this.options.showReferences(searchedWord, items);
                        }
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'requestProjects':
                    // The webview asks once, on load, to decide whether to show the project picker.
                    webviewPanel.webview.postMessage({ type: 'projectList', projects: this.listProjects() });
                    break;
                case 'generate-st':
                    // `projectKeys` narrows to a chosen subset; absent/empty means every project.
                    await this.generateAllStFiles(message.projectKeys);
                    break;
                case 'setCompileOption':
                    // A Compile dropdown checkbox: only the two switches, only booleans.
                    if (this.compileOptionsSource && (message.key === 'generateCpp' || message.key === 'buildWithGpp') && typeof message.value === 'boolean') {
                        await this.compileOptionsSource.set(message.key, message.value);
                    } else {
                        webviewPanel.webview.postMessage({ type: 'compileOptions', options: this.compileOptions });
                    }
                    break;
                case 'setXaeOption':
                    // Build through XAE's checkbox (R14): only the window switch, only a boolean.
                    if (this.xaeSource && message.key === 'showWindow' && typeof message.value === 'boolean') {
                        await this.xaeSource.set('showWindow', message.value);
                    } else {
                        webviewPanel.webview.postMessage({ type: 'xaeOptions', options: this.xaeOptions });
                    }
                    break;
                case 'runXae':
                    // "Build through XAE" / "Build and Activate through XAE…": for the solution of THIS file's project.
                    if (this.xaeSource && typeof message.activate === 'boolean') {
                        await this.xaeSource.run(message.activate, document.uri.fsPath);
                    }
                    break;
                case 'compile-project':
                    // The Actions menu's Build item: the project that owns THIS file.
                    await this.compileProjectFor(document.uri.fsPath);
                    break;
                case 'openFile':
                    try {
                        const fileUri = vscode.Uri.parse(message.fileUri);
                        await vscode.commands.executeCommand('twincat.openComponent', fileUri, message.componentId || 'root', message.range, message.targetWord);
                    } catch (err) {
                        console.error(err);
                    }
                    break;
                case 'error':
                    console.error(`[TC Toolkit Webview Error]: ${message.message}\nStack: ${message.error}`);
                    vscode.window.showErrorMessage(`Webview Error: ${message.message}`);
                    break;
            }
        };
        // The messages that read or write the document and its pending edits run one at a time, in the
        // order they came (R16 phase 3): a keystroke that arrives while a save awaits must not be folded
        // into, or deleted by, that save. Language requests still run at once.
        let editQueue = Promise.resolve();
        webviewPanel.webview.onDidReceiveMessage((message) => {
            if (!message || !SERIAL_MESSAGES.has(message.type)) return handleMessage(message);
            const run = editQueue.then(() => handleMessage(message));
            editQueue = run.catch((err) => console.error(err));
            return run;
        });
    }

    /**
     * Generates HTML context containing Monaco configuration and Blob-worker setups.
     * @param {vscode.Webview} webview The webview instance.
     * @returns {string} Fully formed HTML text.
     */
    getHtmlForWebview(webview) {
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'editor.js'));
        const stylesUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'editor.css'));
        // Loaded ahead of editor.js, which registers the folding provider that calls into it. It is a
        // separate file because the extension host needs the same algorithm for plain `.st` files, and
        // with no build step a dual-mode module is the only way to keep one copy.
        const foldingUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'stFolding.js'));
        // Dual-mode pure modules editor.js consumes as globals (diagnosticMarkers, peekUri, pendingEditsCore) — same
        // reasoning as stFolding.js above: no build step, so one file that works both under Node and as a script tag.
        const diagnosticMarkersUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'diagnosticMarkers.js'));
        const peekUriUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'peekUri.js'));
        const pendingEditsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'pendingEdits.js'));
        // Dev-host-only instrumentation, inert unless the dev-host harness (test/devhost/run.js) sets
        // TCDEV_TEST=1, and `.vscodeignore`d so it never reaches the VSIX. It must load BEFORE
        // editor.js: it memoizes `acquireVsCodeApi`, which throws on a second call.
        const testHookUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'devHostTestHook.js'));
        const testHookTag = process.env.TCDEV_TEST === '1' ? `<script src="${testHookUri}"></script>` : '';

        const vsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'monaco-editor', 'vs'));
        // The worker's AMD baseUrl must be the directory that CONTAINS `vs/`, because Monaco's module
        // ids already start with `vs/`. Pointing it at `.../vs/` doubled the segment (`vs/vs/…`), so the
        // worker's NLS strings file 404'd ("Failed trying to load default language strings").
        const monacoBaseUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'monaco-editor'));
        const loaderUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'monaco-editor', 'vs', 'loader.js'));

        // Read workerMain.js content from the file system and base64-encode it
        let workerCodeBase64 = '';
        try {
            const workerPath = path.join(this.context.extensionPath, 'media', 'monaco-editor', 'vs', 'base', 'worker', 'workerMain.js');
            const workerCode = fs.readFileSync(workerPath, 'utf8');
            workerCodeBase64 = Buffer.from(workerCode).toString('base64');
        } catch (e) {
            console.error('Failed to read or encode workerMain.js:', e);
        }

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline' blob:; font-src ${webview.cspSource}; worker-src 'self' blob: data:;">
    <link href="${stylesUri}" rel="stylesheet">
    <script src="${loaderUri}"></script>
    <script>
        // Synchronously decode the base64-encoded worker code and create Blob URL
        const workerCode = atob('${workerCodeBase64}');
        const blob = new Blob([
            \`self.MonacoEnvironment = { baseUrl: '${monacoBaseUri}/' };\\n\` + workerCode
        ], { type: 'application/javascript' });
        const workerBlobUrl = URL.createObjectURL(blob);

        window.MonacoEnvironment = {
            getWorker: function(workerId, label) {
                return new Worker(workerBlobUrl);
            }
        };
        require.config({ paths: { 'vs': '${vsUri}' } });
        window.monacoReady = new Promise((resolve) => {
            require(['vs/editor/editor.main'], function() {
                resolve(monaco);
            });
        });
    </script>
</head>
<body>
    <!-- Diagnostic Error Overlay -->
    <div id="error-overlay" style="display: none; position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: var(--vscode-editor-background, #1e1e1e); color: var(--vscode-errorForeground, #f14c4c); padding: 24px; font-family: monospace; z-index: 99999; overflow: auto; border: 2px solid #E2001A;"></div>

    <div id="app">
        <!-- Top bar with object details and dropdown -->
        <!-- The header (user decision 2026-11-16, "native" look): one slim row in the theme's colours.
             Left: the extension's mark (tooltip: name and version), the breadcrumb (PLC project › folders ›
             object, editor.js renderBreadcrumb), the type tag (a red marker) and the component list.
             Right: quiet dot + text status items, the Build icon button and the Actions menu button. -->
        <header class="app-header">
            <span class="hdr-brand" id="hdr-brand" role="img" aria-label="TC Toolkit v${EXT_VERSION}" title="TC Toolkit v${EXT_VERSION}">${brandMarkSvg({ height: 13 })}</span>
            <nav class="hdr-crumbs" id="hdr-crumbs" aria-label="Location">
                <span class="crumb-path" id="crumb-path"><bdi id="crumb-path-text" dir="ltr"></bdi></span>
                <span class="crumb-sep" id="crumb-name-sep" aria-hidden="true" hidden>›</span>
                <h1 id="obj-name" class="crumb-name">MAIN</h1>
            </nav>
            <span id="obj-type" class="type-tag" title="Object type">POU</span>
            <select id="component-select" class="nav-select" aria-label="Component">
                <!-- populated dynamically -->
            </select>
            <div class="hdr-grow"></div>
            <div class="hdr-status" id="hdr-status">
                <span id="actions-indicators" class="actions-indicators" aria-live="polite" hidden>
                    <span id="build-indicator" class="tb-chip tb-chip-busy" hidden><span class="hdr-dot" aria-hidden="true"></span><span class="hdr-text">Building…</span></span>
                    <span id="plc-indicator" class="tb-chip" hidden><span class="hdr-dot" aria-hidden="true"></span><span class="hdr-text"></span></span>
                    <span id="online-note" class="tb-chip tb-chip-online" title="Online monitoring (TC Toolkit: Go Online)" hidden><span class="hdr-dot" aria-hidden="true"></span><span class="hdr-text"></span></span>
                    <span id="sync-mode-text" class="tb-chip tb-chip-warn" title="Manual Sync: edits are written on Ctrl+S (Actions → Auto Sync)" hidden><span class="hdr-dot" aria-hidden="true"></span><span class="hdr-text">Auto Sync</span></span>
                </span>
                <span class="tb-chip tb-chip-sync" id="save-status-item" title="Synced">${GLYPH_SYNC}<span id="save-status" class="status-indicator hdr-text">Synced</span></span>
            </div>
            <div class="hdr-vsep" aria-hidden="true"></div>
            <button id="build-btn" class="icon-btn build-btn" type="button" aria-label="Build" aria-describedby="build-btn-busy" title="Build (check with the IEC 61131-3 compiler)">${GLYPH_BUILD}</button>
            <span id="build-btn-busy" class="visually-hidden"></span>
            <!-- The Actions menu (user request 2026-11-16): every action and setting in one dropdown behind
                 the "Actions ▾" button. Built by ACTIONS_MENU_HTML. -->
            ${ACTIONS_MENU_HTML}
        </header>

        <!-- Main Workspace -->
        <div id="editor-container" class="editor-container">
            <!-- Declaration Pane -->
            <div id="pane-decl" class="editor-pane">
                <div class="pane-header">Declaration (Variables)</div>
                <div class="editor-wrapper">
                    <div id="editor-decl-container" style="width: 100%; height: 100%;"></div>
                </div>
            </div>

            <!-- Vertical Resizer Splitter -->
            <div id="pane-splitter" class="pane-splitter"></div>

            <!-- Implementation Pane -->
            <div id="pane-impl" class="editor-pane">
                <div class="pane-header">Implementation (Structured Text)</div>
                <div class="editor-wrapper">
                    <div id="editor-impl-container" style="width: 100%; height: 100%;"></div>
                </div>
            </div>
        </div>
    </div>
    <script src="${foldingUri}"></script>
    <script src="${diagnosticMarkersUri}"></script>
    <script src="${peekUriUri}"></script>
    <script src="${pendingEditsUri}"></script>
    ${testHookTag}
    <script src="${scriptUri}"></script>
</body>
</html>`;
    }
    /**
     * The workspace's PLC projects, for the webview's Generate-ST picker.
     * @returns {Array<{key: string, label: string}>} `[]` when there are fewer than two projects,
     *   so the webview shows the plain Generate ST item rather than a one-entry picker.
     */
    listProjects() {
        const projectMap = this.options && this.options.getProjectMap && this.options.getProjectMap();
        if (!projectMap || projectMap.projects.size < 2) return [];
        return projectMap.keys()
            .map(key => ({ key, label: projectMap.displayName(key) }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    /**
     * Writes an `.st` for every object of the selected PLC projects, project-aware: each project's
     * objects go into that project's own directory, `<project dir>/ST_Files/<path in the project>.st`,
     * so two projects that share an object path never overwrite each other and nothing lands in the
     * workspace's top-level folder (see stOutputPath.js). Files belonging to no `.plcproj` (loose
     * `.st`, orphan XML) are not emitted.
     *
     * Reads and writes go through Node's `fs`, not `vscode.workspace.fs`: these are always local
     * project paths (the project map itself is fs-based), and a burst of several hundred writes
     * through the editor's file service was rejected with "Canceled" on a real multi-project
     * workspace.
     * @param {string[]} [projectKeys] Project keys to export; absent/empty exports every project.
     * @returns {Promise<{successCount: number, failCount: number}|undefined>} The counts of a
     *   project-aware run; undefined when there was no workspace or the mirror fallback ran.
     */
    async generateAllStFiles(projectKeys) {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders) {
            vscode.window.showErrorMessage('No active workspace folder found.');
            return;
        }
        const projectMap = this.options && this.options.getProjectMap && this.options.getProjectMap();

        // No `.plcproj` anywhere (a bare folder of TwinCAT files): fall back to the flat
        // workspace-relative mirror, so those users are not left with nothing to export.
        if (!projectMap || projectMap.projects.size === 0) {
            await this._generateWorkspaceMirror(vscode.Uri.joinPath(workspaceFolders[0].uri, 'ST_Files'));
            return;
        }

        const wanted = Array.isArray(projectKeys) && projectKeys.length
            ? new Set(projectKeys)
            : new Set(projectMap.keys());

        let successCount = 0;
        let failCount = 0;
        /** @type {any} */
        let firstError = null;
        /** @type {string[]} */
        const warnings = [];
        /** @type {string[]} */
        const exportedDirs = [];
        for (const key of projectMap.keys()) {
            if (!wanted.has(key)) continue;
            const project = projectMap.get(key);
            if (!project) continue;
            exportedDirs.push(project.dir);
            // objectFiles maps a normalized key → the file's real on-disk path (correct casing).
            // Two passes: parse the whole project first, so a struct that EXTENDS a struct from
            // another file can be flattened from the project's own definitions.
            /** @type {Array<{ filePath: string, parsed: any, error: any }>} */
            const entries = [];
            for (const filePath of project.objectFiles.values()) {
                // An output of an earlier run is never an input, wherever its ST_Files folder is.
                if (isUnderStFiles(filePath)) continue;
                try {
                    entries.push({ filePath, parsed: parseTwinCatXml(await fs.promises.readFile(filePath, 'utf8')), error: null });
                } catch (err) {
                    entries.push({ filePath, parsed: null, error: err });
                }
            }
            const structs = collectStructDefinitions(entries.map(e => e.parsed));
            for (const { filePath, parsed, error } of entries) {
                try {
                    if (error) throw error;
                    if (!parsed) continue;
                    const { stText, warnings: fileWarnings } = convertXmlToSt(parsed, { structs });
                    const outPath = stOutputPath(project.dir, filePath);
                    await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
                    await fs.promises.writeFile(outPath, stText, 'utf8');
                    warnings.push(...fileWarnings); // only for files actually written
                    successCount++;
                } catch (err) {
                    console.error(`Failed to generate ST for ${filePath}:`, err);
                    if (!firstError) firstError = err;
                    failCount++;
                }
            }
        }

        reportGenerateResult(successCount, failCount, warnings, exportedDirs.length === 1
            ? `${path.basename(exportedDirs[0])}/ST_Files`
            : "each project's ST_Files folder", firstError);
        this._afterStFilesWritten();
        return { successCount, failCount };
    }

    /**
     * Tells the host a Generate ST run has finished writing, so the Objects tree refreshes ONCE: the
     * file watcher deliberately ignores every individual event under `ST_Files` (one per file).
     */
    _afterStFilesWritten() {
        const done = this.options && this.options.onStFilesWritten;
        if (typeof done === 'function') {
            try { done(); } catch (e) { console.error('onStFilesWritten failed:', e); }
        }
    }

    /**
     * The pre-project-aware behaviour, kept for workspaces with no `.plcproj`: mirror every TwinCAT
     * object into `ST_Files/<workspace-relative path>.st`.
     * @param {vscode.Uri} targetDir The `ST_Files` directory.
     */
    async _generateWorkspaceMirror(targetDir) {
        const files = await vscode.workspace.findFiles('**/*.{TcPOU,TcIO,TcGVL,TcDUT,TcTLEO,tcpou,tcio,tcgvl,tcdut,tctleo}');
        let successCount = 0;
        let failCount = 0;
        /** @type {any} */
        let firstError = null;
        /** @type {string[]} */
        const warnings = [];
        // Two passes, as in generateAllStFiles: parse everything first to collect struct definitions.
        /** @type {Array<{ fileUri: vscode.Uri, relPath: string, parsed: any, error: any }>} */
        const entries = [];
        for (const fileUri of files) {
            const relPath = vscode.workspace.asRelativePath(fileUri, false);
            if (isUnderStFiles(relPath)) continue;
            try {
                const fileData = await vscode.workspace.fs.readFile(fileUri);
                entries.push({ fileUri, relPath, parsed: parseTwinCatXml(Buffer.from(fileData).toString('utf8')), error: null });
            } catch (err) {
                entries.push({ fileUri, relPath, parsed: null, error: err });
            }
        }
        const structs = collectStructDefinitions(entries.map(e => e.parsed));
        for (const { fileUri, relPath, parsed, error } of entries) {
            try {
                if (error) throw error;
                if (!parsed) continue;
                const { stText, warnings: fileWarnings } = convertXmlToSt(parsed, { structs });
                const ext = path.extname(relPath);
                const outFileUri = vscode.Uri.joinPath(targetDir, path.dirname(relPath), `${path.basename(relPath, ext)}.st`);
                await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(outFileUri, '..'));
                await vscode.workspace.fs.writeFile(outFileUri, Buffer.from(stText, 'utf8'));
                warnings.push(...fileWarnings); // only for files actually written
                successCount++;
            } catch (err) {
                console.error(`Failed to generate ST for ${fileUri.fsPath}:`, err);
                if (!firstError) firstError = err;
                failCount++;
            }
        }
        reportGenerateResult(successCount, failCount, warnings, 'the "ST_Files" folder', firstError);
        this._afterStFilesWritten();
    }
}

module.exports = {
    TwinCatCustomEditorProvider
};
