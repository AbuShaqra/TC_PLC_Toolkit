/**
 * @file git/stObjectText.js
 * @description The ST text of a TwinCAT XML object, for Git diffs: the object's Declaration,
 * Implementation, methods, properties and actions only — XML declarations, Id, GUIDs, LineIds,
 * Namespace and timestamps never reach the diff. vscode-free so the textconv script and the
 * tests use the same extraction as the editor command.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { parseTwinCatXml } = require('../xmlParser');
const { buildCheckUnit } = require('../checkUnit');

/** LF-normalise without touching the ST inside a section. */
function normalize(text) {
    return String(text).replace(/\r\n?/g, '\n');
}

/**
 * Bodies the check unit cannot carry, so a change confined to one is still visible in a review: a
 * non-ST implementation (SFC/LD/FBD/CFC) is marked, and an SFC transition's ST condition is
 * appended — the unit deliberately skips transitions, but its text is the code a reviewer wants.
 * @param {any} parsed The result of parseTwinCatXml.
 * @returns {string[]} One section per body, each already prefixed.
 */
function extraSections(parsed) {
    const sections = [];
    for (const comp of parsed.components) {
        if (comp.type === 'Transition' || !comp.implementationLanguage) continue;
        if (comp.implementationLanguage === 'ST') continue;
        const owner = comp.id === 'root' ? '' : ` (${comp.name})`;
        sections.push(`// [Implementation: ${comp.implementationLanguage} — not shown as ST${owner}]`);
    }
    for (const comp of parsed.components) {
        if (comp.type !== 'Transition') continue;
        const implementation = typeof comp.implementation === 'string' ? normalize(comp.implementation) : '';
        if (implementation.trim() !== '') {
            sections.push(`// Transition ${comp.name} (ST)\n${implementation.replace(/\n*$/, '\n')}`);
        } else {
            sections.push(`// Transition ${comp.name} (${comp.implementationLanguage || 'no implementation'})`);
        }
    }
    return sections;
}

/**
 * The ST text of one TwinCAT XML object: a header naming the object, then the compiler-check unit
 * (pane text verbatim, TwinCAT spellings kept, members before the body, structural keywords only),
 * then any body the unit cannot carry. XML declarations, Id, GUIDs, LineIds, Namespace and
 * timestamps never reach the diff.
 * @param {string} xmlText The object's XML.
 * @param {string} [displayPath] Accepted for callers that show a path; not part of the ST text
 *  (Git hands the filter a temporary file, so a path would differ on every run).
 * @returns {{ text: string, parsed: boolean }} The ST text; `parsed` false when the XML is no
 *  TwinCAT object (the raw text, LF-normalised, is returned with a marker so a diff still opens).
 */
function extractSt(xmlText, displayPath) {
    const raw = normalize(xmlText);
    let parsed;
    try {
        parsed = parseTwinCatXml(raw);
    } catch {
        parsed = null;
    }
    if (!parsed) {
        return { text: `[raw XML — not a parsed TwinCAT object]\n${raw}`, parsed: false };
    }
    const unit = buildCheckUnit(parsed);
    if (!unit) {
        return { text: `[raw XML — not a parsed TwinCAT object]\n${raw}`, parsed: false };
    }
    let text = `// ${unit.rootType} ${unit.rootName}\n${unit.stText}`;
    for (const section of extraSections(parsed)) text += `\n\n${section}`;
    return { text: normalize(text).replace(/\n*$/, '\n'), parsed: true };
}

/** Run git in `root`; returns stdout. Throws on a non-zero exit. */
function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

/**
 * True when `git show` failed because the path is genuinely absent from that side: a new file, a
 * deleted one, a staged deletion (`neither on disk nor in the index`), or an unborn `HEAD`.
 */
function isAbsentPath(error, ref) {
    const stderr = error && error.stderr ? String(error.stderr) : '';
    if (/does not exist in|exists on disk, but not in|neither on disk nor in the index/.test(stderr)) {
        return true;
    }
    return ref === 'HEAD' && /invalid object name 'HEAD'|ambiguous argument 'HEAD:/.test(stderr);
}

