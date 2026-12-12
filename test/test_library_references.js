/**
 * @file test_library_references.js
 * @description R25 phase 1, the VS Code-free half (src/core/libraryReferences.js): library metadata
 * from a shared-data string table (cached by path/size/mtime, bounded, async), discovery over temporary
 * roots with test-built ZIPs (never a vendor archive), the folder/title/company/version fallbacks with
 * no guessed namespace, the opaque v3 archive, auto-detection of XAE's folder and its `tried` report,
 * relative-path refusal, per-root walk budgets and partial stores, de-duplication, and the `.plcproj`
 * insertion — placeholder group, a new group, pinned, CRLF, indentation, XML comments, namespace
 * validation, duplicate refusal, XML escaping, byte-exact surroundings and a preserved BOM. No network.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    metadataFromStrings, libraryMetadata, folderMetadata, detectManagedLibraries,
    discoverInstalledLibraries, describeStore, isValidNamespace, maskXmlComments, compareVersions,
    referenceBlock, addReferenceToPlcProj, addReferenceToFile, referencedVersion, setReferenceVersion, isReferenced, xaeIsRunning,
    clearMetadataCache, __metadataStats, MAX_ARCHIVE_BYTES
} = require('../src/core/libraryReferences');
const { parseProjectInfo } = require('../src/core/libraryProjectInfo');
const { makeLibraryZip, makeProjectInfo } = require('./_libraryArchive');
// The command's pure pick helpers live beside its vscode glue; load them under a stub we can configure.
const Module = require('module');
const realLoad = Module._load;
const vscodeStub = {};
Module._load = function (request) {
    if (request === 'vscode') return vscodeStub;
    return realLoad.apply(this, arguments);
};
const {
    addLibraryReference, changeLibraryVersion, reportReferenceWritten, groupInstalledLibraries, libraryPickItems, versionChoices, activeProject, projectList, rootsFromSettings
} = require('../src/commands/libraryReferenceCommands');

let errors = 0;
function assert(cond, msg) {
    if (cond) {
        console.log(`[PASS] ${msg}`);
        return;
    }
    console.error(`[FAIL] ${msg}`);
    errors++;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    assert(fields.placeholder === 'Acme Library' && fields.company === 'Acme' && fields.version === '1.4.2'
        && fields.namespace === 'AcmeNS' && fields.description === 'A demo library.',
        `the Project Information pairs are read from a string table (${JSON.stringify(fields)})`);
    assert(metadataFromStrings([]).placeholder === '' && metadataFromStrings(['Company', 'Acme']).company === 'Acme',
        'an empty or partial table yields empty fields, never a guess');
    // The table stores each text once, so a value seen earlier is missing and something else follows its name
    // (user report 2026-12-12: "Author", a GUID and "Placeholder" shown as titles and companies).
    const shared = metadataFromStrings(['Project Information', 'Company', 'DefaultNamespace', 'Acme_NS', 'Version', 'Project',
        'Placeholder', 'Author', 'Description', '{aecb3560-8a8a-40ab-9e88-42f4b333af8b}']);
    assert(shared.company === '' && shared.placeholder === '' && shared.version === '' && shared.description === ''
        && shared.namespace === 'Acme_NS', `a field name or an id is never taken as a value (${JSON.stringify(shared)})`);
    assert(metadataFromStrings(['Placeholder', '85862565-9d02-4cdb-b491-115a38dc30fb']).placeholder === '', 'a bare GUID is not a placeholder');
    assert(isValidNamespace('Acme'), 'a plain namespace is a dotted IEC identifier');
    assert(isValidNamespace('Tc2_MC2') && isValidNamespace('A.B_C.D1'), 'underscores and dots are allowed');
    assert(!isValidNamespace('Acme Library') && !isValidNamespace('1Acme') && !isValidNamespace('A..B') && !isValidNamespace('A-B'),
        'spaces, a leading digit, an empty part and a dash are not namespaces');
    assert(compareVersions('1.0.0', '1.0.0-beta') < 0 && compareVersions('1.0.0-beta', '1.0.0') > 0,
        'a release sorts after its pre-release');
    assert(compareVersions('1.0.1', '1.0.0') < 0 && compareVersions('1.0', '1.0.1') > 0,
        'numeric segments sort newest first, a shorter version older');
}

async function archiveTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-'));
    try {
        clearMetadataCache();
        const root = path.join(temp, 'store');
        const dir = path.join(root, 'Acme', 'Acme Library', '1.4.2');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'acme.library');
        fs.writeFileSync(file, makeLibraryZip(FIELDS));
        const meta = await libraryMetadata(file, [root]);
        assert(meta.title === 'Acme Library' && meta.company === 'Acme' && meta.version === '1.4.2'
            && meta.namespace === 'AcmeNS' && meta.description === 'A demo library.' && meta.opaque === false,
            `a synthetic library archive gives its metadata (${JSON.stringify(meta)})`);

        // No string table: the folder names are the fallback; the namespace is NOT guessed from the title.
        const fallbackDir = path.join(root, 'Beta', 'Beta Library', '2.0.0');
        fs.mkdirSync(fallbackDir, { recursive: true });
        const fallbackFile = path.join(fallbackDir, 'beta.compiled-library');
        fs.writeFileSync(fallbackFile, makeLibraryZip([]));
        const fallback = await libraryMetadata(fallbackFile, [root]);
        assert(fallback.title === 'Beta Library' && fallback.company === 'Beta' && fallback.version === '2.0.0'
            && fallback.namespace === '' && fallback.description === '',
            `an archive without metadata has no namespace (${JSON.stringify(fallback)})`);

        // Opaque v3: folder names only, no namespace.
        const v3Dir = path.join(root, 'Gamma', 'Opaque Library', '3.1.0');
        fs.mkdirSync(v3Dir, { recursive: true });
        const v3File = path.join(v3Dir, 'opaque.compiled-library-v3');
        fs.writeFileSync(v3File, Buffer.concat([V3_MAGIC, Buffer.from('not a zip')]));
        const opaque = await libraryMetadata(v3File, [root]);
        assert(opaque.opaque === true && opaque.title === 'Opaque Library' && opaque.company === 'Gamma'
            && opaque.version === '3.1.0' && opaque.namespace === '',
            `an opaque v3 archive is listed from its folders with no namespace (${JSON.stringify(opaque)})`);

        // A file directly in a root: the file name is the title.
        const flat = path.join(root, 'Flat.library');
        fs.writeFileSync(flat, makeLibraryZip(['Project Information', 'DefaultNamespace', 'FlatNS']));
        const flatMeta = await libraryMetadata(flat, [root]);
        assert(flatMeta.title === 'Flat' && flatMeta.company === '' && flatMeta.version === '' && flatMeta.namespace === 'FlatNS',
            `a file directly in a root uses its name (${JSON.stringify(flatMeta)})`);

        const folder = folderMetadata(path.join(root, 'Acme', 'Acme Library', '1.4.2', 'acme.library'), [root]);
        assert(folder.title === 'Acme Library' && folder.company === 'Acme' && folder.version === '1.4.2',
            'the folder fallback reads company/title/version from the store layout');

        const discovered = await discoverInstalledLibraries({ repositoryFolders: [root], platform: 'linux' });
        assert(!discovered.unknown && !discovered.partial && discovered.libraries.length === 4,
            `discovery walks a repository folder (${discovered.libraries.length}; ${discovered.notes})`);
        assert(discovered.detection.source === 'none' && discovered.detection.tried.length === 0,
            'a non-Windows platform with a repository folder has no managed-folder detection');
        assert(discovered.libraries.some((lib) => lib.title === 'Acme Library')
            && discovered.libraries.some((lib) => lib.title === 'Opaque Library' && lib.opaque === true),
            'discovery keeps both readable and opaque archives');

        // The same archive under two roots is de-duplicated.
        const root2 = path.join(temp, 'store2');
        fs.mkdirSync(path.join(root2, 'Acme', 'Acme Library', '1.4.2'), { recursive: true });
        fs.writeFileSync(path.join(root2, 'Acme', 'Acme Library', '1.4.2', 'acme.library'), makeLibraryZip(FIELDS));
        const deduped = await discoverInstalledLibraries({ repositoryFolders: [root, root2], platform: 'linux' });
        assert(deduped.libraries.filter((lib) => lib.title === 'Acme Library' && lib.version === '1.4.2').length === 1,
            'the same library found under two roots is listed once');

        const none = await discoverInstalledLibraries({ platform: 'linux' });
        assert(none.unknown === true && none.roots.length === 0 && none.libraries.length === 0
            && none.detection.source === 'none' && none.detection.tried.length === 0,
            'no roots (not Windows, no settings) means the installed state is unknown');

        const missing = await discoverInstalledLibraries({ managedLibrariesPath: path.join(temp, 'missing'), platform: 'linux' });
        assert(missing.unknown === true && missing.partial === true && missing.detection.source === 'setting'
            && missing.notes.some((note) => note.includes('missing')),
            'an unreadable configured root is unknown and partial, with a note naming it');

        // The explicit setting wins; no auto-detection is attempted.
        const setting = await discoverInstalledLibraries({
            managedLibrariesPath: root,
            platform: 'win32',
            env: { ProgramData: path.join(temp, 'no-program-data') },
            isDirectory: () => { throw new Error('auto-detection must not run with a setting'); }
        });
        assert(setting.detection.source === 'setting' && setting.detection.paths.length === 1
            && setting.detection.paths[0] === root && setting.detection.tried.length === 0,
            'a configured managed-libraries path is used and no detection runs');
        assert(setting.libraries.length === 4 && !setting.unknown, 'the configured store is read');

        // An existing but empty folder: known and empty, with the no-archives report.
        const empty = path.join(temp, 'empty-store');
        fs.mkdirSync(empty);
        const emptyDiscovery = await discoverInstalledLibraries({ managedLibrariesPath: empty, platform: 'linux' });
        assert(!emptyDiscovery.unknown && emptyDiscovery.libraries.length === 0
            && describeStore(emptyDiscovery).some((line) => /No library archives were found/.test(line)),
            'an existing but empty store is known and says no archives were found');
        assert(describeStore(setting).some((line) => /XAE's installed-libraries folder:/.test(line)),
            'a configured store is named in the report');

        // Relative paths are refused/filtered, never resolved against the cwd.
        const relativeManaged = await discoverInstalledLibraries({ managedLibrariesPath: 'relative/store', repositoryFolders: [root], platform: 'linux' });
        assert(relativeManaged.detection.source === 'setting'
            && relativeManaged.notes.some((note) => /managedLibrariesPath.*relative/.test(note))
            && relativeManaged.libraries.length === 4,
            'a relative managed path is ignored with a note; repository folders still work');
        const relativeRepo = await discoverInstalledLibraries({ repositoryFolders: ['relative/folder', root], platform: 'linux' });
        assert(describeStore(relativeRepo).some((line) => /using the configured repository folder/.test(line))
            && !describeStore(relativeRepo).some((line) => /Set tcToolkit/.test(line)),
            'repository folders alone are reported without a "set the folder" warning');
        assert(describeStore({ libraries: [], roots: ['x'], unknown: false, partial: false, notes: [],
            detection: { source: 'auto', paths: ['x'], tried: [], searchTruncated: true } })
            .some((line) => /search .* stopped at its budget/.test(line)),
            'a truncated auto-detection search is reported');
        assert(relativeRepo.notes.some((note) => /repositoryFolders.*relative/.test(note)) && relativeRepo.libraries.length === 4,
            'a relative repository folder is filtered with a note');

        // The walk budget is per root: exhausting the first does not hide the second.
        const budgetA = path.join(temp, 'budget-a');
        const budgetB = path.join(temp, 'budget-b');
        for (const [budgetRoot, title] of [[budgetA, 'Budget A'], [budgetB, 'Budget B']]) {
            fs.mkdirSync(budgetRoot, { recursive: true });
            fs.writeFileSync(path.join(budgetRoot, `${title.replace(' ', '')}.library`), makeLibraryZip([
                'Project Information', 'Company', 'Acme', 'DefaultNamespace', title.replace(' ', ''), 'Version', '1.0.0',
                'Placeholder', title, 'Library Manager'
            ]));
        }
        const budgeted = await discoverInstalledLibraries({ repositoryFolders: [budgetA, budgetB], platform: 'linux', maxDirs: 1 });
        assert(budgeted.libraries.some((lib) => lib.title === 'Budget A')
            && budgeted.libraries.some((lib) => lib.title === 'Budget B'),
            `the directory budget is per root (${budgeted.libraries.map((lib) => lib.title)})`);

        // A truncated walk is partial, and says so.
        const partialRoot = path.join(temp, 'partial');
        const partialNested = path.join(partialRoot, 'Acme', 'Nested', '1.0.0');
        fs.mkdirSync(partialNested, { recursive: true });
        fs.writeFileSync(path.join(partialNested, 'nested.library'), makeLibraryZip([]));
        const partial = await discoverInstalledLibraries({ repositoryFolders: [partialRoot], platform: 'linux', maxDirs: 1 });
        assert(partial.partial === true && partial.notes.some((note) => /partial/.test(note)),
            'a walk stopped at its budget is partial, with a note');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

/** The `projectinfo` beside an installed library names each value explicitly, and wins over the archive. */
async function projectInfoTests() {
    const properties = {
        Company: 'Acme', DefaultNamespace: 'Acme_NS', Version: '3.4.5.6', IsEndUserLibrary: false,
        Placeholder: 'Acme Placeholder', Author: 'Acme', Description: 'A demo library.', Title: 'Acme Title'
    };
    const data = makeProjectInfo(properties);
    const info = parseProjectInfo(data);
    assert(info && info.title === 'Acme Title' && info.placeholder === 'Acme Placeholder' && info.company === 'Acme'
        && info.version === '3.4.5.6' && info.namespace === 'Acme_NS' && info.description === 'A demo library.',
        `a projectinfo file gives every field (${JSON.stringify(info)})`);
    const same = parseProjectInfo(makeProjectInfo({ Title: 'Same', Placeholder: 'Same', DefaultNamespace: 'Same', Company: 'Same' }));
    assert(same && same.title === 'Same' && same.placeholder === 'Same' && same.namespace === 'Same' && same.company === 'Same' && same.version === '',
        'a text shared by several fields is read for each of them');
    let survived = 0;
    for (let cut = 0; cut < data.length; cut++) if (parseProjectInfo(data.subarray(0, cut)) !== null) survived++;
    assert(survived === 0, 'a truncated file is never half-read');
    const damaged = Buffer.from(data);
    damaged[damaged.length - 2] = 0x77;
    assert(parseProjectInfo(damaged) === null && parseProjectInfo(Buffer.from('not one')) === null && parseProjectInfo(makeProjectInfo({ Company: 'Acme' })) === null,
        'an unknown opcode, another file and one without a title are refused');

    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-info-'));
    try {
        clearMetadataCache();
        const root = path.join(temp, 'store');
        const dir = path.join(root, 'Acme', 'Acme Title', '3.4.5.6');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, 'acme.compiled-library-v3');
        fs.writeFileSync(file, Buffer.concat([V3_MAGIC, Buffer.from('opaque')]));
        assert((await libraryMetadata(file, [root])).namespace === '', 'an opaque library without projectinfo has no namespace');
        fs.writeFileSync(path.join(dir, 'projectinfo'), data);
        const meta = await libraryMetadata(file, [root]);
        assert(meta.title === 'Acme Title' && meta.placeholder === 'Acme Placeholder' && meta.namespace === 'Acme_NS' && meta.description === 'A demo library.',
            `a projectinfo added later is read (not the cached answer), for an opaque library too (${JSON.stringify(meta)})`);
        fs.writeFileSync(path.join(dir, 'projectinfo'), 'damaged');
        const fallback = await libraryMetadata(file, [root]);
        assert(fallback.title === 'Acme Title' && fallback.company === 'Acme' && fallback.version === '3.4.5.6' && fallback.namespace === '',
            'an unreadable projectinfo falls back to the folder names');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }

    const reference = { title: 'Acme Title', placeholder: 'Acme Placeholder', company: 'Acme', namespace: 'Acme_NS' };
    const unpinned = addReferenceToPlcProj(plcproj(''), { ...reference, version: '*' });
    assert(/<PlaceholderReference Include="Acme Placeholder">/.test(unpinned.block) && /<DefaultResolution>Acme Title, \* \(Acme\)</.test(unpinned.block),
        'an unpinned reference includes the placeholder and resolves to the title');
    assert(/<LibraryReference Include="Acme Title,3\.4\.5\.6,Acme">/.test(addReferenceToPlcProj(plcproj(''), { ...reference, version: '3.4.5.6' }).block),
        'a pinned reference names the title');
    assert(isReferenced(unpinned.text, { title: 'Other', placeholder: 'acme placeholder' }), 'a library is recognised by its placeholder');
}

