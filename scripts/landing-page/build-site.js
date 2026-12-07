/**
 * @file scripts/landing-page/build-site.js
 * @description Builds the GitHub Pages site into `_site/`: the landing page (site/), its images
 * (from media/), and the documentation pages, rendered from docs/user-guide.md, README.md's Install
 * section and CHANGELOG.md, so the docs on the site can never drift from the guide in the repo.
 *
 * The guide is split into one page per `##` section, grouped in the sidebar by GROUPS below. Links
 * inside the guide (`#anchor`) are rewritten to the page that holds the anchor; links to other repo
 * files go to GitHub. Run by .github/workflows/pages.yml; locally:
 *
 *     npm i --no-save marked@18.4.0 && node scripts/landing-page/build-site.js
 *
 * Dev-only (not shipped; .vscodeignore excludes scripts/landing-page/ and site/).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { Marked } = require('marked');

const REPO = path.resolve(__dirname, '..', '..');
const OUT = path.join(REPO, process.env.SITE_OUT || '_site');
const GH = 'https://github.com/AbuShaqra/TC_PLC_Toolkit';
const GH_BLOB = GH + '/blob/main/';
const GUIDE_URL_RE = /https:\/\/github\.com\/AbuShaqra\/TC_PLC_Toolkit\/blob\/main\/docs\/user-guide\.md(#[\w-]+)?/g;

/** The sidebar: group title -> the guide's `##` anchors, in order. 'install' and 'changelog' are extra pages. */
const GROUPS = [
    ['Getting started', ['install', 'two-pane-editor', 'tc-toolkit-sidebar-and-start-page', 'create-a-new-twincat-project']],
    ['Navigate and edit', ['plc-objects-explorer', 'plc-libraries-explorer', 'update-library-definitions', 'structured-text-language-support', 'generate-st']],
    ['Build', ['build-project', 'build-and-activate-through-xae']],
    ['Run and monitor', ['online-monitoring-live-values-write-plc-watch']],
    ['Test and review', ['unit-tests', 'compare-twincat-xml-as-st']],
    ['AI agents', ['ai-agents-mcp-server', 'for-ai-coding-assistants']],
    ['Reference', ['settings', 'how-library-symbols-are-resolved', 'known-limitations', 'changelog']]
];

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to dashes. */
function slug(text) {
    return text.trim().toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Splits markdown into its `## ` sections (code fences respected). */
function splitH2(md) {
    const lines = md.split(/\r?\n/);
    const head = [];
    const sections = [];
    let fence = false;
    for (const line of lines) {
        if (/^\s*```/.test(line)) fence = !fence;
        const m = !fence && /^## (.+)$/.exec(line);
        if (m) sections.push({ title: m[1].trim(), id: slug(m[1]), lines: [] });
        else (sections.length ? sections[sections.length - 1].lines : head).push(line);
    }
    return { head: head.join('\n'), sections: sections.map(s => ({ ...s, md: s.lines.join('\n') })) };
}

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────────
const guide = splitH2(fs.readFileSync(path.join(REPO, 'docs', 'user-guide.md'), 'utf8'));
const readme = splitH2(fs.readFileSync(path.join(REPO, 'README.md'), 'utf8'));
const changelogMd = fs.readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf8').replace(/^# .*\r?\n/, '');

/** @type {Map<string, {id: string, title: string, md: string}>} */
const pages = new Map();
const install = readme.sections.find(s => s.id === 'install');
if (!install) throw new Error('README.md has no "## Install" section');
pages.set('install', { id: 'install', title: 'Install', md: install.md });
for (const s of guide.sections) if (s.id !== 'contents') pages.set(s.id, s);
pages.set('changelog', { id: 'changelog', title: 'Changelog', md: changelogMd });

const order = GROUPS.flatMap(([, ids]) => ids);
for (const id of order) if (!pages.has(id)) throw new Error(`GROUPS names "${id}", which is not a section of the guide`);
for (const id of pages.keys()) if (!order.includes(id)) throw new Error(`the guide's section "${id}" is in no GROUPS entry — add it`);

// Which page holds each anchor (the page's own id, and every heading inside it).
/** @type {Map<string, string>} */
const anchorPage = new Map();
for (const [id, p] of pages) {
    anchorPage.set(id, id);
    let fence = false;
    for (const line of p.md.split(/\r?\n/)) {
        if (/^\s*```/.test(line)) fence = !fence;
        const m = !fence && /^#{2,6} (.+)$/.exec(line);
        if (m && !anchorPage.has(slug(m[1]))) anchorPage.set(slug(m[1]), id);
    }
}

/** A link inside the docs, rewritten for the site. `prefix` is the path from the page to docs/. */
function rewriteHref(href, prefix) {
    if (/^(https?:|mailto:)/.test(href)) {
        return href.replace(GUIDE_URL_RE, (_, a) => guideLink(a, prefix));
    }
    if (href.startsWith('#')) return guideLink(href, prefix);
    const clean = href.replace(/^\.\//, '');
    if (/^(\.\.\/)?CHANGELOG\.md$/.test(clean)) return prefix + 'changelog.html';
    if (/^(\.\.\/)?docs\/user-guide\.md(#.*)?$/.test(clean) || /^user-guide\.md(#.*)?$/.test(clean)) return guideLink(clean.replace(/^.*user-guide\.md/, ''), prefix);
    if (clean.startsWith('../')) return GH_BLOB + clean.slice(3);
    return GH_BLOB + 'docs/' + clean;
}
function guideLink(hash, prefix) {
    if (!hash) return prefix;
    const a = hash.slice(1);
    const page = anchorPage.get(a);
    if (!page) return prefix;
    return prefix + page + '.html' + (page === a ? '' : '#' + a);
}

/** A small Structured Text highlighter for the guide's ```st blocks (keywords, types, strings, numbers, comments). */
const ST_KEYWORDS = /^(PROGRAM|END_PROGRAM|FUNCTION_BLOCK|END_FUNCTION_BLOCK|FUNCTION|END_FUNCTION|METHOD|END_METHOD|PROPERTY|END_PROPERTY|ACTION|END_ACTION|INTERFACE|END_INTERFACE|VAR|VAR_INPUT|VAR_OUTPUT|VAR_IN_OUT|VAR_GLOBAL|VAR_TEMP|VAR_INST|VAR_STAT|VAR_EXTERNAL|CONSTANT|RETAIN|PERSISTENT|END_VAR|IF|THEN|ELSIF|ELSE|END_IF|CASE|OF|END_CASE|FOR|TO|BY|DO|END_FOR|WHILE|END_WHILE|REPEAT|UNTIL|END_REPEAT|RETURN|EXIT|CONTINUE|AND|OR|XOR|NOT|MOD|TRUE|FALSE|EXTENDS|IMPLEMENTS|THIS|SUPER|TYPE|END_TYPE|STRUCT|END_STRUCT|ARRAY|REFERENCE|POINTER|REF_TO|SETUP|END_SETUP|TEARDOWN|END_TEARDOWN|TEST|END_TEST)$/;
const ST_TYPES = /^(BOOL|BYTE|WORD|DWORD|LWORD|SINT|USINT|INT|UINT|DINT|UDINT|LINT|ULINT|REAL|LREAL|TIME|LTIME|DATE|TOD|DT|STRING|WSTRING)$/;
function highlightSt(code) {
    const re = /(\(\*[\s\S]*?\*\)|\/\/[^\n]*)|('(?:\$.|[^'$])*'|"(?:\$.|[^"$])*")|(\b\d[\d_.#]*\b)|([A-Za-z_]\w*)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(code))) {
        out += esc(code.slice(last, m.index));
        const t = esc(m[0]);
        if (m[1]) out += `<span class="cm">${t}</span>`;
        else if (m[2]) out += `<span class="str">${t}</span>`;
        else if (m[3]) out += `<span class="num">${t}</span>`;
        else if (ST_KEYWORDS.test(m[4])) out += `<span class="kw">${t}</span>`;
        else if (ST_TYPES.test(m[4])) out += `<span class="ty">${t}</span>`;
        else if (/^ASSERT_/.test(m[4])) out += `<span class="fn">${t}</span>`;
        else out += t;
        last = re.lastIndex;
    }
    return out + esc(code.slice(last));
}

function renderMd(md, prefix) {
    const marked = new Marked({ gfm: true });
    marked.use({
        renderer: {
            heading({ tokens, depth }) {
                const text = this.parser.parseInline(tokens);
                const id = slug(text);
                return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${text}</h${depth}>\n`;
            },
            code({ text, lang }) {
                if (!/^(st|iecst|structured-text)$/i.test(lang || '')) return false;
                return `<pre><code class="language-st">${highlightSt(text)}</code></pre>\n`;
            },
            image({ href, title, text }) {
                // The guide's screenshots live in docs/images/ and are copied next to the pages.
                // They are captured at 2x, so they are shown at half their pixel size.
                const local = /^images\//.test(href) ? path.join(REPO, 'docs', href) : undefined;
                const src = local ? prefix + href : href;
                let size = '';
                if (local) {
                    const png = fs.readFileSync(local);
                    size = ` width="${png.readUInt32BE(16) / 2}" height="${png.readUInt32BE(20) / 2}"`;
                }
                return `<img src="${esc(src)}" alt="${esc(text)}"${size}${title ? ` title="${esc(title)}"` : ''} loading="lazy">`;
            },
            link({ href, title, tokens }) {
                const text = this.parser.parseInline(tokens);
                const h = rewriteHref(href, prefix);
                const ext = /^https?:/.test(h) && !/^https:\/\/(tctoolkit\.dev|abushaqra\.github\.io)\b/.test(h);
                return `<a href="${esc(h)}"${title ? ` title="${esc(title)}"` : ''}${ext ? ' rel="noopener"' : ''}>${text}</a>`;
            }
        }
    });
    return marked.parse(md);
}

// ── Templates ──────────────────────────────────────────────────────────────────────────────────
function nav(root) {
    return `<nav>
  <div class="wrap wide">
    <a class="brand" href="${root}"><img src="${root}assets/marketplace-icon.png" alt="">TC Toolkit</a>
    <button class="menu-btn" type="button" aria-label="Menu" aria-expanded="false" aria-controls="nav-links"><span></span><span></span><span></span></button>
    <div class="links" id="nav-links">
      <a href="${root}#features">Features</a>
      <a href="${root}docs/">Docs</a>
      <a href="${root}docs/changelog.html">Changelog</a>
      <a class="gh" href="${GH}">GitHub</a>
    </div>
  </div>
</nav>`;
}
function footer() {
    return `<footer>
  <div class="wrap wide">
    <p>Built by <a href="https://www.linkedin.com/in/aabushaqra/">A. AbuShaqra</a>. TC Toolkit is an independent project, not affiliated with, endorsed by, or sponsored by Beckhoff Automation GmbH &amp; Co. KG. TwinCAT is a registered trademark of Beckhoff Automation GmbH, used here only to describe compatibility.</p>
    <div class="links">
      <a href="${GH}">GitHub</a>
      <a href="${GH_BLOB}LICENSE">License</a>
      <a href="https://www.linkedin.com/in/aabushaqra/">LinkedIn</a>
      <a href="mailto:hello@tctoolkit.dev">hello@tctoolkit.dev</a>
    </div>
  </div>
</footer>`;
}
function sidebar(current) {
    return GROUPS.map(([g, ids]) => `<div class="side-group"><h4>${esc(g)}</h4>${ids.map(id =>
        `<a href="${id}.html"${id === current ? ' class="current" aria-current="page"' : ''}>${esc(pages.get(id).title)}</a>`).join('')}</div>`).join('\n');
}
function shell({ title, description, body, root }) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="icon" type="image/png" href="${root}assets/marketplace-icon.png">
<link rel="stylesheet" href="${root}assets/site.css">
<link rel="stylesheet" href="${root}assets/docs.css">
</head>
<body>
${nav(root)}
${body}
${footer()}
<script src="${root}assets/menu.js" defer></script>
</body>
</html>
`;
}
const firstSentence = (md) => (md.replace(/```[\s\S]*?```/g, '').split(/\r?\n\s*\r?\n/).map(p => p.trim()).find(p => p && !/^[#|>!-]/.test(p)) || '')
    .replace(/\s+/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_`]/g, '').replace(/^(.{0,180}?[.!?:])\s.*$/, '$1')
    .replace(/^(.{150}\S*)\s.+$/, '$1 …');

// ── Write ──────────────────────────────────────────────────────────────────────────────────────
fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(REPO, 'site'), OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of ['marketplace-icon.png']) {
    fs.copyFileSync(path.join(REPO, 'media', f), path.join(OUT, 'assets', path.basename(f)));
}
// The landing page links the guide on GitHub; on the site those links go to the docs pages.
const indexPath = path.join(OUT, 'index.html');
fs.writeFileSync(indexPath, fs.readFileSync(indexPath, 'utf8').replace(GUIDE_URL_RE, (_, a) => guideLink(a, 'docs/')));

const docsDir = path.join(OUT, 'docs');
fs.mkdirSync(docsDir, { recursive: true });
fs.cpSync(path.join(REPO, 'docs', 'images'), path.join(docsDir, 'images'), { recursive: true });
for (let i = 0; i < order.length; i++) {
    const p = pages.get(order[i]);
    const prev = i > 0 ? pages.get(order[i - 1]) : null;
    const next = i < order.length - 1 ? pages.get(order[i + 1]) : null;
    const src = p.id === 'install' ? 'README.md' : p.id === 'changelog' ? 'CHANGELOG.md' : 'docs/user-guide.md';
    const body = `<div class="wrap wide docs">
  <aside class="side">${sidebar(p.id)}</aside>
  <main class="prose">
    <p class="crumbs"><a href="./">Docs</a> / ${esc(GROUPS.find(([, ids]) => ids.includes(p.id))[0])}</p>
    <h1>${esc(p.title)}</h1>
    ${renderMd(p.md, '')}
    <div class="pager">${prev ? `<a href="${prev.id}.html"><small>Previous</small>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a class="next" href="${next.id}.html"><small>Next</small>${esc(next.title)}</a>` : '<span></span>'}</div>
    <p class="edit"><a href="${GH}/edit/main/${src}">Edit this page on GitHub</a></p>
  </main>
</div>`;
    fs.writeFileSync(path.join(docsDir, p.id + '.html'), shell({ title: `${p.title} · TC Toolkit docs`, description: firstSentence(p.md) || p.title, body, root: '../' }));
}
// The docs home: the guide's introduction and a card per page, by group.
const intro = renderMd(guide.head.replace(/^# .*\r?\n/, ''), '');
const homeBody = `<div class="wrap wide docs">
  <aside class="side">${sidebar(null)}</aside>
  <main class="prose">
    <h1>TC Toolkit documentation</h1>
    ${intro}
    ${GROUPS.map(([g, ids]) => `<h2 id="${slug(g)}">${esc(g)}</h2>
    <div class="doc-cards">${ids.map(id => `<a class="doc-card" href="${id}.html"><strong>${esc(pages.get(id).title)}</strong><span>${esc(firstSentence(pages.get(id).md))}</span></a>`).join('')}</div>`).join('\n')}
  </main>
</div>`;
fs.writeFileSync(path.join(docsDir, 'index.html'), shell({ title: 'TC Toolkit documentation', description: 'Guides and reference for TC Toolkit, the VS Code extension for Beckhoff TwinCAT 3 PLC projects.', body: homeBody, root: '../' }));

console.log(`site written to ${path.relative(REPO, OUT)}: landing page + ${order.length} docs pages`);
