/**
 * @file git/stTextconvConfig.js
 * @description The repository half of R19's Git textconv filter: the managed attribute block (in
 * the repository's untracked `info/attributes`), the `diff.tcst.*` configuration, and the wrapper that runs the extractor under Node even
 * when the caller is the extension host. vscode-free so the command and its inverse are tested
 * directly instead of being hand-copied into a test.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { git, OBJECT_EXTENSIONS } = require('./git');

const GITATTR_BEGIN = '# TC Toolkit ST diffs (managed by "Enable ST diffs in Git")';
const GITATTR_END = '# end TC Toolkit ST diffs';
const EOL_KEY = 'tctoolkit.stTextconv.originalEol';
const CREATED_KEY = 'tctoolkit.stTextconv.createdFile';

/** Quote one value for the shell Git runs the filter with. */
function quote(value) {
    return `"${String(value).replace(/(["\\$\`])/g, '\\$1')}"`;
}

/** Quote one value for cmd.exe, which has no backslash escapes and doubles `"`. */
function quoteWindows(value) {
    return `"${String(value).replace(/"/g, '""')}"`;
}

/** `*.TcPOU` as a glob matching every letter casing, as the toolkit's object rule does. */
function attributePattern(extension) {
    const letters = extension.replace(/^\./, '').split('')
        .map((ch) => `[${ch.toUpperCase()}${ch.toLowerCase()}]`).join('');
    return `*.${letters}`;
}

/** The managed `.gitattributes` block, including its trailing newline. */
function attributesBlock() {
    const lines = [GITATTR_BEGIN];
    for (const extension of OBJECT_EXTENSIONS) lines.push(`${attributePattern(extension)} diff=tcst`);
    lines.push(GITATTR_END, '');
    return lines.join('\n');
}

/**
 * Write the wrapper Git runs: the extension host's `process.execPath` is Code/Electron, which only
 * acts as Node with ELECTRON_RUN_AS_NODE=1. Git starts the configured command through a shell and
 * cannot set the environment itself, so the wrapper does.
 * @param {{execPath: string, script: string, storageDir: string, platform?: string}} options
 * @returns {string} The wrapper's absolute path.
 */
function writeWrapper(options) {
    const platform = options.platform || process.platform;
    const wrapper = path.join(
        options.storageDir,
        platform === 'win32' ? 'st-textconv-node.cmd' : 'st-textconv-node.sh'
    );
    const content = platform === 'win32'
        ? `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n${quoteWindows(options.execPath)} ${quoteWindows(options.script)} %*\r\n`
        : `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(options.execPath)} ${quote(options.script)} "$@"\n`;
    fs.mkdirSync(options.storageDir, { recursive: true });
    fs.writeFileSync(wrapper, content, 'utf8');
    if (platform !== 'win32') fs.chmodSync(wrapper, 0o755);
    return wrapper;
}

/**
 * The `diff.tcst.textconv` value. The version argument is part of the command because Git keys its
 * textconv cache on it: an upgraded extractor must not keep serving the previous text.
 * @param {{execPath: string, script: string, version: string, electron?: boolean,
 *   storageDir?: string, platform?: string}} options
 * @returns {string}
 */
function textconvCommand(options) {
    const version = `--tc-version=${options.version || '0'}`;
    if (options.electron) {
        const wrapper = writeWrapper({
            execPath: options.execPath,
            script: options.script,
            storageDir: options.storageDir || path.dirname(options.script),
            platform: options.platform
        });
        return `${quote(wrapper)} ${version}`;
    }
    return `${quote(options.execPath)} ${quote(options.script)} ${version}`;
}

/** Keys recording how `enable` found the attributes file, so `disable` restores it byte for byte. */
const INFO_EOL_KEY = 'tctoolkit.stTextconv.infoOriginalEol';
const INFO_CREATED_KEY = 'tctoolkit.stTextconv.infoCreatedFile';

/**
 * The repository's own, never-tracked attributes file (`$GIT_COMMON_DIR/info/attributes`; a
 * linked worktree shares it). Git reads it before `.gitattributes`.
 * @param {string} root Repository root.
 */
function infoAttributesPath(root) {
    return path.resolve(root, git(root, ['rev-parse', '--git-path', 'info/attributes']).trim());
}

/** Insert the managed block into `file`, recording its trailing-newline state and whether it existed. */
function insertBlock(root, file, eolKey, createdKey) {
    const existed = fs.existsSync(file);
    let attrs = existed ? fs.readFileSync(file, 'utf8') : '';
    if (attrs.includes(GITATTR_BEGIN)) return false;
    const hadEol = attrs === '' || attrs.endsWith('\n');
    if (attrs !== '' && !attrs.endsWith('\n')) attrs += '\n';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, attrs + attributesBlock(), 'utf8');
    git(root, ['config', eolKey, hadEol ? 'true' : 'false']);
    // Recorded on every insert: a later enable may see a file the user re-created.
    git(root, ['config', createdKey, existed ? 'false' : 'true']);
    return true;
}

