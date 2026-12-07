/**
 * @file git/stVirtualDocs.js
 * @description The location token carried by an R19 virtual-document URI. vscode-uri already
 * percent-decodes the query, so the token is one JSON string, encoded once and parsed once; a path
 * or revision containing `+ & = %` can never be mangled by a second form-decode.
 */

'use strict';

/**
 * Encode the file, revision and nonce as one query value.
 * @param {string} file Absolute file path.
 * @param {string} ref Revision, or the working-side sentinel.
 * @param {number} nonce Unique per open.
 * @returns {string}
 */
function encodeLocation(file, ref, nonce) {
    return encodeURIComponent(JSON.stringify({ file, ref, n: nonce }));
}

/**
 * Parse the query of a virtual-document URI.
 * @param {string} query `uri.query` as vscode-uri returns it (already percent-decoded).
 * @returns {{file: string, ref: string, nonce: number}|undefined}
 */
function decodeLocation(query) {
    try {
        const value = JSON.parse(query);
        if (value && typeof value.file === 'string' && typeof value.ref === 'string') {
            return { file: value.file, ref: value.ref, nonce: Number(value.n) || 0 };
        }
    } catch {
        // Not one of our documents.
    }
    return undefined;
}

module.exports = { encodeLocation, decodeLocation };