async function cacheAndBoundsTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-cache-'));
    try {
        clearMetadataCache();
        const root = path.join(temp, 'store');
        const file = path.join(root, 'Cache', 'Cache Library', '1.0.0', 'cache.library');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, makeLibraryZip(FIELDS));
        const first = await libraryMetadata(file, [root]);
        const second = await libraryMetadata(file, [root]);
        assert(first.version === '1.4.2' && second.version === '1.4.2' && __metadataStats.hits === 1,
            `a second read of an unchanged archive is a cache hit (${JSON.stringify(__metadataStats)})`);
        await delay(15);
        fs.writeFileSync(file, makeLibraryZip([
            'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'AcmeNS', 'Version', '2.0.0',
            'Placeholder', 'Acme Library', 'Library Manager'
        ]));
        const third = await libraryMetadata(file, [root]);
        assert(third.version === '2.0.0' && __metadataStats.reads >= 2, 'a changed archive is read again, not served from the cache');

        const bigRoot = path.join(temp, 'big-store');
        const big = path.join(bigRoot, 'Big', 'Big Library', '1.0.0', 'big.library');
        fs.mkdirSync(path.dirname(big), { recursive: true });
        fs.writeFileSync(big, '');
        fs.truncateSync(big, MAX_ARCHIVE_BYTES + 1);
        const bigMeta = await libraryMetadata(big, [bigRoot]);
        assert(/larger than 256 MiB/.test(bigMeta.note || '') && bigMeta.title === 'Big Library' && bigMeta.namespace === '',
            `an archive over the size cap is not read and says so (${bigMeta.note})`);
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

