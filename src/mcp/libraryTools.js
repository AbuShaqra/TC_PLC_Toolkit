/**
 * @file mcp/libraryTools.js
 * @description R24's MCP library tools: `list_libraries`, `find_library_symbol`, `get_library`,
 * `get_library_symbol` and `suggest_libraries`. They read the same public library stub packs the unit
 * tests use (`core/stubPacks`), through `core/stubLibrary`, and are read-only and ungated.
 *
 * The packs are downloaded on demand into the one pack cache. A pack's `<Lib>.docs.json` supplies the
 * library description, each symbol's folder, kind, owner, summary and public link; older packs have
 * none, and the tools then work from the `.stlib`'s manifest and shipped ST source. `symbolsOf` only
 * fetches the docs file, never the `.stlib`, so a search does not download every pack.
 *
 * Settings, read like `testTools.js` reads them (`readMcpConfig` + `readServerSettings`):
 * `tcToolkit.tests.libraryStubs` (`download` default / `off` — no downloads, only what is cached or
 * in the folder) and `tcToolkit.tests.libraryStubsFolder` (a folder of `.stlib` files).
 *
 * Every result says the declarations are stubs: names, folders, kinds and declarations, no behaviour.
 */

'use strict';

const { readServerSettings } = require('./settings');
const { mcpDir, readMcpConfig } = require('../core/mcpConfig');
const { defaultCacheDir, DEFAULT_INDEX_URL, referencedLibraries } = require('../core/stubPacks');
const { loadCatalog, closeNames, tokensOf, FOLDERS } = require('../core/stubLibrary');
const { discoverInstalledLibraries, describeStore } = require('../core/libraryReferences');
const { locateTcpkg, suggestCommand } = require('../core/tcpkg');
const { CoreError } = require('../core/errors');

/** What every result says about the declarations' nature. */
const STUB_NOTE = 'Note: these are stub declarations: names, folders, kinds and declarations only, with no behaviour.';

/**
 * The packs' options from the server's settings.
 * @param {Object} env
 * @returns {{options: import('../core/stubLibrary').LibraryOptions, libraryOptions: {managedLibrariesPath: string,
 *   repositoryFolders: string[]|string}, tcpkgOptions: {configuredPath: string, platform?: string,
 *   env: Object<string, string|undefined>, isFile?: (p: string) => boolean|Promise<boolean>},
 *   tcpkgInstallArgs: string[], notes: string[]}}
 */
function packOptions(env) {
    const configDir = env.configDir || (() => mcpDir());
    const { config, problem } = readMcpConfig(configDir());
    const settings = readServerSettings(env.settingsEnv || process.env, { config, configProblem: problem });
    const notes = settings.problems(['tcToolkit.tests.libraryStubsFolder'])
        .map((p) => `Library stubs: the folder setting is ignored: ${p}.`);
    const folder = notes.length > 0 ? '' : String(settings.get('tcToolkit.tests.libraryStubsFolder') || '').trim();
    const mode = String(settings.get('tcToolkit.tests.libraryStubs') || 'download').toLowerCase() === 'off' ? 'off' : 'download';
    if (mode === 'off' && !folder) notes.push('Library stubs are off: no download is made, only packs and docs already cached are used.');
    return {
        options: {
            mode,
            folder,
            cacheDir: env.cacheDir || defaultCacheDir(),
            indexUrl: env.indexUrl || DEFAULT_INDEX_URL,
            fetchImpl: env.fetchImpl || globalThis.fetch,
            now: env.now
        },
        libraryOptions: {
            managedLibrariesPath: String(settings.get('tcToolkit.libraries.managedLibrariesPath') || ''),
            repositoryFolders: settings.get('tcToolkit.libraries.repositoryFolders')
        },
        tcpkgOptions: {
            configuredPath: String(settings.get('tcToolkit.libraries.tcpkgPath') || ''),
            platform: env.platform,
            env: env.processEnv || process.env,
            // A test hook: the harness answers without the disk, so the result does not depend on
            // whether this machine happens to have tcpkg installed.
            isFile: env.isFile
        },
        // The printed command must match what *Install Library…* would run (the confirmed `-y` default).
        tcpkgInstallArgs: Array.isArray(settings.get('tcToolkit.libraries.tcpkgInstallArgs'))
            ? settings.get('tcToolkit.libraries.tcpkgInstallArgs')
            : [],
        notes
    };
}

