/**
 * @file test_st_textconv_config.js
 * @description R19's repository configuration (src/git/stTextconvConfig.js): enable writes the
 * managed block and the versioned textconv command, the extension host gets an
 * ELECTRON_RUN_AS_NODE wrapper, enable is idempotent, and disable restores `.gitattributes` byte
 * for byte (no trailing newline, CRLF and leading blank lines included) and unsets the config.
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

// 1. An absent .gitattributes is created with the block; disable removes the file again.
{
    const root = tempRepo();
    try {
        const result = config.enable(root, options());
        assert(result.inserted === true, 'enable inserts the block');
        assert(config.attributePattern('.TcPOU') === '*.[Tt][Cc][Pp][Oo][Uu]',
            'the pattern matches every letter casing');
        const attrs = fs.readFileSync(path.join(root, '.gitattributes'), 'utf8');
        assert(attrs.includes(config.GITATTR_BEGIN), 'the begin marker is present');
        assert(attrs.includes('*.[Tt][Cc][Pp][Oo][Uu] diff=tcst'), 'the extensions are covered, any casing');
        assert(configValue(root, 'diff.tcst.textconv').includes('--tc-version=9.9.9'),
            'the command carries the extractor version');
        assert(configValue(root, 'diff.tcst.cachetextconv') === 'true', 'the cache is on');
        config.disable(root);
        assert(!fs.existsSync(path.join(root, '.gitattributes')),
            'disable removes a .gitattributes that enable created');
        assert(configValue(root, 'diff.tcst.textconv') === undefined, 'the command is unset');
        assert(configValue(root, 'diff.tcst.cachetextconv') === undefined, 'the cache key is unset');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}
ok('enable/disable round trip on an absent .gitattributes');

// 2. Every original shape comes back byte for byte.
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
        const attrsPath = path.join(root, '.gitattributes');
        if (original !== '') fs.writeFileSync(attrsPath, original, 'utf8');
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
ok('disable restores the previous .gitattributes byte for byte');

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

if (errors) {
    console.error(`\n${errors} assertion(s) failed`);
    process.exit(1);
}
console.log('\nAll ST textconv config assertions passed.');
