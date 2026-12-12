/**
 * @file extension.js
 * @description Main entry point and orchestration controller for the TC Toolkit VS Code extension.
 */

const vscode = require('vscode');
const path = require('path');

// Import modular components
const { registerLspBridgeCommands } = require('./src/commands/lspBridgeCommands');
const { registerLibraryCommands } = require('./src/commands/libraryCommands');
const { registerObjectCommands, applyXmlEdit, readXmlText, writeXmlText } = require('./src/commands/objectCommands');
const { registerObjectInsertCommands } = require('./src/commands/objectInsertCommands');
const { registerClipboardCommands } = require('./src/commands/clipboardCommands');
const { registerRenameCommands } = require('./src/commands/renameCommands');
const { registerStartCommands } = require('./src/commands/startCommands');
const { registerCompileCommands } = require('./src/commands/compileCommands');
const { registerXaeShellCommands } = require('./src/commands/xaeShellCommands');
const { registerXaeBuildCommands } = require('./src/commands/xaeBuildCommands');
const { registerGppCommands } = require('./src/commands/gppCommands');
const { registerOnlineCommands } = require('./src/commands/onlineCommands');
const { registerMcpCommands } = require('./src/commands/mcpCommands');
const { registerStDiffCommands } = require('./src/commands/stDiffCommands');
const { registerTestCommands } = require('./src/commands/testCommands');
const { registerLibraryReferenceCommands } = require('./src/commands/libraryReferenceCommands');
const { registerLibraryInstallCommands } = require('./src/commands/libraryInstallCommands');
const { defaultMsys2RootCache } = require('./src/msys2Detect');
const { registerCppToolsProvider } = require('./src/commands/cppToolsCommands');
const { migrateSettings } = require('./src/settingsMigration');
const { TwinCatDragAndDropController } = require('./src/treeDragAndDrop');
const { TwinCatCustomEditorProvider } = require('./src/customEditorProvider');
const { TwinCatTreeDataProvider } = require('./src/treeDataProvider');
const { TwinCatReferencesProvider } = require('./src/referencesProvider');
const { TwinCatLibraryTreeDataProvider } = require('./src/libraryTreeProvider');
const { stubPacksFor } = require('./src/core/stubPacks');
const { withStubTypes, catalogLibraryNames } = require('./src/core/stubCatalog');
// Lives under media/ because the webview loads it with a <script> tag; it is written to require()
// cleanly as well so both editors fold ST identically from one copy of the algorithm.
const stFolding = require('./media/stFolding');
const { createDebouncer } = require('./src/util/debounce');
const { isIndexInputFile, createOwnWriteGate } = require('./src/indexInputs');
const { TWINCAT_EDITOR_EXTS, TWINCAT_WATCH_EXTS, TWINCAT_XML_EXTS, isWatchEventRelevant, isGeneratedOutputEvent } = require('./src/twincatWorkspace');
const { stateDir: unsavedStateDir, pruneDeadStates } = require('./src/core/unsavedEdits');
const { createUnsavedEditsPublisher } = require('./src/unsavedEditsPublisher');
const { presenceDir, prunePresence, createPresencePublisher } = require('./src/core/windowPresence');
const { confirmDir } = require('./src/core/xaeConfirm');
const { createXaeConfirmResponder } = require('./src/xaeConfirmResponder');
const { LanguageClient, TransportKind, State } = require('vscode-languageclient/node');

let client;
/** Online monitoring (R15); closed by deactivate(). @type {{dispose: () => Promise<void>}|null} */
let online = null;

/**
 * Quiet period for the `.plcproj` watcher, in milliseconds. src/plcProjHelper.js rewrites the
 * `.plcproj` on every Objects-tree create/delete, and each rewrite used to trigger a FULL workspace
 * re-index — every project, every library archive — so adding three methods in a row paid for three
 * whole scans. Long enough to swallow a burst of those writes, short enough that a library added in
 * TwinCAT still shows up as soon as the user looks.
 * @type {number}
 */
const PLCPROJ_REINDEX_DEBOUNCE_MS = 400;

/**
 * Quiet period for `.tmc` / `library-signatures.xml` watcher events, in milliseconds, before they are
 * handed to the `.plcproj` re-index debouncer. Longer than the `.plcproj` window: one TwinCAT build
 * rewrites the `.tmc` of every project it builds, often seconds apart, and all of them must land in
 * ONE full scan.
 * @type {number}
 */
const INDEX_INPUT_REINDEX_DEBOUNCE_MS = 1500;

/** Quiet period after the last watcher event under an `ST_Files` folder before the Objects tree refreshes. */
const ST_FILES_REFRESH_DEBOUNCE_MS = 500;

/**
 * Activates the extension. Sets up providers, watches workspace changes, and registers commands.
 * @param {vscode.ExtensionContext} context The extension context.
 */
