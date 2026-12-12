/**
 * @file test_start_contributions.js
 * @description The TwinCAT sidebar and start page as package.json declares them (roadmap R2): the
 * Activity Bar container, its three views in order with their ids unchanged, every start command
 * contributed, registered, reachable from the Command Palette and able to activate the extension on
 * VS Code 1.67, the welcome buttons pointing at real commands, an offline monochrome icon, and an
 * offline start page (CSP, no remote loads). Also the settings this adds: the recent-list length and
 * the two machine-scoped XAE Shell paths, with the detect command and the page's allow-lists; and
 * Compile Project (R3.2): its command, its two settings, and no compiler product name in anything a
 * user sees (package.json, README.md, the shipped sources). And the Marketplace manifest (R11): the
 * gallery fields vsce and Open VSX read, and no hard-coded `<publisher>.<name>` id in the shipped code.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { renderStartPageHtml, lastTestsText, HELP_LINKS, PROJECT_ACTIONS, XAE_ACTIONS, TESTS_ACTIONS } = require('../src/startPageHtml');
const { TEMPLATE_VERSIONS } = require('../src/projectTemplate');
const { MAX_RECENTS, DEFAULT_RECENTS_SHOWN } = require('../src/recentProjects');
const { XAE_SHELL_VERSIONS } = require('../src/xaeShellDetect');
// src/startPage.js needs `vscode` only when it runs; its allow-lists are plain data.
const Module = require('module');
const realLoad = Module._load;
Module._load = function (request) {
    if (request === 'vscode') return {};
    return realLoad.apply(this, arguments);
};
const { ALLOWED_COMMANDS, SETTINGS_SECTIONS, USER_SETTINGS_SECTIONS } = require('../src/startPage');

let errors = 0;
function assert(cond, msg) {
    if (cond) console.log(`[PASS] ${msg}`);
    else { console.error(`[FAIL] ${msg}`); errors++; }
}

const REPO = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const c = pkg.contributes;
/** Every contributed setting, across the configuration's sections (an array since the tcToolkit.* rename). */
const sections = Array.isArray(c.configuration) ? c.configuration : [c.configuration];
const allProps = Object.assign({}, ...sections.map(s => s.properties));

// ── Container and views ─────────────────────────────────────────────────────────────────────────
const bar = (c.viewsContainers.activitybar || []).find(v => v.id === 'twincat');
assert(!!bar && bar.title === 'TC Toolkit', 'an Activity Bar container "twincat" titled TC Toolkit');
assert(!!bar && fs.existsSync(path.join(REPO, bar.icon)), `its icon exists (${bar && bar.icon})`);
const views = (c.views.twincat || []).map(v => v.id);
assert(JSON.stringify(views) === JSON.stringify(['twincatStart', 'twincatExplorer', 'twincatWatchSidebar', 'twincatLibraries']),
    `the container holds Start, Objects, PLC Watch (sidebar place), Libraries in that order (${views.join(', ')})`);
{
    // User, 2026-11-16: the user chooses where PLC Watch is shown; one view per place, one shown at a time.
    const loc = allProps['tcToolkit.online.watchLocation'];
    assert(!!loc && JSON.stringify(loc.enum) === JSON.stringify(['panel', 'sidebar']) && loc.default === 'panel',
        'tcToolkit.online.watchLocation: panel (default) or sidebar');
    const side = (c.views.twincat || []).find(v => v.id === 'twincatWatchSidebar');
    const panel = (c.views['twincat-watch-panel'] || []).find(v => v.id === 'twincatWatch');
    assert(!!side && side.name === 'PLC Watch' && side.when === 'config.tcToolkit.online.watchLocation == sidebar'
        && !!panel && panel.when === 'config.tcToolkit.online.watchLocation != sidebar',
        'the sidebar and panel PLC Watch views are mutually exclusive on the setting');
    const watchMenus = Object.values(c.menus).flat().filter(m => /twincatWatch/.test(m.when || ''));
    assert(watchMenus.length > 0 && watchMenus.every(m => !/view == twincatWatch\b/.test(m.when)),
        'every PLC Watch menu entry matches both views');
    assert(['twincatWatch', 'twincatWatchSidebar'].every(id => (c.viewsWelcome || []).some(w => w.view === id))
        && ['onView:twincatWatch', 'onView:twincatWatchSidebar'].every(e => pkg.activationEvents.includes(e)),
        'both PLC Watch views have the welcome text and an activation event');
}
const watchPanel = (c.viewsContainers.panel || []).find(v => v.id === 'twincat-watch-panel');
assert(!!watchPanel && watchPanel.title === 'PLC Watch' && /^\$\([a-z-]+\)$/.test(watchPanel.icon || ''),
    'PLC Watch has its own bottom-panel container (its own tab next to the Terminal), with a codicon');
assert(JSON.stringify((c.views['twincat-watch-panel'] || []).map(v => [v.id, v.name])) === JSON.stringify([['twincatWatch', 'PLC Watch']]),
    'the watch panel holds only the PLC Watch view (user, 2026-11-16: not in the sidebar under the libraries)');
assert(!c.views.explorer || !c.views.explorer.some(v => ['twincatExplorer', 'twincatLibraries'].includes(v.id)),
    'Objects and Libraries are no longer contributed to the Explorer');
assert((c.views['twincat-references-panel'] || []).some(v => v.id === 'twincatReferences'), 'References stays in its panel');
const names = Object.fromEntries([...(c.views.twincat || []), ...(c.views['twincat-watch-panel'] || [])].map(v => [v.id, v.name]));
assert(names.twincatExplorer === 'PLC Objects' && names.twincatLibraries === 'PLC Libraries' && names.twincatStart === 'Start'
    && names.twincatWatch === 'PLC Watch', 'view names: PLC Objects, PLC Libraries, PLC Watch (R15), plus Start');
assert((c.views['twincat-references-panel'] || []).find(v => v.id === 'twincatReferences').name === 'PLC References',
    'the references view is named PLC References');
