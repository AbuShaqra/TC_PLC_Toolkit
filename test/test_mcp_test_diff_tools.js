/**
 * @file test_mcp_test_diff_tools.js
 * @description R18/R19 MCP tools without VS Code: list_tests scans a project's sidecars,
 * run_tests is refused while tcToolkit.mcp.allowTestRun is off, and list_st_changes/st_diff read
 * a real Git repository's TwinCAT objects as ST.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { createTestTools } = require('../src/mcp/testTools');
const { createDiffTools } = require('../src/mcp/diffTools');
const { ALLOW_TEST_RUN, envName } = require('../src/mcp/settings');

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
async function tool(tools, name, args) {
    const found = tools.find((t) => t.name === name);
    assert(found !== undefined, `${name} is offered`);
    return found.run(args || {}, { cancelled: () => false, onCancelled: () => undefined });
}

async function main() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-mcp-tools-'));
    try {
        const plcproj = path.join(root, 'Demo.plcproj');
        fs.writeFileSync(plcproj, '<Project />', 'utf8');
        const testFile = path.join(root, 'MAIN.test.st');
        fs.writeFileSync(testFile, "TEST 'first'\n\tASSERT_TRUE(TRUE);\nEND_TEST\nTEST \"second\"\nEND_TEST\n", 'utf8');

        const project = { name: 'Demo', dir: root, plcprojPath: plcproj, objectFiles: [] };
        const discovery = { projects: [project], outsideProjects: 0 };
        const settingsEnv = { [envName(ALLOW_TEST_RUN)]: '0' };
        const testTools = createTestTools({
            root: async () => root,
            projects: async () => discovery,
            settingsEnv,
            configDir: () => path.join(root, '.no-config')
        });

        const listed = await tool(testTools, 'list_tests', {});
        assert(listed.includes('MAIN.test.st (2 tests)'), 'list_tests names the file and count');
        assert(listed.includes('1: first') && listed.includes('4: second'), 'list_tests shows 1-based lines and names');
        ok('list_tests scans sidecar TEST cases');

        const refused = await tool(testTools, 'run_tests', {});
        assert(/allowTestRun is off/.test(refused), 'run_tests is refused while the gate is off');

        // The gate on (here through the environment, since no config.json exists) reaches the run.
        const emptyDir = path.join(root, 'Empty');
        fs.mkdirSync(emptyDir);
        const emptyProject = { name: 'Empty', dir: emptyDir, plcprojPath: path.join(emptyDir, 'Empty.plcproj'), objectFiles: [] };
        const openTools = createTestTools({
            root: async () => root,
            projects: async () => ({ projects: [emptyProject], outsideProjects: 0 }),
            settingsEnv: { [envName(ALLOW_TEST_RUN)]: '1' },
            configDir: () => path.join(root, '.no-config')
        });
        const opened = await tool(openTools, 'run_tests', {});
        assert(/no \*\.test\.st files/.test(opened) && !/allowTestRun is off/.test(opened),
            'with the gate on, run_tests reaches the project');
        ok('run_tests is gated by tcToolkit.mcp.allowTestRun');

        // A repository: commit an object, then change its declaration.
        git(root, ['init', '-q']);
        git(root, ['config', 'user.email', 'test@example.com']);
        git(root, ['config', 'user.name', 'Test']);
        const object = path.join(root, 'MAIN.TcPOU');
        const original = '<?xml version="1.0"?>\n<TcPlcObject><POU Name="MAIN" Id="{1}">'
            + '<Declaration><![CDATA[PROGRAM MAIN\nVAR n : INT; END_VAR]]></Declaration>'
            + '<Implementation><ST><![CDATA[n := 1;]]></ST></Implementation></POU></TcPlcObject>';
        fs.writeFileSync(object, original, 'utf8');
        git(root, ['add', '.']);
        git(root, ['commit', '-qm', 'object']);
        fs.writeFileSync(object, original.replace('n := 1;', 'n := 2;'), 'utf8');

        const diffTools = createDiffTools({ root: async () => root });
        const changes = await tool(diffTools, 'list_st_changes', {});
        assert(changes.includes('MAIN.TcPOU'), 'list_st_changes names the changed object');
        assert(/\bM\b/.test(changes), 'list_st_changes shows the status');
        const diff = await tool(diffTools, 'st_diff', { path: 'MAIN.TcPOU' });
        assert(diff.includes('ST differs.'), 'st_diff says the ST changed');
        assert(diff.includes('n := 1;') && diff.includes('n := 2;'), 'st_diff shows both sides');
        assert(!/CDATA|TcPlcObject/.test(diff), 'st_diff has no XML');

        // A ref is a revision, never a git option.
        let injected = false;
        try {
            await tool(diffTools, 'st_diff', { path: 'MAIN.TcPOU', ref: '--output=/tmp/tc-inject' });
        } catch (error) {
            injected = /revision|option/.test(String(error && error.message));
        }
        assert(injected && !fs.existsSync('/tmp/tc-inject:MAIN.TcPOU'), 'st_diff refuses an option-shaped ref');

        // A deleted object still diffs: HEAD has it, the working tree does not.
        const gone = path.join(root, 'OLD.TcPOU');
        fs.writeFileSync(gone, original.replace('MAIN', 'OLD'), 'utf8');
        git(root, ['add', '.']);
        git(root, ['commit', '-qm', 'old']);
        fs.rmSync(gone);
        const deleted = await tool(diffTools, 'st_diff', { path: 'OLD.TcPOU' });
        assert(deleted.includes('(absent)'), 'st_diff shows the absent working side of a deleted object');
        ok('list_st_changes and st_diff read the repository as ST');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

main().then(
    () => {
        if (errors) {
            console.error(`\n${errors} assertion(s) failed`);
            process.exit(1);
        }
        console.log('\nAll MCP test/diff tool assertions passed.');
    },
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