function activate(context) {
    // Move values from the old `twincat.*` setting keys to `tcToolkit.*` before anything writes the
    // new keys (the XAE Shell auto-fill below waits for it). Not awaited, and it never rejects; a
    // reader that ran first sees the change through onDidChangeConfiguration.
    const settingsMigrated = migrateSettings({
        getConfiguration: (section, scope) => /** @type {any} */ (vscode.workspace.getConfiguration(section, /** @type {any} */ (scope))),
        workspaceFolders: vscode.workspace.workspaceFolders || [],
        ConfigurationTarget: vscode.ConfigurationTarget
    });

    // References results view (populated when the user runs Find All References in the editor).
    const referencesProvider = new TwinCatReferencesProvider();
    const referencesView = vscode.window.createTreeView('twincatReferences', { treeDataProvider: referencesProvider });
    context.subscriptions.push(referencesView);

    const showReferences = (targetWord, items) => {
        referencesProvider.setReferences(targetWord, items);
        vscode.commands.executeCommand('setContext', 'twincat.hasReferences', items && items.length > 0);
        if (items && items.length > 0 && referencesProvider.roots.length > 0) {
            referencesView.title = `PLC References (${referencesProvider.total})`;
            // Reveal, but never focus. This runs *while Monaco is opening its peek widget* inside the
            // webview — the webview posts `showExternalReferences` from within provideReferences — so
            // focusing the panel here pulled focus out of the webview and the peek was destroyed before
            // the user ever saw it. The panel is the secondary surface; the peek is the one the user
            // asked for.
            //
            // focus:false still brings the view to the front: VS Code's $reveal opens the view
            // (switching the panel to this tab, and opening the panel if it is closed) and only then
            // decides whether to focus it. That is what makes the results visible when the panel was
            // sitting on Terminal or Problems.
            //
            // Expansion is reveal-driven — every root is revealed with expand: 2 (file -> component;
            // occurrences are leaves) — instead of the nodes claiming collapsibleState Expanded: a
            // refresh racing a reveal could leave a group's children unfetched, an arrow that expands
            // to nothing (real user report). reveal serializes against the pending refresh. The roots
            // are walked in reverse so the final reveal — roots[0], the only selected one — leaves the
            // viewport scrolled to the first group.
            //
            // A rejection here means the results are on screen nowhere, so it must not be silent —
            // reveal() rejects outright if the provider has no getParent(), which is exactly how this
            // went unnoticed before.
            (async () => {
                try {
                    const roots = referencesProvider.roots;
                    for (let i = roots.length - 1; i >= 1; i--) {
                        await referencesView.reveal(roots[i], { select: false, focus: false, expand: 2 });
                    }
                    await referencesView.reveal(roots[0], { focus: false, expand: 2 });
                } catch (err) {
                    console.error('TC Toolkit: could not reveal the References view', err);
                }
            })();
        }
    };

    context.subscriptions.push(
        vscode.commands.registerCommand('twincat.clearReferences', () => {
            referencesProvider.clear();
            vscode.commands.executeCommand('setContext', 'twincat.hasReferences', false);
        })
    );

    // Extension-host copy of the project partition (the LSP's copy lives in the other process and
    // is not reachable from here). The sibling solution model is presentation-only and follows the
    // `.sln`/`.tsproj`/`.xti` chain for the Objects tree. Both rebuild on activation and relevant
    // project-structure changes; only `.plcproj` changes trigger an LSP reindex below.
    const { createProjectMap } = require('./src/lsp/projectMap');
    const { createSolutionMap } = require('./src/solutionMap');
    const { createProjectStatusBar } = require('./src/projectStatusBar');
    let hostProjectMap = null;
    let hostSolutionMap = null;
    /**
     * Rebuilds the extension host's project partition and solution presentation hierarchy.
     */
    const refreshProjectMap = () => {
        const folders = vscode.workspace.workspaceFolders || [];
        hostProjectMap = createProjectMap(folders.map(f => f.uri.fsPath));
        hostSolutionMap = createSolutionMap(folders.map(f => f.uri.fsPath), hostProjectMap);
        // `twincat.hasPlcProject` shows the PLC Objects view's title buttons (Build through XAE, Go
        // Online, …). Every rebuild re-sets it, so a `.plcproj` created or deleted later flips it too.
        const hasPlcProject = !!(hostProjectMap && hostProjectMap.projects && hostProjectMap.projects.size > 0);
        Promise.resolve(vscode.commands.executeCommand('setContext', 'twincat.hasPlcProject', hasPlcProject)).catch(() => { /* no context in tests */ });
    };
    refreshProjectMap();
    // Declared before revealUri (next) is defined: revealUri calls projectStatusBar.refresh() on
    // every invocation, including the synchronous "reveal the already-open active editor" call
    // below (~line 133) that runs before the tree/editor-provider setup further down — constructing
    // this any later would reference projectStatusBar before its declaration executes.
    const projectStatusBar = createProjectStatusBar(context, () => hostProjectMap);

    let treeView;
    let treeProvider;
    // Assigned further down (it needs the LSP client closure), but referenced here: revealUri is the
    // single hook every activation goes through, and the Libraries view scopes to the active file's
    // project the same way the status bar labels it.
    let libraryProvider;
    /** @type {{uri: vscode.Uri, componentId: string} | null} Last TwinCAT target revealUri was asked for. */
    let lastRevealTarget = null;
    const revealUri = async (uri, componentId = 'root') => {
        // Runs for every active-file change (custom-editor webview activation AND plain text
        // editors), independent of the tree-reveal eligibility check below, so switching to a
        // non-TwinCAT file correctly hides the indicator rather than leaving it showing the
        // previously active project.
        projectStatusBar.refresh(uri);
        // Cheap and idempotent: it only invalidates the catalog when the owning PROJECT changes, so
        // switching between two files of one project costs nothing (see setActiveFile).
        if (libraryProvider) libraryProvider.setActiveFile(uri);
        if (!treeView) return;
        const ext = path.extname(uri.fsPath).toLowerCase();
        if (!TWINCAT_EDITOR_EXTS.has(ext)) {
            return;
        }
        // Remembered even when the view is hidden, so showing the view later lands on this target.
        lastRevealTarget = { uri, componentId };
        // TreeView.reveal SHOWS a hidden view. With the Objects view in its own Activity Bar
        // container, an unconditional reveal would pull the sidebar away from the Explorer (or
        // Search, or Source Control) every time a TwinCAT file is activated. So the tree follows the
        // active file only while it is visible, and catches up when it becomes visible (below).
        if (!treeView.visible) return;

        try {
            const item = await treeProvider.getRevealItem(uri, componentId);
            await treeView.reveal(item, { select: true, focus: false, expand: true });
        } catch (err) {
            // Ignore error
        }
    };

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor && editor.document) {
                revealUri(editor.document.uri);
                // A plain text editor is now the most recent place the user typed, so an insert must
                // no longer go to a TwinCAT webview they have left (see insertTextIntoActivePanel).
                provider.clearLastActivePanel();
            }
        })
    );

    // Reveal active text editor immediately if open
    if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document) {
        revealUri(vscode.window.activeTextEditor.document.uri);
    }

    /** This window's unsaved edits, published for the MCP server (created below, after the provider). */
    let unsavedPublisher = null;
    const provider = new TwinCatCustomEditorProvider(context, {
        showReferences,
        onPendingEditsChanged: () => { if (unsavedPublisher) unsavedPublisher.changed(); },
        onActiveFileChange: revealUri,
        // Re-read on every call: a `.plcproj` edit rebuilds the map (same contract as the tree/status bar).
        getProjectMap: () => hostProjectMap,
        // One Objects-tree refresh after a Generate ST run: the watcher ignores each ST_Files event.
        onStFilesWritten: () => { if (treeProvider) treeProvider.refresh(); }
    });

    // Push a single TwinCAT file's raw XML to the LSP so it can build a real-range symbol node.
    const indexFileOnLsp = async (uri) => {
        if (!client) return;
        try {
            const bytes = await vscode.workspace.fs.readFile(uri);
            const xml = Buffer.from(bytes).toString('utf8');
            await client.sendRequest('custom/indexXmlDocument', {
                fileUri: uri.toString(),
                xml: xml
            });
        } catch (e) {
            console.error('Failed to index XML document on LSP server:', e);
        }
    };

    // Initialize and start custom LSP server
    const serverModule = context.asAbsolutePath(path.join('src', 'lsp', 'server.js'));
    const serverOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: {
            module: serverModule,
            transport: TransportKind.ipc,
            options: { execArgv: ['--nolazy', '--inspect=6009'] }
        }
    };
    const clientOptions = {
        documentSelector: [{ scheme: 'file', language: 'twincat-st' }],
        synchronize: {
            fileEvents: vscode.workspace.createFileSystemWatcher('**/*.st')
        },
        // Where the server persists decoded library-archive names between sessions (R6): this
        // extension's own global storage, on this machine only — never the workspace, the repo or the
        // VSIX. The server creates the directory on its first write.
        initializationOptions: {
            archiveCacheDir: context.globalStorageUri ? context.globalStorageUri.fsPath : ''
        }
    };
    client = new LanguageClient(
        'twincatStLsp',
        'TC Toolkit Language Server',
        serverOptions,
        clientOptions
    );
    client.start();

    /**
     * Runs an indexing round-trip under the status-bar progress indicator.
     *
     * The indicator covers the WHOLE scan (the barrier resolves when every project is indexed). The
     * server indexes one project at a time in the background (R6) and answers a request as soon as
     * that request's own project is ready, so language features in an open file usually work before
     * the indicator goes away. `ProgressLocation.Window` is the status-bar spot language servers
     * conventionally use; `Notification` would put a popup on screen every time a window opens.
     *
     * The progress is still INDETERMINATE — no "3 of 8": the server reports no per-project progress
     * to the host yet, and a fabricated percentage would be a worse lie than a spinner.
     *
     * `Promise.resolve` wraps the Thenable withProgress returns, so callers get a real Promise with
     * `.catch` rather than a bare `.then`.
     * @param {string} title Status-bar text.
     * @param {() => Thenable<any>} task The work to run while the indicator is up.
     * @returns {Promise<any>} The task's result.
     */
    const withIndexingProgress = (title, task) => Promise.resolve(
        vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, () => task())
    );

    // Starting, indexing and stopped/crashed used to be ONE silence: language features simply did
    // nothing, and there was no way to tell "wait a moment" from "this is broken" — a distinction
    // that cost a day of hunting a bug that was not there. The progress indicator above covers
    // indexing; this covers the other two. client.onDidChangeState has existed all along and was
    // never wired up.
    const lspStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    context.subscriptions.push(lspStatus);
    context.subscriptions.push(
        client.onDidChangeState(e => {
            if (e.newState === State.Running) {
                lspStatus.hide();
            } else if (e.newState === State.Starting) {
                lspStatus.text = '$(sync~spin) TC Toolkit: starting…';
                lspStatus.tooltip = 'The TC Toolkit language server is starting.';
                lspStatus.show();
            } else {
                // Stopped. Reached by a crash and by the clean shutdown in deactivate() alike; the
                // item is disposed with the extension, so the shutdown case is never seen for long.
                lspStatus.text = '$(warning) TC Toolkit: language server stopped';
                lspStatus.tooltip = 'The TC Toolkit language server is not running: completion, go to '
                    + 'definition, references and diagnostics are unavailable. Reload the window to restart it.';
                lspStatus.show();
                console.error('TC Toolkit: the language server stopped.');
            }
        })
    );

    // Folding for plain `.st` files opened in VS Code's own editor, from the same module the webview
    // panes use. Without it these files keep VS Code's indentation folding and both defects that came
    // with it: an unmatched `{endregion}` truncating the enclosing VAR fold, and an unindented line
    // under an indented VAR body growing a fold arrow of its own. The language configuration's region
    // markers are inert while this is registered — a range provider replaces the indentation one — and
    // are kept as the declarative fallback. See media/stFolding.js.
    context.subscriptions.push(
        vscode.languages.registerFoldingRangeProvider({ language: 'twincat-st' }, {
            provideFoldingRanges(document) {
                const lines = [];
                for (let i = 0; i < document.lineCount; i++) lines.push(document.lineAt(i).text);
                return stFolding.computeFoldingRanges(lines).map(r => new vscode.FoldingRange(
                    // VS Code's FoldingRange is 0-based; stFolding speaks the 1-based line numbers
                    // Monaco's provider API wants.
                    r.start - 1,
                    r.end - 1,
                    r.kind === 'region' ? vscode.FoldingRangeKind.Region : undefined
                ));
            }
        })
    );

    // Push diagnostics configuration to the LSP, and keep it in sync with settings changes.
    const sendDiagnosticsConfig = () => {
        if (!client) return;
        const cfg = vscode.workspace.getConfiguration('tcToolkit.diagnostics');
        client.sendRequest('custom/setDiagnosticsConfig', {
            memberAccess: cfg.get('memberAccess', true),
            callArguments: cfg.get('callArguments', true),
            declarationTypes: cfg.get('declarationTypes', false),
            typeCompatibility: cfg.get('typeCompatibility', true)
        }).catch(e => console.error('Failed to set diagnostics config on LSP server:', e));
    };
    const refreshOpenDiagnostics = () => {
        for (const panel of provider.activePanels.values()) panel.webview.postMessage({ type: 'refreshDiagnostics' });
    };

    // The stub packs of the libraries the open projects reference (R23), by the same two settings as the unit
    // tests and the Libraries view.
    const stubPacksForCatalog = (catalog) => {
        const testConfig = vscode.workspace.getConfiguration('tcToolkit.tests');
        return stubPacksFor(catalogLibraryNames(catalog), {
            mode: String(testConfig.get('libraryStubs', 'download') || 'download'),
            folder: String(testConfig.get('libraryStubsFolder', '') || '')
        });
    };
    // Hand them to the language server, for completion and the syntax check. It keeps them for later scans, so
    // this runs after the first index and whenever the references or the settings may have changed. The packs may
    // have to be downloaded, so nothing waits for it; the latest call wins.
    let stubSend = 0;
    const sendLibraryStubs = async () => {
        if (!client) return;
        const mine = ++stubSend;
        try {
            const response = await client.sendRequest('custom/libraries', {});
            const { files } = await stubPacksForCatalog((response && response.libraries) || []);
            if (mine !== stubSend) return;
            await client.sendRequest('custom/setLibraryStubs', { files: Object.fromEntries(files) });
            refreshOpenDiagnostics();
        } catch (e) {
            console.error('Failed to give the language server the library stubs:', e);
        }
    };
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('tcToolkit.diagnostics')) {
                sendDiagnosticsConfig();
                // Re-run diagnostics in open webviews so the change takes effect immediately.
                refreshOpenDiagnostics();
            }
            if (e.affectsConfiguration('tcToolkit.tests.libraryStubs') || e.affectsConfiguration('tcToolkit.tests.libraryStubsFolder')) sendLibraryStubs();
        })
    );

    // Wait for the LSP's initial workspace index. This is a BARRIER, not a rebuild request: the
    // server already indexes the workspace folders in onInitialize, and everything below only needs
    // to happen *after* that index exists. Sending `custom/reindex` here — which means "the data
    // changed, rebuild unconditionally" — made every startup pay for the whole scan a second time
    // (~35 s cold on an eight-project folder). `custom/indexReady` says what this actually wants; the
    // fallback keeps a server that predates it working, since it is only the barrier either way.
    if (client) {
        const folders = vscode.workspace.workspaceFolders || [];
        const folderUris = folders.map(f => f.uri.toString());
        withIndexingProgress('TC Toolkit: indexing…', () =>
            client.sendRequest('custom/indexReady', { folders: folderUris })
                .catch(() => client.sendRequest('custom/reindex', { folders: folderUris }))
        ).then(() => {
            sendDiagnosticsConfig();
            // The library catalog is a product of that index — refresh the view with it, so the
            // two can never disagree about which libraries the project references.
            libraryProvider.refresh();
            sendLibraryStubs();
        }).catch(e => console.error('Failed to trigger LSP re-index:', e));
    }

    // The files with unsaved edits in this window (pending Manual Sync edits, dirty PLC object and
    // .plcproj documents), published for the MCP server, which refuses to write them (R16, phase 3).
    // Written only while something is unsaved; src/core/unsavedEdits.js has the format and stale rule.
    const unsavedDir = unsavedStateDir();
    try { pruneDeadStates(unsavedDir); } catch (e) { /* best effort */ }
    const isProtectedFile = (fsPath) => TWINCAT_XML_EXTS.has(path.extname(fsPath).toLowerCase()) || /\.plcproj$/i.test(fsPath);
    unsavedPublisher = createUnsavedEditsPublisher({
        dir: unsavedDir,
        window: () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath).join(', ') || 'a window with no folder open',
        collect: () => {
            /** @type {Map<string, 'pending'|'dirty'>} */
            const files = new Map();
            for (const u of provider.pendingEditsStore.uris()) {
                const uri = vscode.Uri.parse(u);
                if (uri.scheme === 'file') files.set(uri.fsPath, 'pending');
            }
            for (const d of vscode.workspace.textDocuments) {
                if (d.isDirty && d.uri.scheme === 'file' && isProtectedFile(d.uri.fsPath) && !files.has(d.uri.fsPath)) files.set(d.uri.fsPath, 'dirty');
            }
            return [...files].map(([p, reason]) => ({ path: p, reason }));
        },
        log: (line) => console.warn(line)
    });
    const publishUnsaved = () => { if (unsavedPublisher) unsavedPublisher.changed(); };
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(publishUnsaved),
        vscode.workspace.onDidSaveTextDocument(publishUnsaved),
        vscode.workspace.onDidCloseTextDocument(publishUnsaved),
        { dispose: () => { if (unsavedPublisher) unsavedPublisher.dispose(); unsavedPublisher = null; } }
    );
    publishUnsaved();

    try { startXaeConfirmation(context); } catch (e) { console.warn(`XAE confirmation could not start: ${e && e.message}`); }

    // Register custom editor provider
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider('twincat.xmlViewer', provider, {
            webviewOptions: {
                retainContextWhenHidden: true
            }
        })
    );

    // Register tree view provider. Drag & drop logic lives entirely in the controller (and the
    // pure matrix under it) — extension.js only supplies its dependencies.
    treeProvider = new TwinCatTreeDataProvider(() => hostProjectMap, () => hostSolutionMap);
    treeView = vscode.window.createTreeView('twincatExplorer', {
        treeDataProvider: treeProvider,
        dragAndDropController: new TwinCatDragAndDropController({ treeProvider })
    });
    context.subscriptions.push(treeView);
    // revealUri skips a hidden view; when the view is shown, bring it to the file (and component)
    // that is active now.
    context.subscriptions.push(treeView.onDidChangeVisibility((e) => {
        if (e.visible && lastRevealTarget) {
            revealUri(lastRevealTarget.uri, lastRevealTarget.componentId);
        }
    }));

    // "PLC Libraries" view: the .plcproj's libraries, listed under the namespace the code must
    // use — they are frequently different names. The catalog lives in the LSP (it falls out of the
    // library index), so the provider is handed a closure over the client rather than the client.
    // The view scopes to the active file's project, and says so in its description — so it is also
    // handed the partition and a writer for that description (the view handle lives here, not there).
    let libraryView;
    libraryProvider = new TwinCatLibraryTreeDataProvider(
        (method, params) => (client ? client.sendRequest(method, params) : Promise.resolve([])),
        {
            getProjectMap: () => hostProjectMap,
            setDescription: (text) => {
                // undefined, not '': VS Code renders an empty string as a stray separator.
                if (libraryView) libraryView.description = text || undefined;
            },
            // What a library lacks locally (all of it in a fresh clone with no _Libraries or .tmc; whatever the
            // project does not use otherwise) comes from its stub pack until the real one is known, under the same setting that gives unit tests their packs (R23).
            addStubTypes: async (catalog) => {
                return withStubTypes(catalog, (await stubPacksForCatalog(catalog)).files);
            }
        }
    );
    libraryView = vscode.window.createTreeView('twincatLibraries', {
        treeDataProvider: libraryProvider
    });
    context.subscriptions.push(libraryView);
    // The first revealUri already ran (above, for an editor that was open at activation) while
    // libraryProvider was still undefined, so seed the scope from the active editor here. Without
    // this the view opens on the union until the user switches files. A custom-editor tab needs no
    // seeding: resolveCustomTextEditor fires onActiveFileChange after this point.
    if (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document) {
        libraryProvider.setActiveFile(vscode.window.activeTextEditor.document.uri);
    }

    // "PLC Libraries" view commands: refresh, regenerate signatures (drives TwinCAT), copy
    // namespace / qualified name, and insert a symbol at the caret.
    // Update Library Definitions writes library-signatures.xml and then re-indexes itself; this gate
    // keeps the watcher below from answering that write with a second full scan.
    const ownIndexWrites = createOwnWriteGate();
    registerLibraryCommands(context, { libraryProvider, provider, getClient: () => client, ownIndexWrites });
    registerLibraryReferenceCommands(context, { libraryProvider, getProjectMap: () => hostProjectMap });
    registerLibraryInstallCommands(context, { libraryProvider, getProjectMap: () => hostProjectMap });

    // Watch for document saves/changes to refresh the explorer tree and the LSP index
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument(async e => {
            const extName = path.extname(e.fileName).toLowerCase();
            if (TWINCAT_WATCH_EXTS.has(extName)) {
                treeProvider.refresh();
                await indexFileOnLsp(e.uri);
            }
        })
    );

    // Watch filesystem for external creations, deletions, and changes
    const workspaceWatcher = vscode.workspace.createFileSystemWatcher('**/*');

    // Generated output (any `ST_Files` folder) and VCS/editor metadata never trigger a refresh:
    // see isWatchEventRelevant in src/twincatWorkspace.js.
    const shouldRefresh = (uri) => isWatchEventRelevant(uri.fsPath);
    // ...except that the Objects tree lists each project's ST_Files: a hand-made change there (or a
    // Generate ST run, whose own end-of-run refresh comes first) becomes ONE trailing refresh, never
    // one per file.
    const refreshForGeneratedOutput = createDebouncer(() => { treeProvider.refresh(); }, ST_FILES_REFRESH_DEBOUNCE_MS);
    context.subscriptions.push({ dispose: () => refreshForGeneratedOutput.cancel() });
    const noteGeneratedOutput = (uri) => { if (isGeneratedOutputEvent(uri.fsPath)) refreshForGeneratedOutput.schedule(); };
    context.subscriptions.push(workspaceWatcher.onDidCreate(noteGeneratedOutput), workspaceWatcher.onDidDelete(noteGeneratedOutput));

    // The .plcproj is where the library references live, so it is the only file whose change can
    // change the Libraries view. The catalog is built by the LSP's library index, so refreshing the
    // view alone would only re-render the stale list: the LSP has to re-read the .plcproj first, or
    // a library added in TwinCAT would never appear.
    //
    // Debounced, because the bursts are self-inflicted: src/plcProjHelper.js rewrites the `.plcproj`
    // on every Objects-tree create/delete, so creating three methods used to fire three full
    // workspace re-indexes back to back. Only the final state of the file is worth indexing, so the
    // burst collapses into one `custom/reindex` and one view refresh (trailing edge — a leading call
    // would index the `.plcproj` as it stood before the change that triggered it).
    const reindexForLibraries = createDebouncer(() => {
        const folders = vscode.workspace.workspaceFolders || [];
        return withIndexingProgress('TC Toolkit: indexing…', () =>
            client.sendRequest('custom/reindex', { folders: folders.map(f => f.uri.toString()) })
        ).then(() => { libraryProvider.refresh(); sendLibraryStubs(); })
            .catch(e => {
                console.error('Failed to re-index after a .plcproj, .tmc or signatures change:', e);
                libraryProvider.refresh(); // still re-render: a stale list beats a frozen one
            });
    }, PLCPROJ_REINDEX_DEBOUNCE_MS);
    // A queued re-index firing into a torn-down extension host would reject against a dead client.
    context.subscriptions.push({ dispose: () => reindexForLibraries.cancel() });

    // A TwinCAT build writes each project's `.tmc`, and Update Library Definitions writes
    // `library-signatures.xml`; the scan reads both, but only at a (re)index. Hand them to the same
    // re-index as the `.plcproj` (through a longer window, so a build's burst across projects is one
    // scan), unless the write is our own.
    const reindexForIndexInputs = createDebouncer(() => { reindexForLibraries.schedule(); }, INDEX_INPUT_REINDEX_DEBOUNCE_MS);
    context.subscriptions.push({ dispose: () => reindexForIndexInputs.cancel() });
    const noteIndexInput = (uri) => {
        if (!client || !isIndexInputFile(uri.fsPath) || ownIndexWrites.suppressed()) return;
        reindexForIndexInputs.schedule();
    };
    context.subscriptions.push(
        workspaceWatcher.onDidCreate(noteIndexInput),
        workspaceWatcher.onDidChange(noteIndexInput),
        workspaceWatcher.onDidDelete(noteIndexInput)
    );

    const refreshProjectStructureFor = (uri) => {
        const ext = path.extname(uri.fsPath).toLowerCase();
        if (!['.sln', '.tsproj', '.xti', '.plcproj'].includes(ext)) return;
        // The host's own partition (used by the status bar) is independent of the LSP's copy and
        // must be rebuilt when either ownership or the solution membership chain changes.
        refreshProjectMap();
        treeProvider.refresh();
        // The start page's project actions follow the same map (enabled once a project exists).
        if (start) start.startPage.postState();
        // Only `.plcproj` content changes language/library indexing. Solution, system-project and
        // XTI changes merely regroup already-known project directories in the Objects tree.
        if (ext !== '.plcproj') return;
        if (!client) {
            libraryProvider.refresh();
            return;
        }
        reindexForLibraries.schedule();
    };

    context.subscriptions.push(
        workspaceWatcher.onDidCreate(async uri => {
            if (shouldRefresh(uri)) {
                treeProvider.refresh();
                refreshProjectStructureFor(uri);
                // Only TwinCAT source files get cached/indexed. Creating a *folder* also fires this
                // watcher, and reading a directory throws EISDIR — so gate on the extension, exactly
                // as onDidChange does. (The tree refresh still runs for every relevant create.)
                const extName = path.extname(uri.fsPath).toLowerCase();
                if (TWINCAT_WATCH_EXTS.has(extName)) {
                    await indexFileOnLsp(uri);
                }
            }
        })
    );

    context.subscriptions.push(
        workspaceWatcher.onDidDelete(uri => {
            if (shouldRefresh(uri)) {
                treeProvider.refresh();
                refreshProjectStructureFor(uri);
            }
        })
    );

    context.subscriptions.push(
        workspaceWatcher.onDidChange(async uri => {
            if (shouldRefresh(uri)) {
                refreshProjectStructureFor(uri);
                const extName = path.extname(uri.fsPath).toLowerCase();
                if (TWINCAT_WATCH_EXTS.has(extName)) {
                    treeProvider.refresh();
                    await indexFileOnLsp(uri);
                }
            }
        })
    );

    context.subscriptions.push(workspaceWatcher);

    // LSP-bridge routing + the tree-view "open component and select" navigation command.
    registerLspBridgeCommands(context, { provider, getClient: () => client });

    // PLC Objects explorer create/delete commands (methods, properties, actions; new files;
    // physical and virtual folders; components).
    registerObjectCommands(context, { treeProvider });

    // Objects explorer insert-at-caret commands (the object's own name, or a call template built
    // from its real parameters). Needs `provider`, because a TwinCAT file is a webview and the
    // insert has to be posted to the panel — same wiring as registerLibraryCommands above.
    registerObjectInsertCommands(context, { provider });

    // Objects explorer copy/paste (copy = duplicate; drag & drop is the move). Needs treeView —
    // keybinding invocations carry no item, so the selection stands in — hence registered after
    // createTreeView above.
    registerClipboardCommands(context, { treeView, treeProvider, applyXmlEdit });

    // Objects explorer rename (F2). Renames files, members, directories and virtual folders, and —
    // after a confirmation modal — updates cross-file references via the LSP + renameEngine. Needs
    // treeView (F2 carries no item, so the selection stands in) and getClient (the reference query),
    // mirroring the clipboard and library command wiring. readXmlText/writeXmlText are the same
    // byte-preserving write path split in two, which the rollback transaction needs (it reads at
    // stage time and writes at apply time).
    registerRenameCommands(context, {
        treeView, treeProvider, applyXmlEdit, readXmlText, writeXmlText, getClient: () => client
    });

    // TwinCAT sidebar Start view + start page (create / open a project, project actions, help,
    // settings). The solutions this workspace holds are recorded as recently opened for the page.
    // Compile Project (an external IEC 61131-3 compiler that ships with the extension, run as a child
    // process). Registered before the start page so the page can ask whether the compiler is there.
    /** @type {{startPage: {postState: () => void}}|null} */
    let start = null;
    // `twincat.detectGpp`; its silent fill of an EMPTY g++ path runs when the g++ build is turned on.
    const gpp = registerGppCommands(context);
    const compile = registerCompileCommands(context, {
        provider, getProjectMap: () => hostProjectMap,
        onSettingsChanged: () => { if (start) start.startPage.postState(); },
        fillGppPath: gpp.autoFill
    });
    // Build (and activate) through TwinCAT XAE (R14): the PowerShell driver in resources/xae/, headless
    // unless tcToolkit.xaeBuild.showWindow is on. Windows only; elsewhere its commands refuse.
    const xaeBuild = registerXaeBuildCommands(context, {
        provider, getProjectMap: () => hostProjectMap, getSolutionMap: () => hostSolutionMap,
        onSettingsChanged: () => { if (start) start.startPage.postState(); }
    });
    // AI agents (R16): the MCP launcher and its config.json (this install, this window's settings),
    // "Connect AI Agent…", and the server for VS Code's own agent mode where that API exists.
    registerMcpCommands(context);
    registerStDiffCommands(context);
    const tests = registerTestCommands(context, {
        getProjectMap: () => hostProjectMap,
        onRunFinished: () => { if (start) start.startPage.postState(); }
    });
    // Online monitoring over ADS (R15): Go Online/Offline, inline values, Write value…, PLC Watch.
    // Nothing connects until the user goes online; deactivate() closes whatever is open.
    const onlineCommands = registerOnlineCommands(context, { provider, getProjectMap: () => hostProjectMap });
    online = onlineCommands;
    // The start page's Go Online / Go Offline tile follows the connection state.
    const onlineSession = onlineCommands.session;
    context.subscriptions.push(onlineSession.onDidChange((what) => { if (what === 'state' && start) start.startPage.postState(); }));
    // IntelliSense for the generated C++ in Microsoft's C/C++ extension, when it is installed (not awaited).
    registerCppToolsProvider(context, { getProjectMap: () => hostProjectMap });

    start = registerStartCommands(context, {
        provider, getProjectMap: () => hostProjectMap, getSolutionMap: () => hostSolutionMap,
        isCompilerAvailable: compile.isAvailable,
        compileOptions: compile.compileOptions, setCompileOption: compile.setCompileOption,
        xaeOptions: xaeBuild.xaeOptions, setXaeOption: xaeBuild.setXaeOption,
        onlineState: () => onlineSession.state,
        lastTests: () => tests.lastRun()
    });
    /** @type {any} */ (start).recordOpenSolutions();

    // XAE Shell path settings: `twincat.detectXaeShell`, plus one silent fill of the EMPTY settings.
    // Deliberately last and not awaited — it queries the registry (Windows only) and must neither
    // delay activation nor be able to fail it; `autoFill` never rejects. It runs after the settings
    // migration, so a path the user set under the old key is moved, not shadowed by a detected one.
    const xaeShell = registerXaeShellCommands(context);
    settingsMigrated.then(() => { xaeShell.autoFill(); });

    // MSYS2's install folders from the uninstall registry, for g++ detection (Windows only; nothing is
    // spawned elsewhere). Not awaited and never rejects; once found, the start page's g++ row is redrawn.
    defaultMsys2RootCache().load().then((roots) => { if (roots.length && start) start.startPage.postState(); });
}

