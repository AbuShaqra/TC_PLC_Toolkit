/**
 * @file core/libraryProjectInfo.js
 * @description Reads the `projectinfo` file XAE keeps beside every installed library
 * (`Managed Libraries/<Company>/<Title>/<Version>/projectinfo`): the library's Project Information with each
 * name linked to its value. It is the reliable source of a library's title, company, version, placeholder,
 * namespace and description, and the only one for an opaque `.compiled-library-v3`.
 *
 * The archive's own string table is NOT a substitute: it stores each distinct text once, so the text after
 * `Company` is the company only when that text did not occur earlier (a library whose author is also its
 * company lists `Company, DefaultNamespace, …`).
 *
 * Layout (decoded from 193 installed libraries, TwinCAT 3.1.4026, 2026-12-12), little-endian:
 *   8 bytes magic; u32 size A, 8 bytes; u32 size B, 8 bytes; 8 bytes; then A bytes of strings
 *   ([id varint][byte length varint][UTF-16LE])* and B bytes holding one node. String id 0 is "no name".
 * A node is an opcode byte followed by:
 *   DA name                        null
 *   9A name type n (key value)*n   a hashtable
 *   45 name type n node*n          an array
 *   D0 name type, then 2D string | AD bool byte | 1A n field*n
 * Anything else makes the whole file unreadable (null), never a partial answer.
 */

'use strict';

const { readVarint } = require('../lsp/libsymbols');

const MAGIC = Buffer.from('211d30856afc6f07', 'hex');
const HEADER_BYTES = 40;
/** A real file is 2 to 40 KB; anything far larger is not one. */
const MAX_PROJECT_INFO_BYTES = 4 * 1024 * 1024;
const MAX_NODES = 200000;
const MAX_DEPTH = 64;

/**
 * @typedef {Object} ProjectInfo
 * @property {string} title
 * @property {string} placeholder The name XAE gives the library's placeholder; '' when it has none.
 * @property {string} company
 * @property {string} version
 * @property {string} namespace
 * @property {string} description
 */

/**
 * Reads a varint inside the buffer's bounds.
 * @param {Buffer} buf
 * @param {{i: number}} cursor
 * @returns {number}
 */
function varint(buf, cursor) {
    const value = readVarint(buf, cursor);
    if (!Number.isSafeInteger(value) || value < 0 || cursor.i > buf.length) throw new Error('bad varint');
    return value;
}

/** @param {Buffer} buf @returns {Map<number, string>} */
function readStrings(buf) {
    const strings = new Map([[0, '']]);
    const cursor = { i: 0 };
    while (cursor.i < buf.length) {
        const id = varint(buf, cursor);
        const length = varint(buf, cursor);
        if (cursor.i + length > buf.length) throw new Error('string overrun');
        if (length % 2 !== 0 || strings.has(id)) throw new Error('bad string');
        strings.set(id, buf.toString('utf16le', cursor.i, cursor.i + length));
        cursor.i += length;
    }
    return strings;
}

/**
 * The single node a graph holds, as plain values (a hashtable is a Map, an object a Map of its fields).
 * @param {Buffer} buf
 * @param {Map<number, string>} strings
 * @returns {any}
 */
function readGraph(buf, strings) {
    const cursor = { i: 0 };
    let budget = MAX_NODES;
    const byte = () => {
        if (cursor.i >= buf.length) throw new Error('graph overrun');
        return buf[cursor.i++];
    };
    const text = () => {
        const value = strings.get(varint(buf, cursor));
        if (value === undefined) throw new Error('unknown string');
        return value;
    };
    /** @param {number} depth @returns {{name: string, value: any}} */
    const node = (depth) => {
        if (--budget < 0 || depth > MAX_DEPTH) throw new Error('graph too large');
        const opcode = byte();
        const name = text();
        if (opcode === 0xda) return { name, value: null };
        text(); // the type name
        if (opcode === 0x9a) {
            const map = new Map();
            for (let left = varint(buf, cursor); left > 0; left--) {
                const key = node(depth + 1).value;
                map.set(key, node(depth + 1).value);
            }
            return { name, value: map };
        }
        if (opcode === 0x45) {
            const list = [];
            for (let left = varint(buf, cursor); left > 0; left--) list.push(node(depth + 1).value);
            return { name, value: list };
        }
        if (opcode !== 0xd0) throw new Error('unknown opcode');
        const kind = byte();
        if (kind === 0x2d) return { name, value: text() };
        if (kind === 0xad) return { name, value: byte() === 1 };
        if (kind !== 0x1a) throw new Error('unknown value kind');
        const fields = new Map();
        for (let left = varint(buf, cursor); left > 0; left--) {
            const field = node(depth + 1);
            fields.set(field.name, field.value);
        }
        return { name, value: fields };
    };
    const root = node(0).value;
    if (cursor.i !== buf.length) throw new Error('trailing bytes');
    return root;
}

/**
 * Decodes a `projectinfo` file.
 * @param {Buffer} buf
 * @returns {ProjectInfo|null} null when the file is not one, or is not fully understood.
 */
function parseProjectInfo(buf) {
    try {
        if (buf.length < HEADER_BYTES || buf.length > MAX_PROJECT_INFO_BYTES || !buf.subarray(0, 8).equals(MAGIC)) return null;
        const stringsEnd = HEADER_BYTES + buf.readUInt32LE(8);
        if (stringsEnd + buf.readUInt32LE(20) !== buf.length) return null;
        const root = readGraph(buf.subarray(stringsEnd), readStrings(buf.subarray(HEADER_BYTES, stringsEnd)));
        const properties = root instanceof Map ? root.get('Properties') : null;
        if (!(properties instanceof Map)) return null;
        const value = (/** @type {string} */ key) => {
            const raw = properties.get(key);
            return typeof raw === 'string' ? raw.trim() : '';
        };
        const version = properties.get('Version');
        const number = version instanceof Map ? version.get('Version') : version;
        const info = {
            title: value('Title'),
            placeholder: value('Placeholder'),
            company: value('Company'),
            version: typeof number === 'string' ? number.trim() : '',
            namespace: value('DefaultNamespace'),
            description: value('Description')
        };
        return info.title ? info : null;
    } catch {
        return null;
    }
}

module.exports = { parseProjectInfo, MAX_PROJECT_INFO_BYTES };
