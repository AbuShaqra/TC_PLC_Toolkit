/**
 * @file startPageHtml.js
 * @description Renders the TwinCAT start page (roadmap R2) — the HTML the `twincat.openStartPage`
 * webview shows. Pure string building (no `vscode`), so the browser harness renders exactly the page
 * the extension ships (test/browser/build_start_page.js) instead of a hand copy that drifts.
 *
 * The page is fully offline: its CSP allows nothing but the webview's own resources (`cspSource`) and
 * one nonce for the two local scripts; there is no remote font, image or script anywhere. Colours and
 * fonts come from VS Code's theme variables in media/startPage.css, so it follows the user's theme.
 *
 * Dynamic content (the default location, recent solutions, whether a project is open, whether a
 * compiler is configured, the Compile dropdown's two switches, the XAE Shell and g++ paths) is not rendered
 * here: media/startPage.js asks the host for it with a `ready` message, so a refresh never rebuilds
 * the page and loses what the user typed.
 */

'use strict';

const { brandMarkSvg } = require('./brandMark');

/** Help links, by id. The host owns the URLs/commands (src/startPage.js); the page only names them. */
const HELP_LINKS = Object.freeze([
    Object.freeze({ id: 'gettingStarted', label: 'Getting started', detail: 'The extension’s guide, offline' }),
    Object.freeze({ id: 'roadmap', label: 'Roadmap', detail: 'What is planned next' }),
    Object.freeze({ id: 'releaseNotes', label: 'Release notes', detail: 'GitHub releases' }),
    Object.freeze({ id: 'reportIssue', label: 'Report an issue', detail: 'GitHub issues' })
]);

/** Project actions: the existing commands the page may run (the host re-checks this list). */
const PROJECT_ACTIONS = Object.freeze([
    Object.freeze({ command: 'twincat.generateSt', label: 'Generate ST', detail: 'Export every object as Structured Text into each project’s ST_Files folder' }),
    Object.freeze({ command: 'twincat.updateLibraryDefinitions', label: 'Update Library Definitions', detail: 'Read library signatures through TwinCAT XAE (requires TwinCAT)' })
]);

/**
 * Unit tests (R18): the Test Explorer is VS Code's, so the card opens it or refreshes what it lists.
 * A test file is a sidecar `*.test.st`, never a project object.
 */
const TESTS_ACTIONS = Object.freeze([
    Object.freeze({ id: 'tests-run-all', command: 'tcToolkit.tests.runAll', label: 'Run all tests', detail: 'Run every TEST of every project through the compiler and g++' }),
    Object.freeze({ id: 'tests-open', command: 'tcToolkit.tests.open', label: 'Open Test Explorer', detail: 'List and run the project’s sidecar TEST files' }),
    Object.freeze({ id: 'tests-refresh', command: 'tcToolkit.tests.refresh', label: 'Refresh tests', detail: 'Re-scan the projects for *.test.st files and their TEST cases' })
]);

/** Git diffs as ST (R19): the repository configuration and the changed-object review surface. */
const DIFF_ACTIONS = Object.freeze([
    Object.freeze({ id: 'st-diff-enable', command: 'tcToolkit.enableStTextconv', label: 'Enable ST diffs in Git', detail: 'Make plain git diff show ST for this workspace’s repository (writes the repository’s untracked .git/info/attributes and local Git config)' }),
    Object.freeze({ id: 'st-diff-disable', command: 'tcToolkit.disableStTextconv', label: 'Disable ST diffs in Git', detail: 'Remove the ST filter TC Toolkit added, restoring .git/info/attributes' }),
    Object.freeze({ id: 'st-diff-refresh', command: 'tcToolkit.refreshStChanges', label: 'Refresh ST changes', detail: 'Re-read the changed TwinCAT objects into the Source Control view' })
]);

/**
 * Build through XAE's tiles (R14), shown below Build project only where XAE is available (the host's
 * `xaeOptions.available`): the same commands as the editor tab's and the PLC Objects view's buttons.
 */