async function detectionTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-detect-'));
    try {
        const programData = path.join(temp, 'ProgramData');
        const twinCat3 = path.join(temp, 'Tc3');
        const first = path.join(programData, 'Beckhoff', 'TwinCAT', 'PlcEngineering', 'Managed Libraries');
        const second = path.join(programData, 'Beckhoff', 'TwinCAT', '3.1', 'PlcEngineering', 'Managed Libraries');
        const third = path.join(twinCat3, 'Components', 'Plc', 'Managed Libraries');
        const env = { ProgramData: programData, TwinCAT3Dir: twinCat3 };
        const resolve = (value) => path.resolve(value);

        // Both confirmed stores (4026's ProgramData default and 4024's TwinCAT3Dir) are collected.
        let detection = await detectManagedLibraries({
            platform: 'win32', env,
            isDirectory: (candidate) => candidate === first || candidate === third
        });
        assert(detection.source === 'auto'
            && JSON.stringify(detection.paths) === JSON.stringify([resolve(first), resolve(third)]),
            `every existing store is collected, not just the first (${JSON.stringify(detection.paths)})`);
        assert(detection.tried[0] === first && detection.tried[2] === third,
            'the tried list names the confirmed 4026 and 4024 candidates');

        detection = await detectManagedLibraries({ platform: 'win32', env, isDirectory: (candidate) => candidate === second });
        assert(JSON.stringify(detection.paths) === JSON.stringify([resolve(second)]), 'the ProgramData 3.1 variant alone is found');
        detection = await detectManagedLibraries({ platform: 'win32', env, isDirectory: (candidate) => candidate === third });
        assert(JSON.stringify(detection.paths) === JSON.stringify([resolve(third)]), 'the 4024 %TwinCAT3Dir% store alone is found');

        detection = await detectManagedLibraries({ platform: 'win32', env, isDirectory: () => false });
        assert(detection.source === 'none' && detection.paths.length === 0 && detection.tried.length === 5
            && /searched to depth 4/.test(detection.tried[4]),
            `no candidate: tried lists the four paths and the search root (${JSON.stringify(detection.tried)})`);

        // A candidate also found by the search is de-duplicated.
        fs.mkdirSync(first, { recursive: true });
        detection = await detectManagedLibraries({ platform: 'win32', env, isDirectory: (candidate) => candidate === first });
        assert(detection.paths.length === 1 && detection.paths[0] === resolve(first),
            `a path found by both a candidate and the search is de-duplicated (${JSON.stringify(detection.paths)})`);

        // The bounded search collects every case-insensitive "managed libraries" under ProgramData\Beckhoff\TwinCAT.
        const foundA = path.join(programData, 'Beckhoff', 'TwinCAT', 'A', 'B', 'managed libraries');
        const foundB = path.join(programData, 'Beckhoff', 'TwinCAT', 'C', 'Managed Libraries');
        fs.mkdirSync(foundA, { recursive: true });
        fs.mkdirSync(foundB, { recursive: true });
        detection = await detectManagedLibraries({ platform: 'win32', env, isDirectory: () => false });
        assert(detection.source === 'auto' && detection.paths.includes(resolve(foundA)) && detection.paths.includes(resolve(foundB)),
            `the bounded search finds every nested managed-libraries folder (${JSON.stringify(detection.paths)})`);

        // Discovery walks every detected store, not just one.
        const firstDir = path.join(first, 'Acme', 'First Library', '1.0.0');
        const thirdDir = path.join(third, 'Acme', 'Second Library', '2.0.0');
        fs.mkdirSync(firstDir, { recursive: true });
        fs.mkdirSync(thirdDir, { recursive: true });
        fs.writeFileSync(path.join(firstDir, 'first.library'), makeLibraryZip([
            'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'FirstNS', 'Version', '1.0.0',
            'Placeholder', 'First Library', 'Library Manager'
        ]));
        fs.writeFileSync(path.join(thirdDir, 'second.library'), makeLibraryZip([
            'Project Information', 'Company', 'Acme', 'DefaultNamespace', 'SecondNS', 'Version', '2.0.0',
            'Placeholder', 'Second Library', 'Library Manager'
        ]));
        const both = await discoverInstalledLibraries({ platform: 'win32', env });
        assert(both.detection.source === 'auto' && both.detection.paths.length >= 2
            && both.detection.paths.includes(resolve(first)) && both.detection.paths.includes(resolve(third))
            && both.roots.includes(resolve(first)) && both.roots.includes(resolve(third)),
            `discovery walks every detected store (${JSON.stringify(both.roots)})`);
        assert(both.libraries.some((library) => library.title === 'First Library')
            && both.libraries.some((library) => library.title === 'Second Library'),
            'libraries from both stores are listed');

        detection = await detectManagedLibraries({ platform: 'linux', env: { ProgramData: programData } });
        assert(detection.source === 'none' && detection.paths.length === 0 && detection.tried.length === 0,
            'non-Windows: detection is none, with nothing tried');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

function commentTests() {
    const commented = '<?xml version="1.0"?>\r\n<Project>\r\n'
        + '  <!-- <ItemGroup>\r\n    <PlaceholderReference Include="Hidden">\r\n      <Namespace>Hidden</Namespace>\r\n    </PlaceholderReference>\r\n  </ItemGroup> -->\r\n'
        + '  <ProjectExtensions />\r\n</Project>\r\n';
    assert(!isReferenced(commented, { title: 'Hidden' }), 'a commented-out reference does not count as referenced');
    const added = addReferenceToPlcProj(commented, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
    assert(added.text.includes('<!-- <ItemGroup>') && added.text.includes('-->')
        && added.text.indexOf('<PlaceholderReference Include="AcmeLib">') > added.text.indexOf('-->'),
        'a commented-out group is never written into; a real group is added outside it');
    const newGroup = `  <ItemGroup>\r\n${added.block}\r\n  </ItemGroup>\r\n`;
    assert(added.text === commented.replace('  <ProjectExtensions />', `${newGroup}  <ProjectExtensions />`),
        'the comment and every byte outside the insertion are unchanged');
    assert(maskXmlComments(commented).length === commented.length && !maskXmlComments(commented).includes('Hidden'),
        'comment masking keeps the length and removes the comment text');
    assert(!maskXmlComments(commented).includes('<ItemGroup>'), 'a commented ItemGroup is not seen as a group');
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

    const escaped = referenceBlock({ title: 'A & B', company: 'C <D>', version: '*', namespace: 'NQ' });
    assert(escaped.lines[0].includes('A &amp; B') && escaped.lines[1].includes('C &lt;D&gt;') && escaped.lines[2].includes('NQ'),
        'XML special characters are escaped');

    for (const bad of [
        { title: '', company: 'Acme', namespace: 'N' },
        { title: 'T', company: '', namespace: 'N' },
        { title: 'T', company: 'C', namespace: '' },
        { title: 'T', company: 'C', namespace: 'Bad Namespace' },
        { title: 'T', company: 'C', namespace: 'A..B' }
    ]) {
        let refused = false;
        try {
            referenceBlock(bad);
        } catch (error) {
            refused = /title|company|namespace|dotted IEC identifier/.test(String(error && error.message));
        }
        assert(refused, `a reference with an invalid title, company or namespace is refused (${JSON.stringify(bad)})`);
    }
}

function bomTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-bom-'));
    try {
        const file = path.join(temp, 'Demo.plcproj');
        const original = plcproj(referenceXml(), '\r\n');
        fs.writeFileSync(file, '﻿' + original);
        const result = addReferenceToFile(file, { title: 'AcmeLib', company: 'Acme', version: '*', namespace: 'AcmeLib' });
        const raw = fs.readFileSync(file, 'utf8');
        assert(raw.startsWith('﻿') && result.changed === true, 'the BOM is preserved across the write');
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

async function xaeTests() {
    const calls = [];
    const execFile = (command, args, options, callback) => {
        calls.push([command, args, options]);
        callback(null, '"TcXaeShell.exe","1234","Console","1","1,234 K"\r\n');
    };
    assert(await xaeIsRunning({ platform: 'linux', execFile }) === false && calls.length === 0, 'non-Windows never probes for XAE');
    assert(await xaeIsRunning({ platform: 'win32', execFile }) === true && calls[0][0] === 'tasklist', 'a running TcXaeShell is found on Windows');
    assert(await xaeIsRunning({ platform: 'win32', execFile: (c, a, o, callback) => callback(null, '"devenv.exe","9","Console","1","1 K"') }) === true, 'devenv is found too');
    assert(await xaeIsRunning({ platform: 'win32', execFile: (c, a, o, callback) => callback(null, '"Code.exe","9","Console","1","1 K"') }) === false, 'another process is not XAE');
    assert(await xaeIsRunning({ platform: 'win32', execFile: (c, a, o, callback) => callback(new Error('no tasklist'), '') }) === false, 'a failed probe reads as not running');
    assert(await xaeIsRunning({ platform: 'win32', execFile: () => { throw new Error('no tasklist'); } }) === false, 'a throw reads as not running');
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
    const lib = (title, company, version, extra = {}) => ({ title, placeholder: title, company, version, namespace: title, description: '', opaque: false, file: title + version, ...extra });
    const ordered = groupInstalledLibraries([
        lib('CmpLog', 'System', '3.5.0.0'), lib('Zeta', 'Acme', '1.0.0'), lib('Tc3_B', 'Beckhoff Automation GmbH', '1.0.0'),
        lib('Tc3_A', 'Beckhoff Automation GmbH', '3.2.9.0', { namespace: 'Old_NS' }), lib('Tc3_A', 'Beckhoff Automation GmbH', '3.2.10.0', { opaque: true, description: '.. _label:\r\n\r\nFirst line.\r\nMore.' }),
        lib('Tc3_A', 'Acme', '9.0.0', { namespace: '' })
    ], plcproj(''));
    const items = libraryPickItems(ordered, -1);
    assert(items.map((item) => (item.kind === -1 ? `[${item.label}]` : item.label)).join(' ') === '[Beckhoff Automation GmbH] Tc3_A Tc3_B [Acme] Tc3_A Zeta [System] CmpLog',
        `the picker groups by vendor: Beckhoff first, system libraries last (${items.map((item) => item.label).join(' ')})`);
    assert(items[1].description === '3.2.10.0, 3.2.9.0' && items[1].detail === 'First line.' && items[1].group.library.version === '3.2.10.0',
        'several installed versions are one row, newest first, with a one-line description');
    assert(items[1].group.byVersion.get('3.2.9.0').namespace === 'Old_NS', 'each version keeps its own namespace');
    const commentedOnly = plcproj(`    <!--\n${referenceXml('Acme Library', 'AcmeNS')}    -->\n`);
    const commentedGroups = groupInstalledLibraries(libraries, commentedOnly);
    assert(commentedGroups.some((group) => group.library.title === 'Acme Library'),
        'a commented-out reference does not hide the library from the picker');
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

    const configure = (values) => {
        vscodeStub.workspace = {
            getConfiguration: () => ({ get: (key, fallback) => (key in values ? values[key] : fallback) })
        };
    };
    configure({ managedLibrariesPath: 'relative/store', repositoryFolders: ['/abs/folder', 'relative/folder'] });
    const relative = rootsFromSettings();
    assert(relative.managedInvalid && relative.managedLibrariesPath === 'relative/store'
        && relative.repositoryFolders.length === 1 && relative.repositoryFolders[0] === '/abs/folder',
        'the command keeps a relative managed path (so no auto-detection runs) and filters relative repository folders');
    assert(/managedLibrariesPath must be an absolute path/.test(relative.problem)
        && /repositoryFolders: relative folder/.test(relative.problem),
        'the command reports both relative-path problems');
    configure({ managedLibrariesPath: '/abs/store', repositoryFolders: ['/abs/folder'] });
    const absolute = rootsFromSettings();
    assert(!absolute.managedInvalid && absolute.problem === ''
        && absolute.managedLibrariesPath === '/abs/store' && absolute.repositoryFolders[0] === '/abs/folder',
        'absolute paths are kept as they are');
}

/** Re-pinning a referenced library changes its version and nothing else. */
function versionChangeTests() {
    const refs = [
        '  <ItemGroup>',
        '    <!-- <PlaceholderReference Include="VisuElems"><DefaultResolution>VisuElems, 1.0.0.0 (System)</DefaultResolution></PlaceholderReference> -->',
        '    <PlaceholderReference Include="VisuElems">',
        '      <DefaultResolution>System_VisuElems, 4.8.0.0 (System)</DefaultResolution>',
        '      <Namespace>VisuElems</Namespace>',
        '      <SystemLibrary>true</SystemLibrary>',
        '    </PlaceholderReference>',
        '    <PlaceholderReference Include="Other">',
        '      <DefaultResolution>Other, 4.8.0.0 (System)</DefaultResolution>',
        '    </PlaceholderReference>',
        '    <LibraryReference Include="Tc2_A,3.5.1.0,Beckhoff, Automation GmbH">',
        '      <Namespace>Tc2_A</Namespace>',
        '    </LibraryReference>',
        '  </ItemGroup>',
        '  <ItemGroup>',
        '    <PlaceholderResolution Include="VisuElems">',
        '      <Resolution>System_VisuElems, 4.8.0.0 (System)</Resolution>',
        '    </PlaceholderResolution>',
        '  </ItemGroup>'
    ].join('\r\n');
    const placeholder = { kind: 'placeholder', include: 'VisuElems' };
    const pinned = { kind: 'reference', include: 'Tc2_A,3.5.1.0,Beckhoff, Automation GmbH' };
    const latest = setReferenceVersion(refs, placeholder, '*');
    assert(latest.changed && latest.text === refs.replace(/System_VisuElems, 4\.8\.0\.0/g, 'System_VisuElems, *'),
        'a placeholder is unpinned in its resolution and in the project\'s override of it; a comment, another library and every other byte stay');
    assert(setReferenceVersion(latest.text, placeholder, '4.8.0.0').text === refs, 'and pinned again, byte for byte');
    assert(setReferenceVersion(refs, pinned, '3.10.0.0').text === refs.replace('Tc2_A,3.5.1.0,', 'Tc2_A,3.10.0.0,')
        && setReferenceVersion(refs, pinned, '*').text === refs.replace('Tc2_A,3.5.1.0,', 'Tc2_A,newest,'),
        'a library reference changes only its Include\'s version, and spells the latest one "newest" (XAE drops "*" there)');
    const ref = (version) => `<LibraryReference Include="A,${version},Co"><Namespace>A</Namespace></LibraryReference>`;
    const asRef = (version) => ({ kind: 'reference', include: `A,${version},Co` });
    assert(referencedVersion(ref('newest'), asRef('newest')).version === '*' && setReferenceVersion(ref('newest'), asRef('newest'), '*').changed === false
        && setReferenceVersion(ref('newest'), asRef('newest'), '1.0').text === ref('1.0'), '"newest" is the latest version, and can be pinned');
    assert(setReferenceVersion(ref('*'), asRef('*'), '*').text === ref('newest'), 'choosing * repairs a library reference that says "*"');
    assert(setReferenceVersion(refs, placeholder, '4.8.0.0').changed === false, 'the same version is no change');
    const refused = (fn, code) => { try { fn(); return false; } catch (e) { return e.code === code; } };
    assert(refused(() => setReferenceVersion(refs, { kind: 'placeholder', include: 'Gone' }, '*'), 'not-found')
        && refused(() => setReferenceVersion(refs, { kind: 'reference', include: 'VisuElems' }, '*'), 'not-found')
        && refused(() => setReferenceVersion('<PlaceholderReference Include="A"><Namespace>A</Namespace></PlaceholderReference>', { kind: 'placeholder', include: 'A' }, '*'), 'bad-reference')
        && refused(() => setReferenceVersion(refs, placeholder, '1.0"><x'), 'bad-argument'),
        'a missing reference, one without a version and an unsafe version are refused');
    // The project's override decides (review findings 2026-12-12).
    const holder = (resolution, override, include = 'A') => `<PlaceholderReference Include="A">\n<DefaultResolution>${resolution}</DefaultResolution>\n</PlaceholderReference>\n`
        + (override === undefined ? '' : `<PlaceholderResolution Include="${include}">\n<Resolution>${override}</Resolution>\n</PlaceholderResolution>\n`);
    const a = { kind: 'placeholder', include: 'A' };
    const overridden = holder('A, * (Co)', 'A, 1.0.0 (Co)', 'a');
    assert(referencedVersion(overridden, a).version === '1.0.0' && setReferenceVersion(overridden, a, '*').text === holder('A, * (Co)', 'A, * (Co)', 'a'),
        'an override is the version in use, in any letter case, and can be unpinned');
    const redirected = holder('A, * (Co)', 'Other, 9.0.0 (Else)');
    assert(referencedVersion(redirected, a).title === 'Other' && setReferenceVersion(redirected, a, '8.0.0').text === holder('A, * (Co)', 'Other, 8.0.0 (Else)'),
        'an override naming another library offers that one\'s versions, and leaves the default alone');
    for (const odd of ['A,9.0.0,Co', 'A, 9.0.0', '']) {
        assert(refused(() => setReferenceVersion(holder('A, * (Co)', odd), a, '2.0.0'), 'bad-reference'), `an override in an unknown form is refused, not bypassed (${JSON.stringify(odd)})`);
    }
    assert(refused(() => referencedVersion(holder('A, 1.0 (Co)') + holder('Z, 7.0 (Co)'), a), 'bad-reference'), 'one name set twice, differently, is refused');
    const entity = referencedVersion(holder('Amp, * (C &amp; D)'), a);
    assert(entity.company === 'C & D' && setReferenceVersion(holder('Amp, * (C &amp; D)'), a, '1.0').text === holder('Amp, 1.0 (C &amp; D)'), 'XML entities are read as text and kept as written');
    const twice = '<LibraryReference Include="A,1.0,Co"><Namespace>N1</Namespace></LibraryReference><LibraryReference Include="A,2.0,Co"><Namespace>N2</Namespace></LibraryReference>';
    assert(refused(() => setReferenceVersion(twice, { kind: 'reference', include: 'A,1.0,Co' }, '2.0'), 'exists'), 'a second identical reference is refused');

    const rows = versionChoices(['1.0.0', '2.0.0'], '1.0.0');
    assert(rows.map((row) => row.version).join() === '*,2.0.0,1.0.0' && /^Current\. /.test(rows[2].description) && !/Current/.test(rows[0].description + rows[1].description),
        'the version list marks the one in use');
}

/** The message after a change offers the definitions update, but never as the highlighted first button. */
async function updateOfferTests() {
    const ask = async (answer, { setting = true, ...options } = {}) => {
        const seen = { buttons: null, kind: '', text: '', ran: [], saved: [] };
        const shown = (kind) => async (text, ...buttons) => { Object.assign(seen, { kind, text, buttons }); return answer; };
        Object.assign(vscodeStub, {
            ConfigurationTarget: { Global: 1 },
            window: { showInformationMessage: shown('info'), showWarningMessage: shown('warning') },
            commands: { executeCommand: async (id) => { seen.ran.push(id); } },
            workspace: { getConfiguration: (section) => ({ get: () => setting, update: async (key, value, target) => { seen.saved.push([section, key, value, target]); } }) }
        });
        await reportReferenceWritten('Added X.', { platform: 'win32', ...options });
        return seen;
    };
    const update = await ask('Update Library Definitions');
    assert(JSON.stringify(update.buttons) === JSON.stringify(['OK', 'Update Library Definitions', 'Don\'t show again']) && update.kind === 'info'
        && update.ran.join() === 'twincat.updateLibraryDefinitions' && update.saved.length === 0, 'the update is offered after a plain OK, and runs when picked');
    const ok = await ask('OK');
    const dismissed = await ask(undefined);
    assert([ok, dismissed].every((seen) => seen.ran.length === 0 && seen.saved.length === 0), 'OK and closing the message do nothing');
    const never = await ask('Don\'t show again');
    assert(never.ran.length === 0 && JSON.stringify(never.saved) === JSON.stringify([['tcToolkit.libraries', 'suggestUpdateDefinitions', false, 1]]), 'Don\'t show again turns the user setting off');
    const off = await ask(undefined, { setting: false });
    const linux = await ask(undefined, { platform: 'linux' });
    assert([off, linux].every((seen) => seen.text === 'Added X.' && seen.buttons.length === 0), 'with the setting off, or not on Windows, the message has no buttons');
    const running = await ask('OK', { xaeRunning: true });
    assert(running.kind === 'warning' && /^Added X\. TwinCAT XAE is running: reload/.test(running.text) && running.buttons.length === 3, 'an open XAE makes it one warning, with the same buttons');
}

/** The command itself, with the picks answered: what reaches the `.plcproj`. */
async function commandTests() {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-librefs-command-'));
    try {
        clearMetadataCache();
        for (const [version, namespace] of [['1.0.0', 'Old_NS'], ['2.0.0', 'New_NS']]) {
            const dir = path.join(temp, 'store', 'Acme', 'Acme Title', version);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'acme.compiled-library-v3'), V3_MAGIC);
            fs.writeFileSync(path.join(dir, 'projectinfo'), makeProjectInfo({ Title: 'Acme Title', Placeholder: 'Acme_Holder', Company: 'Acme', DefaultNamespace: namespace, Version: version }));
        }
        const file = path.join(temp, 'Demo.plcproj');
        const run = async (wantedVersion, node, start = plcproj(''), whilePicking = (value) => value) => {
            let text = start;
            const document = { uri: { fsPath: file }, getText: () => text, lineCount: 1, lineAt: () => ({ range: { end: 0 } }), save: async () => true };
            let rows = null;
            let failure = '';
            Object.assign(vscodeStub, {
                QuickPickItemKind: { Separator: -1 },
                Uri: { file: (fsPath) => ({ fsPath }) },
                Position: class {},
                Range: class {},
                WorkspaceEdit: class { replace(_uri, _range, next) { this.next = next; } },
                window: {
                    showQuickPick: async (items) => {
                        if (node) { rows = items; text = whilePicking(text); return items.find((item) => item.version === wantedVersion); }
                        if (!rows) { rows = items; return items.find((item) => item.label === 'Acme Title'); }
                        return items.find((item) => item.version === wantedVersion);
                    },
                    showInputBox: async (options) => options.value,
                    showWarningMessage: async () => undefined, showInformationMessage: async () => undefined,
                    // Recorded, not thrown: the command does not wait for a notification.
                    showErrorMessage: async (message) => { failure = message; }
                },
                workspace: {
                    getConfiguration: () => ({ get: (key, fallback) => (key === 'managedLibrariesPath' ? path.join(temp, 'store') : fallback) }),
                    openTextDocument: async () => document,
                    applyEdit: async (edit) => { text = edit.next; return true; }
                }
            });
            const deps = { getProjectMap: () => ({ projects: new Map([['k', { name: 'Demo', plcprojPath: file }]]), projectFor: () => null, get: () => null }) };
            await (node ? changeLibraryVersion(deps, node) : addLibraryReference(deps));
            return { text, rows, failure };
        };
        const pinned = await run('1.0.0');
        assert(pinned.rows.length === 2 && pinned.rows[0].kind === -1 && pinned.rows[1].description === '2.0.0, 1.0.0', 'the command shows one row for both versions');
        assert(/<LibraryReference Include="Acme Title,1\.0\.0,Acme">\s*<Namespace>Old_NS</.test(pinned.text), 'pinning the older version writes its own namespace');
        const latest = await run('*');
        assert(/<PlaceholderReference Include="Acme_Holder">\s*<DefaultResolution>Acme Title, \* \(Acme\)<\/DefaultResolution>\s*<Namespace>New_NS</.test(latest.text),
            'an unpinned reference writes the placeholder, the title and the newest version\'s namespace');
        const row = (kind, include, version) => ({ kind: 'library', entry: { kind, include, title: 'Acme Title', company: 'acme', version } });
        const repinned = await run('1.0.0', row('placeholder', 'Acme_Holder', '*'), latest.text);
        assert(repinned.rows.map((item) => item.version).join() === '*,2.0.0,1.0.0' && repinned.text === latest.text.replace('Acme Title, *', 'Acme Title, 1.0.0'),
            'Change Library Version offers every installed version and writes the picked one');
        const unpinned = await run('*', row('reference', 'Acme Title,1.0.0,Acme', '1.0.0'), pinned.text);
        assert(unpinned.text === pinned.text.replace('Acme Title,1.0.0,Acme', 'Acme Title,newest,Acme'), 'and unpins a pinned reference');
        // The row can be out of date, or another project's: the project's own text decides.
        const override = latest.text.replace('</Project>', '<ItemGroup><PlaceholderResolution Include="Acme_Holder"><Resolution>Acme Title, 1.0.0 (Acme)</Resolution></PlaceholderResolution></ItemGroup></Project>');
        const freed = await run('*', row('placeholder', 'Acme_Holder', '*'), override);
        assert(/^Current/.test(freed.rows.find((item) => item.version === '1.0.0').description) && freed.text === override.replace('Acme Title, 1.0.0', 'Acme Title, *'),
            'an overridden library shows the override as current, and picking * really unpins it');
        const swapped = (value) => value.replace('Acme Title, *', 'Other, *');
        const stopped = await run('1.0.0', row('placeholder', 'Acme_Holder', '*'), latest.text, swapped);
        assert(/not changed: the project now uses Other for it/.test(stopped.failure) && stopped.text === swapped(latest.text),
            `a reference that became another library while picking is left alone (${stopped.failure})`);
        assert([pinned, latest, repinned, unpinned, freed].every((result) => result.failure === ''), 'and none of the other runs reported an error');
        assert((await run('nothing', row('placeholder', 'Acme_Holder', '*'), latest.text)).text === latest.text, 'cancelling writes nothing');
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

(async () => {
    metadataTests();
    await archiveTests();
    await projectInfoTests();
    await cacheAndBoundsTests();
    await detectionTests();
    commentTests();
    insertionTests();
    versionChangeTests();
    bomTests();
    await xaeTests();
    uiHelpers();
    await updateOfferTests();
    await commandTests();
    if (errors > 0) {
        console.error(`\n${errors} failure(s)`);
        process.exit(1);
    }
    console.log('\nAll library reference checks passed.');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
