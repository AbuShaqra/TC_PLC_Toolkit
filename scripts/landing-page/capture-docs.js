/**
 * @file scripts/landing-page/capture-docs.js
 * @description Captures the user guide's screenshots (docs/images/*.png) in a real VS Code (code-server),
 * with the same demo copy of the extension and sample workspace as record-demo.js. Each shot is cropped
 * to the part of the window the guide talks about, so it stays small and uncluttered.
 *
 * Dev-only (not shipped). Needs what record-demo.js needs (code-server, Playwright, g++ for the test run):
 *
 *     CODE_SERVER=/opt/code-server/bin/code-server node scripts/landing-page/capture-docs.js [shot …]
 *
 * With shot names, only those are captured (see SHOTS below). The online shot shows the simulated PLC of
 * record-demo.js, as the website does.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { prepare, startServer, openWorkbench, WS, TMP } = require('./record-demo.js');

const OUT_DIR = path.resolve(__dirname, '..', '..', 'docs', 'images');

/** Helpers bound to one page. */
function kit(p) {
    const w = (ms) => p.waitForTimeout(ms);
    const command = async (name, wait = 1200) => {
        await p.keyboard.press('Control+Shift+P'); await w(500);
        await p.keyboard.type(name, { delay: 12 }); await w(800); await p.keyboard.press('Enter'); await w(wait);
    };
    const row = (label) => p.locator(`.monaco-list-row[aria-label*="${label}"]`).first();
    const clean = async () => {
        await command('View: Close All Editors', 600);
        await command('View: Close Panel', 400);
        await command('Notifications: Clear All', 400);
        await p.keyboard.press('Escape');
    };
    const expand = async (label) => {
        const r = row(label);
        if (await r.count() && (await r.getAttribute('aria-expanded')) === 'false') { await r.click(); await w(700); }
    };
    const collapseView = async (title) => {
        const h = p.locator(`.pane-header[aria-label^="${title}"]`).first();
        if (await h.count() && (await h.getAttribute('aria-expanded')) === 'true') { await h.click(); await w(500); }
    };
    const openView = async (title) => {
        const h = p.locator(`.pane-header[aria-label^="${title}"]`).first();
        if (await h.count() && (await h.getAttribute('aria-expanded')) === 'false') { await h.click(); await w(800); }
    };
    const tcSidebar = async () => {
        const item = p.locator('.activitybar li.action-item:has(a[aria-label^="TC Toolkit"])').first();
        if (!/\bchecked\b/.test((await item.getAttribute('class')) || '')) { await item.click(); await w(2000); }
        await collapseView('Start'); await openView('PLC Objects');
        for (const f of ['POUs', 'Actuators']) await expand(f);
    };
    const open = async (file, shrink = true) => {
        await p.keyboard.press('Control+P'); await w(500);
        await p.keyboard.type(file, { delay: 15 }); await w(1200); await p.keyboard.press('Enter'); await w(5000);
        if (shrink) { // a shorter declaration pane: drag the splitter up, as record-demo.js does
            await p.mouse.move(1000, 505); await p.mouse.down(); await p.mouse.move(1000, 330, { steps: 16 }); await p.mouse.up(); await w(800);
            await p.mouse.click(1000, 845); await w(400); // drop any selection the drag left: click a blank spot low in the implementation pane
        }
    };
    const box = async (sel) => (await p.locator(sel).first().boundingBox());
    const shot = async (name, clip) => {
        await p.mouse.move(2, 2); await w(600);
        await p.screenshot({ path: path.join(OUT_DIR, name + '.png'), clip });
        console.log('written:', name + '.png');
    };
    return { w, command, row, open, clean, tcSidebar, expand, collapseView, openView, box, shot };
}

