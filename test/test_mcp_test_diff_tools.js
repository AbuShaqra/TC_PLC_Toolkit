/**
 * @file test_mcp_test_diff_tools.js
 * @description R18/R19 MCP tools without VS Code: list_tests returns JSON (the scanner's, when the compiler cannot list),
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

        // A project with no objects cannot be analysed: the listing falls back to the scanner, with the reason.
        const listed = JSON.parse(await tool(testTools, 'list_tests', {}));
        const demo = listed.projects[0];
        assert(demo.project === 'Demo' && demo.source === 'scanner' && /could not list the tests/.test(demo.note || ''),
            `list_tests falls back to the scanner and says why (${demo.source}; ${demo.note})`);
        assert(demo.files.length === 1 && demo.files[0].path === 'MAIN.test.st' && demo.summary.tests === 2,
            'list_tests names the file and count');
        assert(JSON.stringify(demo.files[0].tests) === JSON.stringify([{ name: 'first', line: 1 }, { name: 'second', line: 4 }]),
            'list_tests gives 1-based lines and names');
        ok('list_tests returns JSON in the compiler\'s --list-tests shape');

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

        // write_test creates a sidecar under the project, refuses no-TEST content and paths outside it.
        const written = await tool(testTools, 'write_test', {
            path: 'Tests/NEW.test.st',
            content: "TEST 'written by mcp'\n\tASSERT_TRUE(TRUE);\nEND_TEST\n"
        });
        const writtenFile = path.join(root, 'Tests', 'NEW.test.st');
        assert(/1 test/.test(written) && fs.readFileSync(writtenFile, 'utf8').includes("TEST 'written by mcp'"),
            'write_test writes a sidecar test file');
        let noTests = false;
        try {
            await tool(testTools, 'write_test', { path: 'Tests/EMPTY.test.st', content: '// nothing\n' });
        } catch (error) {
            noTests = /no .*TEST|END_TEST/.test(String(error && error.message));
        }
        assert(noTests, 'write_test refuses a file without a TEST case');
        let outside = false;
        try {
            await tool(testTools, 'write_test', { path: '../OUTSIDE.test.st', content: "TEST 'x'\nEND_TEST\n" });
        } catch (error) {
            outside = /outside|must end|project/.test(String(error && error.message));
        }
        assert(outside, 'write_test refuses a path outside the root');

        // Overwrite is explicit and atomic; a file without END_TEST is refused.
        let exists = false;
        try {
            await tool(testTools, 'write_test', { path: 'Tests/NEW.test.st', content: "TEST 'x'\nEND_TEST\n" });
        } catch (error) {
            exists = /exists/.test(String(error && error.message));
        }
        assert(exists, 'write_test refuses an existing file without overwrite');
        await tool(testTools, 'write_test', {
            path: 'Tests/NEW.test.st', overwrite: true, content: "TEST 'replaced'\n\tASSERT_TRUE(TRUE);\nEND_TEST\n"
        });
        assert(/replaced/.test(fs.readFileSync(writtenFile, 'utf8')), 'overwrite replaces the file');
        let incomplete = false;
        try {
            await tool(testTools, 'write_test', { path: 'Tests/BAD.test.st', content: "TEST 'x'\n" });
        } catch (error) {
            incomplete = /END_TEST/.test(String(error && error.message));
        }
        assert(incomplete, 'write_test refuses a TEST without END_TEST');

        // A name beginning with '..' is still inside the project; a symlink is not written through.
        const odd = path.join(root, '..test.st');
        await tool(testTools, 'write_test', { path: '..test.st', content: "TEST 'odd'\nEND_TEST\n" });
        assert(fs.existsSync(odd), 'a legitimate ..test.st name is accepted');
        if (process.platform !== 'win32') {
            const link = path.join(root, 'LINK.test.st');
            fs.symlinkSync(plcproj, link);
            let linked = false;
            try {
                await tool(testTools, 'write_test', { path: 'LINK.test.st', overwrite: true, content: "TEST 'x'\nEND_TEST\n" });
            } catch (error) {
                linked = /symbolic link|bad-path/.test(String(error && error.message));
            }
            assert(linked && fs.readFileSync(plcproj, 'utf8') === '<Project />', 'write_test refuses to write through a symlink');
        }
        ok('write_test creates a checked sidecar test file');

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
        assert(deleted.includes('// (not in the working tree)'), 'st_diff shows the absent working side of a deleted object with a header line');

        // R20: a renamed object compares with its old path, not as wholly added.
        // Rename detection needs mostly unchanged lines, as in a real object; a two-line file is not one.
        const body = Array.from({ length: 30 }, (_, i) => `n := n + ${i};`).join('\n');
        const longer = original.replace('n := 1;', body).replace('<Declaration>', '\n<Declaration>')
            .replace('<Implementation>', '\n<Implementation>');
        fs.writeFileSync(path.join(root, 'RNA.TcPOU'), longer.replace(/MAIN/g, 'RNA'), 'utf8');
        git(root, ['add', '.']);
        git(root, ['commit', '-qm', 'rna']);
        git(root, ['mv', 'RNA.TcPOU', 'RNB.TcPOU']);
        fs.writeFileSync(path.join(root, 'RNB.TcPOU'), longer.replace(/MAIN/g, 'RNB'), 'utf8');
        const renamed = await tool(diffTools, 'st_diff', { path: 'RNB.TcPOU' });
        assert(renamed.startsWith('RNA.TcPOU → RNB.TcPOU'), `st_diff names the rename (${renamed.split('\n')[0]})`);
        assert(!renamed.includes('// (not in') && renamed.includes('PROGRAM RNA') && renamed.includes('PROGRAM RNB'),
            'st_diff shows the old object, not an absent side');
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
