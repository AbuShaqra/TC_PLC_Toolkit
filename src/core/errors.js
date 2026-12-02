/**
 * @file errors.js
 * @description The error type of the VS Code-free core (src/core/): a stable `code` a caller can
 * branch on (the extension shows a message, a future MCP tool returns it), a user-readable message,
 * and the path it concerns.
 */

'use strict';

class CoreError extends Error {
    /**
     * @param {string} code Stable machine-readable reason (`exists`, `changed-on-disk`, `outside-root`, …).
     * @param {string} message User-readable text.
     * @param {string} [file] The path the error concerns.
     */
    constructor(code, message, file) {
        super(message);
        this.name = 'CoreError';
        this.code = code;
        this.file = file;
    }
}

module.exports = { CoreError };
