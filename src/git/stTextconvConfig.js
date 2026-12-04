/**
 * @file git/stTextconvConfig.js
 * @description The repository half of R19's Git textconv filter: the managed `.gitattributes`
 * block, the `diff.tcst.*` configuration, and the wrapper that runs the extractor under Node even
 * when the caller is the extension host. vscode-free so the command and its inverse are tested
 * directly instead of being hand-copied into a test.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const GITATTR_BEGIN = '# TC Toolkit ST diffs (managed by "Enable ST diffs in Git")';
const GITATTR_END = '# end TC Toolkit ST diffs';
const EOL_KEY = 'tctoolkit.stTextconv.originalEol';
const CREATED_KEY = 'tctoolkit.stTextconv.createdFile';
const EXTENSIONS = ['.TcPOU', '.TcGVL', '.TcDUT', '.TcIO', '.TcTLEO', '.TcPRG'];

/** Run git in `root`; returns stdout. Throws on a non-zero exit. */
function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
    });
}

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
    for (const extension of EXTENSIONS) lines.push(`${attributePattern(extension)} diff=tcst`);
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

/**
 * Enable ST diffs for one repository: insert the managed attribute block, point Git at the
 * extractor and turn the cache on. Idempotent; the original trailing-newline state is recorded so
 * `disable` can restore the file byte for byte.
 * @param {string} root Repository root.
 * @param {{execPath: string, script: string, version: string, electron?: boolean,
 *   storageDir?: string, platform?: string}} options
 * @returns {{inserted: boolean, command: string}}
 */
function enable(root, options) {
    const attrsPath = path.join(root, '.gitattributes');
    const existed = fs.existsSync(attrsPath);
    let attrs = existed ? fs.readFileSync(attrsPath, 'utf8') : '';
    const inserted = !attrs.includes(GITATTR_BEGIN);
    if (inserted) {
        const hadEol = attrs === '' || attrs.endsWith('\n');
        if (attrs !== '' && !attrs.endsWith('\n')) attrs += '\n';
        fs.writeFileSync(attrsPath, attrs + attributesBlock(), 'utf8');
        git(root, ['config', EOL_KEY, hadEol ? 'true' : 'false']);
        // Recorded on every insert: a later enable may see a file the user re-created.
        git(root, ['config', CREATED_KEY, existed ? 'false' : 'true']);
    }
    const command = textconvCommand(options);
    git(root, ['config', 'diff.tcst.textconv', command]);
    git(root, ['config', 'diff.tcst.cachetextconv', 'true']);
    return { inserted, command };
}

/**
 * Remove only what `enable` wrote: the managed block lines (and the newline `enable` added when the
 * file had no trailing one), deleting the file when enable created it, plus the configuration keys.
 * @param {string} root Repository root.
 * @returns {{removed: boolean}}
 */
function disable(root) {
    const attrsPath = path.join(root, '.gitattributes');
    let removed = false;
    if (fs.existsSync(attrsPath)) {
        let attrs = fs.readFileSync(attrsPath, 'utf8');
        const escapedBegin = GITATTR_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escapedEnd = GITATTR_END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const block = new RegExp(
            `^${escapedBegin}[^\\r\\n]*(?:\\r\\n|\\r|\\n)[\\s\\S]*?^${escapedEnd}[^\\r\\n]*(?:\\r\\n|\\r|\\n)?`,
            'm'
        );
        if (block.test(attrs)) {
            let hadEol = true;
            try {
                hadEol = git(root, ['config', '--get', EOL_KEY]).trim() !== 'false';
            } catch {
                // Enabled by an older build, or the key was removed by hand.
            }
            attrs = attrs.replace(block, '');
            // Enable added exactly one LF when the file did not end with one; a bare CR stays.
            if (!hadEol) attrs = attrs.replace(/\n$/, '');
            let created = false;
            try {
                created = git(root, ['config', '--get', CREATED_KEY]).trim() === 'true';
            } catch {
                // Enabled by an older build.
            }
            if (created && attrs === '') fs.rmSync(attrsPath, { force: true });
            else fs.writeFileSync(attrsPath, attrs, 'utf8');
            removed = true;
        }
    }
    for (const key of ['diff.tcst.textconv', 'diff.tcst.cachetextconv', EOL_KEY, CREATED_KEY]) {
        try {
            git(root, ['config', '--unset-all', key]);
        } catch {
            // Not set.
        }
    }
    return { removed };
}

module.exports = {
    GITATTR_BEGIN,
    GITATTR_END,
    EOL_KEY,
    attributePattern,
    attributesBlock,
    textconvCommand,
    enable,
    disable
};
