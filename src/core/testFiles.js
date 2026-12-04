/**
 * @file core/testFiles.js
 * @description R18's naming rule and TEST-case scanner: sidecar files are `*.test.st` (never PLC
 * project objects — not in a `.plcproj`, not compiled by XAE and not indexed as loose ST), and the
 * Test Explorer lists the TEST blocks of one file. The scanner decodes the name exactly as the
 * compiler does, so a discovered item's label equals the name in the run report.
 */

'use strict';

const TEST_FILE_NAME = /\.test\.st$/i;

/** `name` or `fsPath` is a sidecar test file. */
function isTestFile(nameOrPath) {
    return TEST_FILE_NAME.test(String(nameOrPath || ''));
}

/** Decode an ST string's `$` escapes (IEC 61131-3: `$$ $' $" $L $N $P $R $T $XX`). */
function decodeStString(body) {
    return body.replace(/\$([0-9A-Fa-f]{4}|[LlNnPpRrTt'"$])/g, (match, escape) => {
        switch (escape.toUpperCase()) {
            case 'L':
            case 'N':
                return '\n';
            case 'P':
                return '\f';
            case 'R':
                return '\r';
            case 'T':
                return '\t';
            case '$':
                return '$';
            case "'":
                return "'";
            case '"':
                return '"';
            default:
                return /^[0-9A-Fa-f]{2,4}$/.test(escape)
                    ? String.fromCharCode(parseInt(escape, 16))
                    : match;
        }
    });
}

/** Remove `(* … *)` comments, keeping every newline so line numbers stay true. */
function stripBlockComments(text) {
    let out = '';
    let at = 0;
    while (at < text.length) {
        if (text.startsWith('(*', at)) {
            const end = text.indexOf('*)', at + 2);
            if (end < 0) break;
            out += text.slice(at, end + 2).replace(/[^\r\n]/g, '');
            at = end + 2;
        } else {
            out += text[at];
            at++;
        }
    }
    return out;
}

/**
 * The TEST cases declared in a test file: `TEST '<name>'` or `TEST "<name>"`, with `$` escapes
 * and doubled quotes decoded as the compiler's lexer does. A name may contain the other quote
 * (`TEST 'it$'s'`); commented-out headers and an unterminated name are ignored.
 * @param {string} text Test file text.
 * @returns {{line: number, name: string}[]} 0-based line of each TEST header.
 */
function testsInSource(text) {
    const tests = [];
    const lines = stripBlockComments(String(text)).split(/\r\n|\r|\n/);
    for (let line = 0; line < lines.length; line++) {
        if (/^\s*\/\//.test(lines[line])) continue;
        const header = /^[ \t]*TEST\b/i.exec(lines[line]);
        if (!header) continue;
        let at = header[0].length;
        while (at < lines[line].length && (lines[line][at] === ' ' || lines[line][at] === '\t')) at++;
        const quote = lines[line][at];
        if (quote !== "'" && quote !== '"') continue;
        let body = '';
        let closed = false;
        for (at++; at < lines[line].length; at++) {
            const ch = lines[line][at];
            if (ch === '$' && at + 1 < lines[line].length) {
                body += ch + lines[line][at + 1];
                at++;
                continue;
            }
            if (ch === quote) {
                if (lines[line][at + 1] === quote) {
                    body += quote;
                    at++;
                    continue;
                }
                closed = true;
                break;
            }
            body += ch;
        }
        if (closed) tests.push({ line, name: decodeStString(body) });
    }
    return tests;
}

module.exports = { isTestFile, TEST_FILE_NAME, decodeStString, testsInSource };