const XAE_ACTIONS = Object.freeze([
    Object.freeze({ id: 'xae-build-run', command: 'twincat.xaeBuild', label: 'Build through XAE', detail: 'Build the solution with XAE’s own compiler and libraries (requires TwinCAT XAE)' }),
    Object.freeze({ id: 'xae-activate-run', command: 'twincat.xaeBuildAndActivate', label: 'Build and Activate through XAE…', detail: 'Then activate on a runtime of this machine you pick and confirm' }),
    Object.freeze({ id: 'xae-targets-run', command: 'twincat.xaeShowTargets', label: 'Show Activation Targets', detail: 'The runtimes of this machine a Build and Activate can pick (requires TwinCAT XAE)' })
]);

/**
 * Small line icons drawn for this page (16 px, `currentColor`), so they follow the theme. Inline SVG
 * needs no CSP entry and no font.
 */
const ICON_PATHS = Object.freeze({
    create: '<path d="M8 3v10M3 8h10"/>',
    open: '<path d="M2 4.5V12a1 1 0 0 0 1 1h9.2a1 1 0 0 0 .97-.76L14.5 7H5.3a1 1 0 0 0-.97.76L2.6 13"/><path d="M2 4.5V3.5a1 1 0 0 1 1-1h3l1.5 1.5H12a1 1 0 0 1 1 1V7"/>',
    actions: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>',
    help: '<path d="M2.5 3h4A1.5 1.5 0 0 1 8 4.5V13a1.5 1.5 0 0 0-1.5-1.5h-4zM13.5 3h-4A1.5 1.5 0 0 0 8 4.5V13a1.5 1.5 0 0 1 1.5-1.5h4z"/>',
    settings: '<path d="M3 4h10M3 8h10M3 12h10"/><circle cx="6" cy="4" r="1.4"/><circle cx="10.5" cy="8" r="1.4"/><circle cx="5" cy="12" r="1.4"/>',
    chevron: '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
    chevronDown: '<path d="m3.5 6 4.5 4.5L12.5 6"/>',
    gettingStarted: '<path d="M4 2.5h6.5L12 4v9.5H4z"/><path d="M6 6.5h4M6 9h4M6 11.5h2.5"/>',
    roadmap: '<path d="M2 12.5 6 3.5l4 6 4-4"/><circle cx="14" cy="5.5" r=".6"/>',
    releaseNotes: '<path d="M8 2v8M5 7l3 3 3-3M3 13.5h10"/>',
    reportIssue: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5M8 10.8v.2"/>',
    agent: '<path d="M8 1.5 9.3 6.7 14.5 8 9.3 9.3 8 14.5 6.7 9.3 1.5 8 6.7 6.7z"/><path d="M13 1.5v2.5M11.75 2.75h2.5"/>',
    tests: '<path d="M5 2.5h6M5.5 2.5v8.2L8 13.5l2.5-2.8V2.5"/><path d="M5.5 8.5h5"/>',
    diff: '<path d="M4 2.5v7a2 2 0 0 0 2 2h4"/><path d="m8 9.5 2 2-2 2"/><path d="M12 13.5v-7a2 2 0 0 0-2-2H6"/><path d="m8 6.5-2-2 2-2"/>'
});

/**
 * @param {keyof typeof ICON_PATHS} name
 * @param {string} [cls]
 * @returns {string} An inline, decorative SVG icon.
 */