/** Remove the managed block from `file` as `insertBlock` recorded it; true when one was removed. */
function removeBlock(root, file, eolKey, createdKey) {
    if (!fs.existsSync(file)) return false;
    let attrs = fs.readFileSync(file, 'utf8');
    const escapedBegin = GITATTR_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedEnd = GITATTR_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = new RegExp(
        `^${escapedBegin}[^\\r\\n]*(?:\\r\\n|\\r|\\n)[\\s\\S]*?^${escapedEnd}[^\\r\\n]*(?:\\r\\n|\\r|\\n)?`,
        'm'
    );
    if (!block.test(attrs)) return false;
    let hadEol = true;
    try {
        hadEol = git(root, ['config', '--get', eolKey]).trim() !== 'false';
    } catch {
        // Enabled by an older build, or the key was removed by hand.
    }
    attrs = attrs.replace(block, '');
    // Enable added exactly one LF when the file did not end with one; a bare CR stays.
    if (!hadEol) attrs = attrs.replace(/\n$/, '');
    let created = false;
    try {
        created = git(root, ['config', '--get', createdKey]).trim() === 'true';
    } catch {
        // Enabled by an older build.
    }
    if (created && attrs === '') fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, attrs, 'utf8');
    return true;
}

/**
 * Enable ST diffs for one repository: insert the managed attribute block into the repository's
 * untracked `info/attributes` (never the tracked `.gitattributes`, so enabling or disabling is no
 * change to commit), point Git at the extractor and turn the cache on. Idempotent.
 * @param {string} root Repository root.
 * @param {{execPath: string, script: string, version: string, electron?: boolean,
 *   storageDir?: string, platform?: string}} options
 * @returns {{inserted: boolean, command: string, attributesFile: string}}
 */
function enable(root, options) {
    const attributesFile = infoAttributesPath(root);
    const inserted = insertBlock(root, attributesFile, INFO_EOL_KEY, INFO_CREATED_KEY);
    const command = textconvCommand(options);
    git(root, ['config', 'diff.tcst.textconv', command]);
    git(root, ['config', 'diff.tcst.cachetextconv', 'true']);
    return { inserted, command, attributesFile };
}

/**
 * Re-point a repository that already has the filter at this extension build: the command names
 * the extension's versioned install folder (and the wrapper the editor's executable), so after an
 * update Git would run a removed script and VS Code's own diff of the object would fail. Leaves a
 * repository without the filter untouched.
 * @param {string} root Repository root.
 * @param {Parameters<typeof textconvCommand>[0]} options
 * @returns {boolean} Whether the command was rewritten.
 */
function refresh(root, options) {
    let current;
    try {
        current = git(root, ['config', '--get', 'diff.tcst.textconv']).trim();
    } catch {
        return false;
    }
    if (current === '') return false;
    const command = textconvCommand(options);
    if (command !== current) git(root, ['config', 'diff.tcst.textconv', command]);
    return command !== current;
}

/**
 * Remove only what `enable` wrote: the managed block in `info/attributes` (byte for byte, deleting
 * the file when enable created it), the block an older build wrote into `.gitattributes` (only
 * when its keys say that build inserted it), and the configuration keys.
 * @param {string} root Repository root.
 * @returns {{removed: boolean}}
 */
function disable(root) {
    let removed = removeBlock(root, infoAttributesPath(root), INFO_EOL_KEY, INFO_CREATED_KEY);
    let legacy;
    try {
        legacy = git(root, ['config', '--get', EOL_KEY]).trim() !== '';
    } catch {
        legacy = false;
    }
    if (legacy && removeBlock(root, path.join(root, '.gitattributes'), EOL_KEY, CREATED_KEY)) removed = true;
    for (const key of ['diff.tcst.textconv', 'diff.tcst.cachetextconv', EOL_KEY, CREATED_KEY, INFO_EOL_KEY, INFO_CREATED_KEY]) {
        try {
            git(root, ['config', '--unset-all', key]);
        } catch {
            // Not set.
        }
    }
    return { removed };
}

module.exports = {
    refresh,
    GITATTR_BEGIN,
    GITATTR_END,
    EOL_KEY,
    INFO_EOL_KEY,
    attributePattern,
    infoAttributesPath,
    attributesBlock,
    textconvCommand,
    enable,
    disable
};
