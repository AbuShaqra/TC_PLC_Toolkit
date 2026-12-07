/**
 * @file test_test_runner_timeout.js
 * @description R18's timeout stops the compiler's own children too: a fake compiler spawns a
 * grandchild, the run times out, and the grandchild is gone. Skipped on Windows, where the test
 * would need a different liveness probe.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCompiler } = require('../src/core/testRunner');

let errors = 0;
function assert(cond, msg) {
    if (cond) return;
    console.error(`[FAIL] ${msg}`);
    errors++;
}
function ok(msg) {
    console.log(`[PASS] ${msg}`);
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}
async function goneWithin(pid, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        if (!alive(pid)) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return !alive(pid);
}

async function main() {
    if (process.platform === 'win32') {
        console.log('[SKIP] the liveness probe is POSIX-only');
        return;
    }
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-runner-timeout-'));
    try {
        const pidFile = path.join(temp, 'grandchild.pid');
        const fake = path.join(temp, 'fake-compiler.js');
        fs.writeFileSync(
            fake,
            `const { spawn } = require('child_process');\n` +
            `const fs = require('fs');\n` +
            `const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });\n` +
            `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));\n` +
            `setInterval(() => {}, 1000);\n`,
            'utf8'
        );
        const started = Date.now();
        const result = await runCompiler(
            {
                compilerPath: fake,
                nodePath: process.execPath,
                dialectFile: path.join(temp, 'dialect.json'),
                sources: [],
                testFiles: []
            },
            [],
            { timeoutMs: 600 }
        );
        assert(result.outcome === 'timeout', `the run reports a timeout (${result.outcome})`);
        assert(Date.now() - started < 5000, 'the run resolves promptly after the kill');
        assert(fs.existsSync(pidFile), 'the fake compiler started its grandchild');
        const pid = Number(fs.readFileSync(pidFile, 'utf8'));
        assert(await goneWithin(pid, 3000), `the grandchild (pid ${pid}) is stopped`);
        ok('a timed-out run stops the compiler process tree');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

main().then(
    () => {
        if (errors) {
            console.error(`\n${errors} assertion(s) failed`);
            process.exit(1);
        }
        console.log('\nAll test-runner timeout assertions passed.');
    },
    (e) => {
        console.error(e);
        process.exit(1);
    }
);
