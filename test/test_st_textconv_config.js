/**
 * @file test_st_textconv_config.js
 * @description R19's repository configuration (src/git/stTextconvConfig.js): enable writes the
 * managed block into the untracked `info/attributes` and the versioned textconv command, the
 * extension host gets an ELECTRON_RUN_AS_NODE wrapper, enable is idempotent, and disable restores
 * `info/attributes` byte for byte (no trailing newline, CRLF and leading blank lines included),
 * removes a legacy `.gitattributes` block an older build recorded, and unsets the config.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const config = require('../src/git/stTextconvConfig');
const { extractSt } = require('../src/git/stObjectText');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'st-textconv.js');
const ROOT_SAMPLE = path.join(__dirname, '..', 'sample/TcToolkitSample/TcToolkitSample_PLC/POUs/MAIN.TcPOU');
const EXEC = '/usr/bin/node';

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}

function git(root, args) {
    return childProcess.execFileSync('git', ['-C', root, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
    });
}
function configValue(root, key) {
    try {
        return git(root, ['config', '--get', key]).trim();
    } catch {
        return undefined;
    }
}
function tempRepo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-st-config-'));
    git(dir, ['init', '-q']);
    return dir;
}
function options(extra = {}) {
    return { execPath: EXEC, script: SCRIPT, version: '9.9.9', ...extra };
}

// 1. An absent info/attributes is created with the block; disable removes the file again. The
// tracked .gitattributes is never written (user decision 2026-12-05: enabling is no change to commit).
{
    const root = tempRepo();
    try {
        const tracked = path.join(root, '.gitattributes');
        fs.writeFileSync(tracked, '*.TcPOU text\n', 'utf8');
        const info = config.infoAttributesPath(root);
        fs.rmSync(info, { force: true });
        const result = config.enable(root, options());
        assert(result.inserted === true, 'enable inserts the block');
        assert(result.attributesFile === info, 'enable reports the file it wrote');
        assert(info.split(path.sep).includes('.git'), 'the block lives inside .git');
        assert(config.attributePattern('.TcPOU') === '*.[Tt][Cc][Pp][Oo][Uu]',
            'the pattern matches every letter casing');
        const attrs = fs.readFileSync(info, 'utf8');
        assert(attrs.includes(config.GITATTR_BEGIN), 'the begin marker is present');
        assert(attrs.includes('*.[Tt][Cc][Pp][Oo][Uu] diff=tcst'), 'the extensions are covered, any casing');
        assert(fs.readFileSync(tracked, 'utf8') === '*.TcPOU text\n', 'the tracked .gitattributes is untouched');
        assert(git(root, ['check-attr', 'diff', 'MAIN.TcPOU']).trim() === 'MAIN.TcPOU: diff: tcst',
            'Git applies the attribute from info/attributes');
        assert(git(root, ['status', '--porcelain', '--untracked-files=all']).trim() === '?? .gitattributes',
            'enable leaves nothing to commit');
        assert(configValue(root, 'diff.tcst.textconv').includes('--tc-version=9.9.9'),
            'the command carries the extractor version');
        assert(configValue(root, 'diff.tcst.cachetextconv') === 'true', 'the cache is on');
        config.disable(root);
        assert(!fs.existsSync(info), 'disable removes an info/attributes that enable created');
        assert(fs.readFileSync(tracked, 'utf8') === '*.TcPOU text\n', 'disable leaves .gitattributes alone');
        assert(configValue(root, 'diff.tcst.textconv') === undefined, 'the command is unset');
        assert(configValue(root, 'diff.tcst.cachetextconv') === undefined, 'the cache key is unset');
        assert(configValue(root, config.INFO_EOL_KEY) === undefined, 'the bookkeeping key is unset');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}
ok('enable/disable round trip on an absent info/attributes; .gitattributes never written');

// 2. Every original shape of info/attributes comes back byte for byte.
const originals = [
    '*.TcPOU text\n',
    '*.TcPOU text',
    '\n\n',
    'line one\r\nline two\r\n',
    ''
];
for (const original of originals) {
    const root = tempRepo();
    try {
        const attrsPath = config.infoAttributesPath(root);
        fs.rmSync(attrsPath, { force: true });
        if (original !== '') {
            fs.mkdirSync(path.dirname(attrsPath), { recursive: true });
            fs.writeFileSync(attrsPath, original, 'utf8');
        }
        config.enable(root, options());
        config.enable(root, options());
        const enabled = fs.readFileSync(attrsPath, 'utf8');
        assert(enabled.split(config.GITATTR_BEGIN).length === 2, 'enable is idempotent');
        config.disable(root);
        const restored = fs.existsSync(attrsPath) ? fs.readFileSync(attrsPath, 'utf8') : '';
        assert(restored === original,
            `disable is byte-exact for ${JSON.stringify(original)} (got ${JSON.stringify(restored)})`);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}
ok('disable restores the previous info/attributes byte for byte');

// 2b. A block an older build wrote into .gitattributes is removed only when that build's key says
// it inserted it; a hand-written copy of the block (no key) stays.
{
    for (const legacyKey of [true, false]) {
        const root = tempRepo();
        try {
            const tracked = path.join(root, '.gitattributes');
            const before = '*.TcPOU text\n';
            fs.writeFileSync(tracked, before + config.attributesBlock(), 'utf8');
            if (legacyKey) {
                git(root, ['config', config.EOL_KEY, 'true']);
                git(root, ['config', 'tctoolkit.stTextconv.createdFile', 'false']);
            }
            config.enable(root, options());
            const result = config.disable(root);
            const after = fs.readFileSync(tracked, 'utf8');
            if (legacyKey) {
                assert(after === before, 'the legacy block is removed byte for byte');
                assert(result.removed === true, 'disable reports the removal');
                assert(configValue(root, config.EOL_KEY) === undefined, 'the legacy key is unset');
            } else {
                assert(after === before + config.attributesBlock(), 'a block without the legacy key stays');
            }
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    }
}
ok('disable removes a legacy .gitattributes block only when the older build recorded it');

// 2c. A linked worktree shares the main repository's info/attributes.
{
    const root = tempRepo();
    const linked = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-st-config-wt-'));
    try {
        git(root, ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init']);
        fs.rmSync(linked, { recursive: true, force: true });
        git(root, ['worktree', 'add', '-q', '--detach', linked]);
        // Compared by effect, not by path: on Windows git prints the long path and the temp dir is 8.3.
        const shared = config.infoAttributesPath(root);
        fs.rmSync(shared, { force: true });
        config.enable(linked, options());
        assert(fs.existsSync(shared) && fs.readFileSync(shared, 'utf8').includes(config.GITATTR_BEGIN),
            'enable in the worktree writes the common info/attributes');
        assert(git(root, ['check-attr', 'diff', 'MAIN.TcPOU']).trim() === 'MAIN.TcPOU: diff: tcst',
            'the main checkout sees the attribute');
        config.disable(linked);
        assert(!fs.existsSync(shared), 'disable in the worktree removes it again');
    } finally {
        fs.rmSync(linked, { recursive: true, force: true });
        fs.rmSync(root, { recursive: true, force: true });
    }
}
ok('a linked worktree shares info/attributes');

// 3. The extension host gets a Node wrapper that sets ELECTRON_RUN_AS_NODE; the path is quoted.
{
    const root = tempRepo();
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-st-storage-'));
    try {
        const command = config.textconvCommand({
            execPath: '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
            script: SCRIPT,
            version: '9.9.9',
            electron: true,
            storageDir: storage,
            platform: 'linux'
        });
        const wrapper = path.join(storage, 'st-textconv-node.sh');
        assert(fs.existsSync(wrapper), 'the wrapper is written');
        const content = fs.readFileSync(wrapper, 'utf8');
        assert(content.includes('ELECTRON_RUN_AS_NODE=1'), 'the wrapper sets ELECTRON_RUN_AS_NODE');
        // The shell wrapper quotes the path, escaping `\` and `"` (a Windows checkout's script path
        // carries backslashes even in the POSIX wrapper).
        const quotedScript = '"' + SCRIPT.replace(/(["\\$`])/g, '\\$1') + '"';
        assert(content.includes(quotedScript), 'the wrapper runs the extractor');
        assert(command.startsWith('"') && command.includes('--tc-version=9.9.9'),
            'the command quotes the wrapper and carries the version');

        const windows = config.textconvCommand({
            execPath: 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
            script: SCRIPT,
            version: '9.9.9',
            electron: true,
            storageDir: storage,
            platform: 'win32'
        });
        const cmdWrapper = path.join(storage, 'st-textconv-node.cmd');
        assert(fs.existsSync(cmdWrapper), 'a .cmd wrapper is written on Windows');
        assert(windows.startsWith('"'), 'the Windows command is quoted');
        const cmdContent = fs.readFileSync(cmdWrapper, 'utf8');
        assert(cmdContent.includes('ELECTRON_RUN_AS_NODE=1'), 'the .cmd wrapper sets the env var');
        assert(cmdContent.includes('"C:\\Program Files\\Microsoft VS Code\\Code.exe"'),
            'the .cmd wrapper quotes the Windows executable');

        // Run the POSIX wrapper itself: a plain Node is a stand-in for the Electron binary.
        // Windows Node cannot start a `.sh` file (Git supplies a shell only inside Git Bash); the
        // wrapper's text is asserted above, and Linux CI runs it.
        const sample = ROOT_SAMPLE;
        const runnable = config.textconvCommand({
            execPath: process.execPath,
            script: SCRIPT,
            version: '9.9.9',
            electron: true,
            storageDir: storage,
            platform: 'linux'
        });
        if (process.platform === 'win32') {
            console.log('[SKIP] running the POSIX wrapper: Windows Node cannot start a .sh file');
        } else {
            const wrapperPath = runnable.slice(1, runnable.indexOf('" --tc-version='));
            const output = childProcess.execFileSync(wrapperPath, ['--tc-version=9.9.9', sample], {
                encoding: 'utf8'
            });
            assert(output === extractSt(fs.readFileSync(sample, 'utf8')).text,
                'the wrapper runs the extractor and prints its ST');
        }
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(storage, { recursive: true, force: true });
    }
}
ok('wraps the Electron executable so Git can run it as Node');

// After an update the configured command names the previous build's files; refresh re-points an
// enabled repository and leaves one without the filter alone.
{
    const root = tempRepo();
    const other = tempRepo();
    try {
        config.enable(root, options({ script: '/old/extension-0.12.0/scripts/st-textconv.js', version: '0.12.0' }));
        assert(config.refresh(root, options()) === true, 'refresh rewrites a stale command');
        assert(configValue(root, 'diff.tcst.textconv') === config.textconvCommand(options()), 'the command now names this build');
        assert(config.refresh(root, options()) === false, 'a current command is left as is');
        assert(config.refresh(other, options()) === false, 'a repository without the filter is not enabled by refresh');
        assert(configValue(other, 'diff.tcst.textconv') === undefined, 'no command was written there');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(other, { recursive: true, force: true });
    }
}
ok('refresh re-points an enabled repository at this build');

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll ST textconv config assertions passed.');
