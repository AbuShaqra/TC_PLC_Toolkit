/**
 * @file test_mcp_library_reference.js
 * @description R25 phase 1's MCP tool (`add_library_reference`) without VS Code or network: installed
 * discovery over a temporary store of test-built ZIPs, an unpinned add, a pinned add, matching by
 * namespace, version and unknown refusals, the opaque-v3 namespace requirement, several projects, the
 * unsaved-edit guard, settings from config.json and the environment, and the BOM-preserving write.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLibraryReferenceTools } = require('../src/mcp/libraryReferenceTools');
const { envName } = require('../src/mcp/settings');
const { writeWindowState } = require('../src/core/unsavedEdits');
const { makeProjectInfo, makeLibraryZip } = require('./_libraryArchive');

let errors = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`[PASS] ${msg}`);
        return;
    }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

const V3_MAGIC = Buffer.from([0x10, 0xa6, 0xd5, 0xa7]);

function fields(version) {
    return [
        'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'AcmeNS', 'Version', version,
        'Placeholder', 'Acme Library', 'Description', 'A demo library.', 'Title', '{guid}', 'Library Manager'
    ];
}

const PLC = `<?xml version="1.0" encoding="utf-8"?>\r\n<Project ToolsVersion="15.0">\r\n`
    + `  <ItemGroup>\r\n    <Compile Include="MAIN.TcPOU" />\r\n  </ItemGroup>\r\n`
    + `  <ProjectExtensions>\r\n    <PlcProjectOptions />\r\n  </ProjectExtensions>\r\n</Project>\r\n`;

async function call(tools, args) {
    const tool = tools.find((entry) => entry.name === 'add_library_reference');
    return tool.run(args, { cancelled: () => false, onCancelled: () => undefined });
}

async function expectError(fn, pattern) {
    try {
        await fn();
    } catch (error) {
        return pattern.test(String(error && error.message));
    }
    return false;
}

async function main() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-mcp-libref-'));
    try {
        const store = path.join(root, '.installed');
        const acme = path.join(store, 'Acme', 'Acme Library');
        fs.mkdirSync(path.join(acme, '1.4.2'), { recursive: true });
        fs.mkdirSync(path.join(acme, '1.5.0'), { recursive: true });
        fs.writeFileSync(path.join(acme, '1.4.2', 'acme.library'), makeLibraryZip(fields('1.4.2')));
        fs.writeFileSync(path.join(acme, '1.5.0', 'acme.library'), makeLibraryZip(fields('1.5.0')));
        const v3 = path.join(store, 'Gamma', 'Opaque Library', '3.1.0');
        fs.mkdirSync(v3, { recursive: true });
        fs.writeFileSync(path.join(v3, 'opaque.compiled-library-v3'), Buffer.concat([V3_MAGIC, Buffer.from('opaque')]));
        const noNs = path.join(store, 'Delta', 'NoNs Library', '1.0.0');
        fs.mkdirSync(noNs, { recursive: true });
        fs.writeFileSync(path.join(noNs, 'nons.library'), makeLibraryZip([
            'Project Information', 'Company', 'Delta', 'Version', '1.0.0', 'Placeholder', 'NoNs Library', 'Library Manager'
        ]));

        const projectDir = path.join(root, 'Demo');
        const otherDir = path.join(root, 'Other');
        fs.mkdirSync(projectDir);
        fs.mkdirSync(otherDir);
        const demoProj = path.join(projectDir, 'Demo.plcproj');
        const otherProj = path.join(otherDir, 'Other.plcproj');
        fs.writeFileSync(demoProj, '\uFEFF' + PLC);
        fs.writeFileSync(otherProj, PLC);
        const discovery = {
            projects: [
                { name: 'Demo', dir: projectDir, plcprojPath: demoProj, objectFiles: [] },
                { name: 'Other', dir: otherDir, plcprojPath: otherProj, objectFiles: [] }
            ],
            outsideProjects: 0
        };
        const unsavedDir = path.join(root, 'unsaved');
        const makeTools = (settingsEnv, overrides = {}) => createLibraryReferenceTools({
            root: async () => root,
            projects: async () => discovery,
            settingsEnv,
            configDir: () => path.join(root, '.no-config'),
            unsavedDir: () => unsavedDir,
            platform: 'linux',
            processEnv: {},
            ...overrides
        });
        const tools = makeTools({ [envName('tcToolkit.libraries.managedLibrariesPath')]: store });

        const noProject = await expectError(() => call(tools, { library: 'AcmeNS' }), /holds 2 PLC projects/);
        assert(noProject, 'several projects without a project argument are refused');

        const added = await call(tools, { library: 'AcmeNS', project: 'Demo' });
        assert(/Added Acme Library in Demo\/Demo\.plcproj/.test(added) && /Namespace: AcmeNS/.test(added)
            && /unpinned PlaceholderReference/.test(added) && /PlaceholderReference Include="Acme Library"/.test(added),
            'an installed library is added unpinned by its namespace');
        const demoText = fs.readFileSync(demoProj, 'utf8');
        assert(demoText.startsWith('﻿') && demoText.includes('<PlaceholderReference Include="Acme Library">')
            && demoText.includes('Acme Library, * (Acme)') && demoText.includes('<Namespace>AcmeNS</Namespace>'),
            'the .plcproj gets the reference and keeps its BOM');

        const duplicate = await expectError(() => call(tools, { library: 'Acme Library', project: 'Demo' }), /already references/);
        assert(duplicate, 'an already-referenced library is refused');
        const duplicateVersion = await expectError(() => call(tools, { library: 'Acme Library', version: '1.5.0', project: 'Demo' }), /already references/);
        assert(duplicateVersion, 'a pinned duplicate is refused too');

        const unknown = await expectError(() => call(tools, { library: 'Nope', project: 'Demo' }), /not installed on this machine/);
        assert(unknown, 'an uninstalled library is refused');
        const unknownVersion = await expectError(() => call(tools, { library: 'Acme Library', version: '9.9.9', project: 'Other' }), /is installed in: 1\.5\.0, 1\.4\.2, not 9\.9\.9/);
        assert(unknownVersion, 'a version that is not installed is refused, naming the installed ones');

        const opaque = await expectError(() => call(tools, { library: 'Opaque Library', project: 'Demo' }), /declares no default namespace/);
        assert(opaque, 'an opaque v3 library requires a namespace');
        const opaqueAdded = await call(tools, { library: 'Opaque Library', namespace: 'OpaqueNS', project: 'Demo' });
        assert(/Namespace: OpaqueNS/.test(opaqueAdded) && /Opaque Library/.test(opaqueAdded), 'an opaque v3 library is added with the given namespace');

        // An exact title wins over another library that only shares it as a namespace, and the reference gets
        // the placeholder, the title and the company each in its own place.
        const install = (company, title, version, info) => {
            const dir = path.join(store, company, title, version);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'lib.compiled-library-v3'), V3_MAGIC);
            fs.writeFileSync(path.join(dir, 'projectinfo'), makeProjectInfo({ Title: title, Company: company, Version: version, ...info }));
        };
        install('System', 'SysDemo', '3.1.0.0', { DefaultNamespace: 'SysDemoNS', Placeholder: 'SysDemo_Holder' });
        install('System', 'SysDemo2 Interfaces', '3.5.0.0', { DefaultNamespace: 'SysDemo' });
        install('One', 'Twin', '1.0.0', { DefaultNamespace: 'TwinNS' });
        install('Two', 'Twin', '2.0.0', { DefaultNamespace: 'TwinNS' });
        const exact = await call(tools, { library: 'sysdemo', project: 'Demo' });
        assert(/<PlaceholderReference Include="SysDemo_Holder">/.test(exact) && /<DefaultResolution>SysDemo, \* \(System\)</.test(exact),
            'an exact title is not answered with a library that has it as a namespace; the placeholder and title are both written');
        assert(await expectError(() => call(tools, { library: 'SysDemo', version: '3.5.0.0', project: 'Other' }), /is installed in: 3\.1\.0\.0, not 3\.5\.0\.0/),
            'and a version only the other library has is refused');
        assert(await expectError(() => call(tools, { library: 'Twin', project: 'Other' }), /means 2 installed libraries.*"Twin, \* \(One\)", "Twin, \* \(Two\)"/),
            'a title two vendors share is refused, naming both');
        assert(/Twin, \* \(One\)/.test(await call(tools, { library: 'Twin, * (One)', project: 'Demo' })), 'and the named one can be added');

        // Older versions stay reachable by what only the newest declares; letter case does not split a library.
        install('One', 'Grown', '1.0.0', {});
        install('One', 'GROWN', '2.0.0', { DefaultNamespace: 'GrownNS', Placeholder: 'Grown_Holder' });
        assert(/<LibraryReference Include="Grown,1\.0\.0,One">/.test(await call(tools, { library: 'Grown_Holder', version: '1.0.0', namespace: 'G1', project: 'Demo' })),
            'an older version without the placeholder is found through its library');
        assert(await expectError(() => call(tools, { library: 'Grown,1.0.0,One', project: 'Demo' }), /declares no default namespace/),
            'the Title,Version,Company spelling pins that version (the one without a namespace)');
        assert(await expectError(() => call(tools, { library: 'Grown', version: '3.0.0', project: 'Demo' }), /is installed in: 2\.0\.0, 1\.0\.0, not 3\.0\.0/),
            'titles that differ only in letter case are one library');

        const noNamespace = await expectError(() => call(tools, { library: 'NoNs Library', project: 'Demo' }), /declares no default namespace/);
        assert(noNamespace, 'a readable archive without DefaultNamespace has no namespace (it is not guessed from the title)');
        const noNamespaceAdded = await call(tools, { library: 'NoNs Library', namespace: 'NoNsNS', project: 'Demo' });
        assert(/Namespace: NoNsNS/.test(noNamespaceAdded), 'the namespace given for an archive without one is written');
        const badNamespace = await expectError(() => call(tools, { library: 'Acme Library', namespace: 'Bad Namespace', project: 'Demo' }), /not a dotted IEC identifier/);
        assert(badNamespace, 'an invalid namespace is refused by name');

        const relativePath = path.join(root, 'relative-store');
        const relativeTools = makeTools({ [envName('tcToolkit.libraries.managedLibrariesPath')]: relativePath.replace(root, '.') });
        const relative = await expectError(() => call(relativeTools, { library: 'Acme Library', project: 'Demo' }), /must be an absolute path/);
        assert(relative, 'a relative managed-libraries path is refused with the settings problem');

        const emptyStore = path.join(root, '.empty-store');
        fs.mkdirSync(emptyStore);
        const emptyTools = makeTools({ [envName('tcToolkit.libraries.managedLibrariesPath')]: emptyStore });
        const empty = await expectError(() => call(emptyTools, { library: 'Acme Library', project: 'Demo' }), /No library archives were found/);
        assert(empty, 'an existing but empty store says no archives were found');

        const missingTools = makeTools({ [envName('tcToolkit.libraries.managedLibrariesPath')]: path.join(root, '.missing-store') });
        const missing = await expectError(() => call(missingTools, { library: 'Acme Library', project: 'Demo' }), /cannot be read/);
        assert(missing, 'a configured folder that cannot be read is named');

        // Auto-detection on Windows: the ProgramData default is found when the setting is empty.
        const programData = path.join(root, '.program-data');
        const autoStore = path.join(programData, 'Beckhoff', 'TwinCAT', 'PlcEngineering', 'Managed Libraries');
        const autoDir = path.join(autoStore, 'Acme', 'Auto Library', '2.0.0');
        fs.mkdirSync(autoDir, { recursive: true });
        fs.writeFileSync(path.join(autoDir, 'auto.library'), makeLibraryZip([
            'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'AutoNS', 'Version', '2.0.0',
            'Placeholder', 'Auto Library', 'Library Manager'
        ]));
        const autoTools = makeTools({}, { platform: 'win32', processEnv: { ProgramData: programData } });
        const autoAdded = await call(autoTools, { library: 'AutoNS', project: 'Demo' });
        assert(/Added Auto Library/.test(autoAdded) && /Namespace: AutoNS/.test(autoAdded),
            'an empty managed-libraries setting auto-detects the ProgramData folder on Windows');
        assert(autoAdded.includes(`XAE's installed-libraries folder(s): ${autoStore}`),
            'the result names every auto-detected store it used');

        // The unsaved-edit guard refuses before writing.
        writeWindowState(unsavedDir, { pid: process.pid, heartbeat: Date.now(), window: 'test',
            files: [{ path: otherProj, reason: 'dirty' }] });
        const guarded = await expectError(() => call(tools, { library: 'Acme Library', version: '1.5.0', project: 'Other' }), /unsaved changes/);
        assert(guarded && fs.readFileSync(otherProj, 'utf8') === PLC, 'a .plcproj with unsaved edits is refused and untouched');
        fs.rmSync(unsavedDir, { recursive: true, force: true });

        const pinned = await call(tools, { library: 'Acme Library', version: '1.4.2', project: 'Other' });
        assert(/LibraryReference Include="Acme Library,1\.4\.2,Acme"/.test(pinned) && /pinned LibraryReference/.test(pinned),
            'a named installed version writes a pinned LibraryReference');
        assert(fs.readFileSync(otherProj, 'utf8').includes('<LibraryReference Include="Acme Library,1.4.2,Acme">'),
            'the pinned reference is in the file');

        // Settings: a config.json's repositoryFolders array is read too.
        const configDir = path.join(root, 'mcp-config');
        fs.mkdirSync(configDir);
        fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify({
            version: 1, installPath: root, extensionVersion: '0.0.0', window: 'test', pid: process.pid,
            written: new Date().toISOString(),
            settings: { 'tcToolkit.libraries.repositoryFolders': [store] }
        }));
        const configured = makeTools({}, { configDir: () => configDir });
        const fromConfig = await expectError(() => call(configured, { library: 'AcmeNS', project: 'Other' }), /already references/);
        assert(fromConfig, 'the repositoryFolders setting is read from config.json (the library is found, then refused as a duplicate)');

        // Settings: a `;`-separated environment list works as well.
        const envTools = makeTools({ [envName('tcToolkit.libraries.repositoryFolders')]: `${store};${path.join(root, 'missing')}` });
        const fromEnv = await expectError(() => call(envTools, { library: 'Unknown Thing', project: 'Demo' }), /not installed/);
        assert(fromEnv, 'a ;-separated repositoryFolders environment list is read');

        // No store: the tool says the installed state is unknown.
        const none = makeTools({});
        const unknownStore = await expectError(() => call(none, { library: 'Acme Library', project: 'Demo' }), /installed-library store cannot be read/);
        assert(unknownStore, 'without a readable store the tool refuses with the settings to set');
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
        console.log('\nAll MCP library reference assertions passed.');
    },
    (error) => {
        console.error(error);
        process.exit(1);
    }
);
