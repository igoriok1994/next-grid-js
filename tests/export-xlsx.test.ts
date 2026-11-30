import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { crc32, createZip, browserDeflate } from '../src/data/export/Zip.ts';
import {
    XLSX_MAX_CELL_TEXT,
    XLSX_MAX_COLUMNS,
    XlsxWriter,
    columnName,
    xmlText,
} from '../src/data/export/XlsxWriter.ts';
import type { ExportCell } from '../src/data/export/ExportFormats.ts';
import { readZip } from './fixtures/zip-reader.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const cell = (value: unknown, raw: unknown = value): ExportCell => ({ value, raw });

describe('ZIP container', () => {
    test('CRC-32 matches zlib', () => {
        for (const text of ['', 'a', 'The quick brown fox', 'Привет, мир'])
            assert.equal(crc32(encode(text)), nodeCrc32(encode(text)));
    });

    test('stored and deflated entries read back with sizes, CRC and UTF-8 names', async () => {
        const entries = [
            { name: 'a.txt', data: encode('hello') },
            { name: 'dir/данные.xml', data: encode('<x>'.repeat(500)) },
        ];
        const stored = readZip(await createZip(entries, null));
        assert.deepEqual(
            stored.map(({ name, method, text }) => [name, method, text.length]),
            [
                ['a.txt', 0, 5],
                ['dir/данные.xml', 0, 1500],
            ],
        );
        const deflated = readZip(await createZip(entries, browserDeflate));
        // Small entries stay stored when deflate would not make them smaller.
        assert.deepEqual(
            deflated.map(({ method }) => method),
            [0, 8],
        );
        assert.equal(deflated[1].text, '<x>'.repeat(500));
    });

    test('the same input gives the same bytes', async () => {
        const entries = [{ name: 'x', data: encode('same') }];
        assert.deepEqual(await createZip(entries, null), await createZip(entries, null));
    });
});

describe('Excel workbook', () => {
    test('column names and XML text', () => {
        assert.deepEqual([0, 25, 26, 51, 52, 701, 702, XLSX_MAX_COLUMNS - 1].map(columnName), [
            'A',
            'Z',
            'AA',
            'AZ',
            'BA',
            'ZZ',
            'AAA',
            'XFD',
        ]);
        assert.equal(xmlText('a<b>&"c"'), 'a&lt;b&gt;&amp;&quot;c&quot;');
        // Control characters and lone surrogates are not valid XML; tabs and newlines are kept.
        assert.equal(xmlText('x\u0000\u0001y\tz\n\uD800\uFFFF'), 'xy\tz\n');
        assert.equal(xmlText('emoji 😀'), 'emoji 😀');
    });

    test('writes a valid package with a bold frozen header and typed cells', async () => {
        const writer = new XlsxWriter([
            { colId: 'name', name: 'Name & title' },
            { colId: 'amount', name: 'Amount' },
            { colId: 'done', name: 'Done' },
            { colId: 'at', name: 'At' },
        ]);
        writer.row([
            cell(' padded '),
            cell('$1,234.50', 1234.5),
            cell('Yes', true),
            cell('formatted', new Date(Date.UTC(2026, 0, 2, 12))),
        ]);
        writer.row([
            cell('=SUM(A1)'),
            cell('', null),
            cell('no', false),
            cell('old', new Date(Date.UTC(1899, 11, 31))),
        ]);
        const entries = readZip(await writer.finish(browserDeflate));
        assert.deepEqual(entries.map((entry) => entry.name).sort(), [
            '[Content_Types].xml',
            '_rels/.rels',
            'xl/_rels/workbook.xml.rels',
            'xl/styles.xml',
            'xl/workbook.xml',
            'xl/worksheets/sheet1.xml',
        ]);
        const sheet = entries.find((entry) => entry.name === 'xl/worksheets/sheet1.xml')!.text;
        assert.match(sheet, /<dimension ref="A1:D3"\/>/);
        assert.match(
            sheet,
            /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/,
        );
        assert.match(
            sheet,
            /<c r="A1" t="inlineStr" s="2"><is><t>Name &amp; title<\/t><\/is><\/c>/,
        );
        assert.match(
            sheet,
            /<c r="A2" t="inlineStr"><is><t xml:space="preserve"> padded <\/t><\/is><\/c>/,
        );
        // Numbers, booleans and dates are typed from the raw value, not the formatted text.
        assert.match(sheet, /<c r="B2"><v>1234.5<\/v><\/c>/);
        assert.match(sheet, /<c r="C2" t="b"><v>1<\/v><\/c>/);
        assert.match(sheet, /<c r="D2" s="1"><v>46024.5<\/v><\/c>/);
        // A formula-like string stays text, and an empty value writes no cell.
        assert.match(sheet, /<c r="A3" t="inlineStr"><is><t>=SUM\(A1\)<\/t><\/is><\/c>/);
        assert.doesNotMatch(sheet, /r="B3"/);
        assert.match(sheet, /<c r="C3" t="b"><v>0<\/v><\/c>/);
        // Dates before 1900-03-01 fall back to text, because Excel misnumbers them.
        assert.match(sheet, /<c r="D3" t="inlineStr"><is><t>old<\/t><\/is><\/c>/);
        // Widths fit the widest value: "Name & title" (12 + 1 bold), a boolean (7), a date (19).
        assert.match(
            sheet,
            /<cols><col min="1" max="1" width="17" customWidth="1"\/><col min="2" max="2" width="10" customWidth="1"\/><col min="3" max="3" width="10" customWidth="1"\/><col min="4" max="4" width="23" customWidth="1"\/><\/cols>/,
        );
        const styles = entries.find((entry) => entry.name === 'xl/styles.xml')!.text;
        assert.match(styles, /formatCode="yyyy-mm-dd hh:mm:ss"/);
        assert.match(styles, /<cellXfs count="3">/);
    });

    test('rejects text and sheets beyond Excel limits', () => {
        const writer = new XlsxWriter([{ colId: 'a', name: 'A' }]);
        assert.throws(() => writer.row([cell('x'.repeat(XLSX_MAX_CELL_TEXT + 1))]), /A2 exceeds/);
        assert.throws(
            () =>
                new XlsxWriter(
                    Array.from({ length: XLSX_MAX_COLUMNS + 1 }, (_, index) => ({
                        colId: String(index),
                        name: String(index),
                    })),
                ),
            /at most 16384 columns/,
        );
    });
});
