/**
 * @file core/testFiles.js
 * @description R18's naming rule and TEST-case scanner: sidecar files are `*.test.st` (never PLC
 * project objects — not in a `.plcproj`, not compiled by XAE and not indexed as loose ST), and the
 * Test Explorer lists the TEST blocks of one file. The scanner skips comments and strings and
 * decodes names exactly as the compiler lexer does (2 hex digits in `'…'`, 4 in `"…"`, doubled
 * quotes, nested `(* … *)`), so a discovered item's label equals the name in the run report.
 */

'use strict';

const TEST_FILE_NAME = /\.test\.st$/i;

/** `name` or `fsPath` is a sidecar test file. */
function isTestFile(nameOrPath) {
    return TEST_FILE_NAME.test(String(nameOrPath || ''));
}

/** Decode one `$` escape at `at` (the `$`); returns the text and the index after it. */
function decodeEscape(text, at, quote) {
    const next = text[at + 1];
    if (next === undefined) return { text: '$', end: at + 1 };
    const hex = quote === '"' ? /^[0-9A-Fa-f]{4}/ : /^[0-9A-Fa-f]{2}/;
    const match = hex.exec(text.slice(at + 1, at + 5));
    if (match) {
        return { text: String.fromCharCode(parseInt(match[0], 16)), end: at + 1 + match[0].length };
    }
    switch (next.toUpperCase()) {
        case 'L':
        case 'N':
            return { text: '\n', end: at + 2 };
        case 'P':
            return { text: '\f', end: at + 2 };
        case 'R':
            return { text: '\r', end: at + 2 };
        case 'T':
            return { text: '\t', end: at + 2 };
        case '$':
            return { text: '$', end: at + 2 };
        case "'":
            return { text: "'", end: at + 2 };
        case '"':
            return { text: '"', end: at + 2 };
        default:
            // Unknown escape: the lexer does not read it as a unit.
            return { text: '$' + next, end: at + 2 };
    }
}

/**
 * Read one ST string literal starting at its opening quote.
 * @param {string} text
 * @param {number} at Opening quote index.
 * @param {number} line Line at the opening quote (1-based for the caller's counting).
 * @returns {{value: string, end: number, line: number}|undefined} undefined when unterminated.
 */
function readString(text, at, line) {
    const quote = text[at];
    let value = '';
    let i = at + 1;
    let currentLine = line;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '\n') {
            currentLine++;
            value += ch;
            i++;
            continue;
        }
        if (ch === quote) {
            if (text[i + 1] === quote) {
                value += quote;
                i += 2;
                continue;
            }
            return { value, end: i + 1, line: currentLine };
        }
        if (ch === '$') {
            const decoded = decodeEscape(text, i, quote);
            value += decoded.text;
            i = decoded.end;
            continue;
        }
        value += ch;
        i++;
    }
    return undefined;
}

/** True at an identifier start (ST letters and underscore). */
function isIdentifierStart(ch) {
    return /[A-Za-z_]/.test(ch);
}

/** True inside an identifier. */
function isIdentifierPart(ch) {
    return /[A-Za-z0-9_]/.test(ch);
}

/**
 * The TEST cases declared in a test file. Comments (`(* … *)` nested, `// …`) and string bodies
 * never yield a case; the name may sit on the line after `TEST`; both quote styles and their
 * escapes are decoded as the compiler does.
 * @param {string} text Test file text.
 * @returns {{line: number, name: string}[]} 0-based line of each TEST keyword.
 */
function testsInSource(text) {
    const src = String(text);
    const tests = [];
    let line = 0;
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (ch === '\n') {
            line++;
            i++;
        } else if (ch === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n') i++;
        } else if (ch === '(' && src[i + 1] === '*') {
            let depth = 1;
            i += 2;
            while (i < src.length && depth > 0) {
                if (src[i] === '(' && src[i + 1] === '*') {
                    depth++;
                    i += 2;
                } else if (src[i] === '*' && src[i + 1] === ')') {
                    depth--;
                    i += 2;
                } else {
                    if (src[i] === '\n') line++;
                    i++;
                }
            }
        } else if (ch === "'" || ch === '"') {
            const string = readString(src, i, line);
            if (string === undefined) break;
            line = string.line;
            i = string.end;
        } else if (isIdentifierStart(ch)) {
            let end = i + 1;
            while (end < src.length && isIdentifierPart(src[end])) end++;
            if (src.slice(i, end).toUpperCase() === 'TEST') {
                const testLine = line;
                let at = end;
                while (at < src.length) {
                    if (src[at] === '\n') {
                        line++;
                        at++;
                    } else if (/\s/.test(src[at])) {
                        at++;
                    } else {
                        break;
                    }
                }
                if (src[at] === "'" || src[at] === '"') {
                    const name = readString(src, at, line);
                    if (name === undefined) break;
                    tests.push({ line: testLine, name: name.value });
                    line = name.line;
                    at = name.end;
                }
                i = at;
            } else {
                i = end;
            }
        } else {
            i++;
        }
    }
    return tests;
}

module.exports = { isTestFile, TEST_FILE_NAME, testsInSource };