/** @type {{dispose: () => void}|null} */
let windowPresence = null;
/** @type {{dispose: () => void}|null} */
let xaeResponder = null;

/**
 * The window's half of the XAE build confirmation (design 2026-12-02-xae-confirm-in-vscode): publish this
 * window as one that can be asked, and answer the requests the MCP server addresses to it with a modal.
 * Only in a trusted workspace; in Restricted Mode it starts when trust is granted.
 * @param {vscode.ExtensionContext} context
 */
function startXaeConfirmation(context) {
    const start = () => {
        if (windowPresence || xaeResponder) return;
        try { prunePresence(presenceDir()); } catch (e) { /* best effort */ }
        const publisher = createPresencePublisher({
            dir: presenceDir(),
            folders: () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath),
            log: (line) => console.warn(line)
        });
        const responder = createXaeConfirmResponder({
            dir: confirmDir(),
            showModal: async (message, detail) => (await vscode.window.showWarningMessage(message, { modal: true, detail }, 'Build')) === 'Build',
            notify: (message) => { void vscode.window.showInformationMessage(message); },
            log: (line) => console.warn(line)
        });
        windowPresence = publisher;
        xaeResponder = responder;
        context.subscriptions.push(
            vscode.window.onDidChangeWindowState((state) => { if (state.focused) publisher.focused(); }),
            vscode.workspace.onDidChangeWorkspaceFolders(() => publisher.foldersChanged()),
            { dispose: stopXaeConfirmation }
        );
        if (vscode.window.state.focused) publisher.focused();
    };
    if (vscode.workspace.isTrusted) start();
    else context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(() => start()));
}

function stopXaeConfirmation() {
    if (xaeResponder) xaeResponder.dispose();
    if (windowPresence) windowPresence.dispose();
    xaeResponder = null;
    windowPresence = null;
}

function deactivate() {
    stopXaeConfirmation();
    // The ADS connection, its notifications and every poll close first and independently of the
    // language client: no connection may outlive the extension.
    const closing = online ? online.dispose().catch(() => {}) : Promise.resolve();
    online = null;
    if (!client) {
        return closing;
    }
    return Promise.all([closing, client.stop()]);
}

module.exports = {
    activate,
    deactivate
};