// ── Branding: "TwinCAT" is Beckhoff's trademark, so it never NAMES the product or its UI ────────
// (descriptive use, such as "for Beckhoff TwinCAT 3 PLC projects", stays allowed in prose).
{
    const named = [
        ['displayName', pkg.displayName],
        ...sections.map(s => [`settings section ${s.id}`, s.title]),
        ...c.customEditors.map(e => [`custom editor ${e.viewType}`, e.displayName]),
        ...Object.values(c.viewsContainers).flat().map(v => [`view container ${v.id}`, v.title]),
        ...Object.values(c.views).flat().map(v => [`view ${v.id}`, v.name]),
        ...c.commands.map(cmd => [`category of ${cmd.command}`, cmd.category])
    ];
    const offenders = named.filter(([, text]) => typeof text === 'string' && /TwinCAT/i.test(text)).map(([where]) => where);
    assert(offenders.length === 0, `no product or UI name contains "TwinCAT" (${offenders.join(', ') || 'none'})`);
    assert(pkg.displayName === 'TC Toolkit' && c.customEditors.every(e => e.displayName === 'TC Toolkit'),
        'the extension and its editor are named TC Toolkit (the Settings editor groups the sections under the display name)');
    assert(pkg.name === 'twincat-plc-toolkit', 'the extension id is unchanged');
    assert(/Beckhoff TwinCAT 3 PLC projects/.test(pkg.description), 'the description says what it is for, descriptively');
    // Command titles too (R20): "(requires TwinCAT)" is descriptive; "Refresh TwinCAT tests" named the UI.
    const titled = c.commands.filter(cmd => /TwinCAT/i.test(String(cmd.title).replace(/\(requires TwinCAT\)/g, '')))
        .map(cmd => cmd.command);
    assert(titled.length === 0, `no command title names "TwinCAT" except "(requires TwinCAT)" (${titled.join(', ') || 'none'})`);
    // Labels made at run time (Source Control, Testing) are UI names as well.
    const runtimeLabels = [];
    for (const file of ['src/commands/stDiffCommands.js', 'src/commands/testCommands.js']) {
        const text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
        for (const m of text.matchAll(/create(?:SourceControl|ResourceGroup|TestController)\(\s*'[^']*',\s*'([^']*)'/g)) {
            runtimeLabels.push(m[1]);
        }
    }
    assert(runtimeLabels.length === 3 && runtimeLabels.every(label => !/TwinCAT/i.test(label)),
        `the Source Control and Testing labels do not name "TwinCAT" (${JSON.stringify(runtimeLabels)})`);
}

// ── R18 on the start page: Run all tests, and the last run's counts (R20) ────────────────────
{
    assert(TESTS_ACTIONS[0].command === 'tcToolkit.tests.runAll' && c.commands.some(cmd => cmd.command === 'tcToolkit.tests.runAll')
        && c.commands.some(cmd => cmd.command === 'tcToolkit.tests.runFile'),
        'the tests card runs all tests first; tcToolkit.tests.runAll and runFile are contributed');
    assert(lastTestsText(undefined) === '', 'no line before the first run');
    assert(lastTestsText({ passed: 17, failed: 1, errored: 0, skipped: 0, at: '2026-12-05T10:30:00.000Z' })
        === 'Last run: 17 passed, 1 failed (2026-12-05 10:30 UTC).', 'the last run: passed, failed and when');
    assert(lastTestsText({ passed: 0, failed: 0, errored: 2, skipped: 1 }) === 'Last run: 0 passed, 0 failed, 2 could not run, 1 skipped.',
        'errored and skipped appear only when present');
    const menus = c.menus['editor/context'].concat(c.menus['explorer/context']).map(m => m.command);
    assert(menus.includes('tcToolkit.compareStWithIndex') && menus.includes('tcToolkit.tests.runFile'),
        'Compare with Index (ST) and Run Unit Test File are in the editor and Explorer context menus');
}

// ── Command ids: new commands use tcToolkit.* (user decision 2026-12-05); the existing twincat.* stay ──
{
    const old = c.commands.filter(cmd => cmd.command.startsWith('twincat.')).map(cmd => cmd.command);
    assert(old.length === 58, `exactly the 58 existing twincat.* commands are contributed — a new command uses tcToolkit.* (got ${old.length})`);
    assert(c.commands.every(cmd => /^(twincat|tcToolkit)\./.test(cmd.command)), 'every command id is twincat.* or tcToolkit.*');
    // VS Code draws a title-bar command without an icon as its whole title (user report 2026-12-12).
    const bare = c.menus['view/title'].filter(m => /^navigation/.test(m.group || '') && !(c.commands.find(cmd => cmd.command === m.command) || {}).icon);
    assert(bare.length === 0, `every view title button has an icon (${bare.map(m => m.command).join(', ') || 'all do'})`);
    assert(c.commands.some(cmd => cmd.command === 'tcToolkit.libraries.installLibrary')
        && pkg.activationEvents.includes('onCommand:tcToolkit.libraries.installLibrary'),
        'Install Library… is contributed as a tcToolkit.* command and activates the extension');
}
// ── Setting keys (user report 2026-11-11): the Settings editor builds a setting's label from its KEY,
// so a live setting key must not start with `twincat.`. The old keys stay contributed only as
// deprecated stand-ins, so the activation migration can still remove their values.
{
    const { SETTING_RENAMES } = require(path.join(REPO, 'src', 'settingsMigration.js'));
    const live = Object.keys(allProps).filter(k => !allProps[k].deprecationMessage);
    const deprecated = Object.keys(allProps).filter(k => allProps[k].deprecationMessage);
    assert(live.length === 46 && live.every(k => k.startsWith('tcToolkit.')),
        `all 46 live settings are tcToolkit.* (got ${JSON.stringify(live)})`);
    // The ADS DLL locations (user request 2026-11-16): machine-scoped strings, empty = search as before,
    // in their own "ADS DLLs" section; each description names its file, its usual folder and what empty means.
    {
        const { ADS_DLL_SECTION, SETTING_ADS_DOTNET_LIBRARY, SETTING_ADS_NATIVE_DLL_FOLDER } = require(path.join(REPO, 'src', 'adsDllSettings.js'));
        const sec = sections.find(s => s.id === ADS_DLL_SECTION);
        assert(!!sec && sec.title === 'ADS DLLs' && !/TwinCAT/i.test(sec.title)
            && JSON.stringify(Object.keys(sec.properties)) === JSON.stringify([SETTING_ADS_DOTNET_LIBRARY, SETTING_ADS_NATIVE_DLL_FOLDER]),
            'the "ADS DLLs" section holds exactly tcToolkit.adsDll.dotNetLibrary and nativeDllFolder');
        for (const [key, file, usual] of [[SETTING_ADS_DOTNET_LIBRARY, 'TwinCAT.Ads.dll', /Components\\Base\\v170\\TwinCAT\.Ads\.dll/],
            [SETTING_ADS_NATIVE_DLL_FOLDER, 'TcAdsDll.dll', /TwinCAT\\Common64/]]) {
            const p = allProps[key];
            assert(!!p && p.type === 'string' && p.default === '' && p.scope === 'machine' && !p.deprecationMessage,
                `${key} is a machine-scoped string, empty by default`);
            assert(!!p && p.markdownDescription.startsWith('**') && p.markdownDescription.split('**')[1].includes(file)
                && usual.test(p.markdownDescription) && /Empty = search/.test(p.markdownDescription) && /used as given/.test(p.markdownDescription),
                `${key}'s description names ${file} first, its usual location, that empty searches and that a set path is used as given`);
        }
    }
    // R13: the C++ switches (both off by default) and the g++ path (machine-scoped, like the XAE Shell paths).
    const gen = allProps['tcToolkit.compiler.generateCpp'];
    const build = allProps['tcToolkit.compiler.buildWithGpp'];
    const gpp = allProps['tcToolkit.compiler.gppPath'];
    assert(!!gen && gen.type === 'boolean' && gen.default === false && /^\*\*Generate C\+\+\.\*\*/.test(gen.markdownDescription),
        'R13: tcToolkit.compiler.generateCpp is a boolean, off by default, described as "Generate C++"');
    assert(!!build && build.type === 'boolean' && build.default === false && /^\*\*Build with g\+\+\.\*\*/.test(build.markdownDescription),
        'R13: tcToolkit.compiler.buildWithGpp is a boolean, off by default, described as "Build with g++"');
    assert(!!gpp && gpp.type === 'string' && gpp.default === '' && gpp.scope === 'machine', 'R13: tcToolkit.compiler.gppPath is a machine-scoped string, empty by default');
    assert([gen, build, gpp].every(p => p && !/STruC|strucpp/i.test(JSON.stringify(p))), 'R13: no setting text names the compiler product');
    assert(!live.some(k => k.startsWith('twincat.')), 'no live (non-deprecated) setting key starts with twincat.');
    assert(SETTING_RENAMES.length === 10 && SETTING_RENAMES.every(r => live.includes(r.to) && deprecated.includes(r.from)
            && r.from === r.to.replace(/^tcToolkit\./, 'twincat.')),
        'the migration table maps each deprecated twincat.* key to its tcToolkit.* key, all 10');
    assert(deprecated.length === 10 && deprecated.every(k => k.startsWith('twincat.')), 'exactly the 10 old twincat.* keys remain, deprecated');
    for (const r of SETTING_RENAMES) {
        const o = allProps[r.from], n = allProps[r.to];
        assert(o.type === n.type && o.scope === n.scope && JSON.stringify(o.default) === JSON.stringify(n.default)
            && typeof o.markdownDeprecationMessage === 'string' && o.markdownDeprecationMessage.includes(`#${r.to}#`),
            `${r.from} keeps the type, scope and default of ${r.to} and points at it`);
    }
    assert(sections.every(s => typeof s.id === 'string' && s.id.startsWith('tcToolkit.') && typeof s.title === 'string'
            && Object.keys(s.properties).every(k => k.replace(/^twincat\./, 'tcToolkit.').startsWith(s.id + '.'))),
        'each settings section is one tcToolkit.<group>, holding only that group\'s keys (its id trims the label to the leaf)');
}
// Every view id used in a when-clause or keybinding still exists.
const allViewIds = new Set(Object.values(c.views).flat().map(v => v.id));
const whenText = JSON.stringify([c.menus, c.keybindings]);
const referenced = new Set([...whenText.matchAll(/(?:view|focusedView) == (\w+)/g)].map(m => m[1]));
const dangling = [...referenced].filter(id => !allViewIds.has(id));
assert(dangling.length === 0, `every view id in a when-clause exists (${dangling.join(', ') || 'none dangling'})`);

// ── The icon: monochrome, offline, no vendor artwork ────────────────────────────────────────────
{
    const svg = fs.readFileSync(path.join(REPO, bar.icon), 'utf8');
    assert(/^<svg[\s>]/.test(svg.trim()) && /viewBox="0 0 24 24"/.test(svg), 'the icon is a 24x24 SVG');
    const colours = new Set((svg.match(/#[0-9a-fA-F]{3,6}\b/g) || []).map(s => s.toLowerCase()));
    assert(colours.size <= 1 && !/<image|<text|<linearGradient|<radialGradient/.test(svg), 'the icon is monochrome line art');
    assert(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(svg) && !/xlink:href/.test(svg), 'the icon loads nothing remote');
}

// ── Commands: contributed, in the palette, registered, activating ─────────────────────────────
const START_COMMANDS = [
    'twincat.openStartPage', 'twincat.createProject', 'twincat.openProject', 'twincat.generateSt',
    'twincat.openSettings', 'twincat.openGettingStarted', 'twincat.openRoadmap', 'twincat.openReleaseNotes',
    'twincat.reportIssue', 'twincat.detectXaeShell'
];
const contributed = new Map(c.commands.map(cmd => [cmd.command, cmd]));
const hidden = new Set((c.menus.commandPalette || []).filter(m => m.when === 'false').map(m => m.command));
const sources = [path.join(REPO, 'extension.js'), ...fs.readdirSync(path.join(REPO, 'src', 'commands')).map(f => path.join(REPO, 'src', 'commands', f))]
    .map(f => fs.readFileSync(f, 'utf8')).join('\n');
const registered = new Set([...sources.matchAll(/registerCommand\(\s*'([^']+)'/g)].map(m => m[1]));
for (const id of START_COMMANDS) {
    const cmd = contributed.get(id);
    assert(!!cmd && cmd.category === 'TC Toolkit', `${id} is contributed under the TC Toolkit category`);
    assert(!hidden.has(id), `${id} is in the Command Palette`);
    assert(registered.has(id), `${id} is registered`);
    assert(pkg.activationEvents.includes(`onCommand:${id}`), `${id} activates the extension (onCommand, needed on VS Code 1.67)`);
}
assert(pkg.activationEvents.includes('onView:twincatStart'), 'opening the Start view activates the extension');
assert(pkg.activationEvents.includes('workspaceContains:**/*.plcproj'), 'a folder holding a PLC project activates the extension (so its window can answer the XAE build confirmation of an agent)');
assert(pkg.activationEvents.includes('onWebviewPanel:twincat.startPage'), 'a restored start page activates the extension');
assert(contributed.has('twincat.updateLibraryDefinitions') && registered.has('twincat.updateLibraryDefinitions'),
    'Update Library Definitions (reused by the start page) is still contributed and registered');
for (const a of PROJECT_ACTIONS) assert(registered.has(a.command), `start-page action ${a.command} is a registered command`);
assert(/^\^1\.67\./.test(pkg.engines.vscode), `engine stays ^1.67 (${pkg.engines.vscode})`);

// ── Settings: the recent-list length and the XAE Shell paths ─────────────────────────────────────
{
    const props = allProps;
    const shown = props['tcToolkit.startPage.recentProjectsShown'];
    assert(!!shown && shown.type === 'integer' && shown.default === DEFAULT_RECENTS_SHOWN && shown.default === 2 && shown.minimum === 1 && shown.maximum === MAX_RECENTS,
        'tcToolkit.startPage.recentProjectsShown: integer, default 2, 1 to 10 (the stored cap)');
    assert(contributed.get('twincat.detectXaeShell').title === 'Detect XAE Shell Installations', 'the command reads "TC Toolkit: Detect XAE Shell Installations"');
    for (const v of XAE_SHELL_VERSIONS) {
        const p = props[v.setting];
        assert(!!p && p.type === 'string' && p.default === '' && p.scope === 'machine', `${v.setting} is a machine-scoped string, empty by default`);
        assert(!!p && typeof p.markdownDescription === 'string' && p.markdownDescription.includes(v.version) && /TcXaeShell\.exe/.test(p.markdownDescription)
            && p.markdownDescription.includes('Filled automatically with the installation found on this machine; change it if yours is elsewhere. Empty = not found.'),
            `${v.setting} describes itself (version ${v.version}, the full path, auto-filled, empty = not found)`);
    }
    assert(/32-bit/.test(props['tcToolkit.xaeShell.path4024'].markdownDescription) && /64-bit/.test(props['tcToolkit.xaeShell.path4026'].markdownDescription),
        'the descriptions say which shell is 32-bit and which is 64-bit');
    assert(ALLOWED_COMMANDS.has('twincat.detectXaeShell') && [...ALLOWED_COMMANDS].every(id => (id.startsWith('twincat.') || id.startsWith('tcToolkit.')) && registered.has(id)),
        'every command the start page may run is a registered twincat.* or tcToolkit.* command');
    assert(JSON.stringify(SETTINGS_SECTIONS) === JSON.stringify({ xaeShell: 'tcToolkit.xaeShell', gpp: 'tcToolkit.compiler.gppPath', xaeBuild: 'tcToolkit.xaeBuild', stDiff: 'tcToolkit.git.stDiff' }),
        'the page may open the Settings UI filtered to the XAE Shell, g++, XAE build or Git ST diff settings only');
    assert(ALLOWED_COMMANDS.has('twincat.detectGpp') && contributed.has('twincat.detectGpp'), 'the g++ Detect again runs the contributed twincat.detectGpp');
    assert([...USER_SETTINGS_SECTIONS].every(k => Object.prototype.hasOwnProperty.call(SETTINGS_SECTIONS, k))
        && props['tcToolkit.compiler.gppPath'].scope === 'machine' && USER_SETTINGS_SECTIONS.has('gpp'),
    'the machine-scoped g++ path opens in the User settings');
    assert(!/STruC\+\+/i.test(JSON.stringify(sections)), 'no setting names the compiler');
}

// ── Compile Project (R3.2): command, settings, and no compiler product name anywhere a user sees ──
{
    const cmd = contributed.get('twincat.compileProject');
    assert(!!cmd && cmd.category === 'TC Toolkit' && cmd.title === 'Build Project', 'twincat.compileProject is contributed as "TC Toolkit: Build Project" (user, 2026-11-13)');
    assert(!hidden.has('twincat.compileProject') && registered.has('twincat.compileProject'), 'Build Project is in the Command Palette and registered');
    assert(pkg.activationEvents.includes('onCommand:twincat.compileProject'), 'Build Project activates the extension (onCommand)');
    assert(ALLOWED_COMMANDS.has('twincat.compileProject'), 'the start page may run Build Project');
    const props = allProps;
    for (const key of ['tcToolkit.compiler.path', 'tcToolkit.compiler.nodePath']) {
        const p = props[key];
        assert(!!p && p.type === 'string' && p.default === '' && p.scope === 'machine' && /TC Toolkit: Build Project/.test(p.markdownDescription),
            `${key} is a machine-scoped string, empty by default, describing Build Project`);
    }
    assert(/an external IEC 61131-3 compiler|the external IEC 61131-3 compiler/.test(props['tcToolkit.compiler.path'].markdownDescription),
        'the compiler setting calls it an external IEC 61131-3 compiler');
    // User ruling 2026-11-09: the extension UI and README name no compiler product.
    const userFacing = ['package.json', 'README.md', path.join('docs', 'user-guide.md'),
        ...fs.readdirSync(path.join(REPO, 'media')).filter(f => /\.(js|css)$/.test(f)).map(f => path.join('media', f)),
        ...['src', path.join('src', 'commands'), path.join('src', 'lsp')].flatMap(d =>
            fs.readdirSync(path.join(REPO, d)).filter(f => f.endsWith('.js')).map(f => path.join(d, f)))];
    const naming = userFacing.filter(f => /STruC\+\+|strucpp/i.test(fs.readFileSync(path.join(REPO, f), 'utf8')));
    assert(naming.length === 0, `no shipped source, package.json or README names the compiler product (${naming.join(', ') || 'none'})`);
}

// ── Build through XAE (R14): commands, settings, the start page's allow-list ────────────────────
{
    const XAE_COMMANDS = {
        'twincat.xaeBuild': 'Build through XAE (requires TwinCAT)',
        'twincat.xaeBuildAndActivate': 'Build and Activate through XAE… (requires TwinCAT)',
        'twincat.xaeShowTargets': 'Show Activation Targets (requires TwinCAT)'
    };
    for (const [id, title] of Object.entries(XAE_COMMANDS)) {
        const cmd = contributed.get(id);
        assert(!!cmd && cmd.category === 'TC Toolkit' && cmd.title === title, `${id} is contributed as "TC Toolkit: ${title}"`);
        assert(registered.has(id) && !hidden.has(id), `${id} is registered and in the Command Palette`);
        assert(pkg.activationEvents.includes(`onCommand:${id}`), `${id} activates the extension (onCommand)`);
        assert(/^Build|^Show/.test(title) && !/^TwinCAT/.test(title), `${id}'s title names no product with TwinCAT (only "requires TwinCAT")`);
    }
    const palette = (c.menus.commandPalette || []);
    for (const id of Object.keys(XAE_COMMANDS)) {
        assert(palette.some(m => m.command === id && m.when === 'isWindows'), `${id} is in the Command Palette on Windows only (when: isWindows)`);
    }
    for (const id of ['twincat.xaeBuild', 'twincat.xaeBuildAndActivate']) {
        assert(contributed.get(id).enablement === '!twincat.xaeRunning', `${id} is disabled while a run is in progress (enablement: !twincat.xaeRunning)`);
    }
    assert(registered.has('twincat.xaeBuild.goToProblem') && !contributed.has('twincat.xaeBuild.goToProblem'), 'the XAE Go to Problem command is internal (registered, not contributed)');
    // User request 2026-11-16: Show Activation Targets became a start-page tile (it was not allowed before).
    assert(['twincat.xaeBuild', 'twincat.xaeBuildAndActivate', 'twincat.xaeShowTargets', 'twincat.goOnline', 'twincat.goOffline'].every(id => ALLOWED_COMMANDS.has(id)),
        'the start page may run the XAE builds, Show Activation Targets and Go Online / Go Offline');
    assert(JSON.stringify(XAE_ACTIONS.map(a => a.command)) === '["twincat.xaeBuild","twincat.xaeBuildAndActivate","twincat.xaeShowTargets"]'
        && XAE_ACTIONS.every(a => !/TwinCAT/.test(a.label)), 'the start page has the three XAE tiles, none named with TwinCAT');
    const sec = sections.find(s => s.id === 'tcToolkit.xaeBuild');
    assert(!!sec && sec.title === 'XAE Build' && !/TwinCAT/i.test(sec.title), 'the settings section tcToolkit.xaeBuild is titled "XAE Build"');
    const p = (k) => allProps[`tcToolkit.xaeBuild.${k}`];
    assert(p('showWindow') && p('showWindow').type === 'boolean' && p('showWindow').default === false, 'showWindow: boolean, false (headless by default)');
    assert(p('showWindow') && /always shown during activation/.test(p('showWindow').markdownDescription) && /version switch/.test(p('showWindow').markdownDescription),
        'showWindow says the window is always shown during activation and after a version switch');
    assert(p('configuration') && p('configuration').default === 'Release' && p('platform') && p('platform').default === 'TwinCAT RT (x64)', 'configuration Release, platform TwinCAT RT (x64)');
    assert(p('timeoutMinutes') && p('timeoutMinutes').default === 30 && p('timeoutMinutes').minimum === 5 && p('timeoutMinutes').maximum === 240, 'timeoutMinutes 30 (5-240)');
    assert(p('stallMinutes') && p('stallMinutes').default === 10 && p('stallMinutes').minimum === 2 && p('stallMinutes').maximum === 60, 'stallMinutes 10 (2-60)');
    assert(!Object.keys(allProps).some(k => /targetNetId/i.test(k)), 'there is no activation-target setting');
    // The platform is a dropdown (user, 2026-11-13): every platform both samples' solutions declare,
    // the default among them; the configuration stays free text (solutions can name their own).
    const { XAE_BUILD_DEFAULTS, XAE_PLATFORMS } = require('../src/xaeBuildSettings');
    const plat = p('platform');
    assert(plat && JSON.stringify(plat.enum) === JSON.stringify(XAE_PLATFORMS.map(x => x.name))
        && JSON.stringify(plat.enumDescriptions) === JSON.stringify(XAE_PLATFORMS.map(x => x.description)),
        'platform: enum and enumDescriptions equal XAE_PLATFORMS');
    assert(plat && plat.enum.includes(plat.default), 'the platform default is one of the enum values');
    {
        const slnPlatforms = new Set();
        for (const sln of ['TcToolkitSample/TcToolkitSample.sln', 'TcToolkitSample2/TcToolkitSample2.sln']) {
            const f = path.join(__dirname, '..', 'sample', ...sln.split('/'));
            if (!fs.existsSync(f)) continue;
            const section = (/GlobalSection\(SolutionConfigurationPlatforms\)[\s\S]*?EndGlobalSection/.exec(fs.readFileSync(f, 'utf8')) || [''])[0];
            for (const m of section.matchAll(/^\s*[^|\r\n=]+\|([^=\r\n]+?)\s*=/gm)) slnPlatforms.add(m[1]);
        }
        const missing = [...slnPlatforms].filter(x => !plat.enum.includes(x));
        assert(slnPlatforms.size >= 9 && missing.length === 0, `every platform the samples' solutions declare is offered (${slnPlatforms.size}; missing: ${missing.join(', ') || 'none'})`);
    }
    assert(p('configuration') && p('configuration').type === 'string' && !p('configuration').enum, 'configuration stays free text (custom solution configurations)');
    assert(Object.keys(XAE_BUILD_DEFAULTS).every(k => JSON.stringify(p(k).default) === JSON.stringify(XAE_BUILD_DEFAULTS[k])), 'package.json defaults equal xaeBuildSettings defaults');
}

// ── Welcome content ─────────────────────────────────────────────────────────────────────────────
{
    const start = (c.viewsWelcome || []).find(w => w.view === 'twincatStart');
    assert(!!start, 'the Start view has welcome content');
    const links = start ? [...start.contents.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]) : [];
    const cmdLinks = links.filter(l => l.startsWith('command:')).map(l => l.slice('command:'.length));
    for (const id of ['twincat.createProject', 'twincat.openProject', 'twincat.openStartPage', 'twincat.openSettings', 'twincat.openGettingStarted']) {
        assert(cmdLinks.includes(id), `Start view offers ${id}`);
    }
    assert(cmdLinks.every(id => contributed.has(id)), 'every welcome command link names a contributed command');
    const web = links.filter(l => /^https:/.test(l));
    assert(web.includes('https://claude.ai/artifact/8RG7TZtBV2cuupsrwWtknv'), 'Start view links the roadmap page');
    assert(web.includes('https://github.com/AbuShaqra/tc-toolkit/releases') && web.includes('https://github.com/AbuShaqra/tc-toolkit/issues'),
        'Start view links the release notes and the issue tracker');
}

// ── Start page HTML: offline, strict CSP, theme-aware ──────────────────────────────────────────
{
    const html = renderStartPageHtml({
        cspSource: 'vscode-webview://abc', nonce: 'N0nce', styleUri: 'vscode-webview://abc/startPage.css',
        scriptUri: 'vscode-webview://abc/startPage.js', nameScriptUri: 'vscode-webview://abc/projectName.js',
        versions: TEMPLATE_VERSIONS
    });
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html);
    assert(!!csp && /default-src 'none'/.test(csp[1]) && /script-src 'nonce-N0nce'/.test(csp[1]) && !/unsafe-inline|unsafe-eval|https?:/.test(csp[1]),
        `strict CSP (${csp && csp[1]})`);
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]);
    assert(scripts.length === 2 && scripts.every(s => /nonce="N0nce"/.test(s) && /src="vscode-webview:/.test(s)), 'only the two local nonce scripts');
    const urls = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]);
    assert(urls.every(u => u.startsWith('vscode-webview://')), `no remote load in the page (${urls.join(', ')})`);
    assert(/<svg class="logo brand-mark" viewBox="26 60 210 136"[^>]*aria-hidden="true"/.test(html) && /stroke="currentColor"/.test(html) && /fill="#E2001A"/.test(html)
        && !/<img\b/.test(html), 'the title carries the extension\'s mark as inline SVG (theme-coloured letters, the red square), no image to load');
    for (const v of TEMPLATE_VERSIONS) assert(html.includes(`value="${v.id}"`), `version ${v.id} is offered`);
    for (const l of HELP_LINKS) assert(html.includes(`data-link="${l.id}"`), `help link ${l.id} is on the page`);
    assert(/<span class="action-label">Build project<\/span>/.test(html) && /aria-label="Build options"/.test(html),
        'the project tile and its dropdown are named Build, like the command Build Project (user, 2026-11-13)');
    assert(/id="compile-project" disabled/.test(html) && /Check the project with the IEC 61131-3 compiler/.test(html) && !/later release/.test(html) && !/STruC\+\+/i.test(html),
        'Build project is disabled until the host says a project is open, is no longer "coming later", and names no compiler product');
    const settingsCard = /<section class="card" id="settings"[\s\S]*?<\/section>/.exec(html);
    assert(!!settingsCard && /<ul id="xae-list"/.test(settingsCard[0]) && /<button type="button" id="xae-change"[^>]*>Change…<\/button>/.test(settingsCard[0])
        && /data-command="twincat\.detectXaeShell">Detect again<\/button>/.test(settingsCard[0]),
        'the Settings card has the XAE Shell rows, Change… and Detect again');
    assert(!!settingsCard && /<h3 id="gpp-title">g\+\+<\/h3>/.test(settingsCard[0]) && /<ul id="gpp-list"/.test(settingsCard[0])
        && /<button type="button" id="gpp-change"[^>]*>Change…<\/button>/.test(settingsCard[0])
        && /data-command="twincat\.detectGpp"[^>]*>Detect again<\/button>/.test(settingsCard[0]) && /id="gpp-hint"[^>]*>Optional[^<]*Build with g\+\+/.test(settingsCard[0]),
    'the Settings card has the g++ row, says it is optional (Build with g++ only), with Change… and Detect again');
    assert(!/style="/.test(html) && !/ on[a-z]+="/.test(html), 'no inline style or event handler (the CSP would block them)');
    const css = fs.readFileSync(path.join(REPO, 'media', 'startPage.css'), 'utf8');
    assert(!/https?:|@import|url\(/.test(css), 'the stylesheet loads nothing');
    const colours = (css.match(/#[0-9a-fA-F]{3,6}\b|rgb\(/g) || []).length;
    assert(/var\(--vscode-editor-background\)/.test(css) && colours === 0, 'colours come from VS Code theme variables (fallback rgba only)');
    const js = fs.readFileSync(path.join(REPO, 'media', 'startPage.js'), 'utf8');
    assert(!/fetch\(|XMLHttpRequest|https?:\/\//.test(js), 'the page script makes no network request');
}

// ── Marketplace manifest (R11): what vsce and Open VSX publish from ─────────────────────────────
{
    const GITHUB = 'https://github.com/AbuShaqra/tc-toolkit';
    assert(pkg.publisher === 'a-abushaqra', 'the publisher is the Marketplace / Open VSX publisher ID');
    assert(pkg.repository && pkg.repository.url === `${GITHUB}.git` && pkg.bugs && pkg.bugs.url === `${GITHUB}/issues`
        && typeof pkg.homepage === 'string' && pkg.homepage.startsWith(GITHUB),
        'repository, bugs and homepage point at the GitHub repository (vsce rewrites README links against it)');
    const licence = fs.readFileSync(path.join(REPO, 'LICENSE'), 'utf8');
    assert(pkg.license === 'AGPL-3.0-or-later' && /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/.test(licence),
        'the licence field matches LICENSE (vsce packages it, so the release needs no --skip-license)');
    assert(typeof pkg.icon === 'string' && /\.png$/.test(pkg.icon) && fs.existsSync(path.join(REPO, pkg.icon)), 'the gallery icon is a PNG that exists');
    assert(pkg.galleryBanner && /^#[0-9a-fA-F]{6}$/.test(pkg.galleryBanner.color) && pkg.galleryBanner.theme === 'dark', 'the gallery banner is dark');
    const VALID = ['Programming Languages', 'Snippets', 'Linters', 'Themes', 'Debuggers', 'Formatters', 'Keymaps', 'SCM Providers',
        'Other', 'Extension Packs', 'Language Packs', 'Data Science', 'Machine Learning', 'Visualization', 'Notebooks', 'Education', 'Testing', 'AI', 'Chat'];
    assert(Array.isArray(pkg.categories) && pkg.categories.length > 0 && pkg.categories.every((/** @type {string} */ cat) => VALID.includes(cat)),
        `every category is one the Marketplace knows (${pkg.categories})`);
    assert(Array.isArray(pkg.keywords) && pkg.keywords.length > 0 && pkg.keywords.length <= 30
        && new Set(pkg.keywords).size === pkg.keywords.length, 'at most 30 keywords, no duplicates (vsce refuses more)');
    assert(typeof pkg.description === 'string' && pkg.description.length <= 200 && !/affiliated/i.test(pkg.description),
        'the description is one short sentence; the not-affiliated notice lives in the README');
    // The id is `<publisher>.<name>`; the code reads it from context.extension.id (or package.json), never as a literal.
    const id = `${pkg.publisher}.${pkg.name}`.toLowerCase();
    /** @param {string} dir @returns {string[]} */
    const jsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? jsFiles(path.join(dir, e.name)) : (/\.js$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const literal = [path.join(REPO, 'extension.js'), ...jsFiles(path.join(REPO, 'src'))]
        .filter(f => fs.readFileSync(f, 'utf8').toLowerCase().includes(id)).map(f => path.relative(REPO, f));
    assert(literal.length === 0, `no shipped source hard-codes the extension id ${id} (${literal.join(', ') || 'none'})`);
    // One vsce, no escape-hatch flags: CI packages exactly as Release does, and Publish uploads with the same version.
    const wf = (/** @type {string} */ f) => fs.readFileSync(path.join(REPO, '.github', 'workflows', f), 'utf8');
    const publishYml = wf('publish.yml');
    const pinned = (publishYml.match(/VSCE_VERSION: '([^']+)'/) || [])[1];
    const packs = ['ci.yml', 'release.yml'].map(f => (wf(f).match(/npx --yes @vscode\/vsce@(\S+) package/) || [])[1]);
    assert(!!pinned && packs.every(v => v === pinned), `CI, Release and Publish use the same pinned vsce (${pinned}; ${packs})`);
    assert(['ci.yml', 'release.yml'].every(f => !/--skip-license|--allow-missing-repository/.test(wf(f))), 'no workflow packages with --skip-license or --allow-missing-repository');
    assert(/uses: \.\/\.github\/workflows\/publish\.yml/.test(wf('release.yml')) && /--skip-duplicate/.test(publishYml),
        'Release hands its VSIX to Publish, whose uploads are safe to retry');
}

// ── Packaging: the derived templates ship, the raw XAE source does not ─────────────────────────
{
    const ignore = fs.readFileSync(path.join(REPO, '.vscodeignore'), 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    assert(ignore.includes('resources/templates/xae-3.1.4024/**'), '.vscodeignore drops the raw XAE 3.1.4024 source');
    assert(!ignore.some(l => l === 'resources/templates/**' || l === 'resources/**'), '.vscodeignore no longer drops every template');
    assert(!ignore.some(l => /^media\/(startPage|projectName|twincat-activitybar)/.test(l)), 'the start page and icon files ship');
}

// ── AI agents (R16 phase 5): the XAE gate, the Connect command, the Copilot provider ─────────────
{
    const sec = sections.find(s => s.id === 'tcToolkit.mcp');
    const gate = allProps['tcToolkit.mcp.allowXaeBuild'];
    const confirm = allProps['tcToolkit.mcp.confirmXaeBuild'];
    assert(!!sec && sec.title === 'AI Agents' && JSON.stringify(Object.keys(sec.properties)) === JSON.stringify(['tcToolkit.mcp.allowXaeBuild', 'tcToolkit.mcp.confirmXaeBuild', 'tcToolkit.mcp.allowTestRun']),
        'the "AI Agents" section holds the XAE gate/confirmation and the test-run gate');
    assert(!!confirm && confirm.type === 'boolean' && confirm.default === true && confirm.scope === 'application'
        && /user settings/.test(confirm.markdownDescription) && !/TwinCAT/.test(confirm.markdownDescription),
        'tcToolkit.mcp.confirmXaeBuild is on by default and application-scoped (a workspace settings file cannot turn the question off)');
    const { USER_SCOPE_SETTINGS } = require(path.join(REPO, 'src', 'mcp', 'settings.js'));
    assert(JSON.stringify(USER_SCOPE_SETTINGS) === JSON.stringify({
        'tcToolkit.mcp.allowXaeBuild': false, 'tcToolkit.mcp.confirmXaeBuild': true, 'tcToolkit.mcp.allowTestRun': false
    })
        && Object.keys(USER_SCOPE_SETTINGS).every(k => allProps[k].scope === 'application' && allProps[k].default === USER_SCOPE_SETTINGS[k]),
        'each user-scope MCP setting defaults to its safe value (the gate off, the confirmation on)');
    assert(!!gate && gate.type === 'boolean' && gate.default === false && gate.scope === 'application',
        'tcToolkit.mcp.allowXaeBuild is off by default and application-scoped (a workspace settings file, which an agent can edit, cannot turn it on)');
    const { SETTINGS } = require(path.join(REPO, 'src', 'mcp', 'settings.js'));
    assert(Object.keys(SETTINGS).every(k => k in allProps && !allProps[k].deprecationMessage),
        'every setting the MCP server reads is a contributed, live tcToolkit.* setting');
    const cmd = c.commands.find(x => x.command === 'twincat.mcp.connect');
    assert(!!cmd && cmd.category === 'TC Toolkit' && !/TwinCAT/i.test(cmd.title) && pkg.activationEvents.includes('onCommand:twincat.mcp.connect'),
        'TC Toolkit: Connect AI Agent… is contributed under TC Toolkit and activates the extension');
    assert(!(c.menus.commandPalette || []).some(m => m.command === 'twincat.mcp.connect'), 'Connect AI Agent… is in the Command Palette everywhere');
    // Visible entry points (user report 2026-12-02: the palette alone was not found): the PLC Objects
    // title bar and the start page's AI agents card.
    const titleEntries = (c.menus['view/title'] || []).filter(m => m.command === 'twincat.mcp.connect');
    assert(cmd.icon === '$(sparkle)' && titleEntries.length === 1 && titleEntries[0].when === 'view == twincatExplorer'
        && /^navigation@\d+$/.test(titleEntries[0].group),
        'Connect AI Agent… has a $(sparkle) button in the PLC Objects title bar, shown with or without a project');
    assert(!(c.menus['view/item/context'] || []).some(m => m.command === 'twincat.mcp.connect'), 'and only there: no context-menu entry clutters the tree');
    assert(ALLOWED_COMMANDS.has('twincat.mcp.connect'), 'the start page may run Connect AI Agent…');
    const startHtml = require(path.join(REPO, 'src', 'startPageHtml.js')).renderStartPageHtml({ cspSource: 'x', nonce: 'n', styleUri: 's', scriptUri: 'j', nameScriptUri: 'p', versions: [] });
    assert(/<section class="card" id="agents"[\s\S]*?id="connect-agent" data-command="twincat\.mcp\.connect"[\s\S]*?Connect AI Agent…[\s\S]*?<\/section>/.test(startHtml)
        && !/id="connect-agent"[^>]*data-needs-project/.test(startHtml),
        'the start page has an AI agents card whose Connect AI Agent… tile runs twincat.mcp.connect, usable without an open project');
    // R18/R19: a Unit tests card and a Git diffs as ST card, plus the setting row.
    assert(/<section class="card" id="tests"[\s\S]*?tcToolkit\.tests\.open[\s\S]*?tcToolkit\.tests\.refresh[\s\S]*?<\/section>/.test(startHtml),
        'the start page has a Unit tests card that opens the Test Explorer and refreshes it');
    assert(/<section class="card" id="stdiff"[\s\S]*?tcToolkit\.enableStTextconv[\s\S]*?tcToolkit\.disableStTextconv[\s\S]*?tcToolkit\.refreshStChanges[\s\S]*?<\/section>/.test(startHtml),
        'the start page has a Git diffs as ST card with enable, disable and refresh');
    assert(/id="st-diff-setting-change"/.test(startHtml) && SETTINGS_SECTIONS.stDiff === 'tcToolkit.git.stDiff',
        'the Settings card can open the ST diff setting');
    for (const command of ['tcToolkit.tests.open', 'tcToolkit.tests.refresh', 'tcToolkit.enableStTextconv',
        'tcToolkit.disableStTextconv', 'tcToolkit.refreshStChanges']) {
        assert(ALLOWED_COMMANDS.has(command), `the start page may run ${command}`);
    }
    const gitSetting = allProps['tcToolkit.git.stDiff'];
    assert(gitSetting && JSON.stringify(gitSetting.enum) === JSON.stringify(['manual', 'on', 'off']) && gitSetting.default === 'manual',
        'tcToolkit.git.stDiff is contributed as manual/on/off, manual by default');
    const src = fs.readFileSync(path.join(REPO, 'src', 'commands', 'mcpCommands.js'), 'utf8');
    assert(/registerCommand\('twincat\.mcp\.connect'/.test(src), 'the Connect command is registered');
    const { PROVIDER_ID } = (() => { const M = require('module'); const load = M._load; M._load = function (r) { return r === 'vscode' ? {} : load.apply(this, arguments); };
        try { return require(path.join(REPO, 'src', 'commands', 'mcpCommands.js')); } finally { M._load = load; } })();
    assert(JSON.stringify(c.mcpServerDefinitionProviders) === JSON.stringify([{ id: PROVIDER_ID, label: 'TC Toolkit' }]),
        'mcpServerDefinitionProviders declares the provider id the code registers, labelled TC Toolkit');
    assert(pkg.engines.vscode === '^1.67.0' && /typeof lm\.registerMcpServerDefinitionProvider === 'function'/.test(src),
        'the provider is feature-detected; the engine floor stays ^1.67.0');
}

if (errors) {
    console.error(`\n${errors} failure(s)`);
    process.exit(1);
}
console.log('\nAll start contribution tests passed.');
