import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    CsvWriter,
    DEFAULT_CSV_OPTIONS,
    JsonWriter,
    MarkdownWriter,
    exportText,
    type ExportCell,
} from '../src/data/export/ExportFormats.ts';
import { exportFileName, exportTimestamp } from '../src/modules/export/GridDataExport.ts';
import type { DataExportFileNameContext, DataExportFormat } from '../src/types.ts';

const columns = [
    { colId: 'name', name: 'Name' },
    { colId: 'amount', name: 'Amount' },
];
const cell = (value: unknown, raw: unknown = value): ExportCell => ({ value, raw });

describe('CSV export', () => {
    test('quotes separators, quotes and line breaks and ends records with CRLF', () => {
        const writer = new CsvWriter(columns, { ...DEFAULT_CSV_OPTIONS, bom: false });
        writer.row([cell('a,b'), cell(1)]);
        writer.row([cell('say "hi"'), cell('two\nlines')]);
        writer.row([cell(null), cell(undefined)]);
        assert.equal(
            writer.finish(),
            'Name,Amount\r\n"a,b",1\r\n"say ""hi""","two\nlines"\r\n,\r\n',
        );
    });

    test('starts with a BOM by default and accepts another separator', () => {
        const writer = new CsvWriter(columns, { ...DEFAULT_CSV_OPTIONS, separator: ';' });
        writer.row([cell('a;b'), cell('1,5')]);
        assert.equal(writer.finish(), '\uFEFFName;Amount\r\n"a;b";1,5\r\n');
    });

    test('neutralizes text that starts like a formula, never numbers, and can be turned off', () => {
        const rows: ExportCell[][] = [
            [cell('=SUM(A1)'), cell('-5', -5)],
            [cell('+1'), cell('@cmd')],
            [cell('\tx'), cell('-x', '-x')],
            // A group path is text; a date is not.
            [cell('=a / b', ['=a', 'b']), cell('-1', new Date(0))],
        ];
        const on = new CsvWriter(columns, { ...DEFAULT_CSV_OPTIONS, bom: false });
        for (const row of rows) on.row(row);
        assert.equal(
            on.finish(),
            "Name,Amount\r\n'=SUM(A1),-5\r\n'+1,'@cmd\r\n'\tx,'-x\r\n'=a / b,-1\r\n",
        );
        const off = new CsvWriter(columns, {
            ...DEFAULT_CSV_OPTIONS,
            bom: false,
            neutralizeFormulas: false,
        });
        for (const row of rows) off.row(row);
        assert.equal(
            off.finish(),
            'Name,Amount\r\n=SUM(A1),-5\r\n+1,@cmd\r\n\tx,-x\r\n=a / b,-1\r\n',
        );
    });

    test('rejects separators that would break the format', () => {
        for (const separator of ['', '"', '\n', '\r', ';;'])
            assert.throws(
                () => new CsvWriter(columns, { ...DEFAULT_CSV_OPTIONS, separator }),
                /separator/,
            );
    });
});

describe('JSON export', () => {
    test('writes objects keyed by column id with JSON-safe values', () => {
        const writer = new JsonWriter(columns);
        writer.row([cell('a'), cell(1.5)]);
        writer.row([cell(new Date('2026-01-02T03:04:05Z')), cell(Number.NaN)]);
        writer.row([cell(undefined), cell(10n)]);
        assert.deepEqual(JSON.parse(writer.finish()), [
            { name: 'a', amount: 1.5 },
            { name: '2026-01-02T03:04:05.000Z', amount: null },
            { name: null, amount: '10' },
        ]);
    });

    test('keeps a column whose id is __proto__ as an own field', () => {
        const writer = new JsonWriter([
            { colId: '__proto__', name: 'Proto' },
            { colId: 'name', name: 'Name' },
        ]);
        writer.row([cell('p'), cell('a')]);
        const text = writer.finish();
        assert.match(text, /"__proto__": "p"/);
        assert.deepEqual(Object.keys(JSON.parse(text)[0]), ['__proto__', 'name']);
    });
});

describe('Markdown export', () => {
    test('escapes pipes and backslashes and turns line breaks into <br>', () => {
        const writer = new MarkdownWriter([{ colId: 'a', name: 'A|B' }, columns[1]]);
        writer.row([cell('x|y\\z'), cell('one\r\ntwo')]);
        assert.equal(
            writer.finish(),
            '| A\\|B | Amount |\n| --- | --- |\n| x\\|y\\\\z | one<br>two |\n',
        );
    });
});

describe('Export helpers', () => {
    test('text of dates, null and invalid dates', () => {
        assert.equal(exportText(new Date('2026-01-02T00:00:00Z')), '2026-01-02T00:00:00.000Z');
        assert.equal(exportText(new Date(Number.NaN)), '');
        assert.equal(exportText(null), '');
        assert.equal(exportText(0), '0');
        assert.equal(exportText(['North', 2, null]), 'North / 2 / ');
    });

    test('file names get the extension once and lose directories', () => {
        // Local time, so the expected stamp does not depend on the test machine's time zone.
        const date = new Date(2026, 11, 1, 9, 5);
        const at = (format: DataExportFormat): Readonly<DataExportFileNameContext> => ({
            format,
            rows: 'filtered',
            date,
        });
        assert.equal(exportFileName(undefined, at('csv')), 'export-2026-12-01-0905.csv');
        assert.equal(exportFileName('report', at('markdown')), 'report.md');
        assert.equal(exportFileName('report.JSON', at('json')), 'report.JSON');
        assert.equal(exportFileName('../a/b', at('csv')), '.._a_b.csv');
        assert.equal(exportFileName('  ', at('csv')), 'export-2026-12-01-0905.csv');
    });

    test('a file name function receives the format, rows and start date', () => {
        const date = new Date(2026, 0, 2, 23, 59);
        const seen: unknown[] = [];
        const name = exportFileName(
            (context) => {
                seen.push(context);
                return `people-${context.rows}-${exportTimestamp(context.date)}`;
            },
            { format: 'xlsx', rows: 'selected', date },
        );
        assert.equal(name, 'people-selected-2026-01-02-2359.xlsx');
        assert.deepEqual(seen, [{ format: 'xlsx', rows: 'selected', date }]);
        assert.ok(Object.isFrozen(seen[0]));
        assert.throws(
            () => exportFileName((() => 42) as never, { format: 'csv', rows: 'page', date }),
            /must return a string/,
        );
    });
});
