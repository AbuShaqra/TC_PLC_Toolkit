/**
 * @file _libraryArchive.js
 * @description A tiny ZIP writer for the R25 harnesses: one or more stored (uncompressed) entries, no
 * CRC (the toolkit's reader never checks it). It builds a CODESYS-style library archive with a
 * `__shared_data_storage_string_table__.auxiliary` entry, so the tests never commit a vendor archive.
 */

'use strict';

/**
 * A LEB128 varint, as the shared-data string table uses.
 * @param {number} value
 * @returns {Buffer}
 */
function varint(value) {
    const bytes = [];
    let v = value >>> 0;
    do {
        let byte = v & 0x7f;
        v >>>= 7;
        if (v) byte |= 0x80;
        bytes.push(byte);
    } while (v);
    return Buffer.from(bytes);
}

/**
 * A `__shared_data_storage_string_table__.auxiliary` body: [count][(id)(length)(UTF-8)]*.
 * @param {string[]} strings
 * @returns {Buffer}
 */
function stringTable(strings) {
    const parts = [varint(strings.length)];
    strings.forEach((text, index) => {
        const data = Buffer.from(String(text), 'utf8');
        parts.push(varint(index), varint(data.length), data);
    });
    return Buffer.concat(parts);
}

/**
 * A ZIP archive with stored entries.
 * @param {Array<[string, Buffer]>} entries
 * @returns {Buffer}
 */
function zip(entries) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const [name, data] of entries) {
        const nameData = Buffer.from(name, 'utf8');
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(0, 8); // stored
        local.writeUInt32LE(0, 14); // crc (unchecked)
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameData.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, nameData, data);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4);
        entry.writeUInt16LE(20, 6);
        entry.writeUInt16LE(0, 8);
        entry.writeUInt16LE(0, 10); // stored
        entry.writeUInt32LE(0, 16); // crc
        entry.writeUInt32LE(data.length, 20);
        entry.writeUInt32LE(data.length, 24);
        entry.writeUInt16LE(nameData.length, 28);
        entry.writeUInt16LE(0, 30);
        entry.writeUInt16LE(0, 32);
        entry.writeUInt16LE(0, 34);
        entry.writeUInt16LE(0, 36);
        entry.writeUInt32LE(0, 38);
        entry.writeUInt32LE(offset, 42);
        central.push(entry, nameData);
        offset += 30 + nameData.length + data.length;
    }
    const centralData = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralData.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralData, end]);
}

/**
 * A library archive whose shared-data string table holds `strings`.
 * @param {string[]} strings
 * @param {string} [entryName]
 * @returns {Buffer}
 */
function makeLibraryZip(strings, entryName = '__shared_data_storage_string_table__.auxiliary') {
    return zip([[entryName, stringTable(strings)]]);
}

/**
 * A `projectinfo` file as XAE writes beside an installed library: each text stored once, the properties as a
 * name → value hashtable (so a value equal to an earlier one is only a reference to it).
 * @param {Record<string, string|boolean>} properties `Version` becomes the nested version object XAE writes.
 * @returns {Buffer}
 */
function makeProjectInfo(properties) {
    const ids = new Map([['', 0]]);
    const strings = [];
    const id = (text) => {
        if (!ids.has(text)) {
            ids.set(text, ids.size);
            const data = Buffer.from(text, 'utf16le');
            strings.push(varint(ids.get(text)), varint(data.length), data);
        }
        return varint(ids.get(text));
    };
    const op = (...parts) => Buffer.concat(parts.map((part) => (typeof part === 'number' ? Buffer.from([part]) : part)));
    const text = (value, name = '') => op(0xd0, id(name), id('System.String'), 0x2d, id(value));
    const entries = Object.entries(properties).map(([key, value]) => op(text(key), typeof value === 'boolean'
        ? op(0xd0, id(''), id('bool'), 0xad, value ? 1 : 0)
        : key === 'Version' ? op(0xd0, id(''), id('{version}'), 0x1a, varint(1), text(value, 'Version')) : text(value)));
    // An array and a null too, as the real files carry.
    entries.push(op(text('LibraryCategoryIds'), op(0x45, id(''), id('System.Guid'), varint(1), text('a-guid'))));
    const graph = op(0xd0, id(''), id('{project-information}'), 0x1a, varint(2),
        op(0x9a, id('Properties'), id('System.Collections.Hashtable'), varint(entries.length), ...entries), op(0xda, id('Released')));
    const table = Buffer.concat(strings);
    const header = Buffer.alloc(40);
    Buffer.from('211d30856afc6f07', 'hex').copy(header);
    header.writeUInt32LE(table.length, 8);
    header.writeUInt32LE(graph.length, 20);
    header.writeUInt32LE(1, 32);
    return Buffer.concat([header, table, graph]);
}

module.exports = { varint, stringTable, zip, makeLibraryZip, makeProjectInfo };
