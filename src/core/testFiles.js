/**
 * @file core/testFiles.js
 * @description R18's naming rule and TEST-case scanner: sidecar files are `*.test.st` (never PLC
 * project objects — not in a `.plcproj`, not compiled by XAE and not indexed as loose ST), and the
 * Test Explorer lists the TEST blocks of one file. The scanner skips comments, pragmas and string
 * bodies and decodes names exactly as the compiler lexer does (2 hex digits in `'…'`, 4 in `"…"`,
 * doubled single quotes, nested `(* … *)`), so a discovered item's label equals the report name.
 *
 * Known limit: a TEST inside a false `{IF …}` conditional block is still listed; condition
 * pragmas are not evaluated here. An omitted item is reported as skipped, except that a file with
 * no active tests at all produces no report, which the run shows as an error.
 */

'use strict';

const TEST_FILE_NAME = /\.test\.st$/i;

/** `name` or `fsPath` is a sidecar test file. */
function isTestFile(nameOrPath) {
    return TEST_FILE_NAME.test(String(nameOrPath || ''));
}

/** A line break: LF, CRLF or a lone CR (the lexer counts all three, CRLF once). */
function atNewline(ch) {
    return ch === '\n' || ch === '\r';
}

/** Advance past one line break at `at`. */
function skipNewline(src, at, line) {
    if (src[at] === '\r' && src[at + 1] === '\n') return { at: at + 2, line: line + 1 };
    return { at: at + 1, line: line + 1 };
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
            return { text: '$' + next, end: at + 2 };
    }
}

/**
 * Read one ST string literal starting at its opening quote.
 * @param {string} text
 * @param {number} at Opening quote index.
 * @param {number} line
 * @returns {{value: string, end: number, line: number}|undefined} undefined when unterminated.
 */
function readString(text, at, line) {
    const quote = text[at];
    let value = '';
    let i = at + 1;
    let currentLine = line;
    while (i < text.length) {
        const ch = text[i];
        if (atNewline(ch)) {
            const next = skipNewline(text, i, currentLine);
            // The lexer keeps the token's raw newline in the name; so do we.
            value += text.slice(i, next.at);
            currentLine = next.line;
            i = next.at;
            continue;
        }
        if (ch === quote) {
            // Only '…' has the doubled-quote escape; the lexer has no "" alternative.
            if (quote === "'" && text[i + 1] === "'") {
                value += "'";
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

/** Skip a nested `(* … *)` comment at `at` (the `(*`). */
function skipBlockComment(src, at, line) {
    let depth = 1;
    let i = at + 2;
    let currentLine = line;
    while (i < src.length && depth > 0) {
        if (src[i] === '(' && src[i + 1] === '*') {
            depth++;
            i += 2;
        } else if (src[i] === '*' && src[i + 1] === ')') {
            depth--;
            i += 2;
        } else if (atNewline(src[i])) {
            const next = skipNewline(src, i, currentLine);
            currentLine = next.line;
            i = next.at;
        } else {
            i++;
        }
    }
    return { at: i, line: currentLine };
}

/** Skip a `{…}` pragma at `at` (the `{`); the lexer ends it at the first `}` and counts its lines. */
function skipPragma(src, at, line) {
    const end = src.indexOf('}', at + 1);
    const stop = end < 0 ? src.length : end + 1;
    let currentLine = line;
    for (let i = at; i < stop; i++) {
        if (src[i] === '\n' || (src[i] === '\r' && src[i + 1] !== '\n')) currentLine++;
    }
    return { at: stop, line: currentLine };
}

/**
 * After `TEST`, the lexer hides whitespace, comments and pragmas; the name may follow any of them.
 * @returns {{at: number, line: number}}
 */
function skipHidden(src, at, line) {
    let i = at;
    let currentLine = line;
    while (i < src.length) {
        if (atNewline(src[i])) {
            const next = skipNewline(src, i, currentLine);
            currentLine = next.line;
            i = next.at;
        } else if (/\s/.test(src[i])) {
            i++;
        } else if (src[i] === '/' && src[i + 1] === '/') {
            while (i < src.length && !atNewline(src[i])) i++;
        } else if (src[i] === '(' && src[i + 1] === '*') {
            const skipped = skipBlockComment(src, i, currentLine);
            i = skipped.at;
            currentLine = skipped.line;
        } else if (src[i] === '{') {
            const skipped = skipPragma(src, i, currentLine);
            i = skipped.at;
            currentLine = skipped.line;
        } else {
            break;
        }
    }
    return { at: i, line: currentLine };
}

/**
 * The TEST cases declared in a test file. Comments, pragmas and string bodies never yield a case;
 * the name may sit after whitespace/comments/pragmas on any following line.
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
        if (atNewline(ch)) {
            const next = skipNewline(src, i, line);
            line = next.line;
            i = next.at;
        } else if (ch === '/' && src[i + 1] === '/') {
            while (i < src.length && !atNewline(src[i])) i++;
        } else if (ch === '(' && src[i + 1] === '*') {
            const skipped = skipBlockComment(src, i, line);
            i = skipped.at;
            line = skipped.line;
        } else if (ch === '{') {
            const skipped = skipPragma(src, i, line);
            i = skipped.at;
            line = skipped.line;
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
                const hidden = skipHidden(src, end, line);
                line = hidden.line;
                if (src[hidden.at] === "'" || src[hidden.at] === '"') {
                    const name = readString(src, hidden.at, line);
                    if (name === undefined) break;
                    tests.push({ line: testLine, name: name.value });
                    line = name.line;
                    i = name.end;
                } else {
                    i = hidden.at;
                }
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