const SHOTS = {
    /** The PLC Objects tree, folders open. */
    async objects(p, k) {
        await k.clean(); await k.tcSidebar();
        await k.collapseView('PLC Libraries'); await k.collapseView('PLC Watch');
        await k.expand('FB_Cylinder.TcPOU');
        const sb = await k.box('.part.sidebar');
        await k.shot('plc-objects', { x: sb.x, y: sb.y, width: sb.width, height: Math.min(sb.height, 560) });
    },
    /** The two-pane editor on a function block. */
    async editor(p, k) {
        await k.clean(); await k.command('View: Close Primary Side Bar', 600);
        await k.open('FB_Cylinder.TcPOU');
        const ed = await k.box('.part.editor');
        await k.shot('two-pane-editor', { x: ed.x, y: ed.y, width: ed.width, height: 420 });
    },
    /** MAIN online with live values (simulated PLC). */
    async online(p, k) {
        await k.clean(); await k.command('View: Close Primary Side Bar', 600);
        await k.open('MAIN.TcPOU');
        await k.command('TC Toolkit: Go Online', 1400);
        await p.keyboard.press('Enter'); await k.w(4000);
        await k.command('Notifications: Clear All', 400);
        await k.w(2500);
        const ed = await k.box('.part.editor');
        await k.shot('online', { x: ed.x, y: ed.y, width: ed.width, height: 560 });
        await k.command('TC Toolkit: Go Offline', 1500);
    },
    /** Test Explorer after a real run: just the list. */
    async tests(p, k) {
        await k.clean();
        await k.command('TC Toolkit: Open Test Explorer', 3000);
        await k.command('TC Toolkit: Run All Unit Tests', 1000);
        const until = Date.now() + 180000;
        while (Date.now() < until && !(await p.locator('.test-explorer .codicon-testing-passed-icon').count())) await k.w(2000);
        await k.w(2500);
        await k.command('Test: Collapse All Tests', 800);
        const first = p.locator('.test-explorer .monaco-list-row[aria-expanded="false"]').first();
        if (await first.count()) { await first.click(); await p.keyboard.press('ArrowRight'); await k.w(600); }
        await k.command('View: Close Panel', 400);
        await k.command('Notifications: Clear All', 400);
        await p.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }); await k.w(500);
        const sb = await k.box('.part.sidebar');
        await k.shot('test-explorer', { x: sb.x, y: sb.y, width: sb.width, height: 330 });
    },
    /** Member completion of a global variable list. */
    async completion(p, k) {
        await k.clean(); await k.command('View: Close Primary Side Bar', 600);
        await k.open('MAIN.TcPOU', false);
        const ed = await k.box('.part.editor');
        await p.mouse.click(ed.x + 500, ed.y + ed.height - 120); await k.w(300);
        await p.keyboard.press('Control+End'); await p.keyboard.press('Enter'); await p.keyboard.press('Enter');
        await p.keyboard.type('GVL_Hmi.', { delay: 90 }); await k.w(1800);
        // Crop around the suggestion list (it lives in the editor's webview frame) and the lines above it.
        let sw = null;
        for (const f of p.frames()) {
            const el = f.locator('.suggest-widget.visible').first();
            if (await el.count()) { sw = await el.boundingBox(); break; }
        }
        if (!sw) throw new Error('no completion list on screen');
        // The list opens above or below the typed line, so keep 60 px of lines on both sides of it.
        const x = Math.max(ed.x, sw.x - 300), y = Math.max(ed.y, sw.y - 100);
        await k.shot('completion', { x, y, width: Math.min(760, sw.x + sw.width + 40 - x), height: Math.min(ed.y + ed.height, sw.y + sw.height + 60) - y });
        await p.keyboard.press('Escape');
        await k.command('File: Revert File', 800);
        await k.command('View: Close All Editors', 800);
        const dlg = p.getByRole('button', { name: "Don't Save" });
        if (await dlg.count()) { await dlg.click(); await k.w(800); }
        execFileSync('git', ['checkout', '-q', '--', '.'], { cwd: WS }); await k.w(2000);
    }
};

(async () => {
    const only = process.argv.slice(2);
    for (const n of only) if (!SHOTS[n]) throw new Error(`unknown shot '${n}' (known: ${Object.keys(SHOTS).join(', ')})`);
    prepare();
    const server = await startServer();
    try {
        fs.mkdirSync(OUT_DIR, { recursive: true });
        // A narrower window than the demo's, so an editor shot keeps readable text in the docs' column.
        const { ctx, p } = await openWorkbench({ dsf: 2, width: 1100 });
        const k = kit(p);
        for (const [name, fn] of Object.entries(SHOTS)) if (!only.length || only.includes(name)) await fn(p, k);
        await ctx.close();
    } finally {
        server.kill();
        fs.rmSync(TMP, { recursive: true, force: true });
    }
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
