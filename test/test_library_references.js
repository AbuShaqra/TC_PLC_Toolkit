/**
 * @file test_library_references.js
 * @description R25 phase 1, the VS Code-free half (src/core/libraryReferences.js): library metadata
 * from a shared-data string table, discovery over temporary roots with test-built ZIPs (never a vendor
 * archive), the folder/title/company/version/namespace fallbacks, the opaque v3 archive, de-duplication,
 * and the `.plcproj` insertion — placeholder group, a new group, pinned, CRLF, indentation, duplicate
 * refusal, XML escaping, byte-exact surroundings and a preserved BOM. No network, no Windows.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    metadataFromStrings, libraryMetadata, folderMetadata, discoverInstalledLibraries,
    referenceBlock, addReferenceToPlcProj, addReferenceToFile, isReferenced, xaeIsRunning
} = require('../src/core/libraryReferences');
const { makeLibraryZip } = require('./_libraryArchive');
// The command's pure pick helpers live beside its vscode glue; load them under a stub.
const Module = require('module');
const realLoad = Module._load;
Module._load = function (request) {
    if (request === 'vscode') return {};
    return realLoad.apply(this, arguments);
};
const { groupInstalledLibraries, versionChoices, activeProject, projectList } = require('../src/commands/libraryReferenceCommands');

let errors = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`[PASS] ${msg}`);
        return;
    }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

const FIELDS = [
    'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'AcmeNS', 'Version', '1.4.2',
    'Placeholder', 'Acme Library', 'Description', 'A demo library.', 'Title', '{0fa4148b-16cc-42bc-9d3d-020a5ca52abf}',
    'Library Manager'
];

const V3_MAGIC = Buffer.from([0x10, 0xa6, 0xd5, 0xa7]);

function referenceXml(name = 'Existing', namespace = name, company = 'Acme') {
    return `    <PlaceholderReference Include="${name}">\n`
        + `      <DefaultResolution>${name}, * (${company})</DefaultResolution>\n`
        + `      <Namespace>${namespace}</Namespace>\n`
        + '    </PlaceholderReference>\n';
}

function pinnedXml(name = 'Pinned', version = '1.2.3', company = 'Acme', namespace = 'PinnedNS') {
    return `    <LibraryReference Include="${name},${version},${company}">\n`
        + `      <Namespace>${namespace}</Namespace>\n`
        + '    </LibraryReference>\n';
}

/** A `.plcproj` with one compile group and, optionally, a library group. */
function plcproj(reference, eol = '\r\n') {
    const lines = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<Project ToolsVersion="15.0">',
        '  <ItemGroup>',
        '    <Compile Include="MAIN.TcPOU" />',
        '  </ItemGroup>'
    ];
    if (reference) {
        lines.push('  <ItemGroup>');
        lines.push(reference.replace(/\n/g, eol).replace(/\r$/, ''));
        lines.push('  </ItemGroup>');
    }
    lines.push('  <ProjectExtensions>', '    <PlcProjectOptions />', '  </ProjectExtensions>', '</Project>');
    return lines.join(eol) + eol;
}

function metadataTests() {
    const fields = metadataFromStrings(FIELDS);
    assert(fields.title === 'Acme Library' && fields.company === 'Acme' && fields.version === '1.4.2'
        && fields.namespace === 'AcmeNS' && fields.description === 'A demo library.',
        `the Project Information pairs are read from a string table (${JSON.stringify(fields)})`);
    assert(metadataFromStrings([]).title === '' && metadataFromStrings(['Company', 'Acme']).company === 'Acme',
        'an empty or partial table yields empty fields, never a guess');
    assert(/^Acme Library$/.test(metadataFromStrings(['Project Information', 'Placeholder', 'Acme Library', 'Title', 'x']).title),
        'Title (a GUID in CODESYS files) is not used as the title');
}

function archiveTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-'));
    try {
        const root = path.join(temp, 'store');
        const dir = path.join(root, 'Acme', 'Acme Library', '1.4.2');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'acme.library');
        fs.writeFileSync(file, makeLibraryZip(FIELDS));
        const meta = libraryMetadata(file, [root]);
        assert(meta.title === 'Acme Library' && meta.company === 'Acme' && meta.version === '1.4.2'
            && meta.namespace === 'AcmeNS' && meta.description === 'A demo library.' && meta.opaque === false,
            `a synthetic library archive gives its metadata (${JSON.stringify(meta)})`);

        // No string table: the folder names are the fallback, and the namespace falls back to the title.
        const fallbackDir = path.join(root, 'Beta', 'Beta Library', '2.0.0');
        fs.mkdirSync(fallbackDir, { recursive: true });
        const fallbackFile = path.join(fallbackDir, 'beta.compiled-library');
        fs.writeFileSync(fallbackFile, makeLibraryZip([]));
        const fallback = libraryMetadata(fallbackFile, [root]);
        assert(fallback.title === 'Beta Library' && fallback.company === 'Beta' && fallback.version === '2.0.0'
            && fallback.namespace === 'Beta Library' && fallback.description === '',
            `an archive without metadata falls back to its folders (${JSON.stringify(fallback)})`);

        // Opaque v3: folder names only, no namespace.
        const v3Dir = path.join(root, 'Gamma', 'Opaque Library', '3.1.0');
        fs.mkdirSync(v3Dir, { recursive: true });
        const v3File = path.join(v3Dir, 'opaque.compiled-library-v3');
        fs.writeFileSync(v3File, Buffer.concat([V3_MAGIC, Buffer.from('not a zip')]));
        const opaque = libraryMetadata(v3File, [root]);
        assert(opaque.opaque === true && opaque.title === 'Opaque Library' && opaque.company === 'Gamma'
            && opaque.version === '3.1.0' && opaque.namespace === '',
            `an opaque v3 archive is listed from its folders with no namespace (${JSON.stringify(opaque)})`);

        // A file directly in a root: the file name is the title.
        const flat = path.join(root, 'Flat.library');
        fs.writeFileSync(flat, makeLibraryZip(['Project Information', 'DefaultNamespace', 'FlatNS']));
        const flatMeta = libraryMetadata(flat, [root]);
        assert(flatMeta.title === 'Flat' && flatMeta.company === '' && flatMeta.version === '' && flatMeta.namespace === 'FlatNS',
            `a file directly in a root uses its name (${JSON.stringify(flatMeta)})`);

        const folder = folderMetadata(path.join(root, 'Acme', 'Acme Library', '1.4.2', 'acme.library'), [root]);
        assert(folder.title === 'Acme Library' && folder.company === 'Acme' && folder.version === '1.4.2',
            'the folder fallback reads company/title/version from the store layout');

        const discovered = discoverInstalledLibraries({ repositoryFolders: [root], platform: 'linux' });
        assert(!discovered.unknown && discovered.libraries.length === 4, `discovery walks a repository folder (${discovered.libraries.length})`);
        assert(discovered.libraries.some((lib) => lib.title === 'Acme Library')
            && discovered.libraries.some((lib) => lib.title === 'Opaque Library' && lib.opaque === true),
            'discovery keeps both readable and opaque archives');

        // The same archive under two roots is de-duplicated.
        const root2 = path.join(temp, 'store2');
        fs.mkdirSync(path.join(root2, 'Acme', 'Acme Library', '1.4.2'), { recursive: true });
        fs.writeFileSync(path.join(root2, 'Acme', 'Acme Library', '1.4.2', 'acme.library'), makeLibraryZip(FIELDS));
        const deduped = discoverInstalledLibraries({ repositoryFolders: [root, root2], platform: 'linux' });
        assert(deduped.libraries.filter((lib) => lib.title === 'Acme Library' && lib.version === '1.4.2').length === 1,
            'the same library found under two roots is listed once');

        const none = discoverInstalledLibraries({ platform: 'linux' });
        assert(none.unknown === true && none.roots.length === 0 && none.libraries.length === 0,
            'no roots (not Windows, no settings) means the installed state is unknown');

        const missing = discoverInstalledLibraries({ managedLibrariesPath: path.join(temp, 'missing'), platform: 'linux' });
        assert(missing.unknown === true && missing.notes.length === 1, 'an unreadable root is unknown, with a note, not a throw');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function insertionTests() {
    const original = plcproj(referenceXml());
    const inserted = addReferenceToPlcProj(original, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
    assert(inserted.pinned === false && inserted.block.includes('<PlaceholderReference Include="AcmeLib">')
        && inserted.block.includes('<DefaultResolution>AcmeLib, * (Acme)</DefaultResolution>'),
        'an unpinned reference is a PlaceholderReference with a DefaultResolution');
    assert(inserted.block.split('\n').map((line) => /^ */.exec(line)[0].length).join(',') === '4,6,6,4',
        `the block matches the group's indentation (${JSON.stringify(inserted.block)})`);
    assert(inserted.text.replace(`${inserted.block}\r\n`, '') === original,
        'every byte outside the insertion is unchanged');
    assert(inserted.text.includes('\r\n') && !/[^\r]\n/.test(inserted.text), 'CRLF is kept throughout');

    const pinned = addReferenceToPlcProj(original, { title: 'AcmeLib', company: 'Acme', version: '1.4.2', namespace: 'AcmeLib' });
    assert(pinned.pinned === true && pinned.block.includes('<LibraryReference Include="AcmeLib,1.4.2,Acme">')
        && pinned.block.includes('<Namespace>AcmeLib</Namespace>') && !pinned.block.includes('DefaultResolution'),
        'a pinned reference is a LibraryReference with title, version and company');

    const noGroup = plcproj('');
    const added = addReferenceToPlcProj(noGroup, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
    assert(/\r\n {2}<ItemGroup>\r\n {4}<PlaceholderReference Include="AcmeLib">\r\n {6}<DefaultResolution>/.test(added.text),
        'with no library group a new ItemGroup is inserted with the file indentation');
    assert(added.text.indexOf('<ItemGroup>\r\n    <PlaceholderReference') < added.text.indexOf('<ProjectExtensions>'),
        'the new group lands before ProjectExtensions');
    const newGroup = `  <ItemGroup>\r\n${added.block}\r\n  </ItemGroup>\r\n`;
    assert(added.text === noGroup.replace('  <ProjectExtensions>', `${newGroup}  <ProjectExtensions>`),
        'a new group adds only its own lines');

    const noExtensions = '<?xml version="1.0"?>\r\n<Project>\r\n  <ItemGroup>\r\n    <Compile Include="A" />\r\n  </ItemGroup>\r\n</Project>\r\n';
    const endGroup = addReferenceToPlcProj(noExtensions, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
    assert(endGroup.text.lastIndexOf('</ItemGroup>') < endGroup.text.lastIndexOf('</Project>')
        && endGroup.text.includes('<PlaceholderReference Include="AcmeLib">'),
        'without ProjectExtensions the group goes before </Project>');

    // Duplicates by title, resolution title, namespace and a pinned Include, case-insensitively.
    const duplicateText = plcproj(`${referenceXml()}${pinnedXml()}`);
    for (const ref of [
        { title: 'existing', company: 'Acme', version: '*', namespace: 'New' },
        { title: 'Other', company: 'Acme', version: '*', namespace: 'existing' },
        { title: 'pinned', company: 'Acme', version: '*', namespace: 'New' },
        { title: 'Other', company: 'Acme', version: '*', namespace: 'PINNEDNS' }
    ]) {
        let refused = false;
        try {
            addReferenceToPlcProj(duplicateText, ref);
        } catch (error) {
            refused = error && error.code === 'exists';
        }
        assert(refused, `a duplicate is refused (${JSON.stringify(ref)})`);
    }
    assert(isReferenced(duplicateText, { title: 'Existing' }) && isReferenced(duplicateText, { namespace: 'EXISTING' })
        && isReferenced(duplicateText, { title: 'Pinned' })
        && !isReferenced(duplicateText, { title: 'Other', namespace: 'Other' }),
        'isReferenced matches a placeholder title, a pinned include title or a namespace, case-insensitively');

    const escaped = referenceBlock({ title: 'A & B', company: 'C <D>', version: '*', namespace: 'N"Q' });
    assert(escaped.lines[0].includes('A &amp; B') && escaped.lines[1].includes('C &lt;D&gt;') && escaped.lines[2].includes('N&quot;Q'),
        'XML special characters are escaped');

    for (const bad of [{ title: '', company: 'Acme', namespace: 'N' }, { title: 'T', company: '', namespace: 'N' }, { title: 'T', company: 'C', namespace: '' }]) {
        let refused = false;
        try {
            referenceBlock(bad);
        } catch (error) {
            refused = /title|company|namespace/.test(String(error && error.message));
        }
        assert(refused, `a reference without a title, company or namespace is refused (${JSON.stringify(bad)})`);
    }
}

function bomTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-bom-'));
    try {
        const file = path.join(temp, 'Demo.plcproj');
        const original = plcproj(referenceXml(), '\r\n');
        fs.writeFileSync(file, '\uFEFF' + original);
        const result = addReferenceToFile(file, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
        const raw = fs.readFileSync(file, 'utf8');
        assert(raw.startsWith('\uFEFF') && result.changed === true, 'the BOM is preserved across the write');
        assert(raw.slice(1).replace(`${result.block}\r\n`, '') === original,
            'the BOM-less text is the original plus the inserted block');
        let duplicate = false;
        try {
            addReferenceToFile(file, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
        } catch (error) {
            duplicate = error && error.code === 'exists';
        }
        assert(duplicate && fs.readFileSync(file, 'utf8').startsWith('﻿'), 'a refused duplicate writes nothing and keeps the BOM');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function xaeTests() {
    const calls = [];
    const execFile = (command, args, options) => {
        calls.push([command, args, options]);
        return '"TcXaeShell.exe","1234","Console","1","1,234 K"\r\n';
    };
    assert(xaeIsRunning({ platform: 'linux', execFile }) === false && calls.length === 0, 'non-Windows never probes for XAE');
    assert(xaeIsRunning({ platform: 'win32', execFile }) === true && calls[0][0] === 'tasklist', 'a running TcXaeShell is found on Windows');
    assert(xaeIsRunning({ platform: 'win32', execFile: () => '"devenv.exe","9","Console","1","1 K"' }) === true, 'devenv is found too');
    assert(xaeIsRunning({ platform: 'win32', execFile: () => '"Code.exe","9","Console","1","1 K"' }) === false, 'another process is not XAE');
    assert(xaeIsRunning({ platform: 'win32', execFile: () => { throw new Error('no tasklist'); } }) === false, 'a failed probe reads as not running');
}

function uiHelpers() {
    const libraries = [
        { title: 'Acme Library', company: 'Acme', version: '1.0.0', namespace: 'AcmeNS', opaque: false, description: '', file: 'a' },
        { title: 'Acme Library', company: 'Acme', version: '1.5.0', namespace: 'AcmeNS', opaque: false, description: '', file: 'b' },
        { title: 'Existing', company: 'Acme', version: '1.0.0', namespace: 'Existing', opaque: false, description: '', file: 'c' }
    ];
    const groups = groupInstalledLibraries(libraries, plcproj(referenceXml()));
    assert(groups.length === 1 && groups[0].library.title === 'Acme Library'
        && JSON.stringify(groups[0].versions) === '["1.5.0","1.0.0"]',
        'the first pick groups installed versions and hides a referenced library');
    const versions = versionChoices(groups[0].versions);
    assert(versions.length === 3 && versions[0].version === '*' && versions.map((v) => v.version).join(',') === '*,1.5.0,1.0.0',
        'the version pick offers * first, then the installed versions newest first');
    const project = { name: 'Demo', dir: '/x/Demo', plcprojPath: '/x/Demo/Demo.plcproj' };
    const map = {
        projects: new Map([['k', project]]),
        projectFor: (fsPath) => (String(fsPath).includes('/Demo/') ? 'k' : null),
        get: () => project
    };
    assert(projectList(map).length === 1 && activeProject(map, '/x/Demo/FB.TcPOU') === project
        && activeProject(map, '/y/other/FB.TcPOU') === null && projectList(null).length === 0,
        'the target project is the active file\'s, else none');
}

(() => {
    metadataTests();
    archiveTests();
    insertionTests();
    bomTests();
    xaeTests();
    uiHelpers();
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll library reference checks passed.');
})();
