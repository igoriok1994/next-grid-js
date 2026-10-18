/*! @license ISC
 * Adapted from d3-dsv 3.0.1 parseRows/formatRow:
 * https://github.com/d3/d3-dsv/blob/344677983ac44e7bbf0e2527ad7f0223d66a2f38/src/dsv.js
 * Changes: TypeScript, TSV only, bounded rectangular text rows, strict quoted
 * termination, CRLF output and terminal-empty-record preservation. No object
 * conversion, generated functions or runtime dependency.
 *
 * Copyright 2013-2021 Mike Bostock
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose
 * with or without fee is hereby granted, provided that the above copyright notice
 * and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
 * FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
 * TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
 * THIS SOFTWARE.
 */

const EOL = Symbol('EOL');
const EOF = Symbol('EOF');
const QUOTE = 34;
const TAB = 9;
const LF = 10;
const CR = 13;

function limits(cells: number, text: number): void {
    if (
        !Number.isSafeInteger(cells) ||
        cells < 1 ||
        cells > 10_000 ||
        !Number.isSafeInteger(text) ||
        text < 1 ||
        text > 4_194_304
    )
        throw new RangeError('Invalid TSV limit');
}

export function decodeTsv(text: string, maxCells = 10_000, maxTextLength = 1_048_576): string[][] {
    limits(maxCells, maxTextLength);
    if (typeof text !== 'string') throw new TypeError('TSV input must be text');
    if (text.length > maxTextLength) throw new RangeError('TSV text limit exceeded');
    let end = text.length;
    if (text.charCodeAt(end - 1) === LF) end--;
    if (text.charCodeAt(end - 1) === CR) end--;
    let position = 0;
    let eof = false;
    let eol = false;
    let cells = 0;
    const token = (): string | typeof EOF | typeof EOL => {
        if (eof) return EOF;
        if (eol) {
            eol = false;
            return EOL;
        }
        if (++cells > maxCells) throw new RangeError('TSV cell limit exceeded');
        const start = position;
        if (text.charCodeAt(position) === QUOTE) {
            position++;
            while (position < end) {
                if (text.charCodeAt(position++) !== QUOTE) continue;
                if (text.charCodeAt(position) === QUOTE) {
                    position++;
                    continue;
                }
                const stop = position - 1;
                if (position >= end) eof = true;
                else {
                    const code = text.charCodeAt(position++);
                    if (code === LF) eol = true;
                    else if (code === CR) {
                        eol = true;
                        if (text.charCodeAt(position) === LF) position++;
                    } else if (code !== TAB) throw new SyntaxError('Invalid text after TSV quote');
                }
                return text.slice(start + 1, stop).replace(/""/g, '"');
            }
            throw new SyntaxError('Unterminated TSV quote');
        }
        while (position < end) {
            const stop = position;
            const code = text.charCodeAt(position++);
            if (code === LF) eol = true;
            else if (code === CR) {
                eol = true;
                if (text.charCodeAt(position) === LF) position++;
            } else if (code !== TAB) continue;
            return text.slice(start, stop);
        }
        eof = true;
        return text.slice(start, end);
    };
    const rows: string[][] = [];
    let current = token();
    let width: number | undefined;
    while (current !== EOF) {
        const row: string[] = [];
        while (current !== EOL && current !== EOF) {
            row.push(current);
            current = token();
        }
        width ??= row.length;
        if (row.length !== width) throw new SyntaxError('TSV rows must be rectangular');
        rows.push(row);
        current = token();
    }
    return rows;
}

export function encodeTsv(
    rows: readonly (readonly string[])[],
    maxCells = 10_000,
    maxTextLength = 1_048_576,
): string {
    limits(maxCells, maxTextLength);
    if (!Array.isArray(rows)) throw new TypeError('TSV rows must be an array');
    if (rows.length > maxCells) throw new RangeError('TSV cell limit exceeded');
    const width = rows[0]?.length ?? 0;
    if (rows.length && (!width || width > maxCells / rows.length))
        throw new RangeError('TSV cell limit exceeded');
    const chunks: string[] = [];
    let length = 0;
    for (let row = 0; row < rows.length; row++) {
        if (!Array.isArray(rows[row]) || rows[row].length !== width)
            throw new SyntaxError('TSV rows must be rectangular');
        for (let column = 0; column < width; column++) {
            const value: unknown = rows[row][column];
            if (typeof value !== 'string') throw new TypeError('TSV fields must be strings');
            const separator = column ? '\t' : row ? '\r\n' : '';
            const quoted =
                /["\t\r\n]/.test(value) ||
                (rows.length > 1 && width === 1 && row === rows.length - 1 && value === '');
            let size = value.length + (quoted ? 2 : 0);
            if (quoted)
                for (let index = 0; index < value.length; index++)
                    if (value.charCodeAt(index) === QUOTE) size++;
            length += separator.length + size;
            if (length > maxTextLength) throw new RangeError('TSV text limit exceeded');
            chunks.push(separator, quoted ? `"${value.replace(/"/g, '""')}"` : value);
        }
    }
    return chunks.join('');
}