/**
 * A `limit` argument (a whole number from 1).
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} [cap]
 * @returns {number}
 */
function limitOf(value, fallback, cap = 500) {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) throw new CoreError('bad-argument', '`limit` must be a whole number from 1.');
    return Math.min(n, cap);
}

/**
 * Runs `fn` over `items` with at most `limit` in flight, stopping early when `shouldStop` says so.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @param {() => boolean} [shouldStop]
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, fn, shouldStop = () => false) {
    const results = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (next < items.length) {
            if (shouldStop()) break;
            const index = next++;
            results[index] = await fn(items[index], index);
        }
    });
    await Promise.all(workers);
    return results;
}

/** A category's id form (`{id: 'motion'}` → `motion`; `Motion control` → `motion-control`). */
function categoryId(value) {
    const text = value && typeof value === 'object'
        ? String(/** @type {any} */ (value).id || /** @type {any} */ (value).label || '')
        : String(value || '');
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A category's display label (`{label: 'Motion control'}` → `Motion control`). */
function categoryLabel(value) {
    const text = value && typeof value === 'object'
        ? String(/** @type {any} */ (value).label || /** @type {any} */ (value).id || '')
        : String(value || '');
    const cleaned = text.replace(/[-_]+/g, ' ').trim();
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/**
 * Whether a library's category matches a filter, by its id or its label, case-insensitively.
 * @param {import('../core/stubLibrary').Library} lib
 * @param {unknown} wanted
 * @returns {boolean}
 */
function matchesCategory(lib, wanted) {
    const query = String(wanted || '').trim().toLowerCase();
    if (!query) return true;
    if (!lib.category) return false;
    const id = String(lib.category.id || '').toLowerCase();
    const label = String(lib.category.label || '').toLowerCase();
    const slug = categoryId(query);
    return id === query || label === query
        || (slug !== '' && (categoryId(id) === slug || categoryId(label) === slug));
}

/**
 * Whether a library matches a keyword in its name, category or (when known) description.
 * @param {import('../core/stubLibrary').Library} lib
 * @param {import('../core/stubLibrary').LibraryDocs|null} docs
 * @param {unknown} keyword
 * @returns {boolean}
 */
function matchesKeyword(lib, docs, keyword) {
    const query = String(keyword || '').trim().toLowerCase();
    if (!query) return true;
    const category = lib.category ? `${lib.category.id} ${lib.category.label}` : '';
    const haystack = [lib.name, category, (docs && docs.description) || ''].join(' ').toLowerCase();
    return haystack.includes(query);
}

/**
 * Parses a `name` argument against the catalog: `Library.Symbol`, `Library.Owner.Member`,
 * `Owner.Member` or `Symbol`. The longest library name that prefixes the argument (followed by a dot)
 * is the library part, so a folder-mode pack with a dot in its name also works; with an explicit
 * `library`, that same prefix is stripped, and any other prefix stays part of the symbol (so
 * `FB_A.Init` is an owner-qualified member, not a library).
 * @param {import('../core/stubLibrary').LibraryCatalog} catalog
 * @param {unknown} name
 * @param {unknown} library
 * @returns {{library: string, symbol: string}}
 */
function parseSymbolQuery(catalog, name, library) {
    const raw = String(name || '').trim();
    const explicit = String(library || '').trim();
    if (explicit) {
        const head = `${explicit}.`;
        if (raw.slice(0, head.length).toLowerCase() === head.toLowerCase()) return { library: explicit, symbol: raw.slice(head.length) };
        return { library: explicit, symbol: raw };
    }
    const lower = raw.toLowerCase();
    /** @type {import('../core/stubLibrary').Library|null} */
    let best = null;
    for (const candidate of catalog.libraries) {
        const head = `${candidate.name}.`;
        if (lower.startsWith(head.toLowerCase()) && (!best || candidate.name.length > best.name.length)) best = candidate;
    }
    return best ? { library: best.name, symbol: raw.slice(best.name.length + 1) } : { library: '', symbol: raw };
}

/**
 * The "unknown library" result, with close names when there are any.
 * @param {import('../core/stubLibrary').LibraryCatalog} catalog
 * @param {string} wanted
 * @param {string[]} notes
 * @returns {string}
 */
function unknownLibrary(catalog, wanted, notes) {
    const close = closeNames(catalog.libraries.map((lib) => lib.name), wanted);
    const lines = [`No library "${wanted}" is in the pack index${catalog.packVersion ? ` (pack version ${catalog.packVersion})` : ''}.`];
    if (close.length > 0) lines.push(`Did you mean: ${close.join(', ')}?`);
    else lines.push('Use list_libraries to see the libraries.');
    return [...lines, ...notes].join('\n');
}

/**
 * One line describing a hit (`library  folder  kind  name`), with its owner and summary.
 * @param {import('../core/stubLibrary').LibrarySymbol & {library: string}} hit
 * @returns {string}
 */
function hitLine(hit) {
    const owner = hit.owner ? `  owner: ${hit.owner}` : '';
    const summary = hit.summary ? `  — ${hit.summary}` : '';
    return `- ${hit.library}  ${hit.folder}  ${hit.kind}  ${hit.name}${owner}${summary}`;
}

/**
 * Wraps a comma-separated list of names under one indent.
 * @param {string[]} names
 * @param {string} indent
 * @param {number} [width]
 * @returns {string[]}
 */
function wrapNames(names, indent, width = 100) {
    const lines = [];
    let line = indent;
    for (const name of names) {
        const piece = line === indent ? name : `, ${name}`;
        if (line !== indent && line.length + piece.length > width) {
            lines.push(line);
            line = indent + name;
        } else {
            line += piece;
        }
    }
    if (line !== indent) lines.push(line);
    return lines;
}

/**
 * Appends the collected notes (deduplicated) after a blank line. A run of per-library download
 * failures is cut short rather than printed once per library.
 * @param {string[]} lines
 * @param {string[]} notes
 * @returns {string}
 */
function withNotes(lines, notes) {
    const unique = [...new Set(notes.filter(Boolean))];
    const shown = unique.slice(0, 6);
    if (unique.length > shown.length) shown.push(`Note: ${unique.length - shown.length} more note(s) were left out.`);
    return [...lines, ...(shown.length > 0 ? ['', ...shown] : [])].join('\n');
}

/**
 * A task's words and one library's score against them. Name and category matches weigh most, then
 * the description, then symbol names and summaries.
 * @param {{lib: import('../core/stubLibrary').Library, docs: import('../core/stubLibrary').LibraryDocs|null}} entry
 * @param {string[]} tokens
 * @returns {{score: number, matched: string[]}}
 */
function scoreLibrary(entry, tokens) {
    const nameTokens = new Set(tokensOf(entry.lib.name));
    const category = entry.lib.category ? `${entry.lib.category.id} ${entry.lib.category.label}` : '';
    const categoryTokens = new Set(tokensOf(category));
    const description = String((entry.docs && entry.docs.description) || '').toLowerCase();
    const symbolTokens = new Set();
    const summaries = [];
    for (const symbol of (entry.docs && entry.docs.symbols) || []) {
        for (const token of tokensOf(symbol.name)) symbolTokens.add(token);
        if (symbol.summary) summaries.push(symbol.summary.toLowerCase());
    }
    const summaryText = summaries.join(' ');
    const matched = new Set();
    let score = 0;
    for (const token of tokens) {
        if (nameTokens.has(token)) { score += 4; matched.add(token); }
        else if (categoryTokens.has(token)) { score += 3; matched.add(token); }
        else if (description.includes(token)) { score += 2; matched.add(token); }
        else if (symbolTokens.has(token)) { score += 1; matched.add(token); }
        else if (summaryText.includes(token)) { score += 1; matched.add(token); }
    }
    return { score, matched: [...matched] };
}

/**
 * The library tools.
 * @param {{root: () => Promise<string>, projects: () => Promise<import('./scope').Discovery>,
 *   settingsEnv?: Object, configDir?: () => string, cacheDir?: string, indexUrl?: string,
 *   fetchImpl?: typeof fetch, now?: number, platform?: string, processEnv?: Object}} env
 * @returns {Array<{name: string, description: string, inputSchema: Object,
 *   run: (args: Object, ctx: import('./protocol').ToolContext) => Promise<string>}>}
 */
function createLibraryTools(env) {
    return [
        {
            name: 'list_libraries',
            description: 'Lists the vendor libraries whose public stub packs are available, optionally filtered by category or keyword. '
                + 'Each shows its category, dependencies and one-line description when the pack has docs. Read-only; no behaviour, declarations only.',
            inputSchema: {
                type: 'object',
                properties: {
                    category: { type: 'string', description: 'Only libraries of this category (its id or label, case-insensitive).' },
                    keyword: { type: 'string', description: 'Only libraries whose name, category or description contains this text.' },
                    limit: { type: 'integer', minimum: 1, description: 'How many to show. Default 30.' }
                },
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                const limit = limitOf(args.limit, 30);
                const { options, notes } = packOptions(env);
                const catalog = await loadCatalog(options);
                notes.push(...catalog.notes);
                const docs = new Map();
                await mapLimit(catalog.libraries, 6, async (lib) => {
                    const result = await catalog.docsOf(lib);
                    docs.set(lib.upper, result.docs);
                    if (result.note) notes.push(result.note);
                }, () => ctx.cancelled());
                if (ctx.cancelled()) return 'Cancelled.';
                const matching = catalog.libraries.filter((lib) => matchesCategory(lib, args.category)
                    && matchesKeyword(lib, docs.get(lib.upper) || null, args.keyword));
                if (catalog.libraries.length === 0) return withNotes(['No library stub packs are available.'], notes);
                if (matching.length === 0) {
                    return withNotes([`No library matches${args.category ? ` category "${args.category}"` : ''}${args.keyword ? ` keyword "${args.keyword}"` : ''}.`], notes);
                }
                const shown = matching.slice(0, limit);
                const lines = [`Library stubs: ${matching.length} of ${catalog.libraries.length} librar${catalog.libraries.length === 1 ? 'y' : 'ies'} match`
                    + `${catalog.packVersion ? ` (pack version ${catalog.packVersion})` : ''}.`];
                let undocumented = 0;
                for (const lib of shown) {
                    const info = docs.get(lib.upper);
                    const hasDocs = !!info;
                    const description = hasDocs && info.description ? `— ${info.description}` : '';
                    if (!hasDocs) undocumented++;
                    lines.push(`- ${lib.name}${lib.category ? `  [${categoryLabel(lib.category)}]` : ''}${description ? `  ${description}` : ''}`);
                    if (lib.libraryVersion) lines.push(`    describes library version ${lib.libraryVersion}`);
                    if (lib.dependencies.length > 0) lines.push(`    depends on: ${lib.dependencies.join(', ')}`);
                }
                if (matching.length > shown.length) {
                    lines.push(`Note: ${matching.length - shown.length} more match; pass a larger limit or narrow the filter.`);
                }
                if (undocumented > 0) {
                    lines.push(`Note: ${undocumented} shown librar${undocumented === 1 ? 'y has' : 'ies have'} no docs in the pack: names, categories and dependencies only.`);
                }
                lines.push(STUB_NOTE);
                return withNotes(lines, notes);
            }
        },
        {
            name: 'find_library_symbol',
            description: 'Finds which vendor library declares a block, type, interface, global, method or property; case-insensitive, and Library.Symbol is accepted. '
                + 'Searches the packs\' docs first (only the small docs files are fetched) and falls back to the .stlib for packs without docs. Returns folder, kind and owner per hit.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'The symbol (MC_Power), or Library.Symbol (Tc2_MC2.MC_Power), or Owner.Member.' },
                    library: { type: 'string', description: 'Only this library.' },
                    limit: { type: 'integer', minimum: 1, description: 'How many hits to show. Default 20.' }
                },
                required: ['name'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                if (typeof args.name !== 'string' || args.name.trim() === '') throw new CoreError('bad-argument', '`name` is required.');
                const limit = limitOf(args.limit, 20);
                const { options, notes } = packOptions(env);
                const catalog = await loadCatalog(options);
                notes.push(...catalog.notes);
                const query = parseSymbolQuery(catalog, args.name, args.library);
                if (!query.symbol) throw new CoreError('bad-argument', '`name` must hold a symbol name.');
                let libraries = catalog.libraries;
                if (query.library) {
                    const found = catalog.find(query.library);
                    if (!found) return withNotes([unknownLibrary(catalog, query.library, [])], notes);
                    libraries = [found];
                }
                const wanted = query.symbol.toUpperCase();
                /** @type {Array<import('../core/stubLibrary').LibrarySymbol & {library: string}>} */
                const hits = [];
                const names = [];
                await mapLimit(libraries, libraries.length === 1 ? 1 : 6, async (lib) => {
                    const result = await catalog.symbolsOf(lib);
                    if (result.note) notes.push(result.note);
                    for (const symbol of result.symbols) {
                        const qualified = symbol.owner ? `${symbol.owner}.${symbol.name}` : symbol.name;
                        names.push(qualified);
                        if (symbol.name.toUpperCase() === wanted || qualified.toUpperCase() === wanted) {
                            hits.push({ ...symbol, library: lib.name });
                        }
                    }
                }, () => ctx.cancelled());
                if (ctx.cancelled()) return 'Cancelled.';
                if (hits.length === 0) {
                    names.sort();
                    const close = closeNames(names, query.symbol);
                    const lines = [`No library declares "${query.symbol}" in the stub packs.`];
                    if (close.length > 0) lines.push(`Did you mean: ${close.join(', ')}?`);
                    lines.push(STUB_NOTE);
                    return withNotes(lines, notes);
                }
                hits.sort((a, b) => a.library.localeCompare(b.library)
                    || (a.owner || '').localeCompare(b.owner || '') || a.name.localeCompare(b.name));
                const shown = hits.slice(0, limit);
                const lines = [`${hits.length} declaration(s) of "${query.symbol}" in library stubs:`];
                for (const hit of shown) lines.push(hitLine(hit));
                if (hits.length > shown.length) lines.push(`Note: ${hits.length - shown.length} more match; pass a larger limit or narrow with library.`);
                lines.push(STUB_NOTE);
                return withNotes(lines, notes);
            }
        },
        {
            name: 'get_library',
            description: 'A vendor library\'s description and public page when its pack has docs, its pack version and dependencies, and its contents grouped by folder '
                + '(POU, DUT, GVL, ITF) with counts and names. Read-only; declarations only, no behaviour.',
            inputSchema: {
                type: 'object',
                properties: { library: { type: 'string', description: 'The library name, as list_libraries prints it.' } },
                required: ['library'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                if (typeof args.library !== 'string' || args.library.trim() === '') throw new CoreError('bad-argument', '`library` is required.');
                const { options, notes } = packOptions(env);
                const catalog = await loadCatalog(options);
                notes.push(...catalog.notes);
                const found = catalog.find(args.library);
                if (!found) return withNotes([unknownLibrary(catalog, args.library, [])], notes);
                const docsResult = await catalog.docsOf(found);
                if (docsResult.note) notes.push(docsResult.note);
                const symbolsResult = await catalog.symbolsOf(found);
                if (symbolsResult.note) notes.push(symbolsResult.note);
                if (ctx.cancelled()) return 'Cancelled.';
                const version = await catalog.versionOf(found);
                const docs = docsResult.docs;
                const lines = [`Library ${found.name}${version ? ` (pack version ${version})` : ''}`];
                if (found.libraryVersion) lines.push(`Describes library version: ${found.libraryVersion} (the project may use another one)`);
                if (found.category) lines.push(`Category: ${categoryLabel(found.category)}`);
                if (docs && docs.description) lines.push(`Description: ${docs.description}`);
                if (docs && docs.docUrl) lines.push(`Public page: ${docs.docUrl}`);
                lines.push(`Depends on: ${found.dependencies.length > 0 ? found.dependencies.join(', ') : 'none'}`);
                const symbols = symbolsResult.symbols;
                lines.push(`Contents (${symbols.length} symbol${symbols.length === 1 ? '' : 's'}, declarations only):`);
                for (const folder of FOLDERS) {
                    const group = symbols.filter((symbol) => symbol.folder === folder);
                    if (group.length === 0) continue;
                    lines.push(`  ${folder} (${group.length}):`);
                    lines.push(...wrapNames(group.map((symbol) => symbol.name), '    '));
                }
                if (!docs) {
                    lines.push('Note: this pack has no docs: descriptions, per-symbol summaries and links are not available; '
                        + 'names, folders, kinds and declarations come from the pack\'s ST source.');
                }
                lines.push(STUB_NOTE);
                return withNotes(lines, notes);
            }
        },
        {
            name: 'get_library_symbol',
            description: 'One vendor library symbol: folder, kind, owner, one-line summary and public link when its pack has docs, then the exact ST declaration. '
                + 'A stub declaration only, with no behaviour.',
            inputSchema: {
                type: 'object',
                properties: {
                    name: { type: 'string', description: 'The symbol, or Library.Symbol (or Owner.Member).' },
                    library: { type: 'string', description: 'The library (needed only when the name exists in several).' }
                },
                required: ['name'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                if (typeof args.name !== 'string' || args.name.trim() === '') throw new CoreError('bad-argument', '`name` is required.');
                const { options, notes } = packOptions(env);
                const catalog = await loadCatalog(options);
                notes.push(...catalog.notes);
                const query = parseSymbolQuery(catalog, args.name, args.library);
                if (!query.symbol) throw new CoreError('bad-argument', '`name` must hold a symbol name.');
                let libraries = catalog.libraries;
                if (query.library) {
                    const found = catalog.find(query.library);
                    if (!found) return withNotes([unknownLibrary(catalog, query.library, [])], notes);
                    libraries = [found];
                }
                const wanted = query.symbol.toUpperCase();
                /** @type {Array<import('../core/stubLibrary').LibrarySymbol & {library: string}>} */
                const hits = [];
                const names = [];
                await mapLimit(libraries, libraries.length === 1 ? 1 : 6, async (lib) => {
                    const result = await catalog.symbolsOf(lib);
                    if (result.note) notes.push(result.note);
                    for (const symbol of result.symbols) {
                        const qualified = symbol.owner ? `${symbol.owner}.${symbol.name}` : symbol.name;
                        names.push(qualified);
                        if (symbol.name.toUpperCase() === wanted || qualified.toUpperCase() === wanted) {
                            hits.push({ ...symbol, library: lib.name });
                        }
                    }
                }, () => ctx.cancelled());
                if (ctx.cancelled()) return 'Cancelled.';
                if (hits.length === 0) {
                    names.sort();
                    const close = closeNames(names, query.symbol);
                    const lines = [`No library declares "${query.symbol}" in the stub packs.`];
                    if (close.length > 0) lines.push(`Did you mean: ${close.join(', ')}?`);
                    lines.push(STUB_NOTE);
                    return withNotes(lines, notes);
                }
                if (hits.length > 1) {
                    hits.sort((a, b) => a.library.localeCompare(b.library)
                        || (a.owner || '').localeCompare(b.owner || '') || a.name.localeCompare(b.name));
                    const lines = [`"${query.symbol}" is declared ${hits.length} times; pass library, or name it Owner.Member (or Library.Owner.Member), to choose:`];
                    for (const hit of hits) lines.push(hitLine(hit));
                    lines.push(STUB_NOTE);
                    return withNotes(lines, notes);
                }
                const hit = hits[0];
                const lib = catalog.find(hit.library);
                const version = lib ? await catalog.versionOf(lib) : '';
                const docsResult = lib ? await catalog.docsOf(lib) : { docs: null, note: '' };
                if (docsResult.note) notes.push(docsResult.note);
                const link = hit.docUrl || (docsResult.docs && docsResult.docs.docUrl) || '';
                const lines = [
                    `Library: ${hit.library}${version ? ` (pack version ${version})` : ''}`,
                    ...(lib && lib.libraryVersion ? [`Describes library version: ${lib.libraryVersion} (the project may use another one)`] : []),
                    `Symbol: ${hit.name}`,
                    `Folder: ${hit.folder}`,
                    `Kind: ${hit.kind}`,
                    ...(hit.owner ? [`Owner: ${hit.owner}`] : []),
                    ...(hit.summary ? [`Summary: ${hit.summary}`] : []),
                    ...(link ? [`Public page: ${link}`] : []),
                    'Declaration:',
                    ...hit.declaration.split('\n'),
                    '',
                    'Note: this is a stub declaration (no behaviour).'
                ];
                if (!docsResult.docs) {
                    lines.push('Note: this pack has no docs: the declaration comes from the pack\'s ST source; no summary or link is available.');
                }
                return withNotes(lines, notes);
            }
        },
        {
            name: 'suggest_libraries',
            description: 'Ranks vendor libraries for a task by its words against each library\'s name, category, description and symbol names/summaries, and marks each as already referenced '
                + 'by a .plcproj in the root, installed (add it in XAE\'s Library Manager), not installed, or installed state unknown when no store can be read. '
                + 'For a library that is not installed, when tcpkg is located the answer also prints the tcpkg command that would install it (or the `tcpkg list` term when its package is unknown); otherwise a note says to set tcToolkit.libraries.tcpkgPath. '
                + 'Read-only and it never runs tcpkg: show that command to the user, never run it yourself. Declarations only, no behaviour.',
            inputSchema: {
                type: 'object',
                properties: {
                    task: { type: 'string', description: 'What the PLC code must do, for example "read a drive parameter over SoE".' },
                    limit: { type: 'integer', minimum: 1, description: 'How many libraries to suggest. Default 10.' }
                },
                required: ['task'],
                additionalProperties: false
            },
            run: async (args, ctx) => {
                if (ctx.cancelled()) return 'Cancelled.';
                if (typeof args.task !== 'string' || args.task.trim() === '') throw new CoreError('bad-argument', '`task` is required.');
                const limit = limitOf(args.limit, 10);
                const { options, libraryOptions, tcpkgOptions, tcpkgInstallArgs, notes } = packOptions(env);
                const catalog = await loadCatalog(options);
                notes.push(...catalog.notes);
                /** @type {Set<string>|null} */
                let referenced = null;
                let root = '';
                try {
                    root = await env.root();
                    const discovery = await env.projects();
                    referenced = new Set();
                    for (const project of discovery.projects) {
                        for (const name of referencedLibraries(project.plcprojPath)) referenced.add(name);
                    }
                } catch {
                    referenced = null;
                }
                /** @type {import('../core/libraryReferences').LibraryMetadata[]|null} */
                let installed = null;
                let installedUnknown = true;
                let installedPartial = false;
                let installedRoots = [];
                /** @type {string[]} */
                let storeReport = [];
                try {
                    const discovery = await discoverInstalledLibraries({
                        ...libraryOptions,
                        platform: env.platform,
                        env: env.processEnv || process.env
                    });
                    storeReport = describeStore(discovery);
                    if (!discovery.unknown) {
                        installed = discovery.libraries;
                        installedUnknown = false;
                        installedPartial = discovery.partial;
                        installedRoots = discovery.roots;
                    }
                } catch (e) {
                    notes.push(`Library store: installed state unknown (${e instanceof Error ? e.message : String(e)}).`);
                }
                const installedNames = installed === null ? null : new Set(installed
                    .flatMap((library) => [library.title, library.placeholder, library.namespace])
                    .map((name) => String(name || '').trim().toUpperCase())
                    .filter(Boolean));
                if (ctx.cancelled()) return 'Cancelled.';
                const tokens = tokensOf(args.task);
                const entries = await mapLimit(catalog.libraries, 6, async (lib) => {
                    const result = await catalog.docsOf(lib);
                    if (result.note) notes.push(result.note);
                    return { lib, docs: result.docs };
                }, () => ctx.cancelled());
                if (ctx.cancelled()) return 'Cancelled.';
                const ranked = entries
                    .map((entry) => ({ ...entry, ...scoreLibrary(entry, tokens) }))
                    .filter((entry) => entry.score > 0)
                    .sort((a, b) => b.score - a.score || a.lib.name.localeCompare(b.lib.name));
                const shown = ranked.slice(0, limit);
                const lines = [`Libraries for "${args.task}":`];
                if (shown.length === 0) {
                    lines.push('No library\'s name, category, description or symbols matches those words.');
                    lines.push('Try list_libraries with a keyword, or name the standard the code needs (for example SoE, EtherCAT or Modbus).');
                } else {
                    /** @type {Array<{entry: any, index: number}>} */
                    const notInstalled = [];
                    shown.forEach((entry, index) => {
                        const description = entry.docs && entry.docs.description ? `— ${entry.docs.description}` : '— no description (no docs in the pack)';
                        let state;
                        if (referenced !== null && referenced.has(entry.lib.upper)) state = 'already referenced by a .plcproj in the root';
                        else if (installedNames && installedNames.has(entry.lib.upper)) state = 'installed, add it in XAE\'s Library Manager';
                        else if (installedUnknown || installedPartial) state = 'installed state unknown';
                        else state = 'not installed';
                        lines.push(`${index + 1}. ${entry.lib.name} ${description}`);
                        lines.push(`    ${state}`);
                        if (state === 'not installed') notInstalled.push({ entry, index: lines.length - 1 });
                    });
                    if (ranked.length > shown.length) lines.push(`Note: ${ranked.length - shown.length} more match; pass a larger limit.`);
                    // Only a library that is actually missing earns an install suggestion, and tcpkg is
                    // located once. The tool prints the command; it never runs anything.
                    if (notInstalled.length > 0) {
                        const located = await locateTcpkg(tcpkgOptions);
                        if (located.source !== 'none') {
                            for (const { entry, index } of notInstalled) {
                                const pkg = entry.docs && typeof entry.docs.package === 'string' ? entry.docs.package.trim() : '';
                                try {
                                    const plan = pkg
                                        ? suggestCommand({ tcpkgPath: located.path, packageName: pkg, installArgs: tcpkgInstallArgs })
                                        : suggestCommand({ tcpkgPath: located.path, libraryName: entry.lib.name });
                                    lines[index] = `    not installed — ${pkg ? 'install with' : 'find the package with'}: ${plan.text}`;
                                } catch (e) {
                                    notes.push(`tcpkg: a command for ${entry.lib.name} could not be built (${e instanceof Error ? e.message : String(e)}).`);
                                }
                            }
                        } else if ((tcpkgOptions.platform || process.platform) === 'win32') {
                            notes.push('tcpkg was not found; set tcToolkit.libraries.tcpkgPath to offer installing missing libraries.');
                        }
                    }
                }
                lines.push(referenced === null
                    ? 'Reference state: unknown (no project root); a library is added in XAE\'s Library Manager.'
                    : `Reference state: read from the .plcproj files under ${root}.`);
                lines.push(installedUnknown
                    ? 'Installed state: unknown (no readable library store on this machine).'
                    : installedPartial
                        ? 'Installed state: unknown (the library store walk was partial).'
                        : `Installed state: read from ${installedRoots.join(', ')}.`);
                if (storeReport.length > 0) lines.push('Library store:', ...storeReport);
                lines.push(STUB_NOTE);
                return withNotes(lines, notes);
            }
        }
    ];
}

module.exports = {
    createLibraryTools, packOptions, limitOf, mapLimit, matchesCategory, matchesKeyword,
    parseSymbolQuery, scoreLibrary, STUB_NOTE
};
