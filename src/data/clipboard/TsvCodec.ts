/**
 * Bounded TSV codec for clipboard text.
 * Behavior follows the TSV rules of d3-dsv parseRows/formatRow.
 *
 * Decoding rules:
 * - Fields are separated by TAB. Records end at LF, CR or CRLF.
 * - One terminal record separator is ignored: a final LF, then a final CR, are not content.
 * - A field that starts with `"` is quoted. Inside it `""` is a literal quote, and TAB, CR and
 *   LF are content. The closing quote must be followed by TAB, a record separator or the end.
 *   A `"` anywhere else in an unquoted field is literal.
 * - Empty input is one record with one empty field.
 * - Every field counts against `maxCells` before it is read, and all records must have the
 *   width of the first one.
 *
 * Encoding writes CRLF between records and no terminal separator. A field is quoted when it
 * contains `"`, TAB, CR or LF. The empty last field of a multi-record, single-column table is
 * quoted too, so the decoder does not take its separator for the ignored terminal one.
 */

const QUOTE = 34;
const TAB = 9;
const LF = 10;
const CR = 13;
const MAX_CELLS = 10_000;
const MAX_TEXT_LENGTH = 4_194_304;

function checkLimits(maxCells: number, maxTextLength: number): void {
    const valid = (value: number, max: number): boolean =>
        Number.isSafeInteger(value) && value >= 1 && value <= max;
    if (!valid(maxCells, MAX_CELLS) || !valid(maxTextLength, MAX_TEXT_LENGTH))
        throw new RangeError('Invalid TSV limit');
}

/** Index after the content: one final LF, then one final CR, are a terminal separator. */
function contentEnd(text: string): number {
    let end = text.length;
    if (text.charCodeAt(end - 1) === LF) end--;
    if (text.charCodeAt(end - 1) === CR) end--;
    return end;
}

export function decodeTsv(text: string, maxCells = 10_000, maxTextLength = 1_048_576): string[][] {
    checkLimits(maxCells, maxTextLength);
    if (typeof text !== 'string') throw new TypeError('TSV input must be text');
    if (text.length > maxTextLength) throw new RangeError('TSV text limit exceeded');
    const end = contentEnd(text);
    const rows: string[][] = [];
    let record: string[] = [];
    let width: number | undefined;
    let cells = 0;
    let index = 0;
    const closeRecord = (): void => {
        width ??= record.length;
        if (record.length !== width) throw new SyntaxError('TSV rows must be rectangular');
        rows.push(record);
        record = [];
    };
    for (;;) {
        if (++cells > maxCells) throw new RangeError('TSV cell limit exceeded');
        // `after` is the index of the character that ends the field.
        let after: number;
        if (index < end && text.charCodeAt(index) === QUOTE) {
            const parts: string[] = [];
            let from = index + 1;
            let scan = from;
            for (;;) {
                if (scan >= end) throw new SyntaxError('Unterminated TSV quote');
                if (text.charCodeAt(scan) !== QUOTE) {
                    scan++;
                } else if (scan + 1 < end && text.charCodeAt(scan + 1) === QUOTE) {
                    parts.push(text.slice(from, scan + 1));
                    scan += 2;
                    from = scan;
                } else break;
            }
            parts.push(text.slice(from, scan));
            record.push(parts.join(''));
            after = scan + 1;
            const code = text.charCodeAt(after);
            if (after < end && code !== TAB && code !== LF && code !== CR)
                throw new SyntaxError('Invalid text after TSV quote');
        } else {
            after = index;
            while (after < end) {
                const code = text.charCodeAt(after);
                if (code === TAB || code === LF || code === CR) break;
                after++;
            }
            record.push(text.slice(index, after));
        }
        if (after >= end) {
            closeRecord();
            return rows;
        }
        const separator = text.charCodeAt(after);
        index = after + 1;
        if (separator === TAB) continue;
        if (separator === CR && text.charCodeAt(index) === LF) index++;
        closeRecord();
    }
}

function needsQuotes(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
        const code = value.charCodeAt(index);
        if (code === QUOTE || code === TAB || code === LF || code === CR) return true;
    }
    return false;
}

/** Length of `value` once wrapped in quotes with each `"` doubled. */
function quotedLength(value: string): number {
    let length = value.length + 2;
    for (let index = 0; index < value.length; index++)
        if (value.charCodeAt(index) === QUOTE) length++;
    return length;
}

export function encodeTsv(
    rows: readonly (readonly string[])[],
    maxCells = 10_000,
    maxTextLength = 1_048_576,
): string {
    checkLimits(maxCells, maxTextLength);
    if (!Array.isArray(rows)) throw new TypeError('TSV rows must be an array');
    if (rows.length > maxCells) throw new RangeError('TSV cell limit exceeded');
    const width = rows[0]?.length ?? 0;
    if (rows.length && (!width || width > maxCells / rows.length))
        throw new RangeError('TSV cell limit exceeded');
    const lastRow = rows.length - 1;
    const out: string[] = [];
    let length = 0;
    for (let row = 0; row < rows.length; row++) {
        const record = rows[row];
        if (!Array.isArray(record) || record.length !== width)
            throw new SyntaxError('TSV rows must be rectangular');
        for (let column = 0; column < width; column++) {
            const value: unknown = record[column];
            if (typeof value !== 'string') throw new TypeError('TSV fields must be strings');
            const separator = column > 0 ? '\t' : row > 0 ? '\r\n' : '';
            const keepLastRecord = width === 1 && row === lastRow && row > 0 && value === '';
            const quoted = keepLastRecord || needsQuotes(value);
            // Measure before building, so an oversized field is never copied.
            length += separator.length + (quoted ? quotedLength(value) : value.length);
            if (length > maxTextLength) throw new RangeError('TSV text limit exceeded');
            out.push(separator, quoted ? `"${value.split('"').join('""')}"` : value);
        }
    }
    return out.join('');
}