function icon(name, cls = 'icon') {
    return `<svg class="${cls}" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" ` +
        `stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;
}

/**
 * @param {string} s
 * @returns {string} `s` safe inside HTML text and double-quoted attributes.
 */
function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Builds the start page. Its brand mark beside the title is the extension's mark as inline SVG
 * (src/brandMark.js): the letters in the theme's colour, the square in true red.
 * @param {{cspSource: string, nonce: string, styleUri: string, scriptUri: string, nameScriptUri: string,
 *          versions: ReadonlyArray<{id: string, label: string}>}} o
 * @returns {string}
 */
function renderStartPageHtml(o) {
    const versionOptions = o.versions.map((v, i) =>
        `<option value="${escapeHtml(v.id)}"${i === 0 ? ' selected' : ''}>${escapeHtml(v.id)} — ${escapeHtml(v.label)}</option>`).join('');
    const actions = PROJECT_ACTIONS.map(a =>
        `<li><button type="button" class="action" data-command="${escapeHtml(a.command)}" data-needs-project>` +
        `<span class="action-text"><span class="action-label">${escapeHtml(a.label)}</span><span class="action-detail">${escapeHtml(a.detail)}</span></span>` +
        `${icon('chevron', 'icon chevron')}</button></li>`).join('');
    /** @param {{id: string, command: string, label: string, detail: string}} a @param {string} [li] */
    const tile = (a, li = '') =>
        `<li${li}><button type="button" class="action" id="${escapeHtml(a.id)}" data-command="${escapeHtml(a.command)}" data-needs-project disabled>` +
        `<span class="action-text"><span class="action-label">${escapeHtml(a.label)}</span><span class="action-detail">${escapeHtml(a.detail)}</span></span>` +
        `${icon('chevron', 'icon chevron')}</button></li>`;
    /** A tile that is usable without a project (no disabled/data-needs-project wiring). */
    const freeTile = (a) => `<li><button type="button" class="action" id="${escapeHtml(a.id)}" data-command="${escapeHtml(a.command)}">` +
        `<span class="action-text"><span class="action-label">${escapeHtml(a.label)}</span><span class="action-detail">${escapeHtml(a.detail)}</span></span>` +
        `${icon('chevron', 'icon chevron')}</button></li>`;
    const testsTiles = TESTS_ACTIONS.map(freeTile).join('');
    const diffTiles = DIFF_ACTIONS.map(freeTile).join('');
    const xaeTile = (/** @type {typeof XAE_ACTIONS[number]} */ a) => tile(a, ' class="xae-tile" hidden');
    // Order as in the editor tab's title bar: Build, Build and Activate, Go Online / Go Offline, Targets.
    // The online tile is one slot; media/startPage.js swaps its command and label with the state.
    const runTiles = xaeTile(XAE_ACTIONS[0]) + xaeTile(XAE_ACTIONS[1]) +
        tile({ id: 'online-run', command: 'twincat.goOnline', label: 'Go Online…', detail: 'Connect to the PLC runtime over ADS and show live values' }) +
        xaeTile(XAE_ACTIONS[2]);
    const links = HELP_LINKS.map(l =>
        `<li><a href="#" data-link="${escapeHtml(l.id)}">${icon(/** @type {any} */ (l.id), 'icon tile-icon')}` +
        `<span class="link-text"><span class="link-label">${escapeHtml(l.label)}</span> <span class="hint">${escapeHtml(l.detail)}</span></span>` +
        `${icon('chevron', 'icon chevron')}</a></li>`).join('');
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${o.cspSource}; img-src ${o.cspSource}; script-src 'nonce-${o.nonce}';">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="stylesheet" href="${escapeHtml(o.styleUri)}">
    <title>TC Toolkit Start</title>
</head>
<body>
    <main class="page">
        <header class="masthead">
            ${brandMarkSvg({ height: 30, cls: 'logo brand-mark' })}
            <div class="masthead-text">
                <h1>TC Toolkit</h1>
                <p class="tagline">Create a TwinCAT 3 project, open one, or run a project action.</p>
                <ul class="chips" aria-label="Highlights">
                    <li>Works offline</li><li>TwinCAT 3.1.4024 and 3.1.4026</li><li>IEC 61131-3 Structured Text</li>
                </ul>
            </div>
        </header>
        <div class="grid">
            <section class="card" id="create" aria-labelledby="create-title">
                <h2 id="create-title"><span class="badge">${icon('create')}</span>Create new project</h2>
                <form id="create-form" novalidate>
                    <label for="tc-version">TwinCAT version</label>
                    <select id="tc-version">${versionOptions}</select>
                    <label for="project-name">Project name</label>
                    <input id="project-name" type="text" spellcheck="false" autocomplete="off" aria-describedby="name-hint name-error" aria-invalid="false">
                    <p id="name-hint" class="hint">Letters, digits and underscores. The PLC project is named <code id="plc-name">&lt;name&gt;_PLC</code>.</p>
                    <p id="name-error" class="error" role="alert" hidden></p>
                    <label for="location">Location</label>
                    <div class="row">
                        <input id="location" type="text" readonly aria-describedby="target-path">
                        <button type="button" id="browse" class="secondary">Browse…</button>
                    </div>
                    <p id="target-path" class="hint path"></p>
                    <p id="create-error" class="error" role="alert" hidden></p>
                    <div class="row end">
                        <button type="submit" id="create-btn" class="primary" disabled>Create</button>
                    </div>
                </form>
            </section>
            <section class="card" id="open" aria-labelledby="open-title">
                <h2 id="open-title"><span class="badge">${icon('open')}</span>Open existing project</h2>
                <button type="button" id="open-project" class="primary">Open Project…</button>
                <h3>Recent</h3>
                <ul id="recent-list" class="recents"></ul>
                <p id="recent-empty" class="hint">No recent TwinCAT solutions.</p>
            </section>
            <section class="card" id="actions" aria-labelledby="actions-title">
                <h2 id="actions-title"><span class="badge">${icon('actions')}</span>Project actions</h2>
                <p id="no-project" class="hint" hidden>Open a folder with a TwinCAT project to use these.</p>
                <ul class="actions">${actions}
                    <li class="compile-row"><div class="split-tile"><button type="button" class="action ready" id="compile-project" disabled>` +
        `<span class="action-text"><span class="action-label">Build project</span><span class="action-detail" id="compile-detail">Check the project with the IEC 61131-3 compiler</span></span>` +
        `<span class="soon" id="compile-missing" hidden>Not found</span>${icon('chevron', 'icon chevron compile-chevron')}</button>` +
        `<button type="button" class="options-toggle" id="compile-options-toggle" aria-expanded="false" aria-controls="compile-options" ` +
        `title="Build options: C++ generation and the g++ build" aria-label="Build options">${icon('chevronDown', 'icon')}</button></div>` +
        `<div id="compile-options" class="compile-options" role="group" aria-label="Build options" hidden>` +
        `<label class="option"><input type="checkbox" id="opt-generate-cpp"><span class="option-text"><span class="option-label">Generate C++</span>` +
        `<span class="option-detail">Write the project as C++ into its CPP_Files folder when the check finds no errors</span></span></label>` +
        `<label class="option"><input type="checkbox" id="opt-build-gpp"><span class="option-text"><span class="option-label">Build with g++</span>` +
        `<span class="option-detail">Also compile that C++ with g++ (optional; needs g++, turns Generate C++ on)</span></span></label>` +
        // Build through XAE's window switch (R14): shown only on Windows (the host's xaeOptions.available).
        // The XAE actions themselves are tiles below (runTiles), not entries of this dropdown.
        `<div id="xae-options" class="xae-options" role="group" aria-label="Through XAE" hidden>` +
        `<div class="option-separator" role="separator"></div>` +
        `<label class="option"><input type="checkbox" id="opt-xae-window"><span class="option-text"><span class="option-label">Show the XAE window</span>` +
        `<span class="option-detail">Build with the XAE Shell window visible instead of headless (it is always shown during activation)</span></span></label>` +
        `</div></div></li>${runTiles}
                </ul>
            </section>
            <section class="card" id="agents" aria-labelledby="agents-title">
                <h2 id="agents-title"><span class="badge">${icon('agent')}</span>AI agents</h2>
                <button type="button" class="tile" id="connect-agent" data-command="twincat.mcp.connect">` +
        `<span class="action-text"><span class="action-label">Connect AI Agent…</span><span class="action-detail">Let a coding agent work on this project through TC Toolkit</span></span>` +
        `${icon('chevron', 'icon chevron')}</button>
            </section>
            <section class="card" id="tests" aria-labelledby="tests-title">
                <h2 id="tests-title"><span class="badge">${icon('tests')}</span>Unit tests</h2>
                <p class="hint">Tests live in sidecar <code>*.test.st</code> files next to the project; TwinCAT never compiles them.</p>
                <p class="hint" id="tests-last" hidden></p>
                <ul class="actions">${testsTiles}</ul>
            </section>
            <section class="card" id="stdiff" aria-labelledby="stdiff-title">
                <h2 id="stdiff-title"><span class="badge">${icon('diff')}</span>Git diffs as ST</h2>
                <p class="hint">Review TwinCAT objects by their Structured Text, without XML metadata. Also a <code>tcToolkit.git.stDiff</code> setting.</p>
                <ul class="actions">${diffTiles}</ul>
            </section>
            <section class="card" id="help" aria-labelledby="help-title">
                <h2 id="help-title"><span class="badge">${icon('help')}</span>Help and links</h2>
                <ul class="links">${links}</ul>
            </section>
            <section class="card" id="settings" aria-labelledby="settings-title">
                <h2 id="settings-title"><span class="badge">${icon('settings')}</span>Settings</h2>
                <button type="button" class="tile" data-command="twincat.openSettings">` +
        `<span class="action-text"><span class="action-label">Open Settings</span><span class="action-detail">Diagnostics, library definitions, the XAE shell and g++</span></span>` +
        `${icon('chevron', 'icon chevron')}</button>
                <h3 id="xae-title">XAE Shell</h3>
                <ul id="xae-list" class="xae-paths" aria-labelledby="xae-title"></ul>
                <div class="row wrap">
                    <button type="button" id="xae-change" class="secondary">Change…</button>
                    <button type="button" class="secondary" data-command="twincat.detectXaeShell">Detect again</button>
                </div>
                <h3 id="gpp-title">g++</h3>
                <p id="gpp-hint" class="hint">Optional: used only by Build with g++ in the Build options.</p>
                <ul id="gpp-list" class="xae-paths" aria-labelledby="gpp-title" aria-describedby="gpp-hint"></ul>
                <div class="row wrap">
                    <button type="button" id="gpp-change" class="secondary" aria-describedby="gpp-title">Change…</button>
                    <button type="button" class="secondary" data-command="twincat.detectGpp" aria-describedby="gpp-title">Detect again</button>
                </div>
                <h3 id="xae-build-title">XAE build</h3>
                <p id="xae-build-mode" class="hint" aria-labelledby="xae-build-title">headless</p>
                <div class="row wrap">
                    <button type="button" id="xae-build-change" class="secondary" aria-describedby="xae-build-title">Change…</button>
                </div>
                <h3 id="st-diff-setting-title">ST diffs in Git</h3>
                <p class="hint" aria-labelledby="st-diff-setting-title">Use Structured Text in plain git diff for this workspace’s repositories, or leave it to the commands.</p>
                <div class="row wrap">
                    <button type="button" id="st-diff-setting-change" class="secondary" aria-describedby="st-diff-setting-title">Change…</button>
                </div>
            </section>
        </div>
        <footer class="footer">TC Toolkit · AGPL-3.0-or-later · Not affiliated with or endorsed by Beckhoff Automation. TwinCAT is a registered trademark of Beckhoff Automation GmbH.</footer>
    </main>
    <script nonce="${o.nonce}" src="${escapeHtml(o.nameScriptUri)}"></script>
    <script nonce="${o.nonce}" src="${escapeHtml(o.scriptUri)}"></script>
</body>
</html>`;
}

/**
 * The start page's line about the last unit-test run (R18), or '' before the first run.
 * @param {{passed?: number, failed?: number, errored?: number, skipped?: number, at?: string}|undefined} last
 * @returns {string}
 */
function lastTestsText(last) {
    if (!last || typeof last !== 'object') return '';
    const n = (value) => (Number.isFinite(value) ? Number(value) : 0);
    const parts = [`${n(last.passed)} passed`, `${n(last.failed)} failed`];
    if (n(last.errored) > 0) parts.push(`${n(last.errored)} could not run`);
    if (n(last.skipped) > 0) parts.push(`${n(last.skipped)} skipped`);
    const when = typeof last.at === 'string' && !Number.isNaN(Date.parse(last.at))
        ? ` (${new Date(last.at).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : '';
    return `Last run: ${parts.join(', ')}${when}.`;
}

module.exports = {
    renderStartPageHtml, escapeHtml, lastTestsText, HELP_LINKS, PROJECT_ACTIONS, XAE_ACTIONS, TESTS_ACTIONS, DIFF_ACTIONS
};