/**
 * The repository root of `dir` (undefined when it is no Git work tree), spelled like `dir`.
 * `--show-toplevel` prints git's canonical path (long names, symlinks resolved; e.g. `RUNNER~1` →
 * `runneradmin`), which `path.relative` against a caller's path turns into `../..` escapes.
 */
function repoRoot(dir) {
    try {
        const output = git(dir, ['rev-parse', '--is-inside-work-tree', '--show-cdup']).split(/\r?\n/);
        if (output[0].trim() !== 'true') return undefined;
        return path.resolve(dir, (output[1] || '').trim() || '.');
    } catch {
        return undefined;
    }
}

/**
 * The repository root of `file`, walking up to the nearest ancestor that still exists — a deleted
 * directory would otherwise make `git -C` fail for a change the SCM view is showing.
 * @param {string} file Absolute path.
 * @returns {string|undefined}
 */
function repoRootFor(file) {
    let dir = path.dirname(file);
    while (!fs.existsSync(dir)) {
        const parent = path.dirname(dir);
        if (parent === dir) return undefined;
        dir = parent;
    }
    return repoRoot(dir);
}

/** The workspace-relative path of `file` in `root`. */
function relativeTo(root, file) {
    return path.relative(root, file).split(path.sep).join('/');
}

/**
 * One side of a diff: the object at `ref` (`HEAD`, a revision, or `:` for the index) or the
 * working tree (`ref` undefined).
 * @param {string} root Repository root.
 * @param {string|undefined} ref Revision, or undefined for the working file.
 * @param {string} file Absolute or root-relative path.
 * @returns {string|undefined} The file's XML, undefined when it is absent (new/deleted file).
 * @throws When the side exists but cannot be read (an unmerged index entry, a bad revision, a blob
 *  over the buffer) — an empty diff would otherwise hide the failure.
 */
function objectXmlAt(root, ref, file) {
    const rel = path.isAbsolute(file) ? relativeTo(root, file) : file.split(path.sep).join('/');
    if (ref === undefined) {
        try {
            return fs.readFileSync(path.join(root, rel), 'utf8');
        } catch (error) {
            if (error && error.code === 'ENOENT') return undefined;
            throw error;
        }
    }
    // A revision beginning with '-' would be read by git as an option (`--output=…` writes files).
    if (typeof ref === 'string' && ref.startsWith('-')) {
        throw new Error(`invalid revision "${ref}"`);
    }
    const spec = ref === ':' ? `:${rel}` : `${ref}:${rel}`;
    try {
        return git(root, ['show', spec]);
    } catch (error) {
        if (isAbsentPath(error, ref)) return undefined;
        throw error;
    }
}

/**
 * The path `file` had at `ref` when Git sees it as renamed or copied since (`git mv`, or a rename
 * detected against the working tree), so a renamed object diffs as a header change rather than
 * as wholly added. Undefined for the index side, for no rename, or when git cannot tell.
 * @param {string} root Repository root.
 * @param {string|undefined} ref Revision (`HEAD`, a commit), `:` or undefined.
 * @param {string} file Absolute path in the working tree.
 * @returns {string|undefined} The absolute old path.
 */
function renameSourceAt(root, ref, file) {
    if (ref === undefined || ref === ':' || ref.startsWith('-')) return undefined;
    let out;
    try {
        out = git(root, ['-c', 'diff.relative=false', 'diff', '-z', '-M', '--name-status', ref, '--']);
    } catch {
        return undefined;
    }
    const target = relativeTo(root, file);
    const records = out.split('\0');
    for (let i = 0; i < records.length;) {
        const status = records[i];
        if (status === '') { i++; continue; }
        if (status[0] === 'R' || status[0] === 'C') {
            if (records[i + 2] === target) return path.join(root, records[i + 1]);
            i += 3;
        } else {
            i += 2;
        }
    }
    return undefined;
}

module.exports = { extractSt, objectXmlAt, renameSourceAt, repoRoot, repoRootFor, relativeTo };
