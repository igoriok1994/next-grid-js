import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decodeTsv, encodeTsv } from '../src/data/clipboard/TsvCodec.ts';
import {
    prepareClipboardTargets,
    preparePasteChanges,
    type ClipboardTargetContext,
} from '../src/data/clipboard/ClipboardTargets.ts';
import type { CellKey, CellRangeState, HierarchyNodeKey } from '../src/types.ts';

function context(): ClipboardTargetContext {
    return {
        columns: ['a', 'b', 'c'],
        rowCount: 10,
        dataEpoch: 'epoch',
        focus: { kind: 'cell', rowId: 'r1', displayIndex: 1, colId: 'b' },
        ranges: [],
        getSourceIndex: (index): number => index,
        getDisplayIndexById: (id): number | undefined =>
            new Map([
                ['r0', 0],
                ['r2', 2],
            ]).get(id),
    };
}
function range(
    rangeId: string,
    ids: readonly string[],
    colIds: readonly string[],
): Readonly<CellRangeState> {
    return {
        rangeId,
        colIds,
        rows: { kind: 'ids', rowIds: ids },
        anchor: { kind: 'id', rowId: ids[0], colId: colIds[0] },
        focus: { kind: 'id', rowId: ids.at(-1)!, colId: colIds.at(-1)! },
    };
}

describe('Bounded logical clipboard targets', () => {
    test('full-width rows reject copy and expanded paste rectangles before source reads', () => {
        let reads = 0;
        const c = {
            ...context(),
            assertCellRows: (first: number, last: number): void => {
                if (first <= 1 && last >= 1) throw new Error('Full-width row has no cells');
            },
            getSourceIndex: (index: number): number => {
                reads++;
                return index;
            },
        };
        assert.throws(() => prepareClipboardTargets(c, 100), /Full-width/);
        assert.equal(reads, 0);
        const targets = prepareClipboardTargets(
            { ...c, focus: { kind: 'cell', rowId: 'r0', displayIndex: 0, colId: 'b' } },
            100,
        )!;
        assert.throws(() => preparePasteChanges(targets, [['A'], ['B']], c, 100), /Full-width/);
    });

    test('structural rectangles remain bounded before source reads and distinguish synthetic from unavailable rows', () => {
        const key = (segment: string): Readonly<Extract<HierarchyNodeKey, { mode: 'tree' }>> => ({
            mode: 'tree' as const,
            columns: [] as readonly [],
            path: [segment],
            kind: 'branch' as const,
        });
        const endpoint = (segment: string): Readonly<Extract<CellKey, { kind: 'node' }>> => ({
            kind: 'node' as const,
            node: { kind: 'node' as const, key: key(segment) },
            colId: 'a',
        });
        const range: CellRangeState = {
            rangeId: 'tree',
            rows: { kind: 'hierarchy', schemaKey: 'tree' },
            colIds: ['a'],
            anchor: endpoint('s:first'),
            focus: endpoint('s:last'),
        };
        let reads = 0;
        const c: ClipboardTargetContext = {
            ...context(),
            rowCount: 1_000_000,
            ranges: [range],
            getSourceIndex: (index) => {
                reads++;
                return index === 0 ? undefined : index;
            },
            hierarchy: {
                schemaKey: 'tree',
                getDisplayIndex: (node) => (node.path[0] === 's:first' ? 0 : 999_999),
                isSynthetic: (index) => index === 0,
            },
        };
        assert.throws(() => prepareClipboardTargets(c, 100), /limit/);
        assert.equal(reads, 0);
        const small = {
            ...c,
            hierarchy: {
                ...c.hierarchy!,
                getDisplayIndex: (node: Readonly<HierarchyNodeKey>): number =>
                    node.path[0] === 's:first' ? 0 : 1,
            },
        };
        const targets = prepareClipboardTargets(small, 100)!;
        assert.deepEqual(
            targets.cells.map((cell) => cell.sourceIndex),
            [undefined, 1],
        );
        assert.throws(
            () =>
                prepareClipboardTargets(
                    { ...small, hierarchy: { ...small.hierarchy, isSynthetic: () => false } },
                    100,
                ),
            /unavailable/,
        );
        assert.equal(
            prepareClipboardTargets(
                { ...small, hierarchy: { ...small.hierarchy, getDisplayIndex: () => undefined } },
                100,
            ),
            null,
        );
    });

    test('focus fallback and multiple range unions use visual axes, skip hidden members and deduplicate overlaps', () => {
        const c = context();
        const single = prepareClipboardTargets(c, 10)!;
        assert.deepEqual(single.rows, [1]);
        assert.deepEqual(single.columns, ['b']);
        assert.equal(single.cells.length, 1);
        const targets = prepareClipboardTargets(
            {
                ...c,
                ranges: [
                    range('one', ['r0', 'hidden'], ['b', 'a', 'hidden']),
                    range('two', ['r2'], ['b', 'c']),
                    range('overlap', ['r0'], ['b']),
                ],
            },
            10,
        )!;
        assert.deepEqual(targets.rows, [0, 2]);
        assert.deepEqual(targets.columns, ['a', 'b', 'c']);
        assert.deepEqual(
            targets.cells.map((cell) => [cell.row, cell.column]),
            [
                [0, 0],
                [0, 1],
                [1, 1],
                [1, 2],
            ],
        );
        assert.ok(Object.isFrozen(targets.cells));
    });

    test('a million-row direct interval rejects before source lookup and sparse matrix area remains bounded', () => {
        let reads = 0;
        const c = context();
        const direct: CellRangeState = {
            rangeId: 'all',
            colIds: ['a'],
            rows: {
                kind: 'sourceIntervals',
                dataEpoch: 'epoch',
                intervals: [{ first: 0, last: 999_999 }],
            },
            anchor: { kind: 'sourceIndex', sourceIndex: 0, dataEpoch: 'epoch', colId: 'a' },
            focus: { kind: 'sourceIndex', sourceIndex: 999_999, dataEpoch: 'epoch', colId: 'a' },
        };
        assert.throws(
            () =>
                prepareClipboardTargets(
                    {
                        ...c,
                        rowCount: 1_000_000,
                        ranges: [direct],
                        getSourceIndex: (): never => {
                            reads++;
                            throw new Error('must not read');
                        },
                    },
                    10,
                ),
            /limit/,
        );
        assert.equal(reads, 0);
        assert.throws(
            () =>
                prepareClipboardTargets(
                    { ...c, ranges: [range('a', ['r0'], ['a']), range('b', ['r2'], ['c'])] },
                    3,
                ),
            /limit/,
        );
    });

    test('paste expands from one cell, broadcasts scalars and never writes sparse holes', () => {
        const c = context();
        const single = prepareClipboardTargets(c, 10)!;
        const expanded = preparePasteChanges(
            single,
            [
                ['1', '2'],
                ['3', '4'],
            ],
            c,
            10,
        );
        assert.deepEqual(
            expanded.map((change) => [
                change.cell.row.displayIndex,
                change.cell.colId,
                change.newValue,
            ]),
            [
                [1, 'b', '1'],
                [1, 'c', '2'],
                [2, 'b', '3'],
                [2, 'c', '4'],
            ],
        );
        const targets = prepareClipboardTargets(
            { ...c, ranges: [range('a', ['r0'], ['a']), range('b', ['r2'], ['c'])] },
            10,
        )!;
        assert.equal(preparePasteChanges(targets, [['x']], c, 10).length, 2);
        assert.deepEqual(
            preparePasteChanges(
                targets,
                [
                    ['a', 'hole'],
                    ['hole', 'b'],
                ],
                c,
                10,
            ).map((change) => change.newValue),
            ['a', 'b'],
        );
        assert.throws(() => preparePasteChanges(targets, [['1', '2', '3']], c, 10), /shape/);
        assert.throws(() => preparePasteChanges(single, [['1', '2', '3']], c, 10), /bounds/);
    });

    test('no data focus, hidden-only ranges and stale intervals have no clipboard target', () => {
        const c = context();
        assert.equal(
            prepareClipboardTargets({ ...c, focus: { kind: 'header', colId: 'a' } }, 10),
            null,
        );
        assert.equal(
            prepareClipboardTargets({ ...c, ranges: [range('h', ['hidden'], ['a'])] }, 10),
            null,
        );
        assert.equal(prepareClipboardTargets({ ...c, columns: [] }, 10), null);
    });
});

describe('Explicit clipboard rows', () => {
    test('whole rows replace the focus and ranges and keep display order', () => {
        const c = { ...context(), ranges: [range('r', ['r0'], ['a'])] };
        const targets = prepareClipboardTargets({ ...c, rows: [4, 2, 99] }, 100)!;
        assert.deepEqual(targets.rows, [2, 4]);
        assert.deepEqual(targets.columns, ['a', 'b', 'c']);
        assert.equal(targets.cells.length, 6);
    });

    test('whole rows stay within the cell limit and reject unavailable rows', () => {
        assert.throws(() => prepareClipboardTargets({ ...context(), rows: [0, 1] }, 5), /limit/);
        assert.throws(
            () =>
                prepareClipboardTargets(
                    { ...context(), rows: [1], getSourceIndex: (): undefined => undefined },
                    10,
                ),
            /unavailable/,
        );
        assert.equal(prepareClipboardTargets({ ...context(), rows: [] }, 10), null);
    });
});

describe('Bounded TSV codec', () => {
    test('round trips bounded combinations of quoting cases', () => {
        const fields = ['', 'plain', 'a\tb', 'a"b', '"', '\n', '\r', '\r\n', '\u03a9'];
        for (const first of fields)
            for (const second of fields) {
                const rows = [
                    [first, second],
                    [second, first],
                ];
                assert.deepEqual(decodeTsv(encodeTsv(rows)), rows);
                assert.deepEqual(decodeTsv(encodeTsv([[first], [second]])), [[first], [second]]);
            }
    });

    test('quotes tabs, quotes and embedded line breaks without flattening data', () => {
        const rows = [
            ['plain', 'a\tb', 'a"b'],
            ['x\ny', 'x\r\ny', '<img src=x>'],
        ];
        const encoded = encodeTsv(rows);
        assert.equal(encoded, 'plain\t"a\tb"\t"a""b"\r\n"x\ny"\t"x\r\ny"\t<img src=x>');
        assert.deepEqual(decodeTsv(encoded), rows);
    });

    test('preserves blanks, trailing fields, unicode and one optional terminal record separator', () => {
        for (const end of ['\n', '\r', '\r\n']) {
            assert.deepEqual(decodeTsv(`a\tb${end}c\t${end}`), [
                ['a', 'b'],
                ['c', ''],
            ]);
        }
        assert.deepEqual(decodeTsv(''), [['']]);
        assert.deepEqual(decodeTsv('\t'), [['', '']]);
        assert.deepEqual(decodeTsv('""\t""'), [['', '']]);
        assert.deepEqual(decodeTsv('=SUM(A1)\t\u03a9\ud83d\ude00'), [
            ['=SUM(A1)', '\u03a9\ud83d\ude00'],
        ]);
        assert.equal(encodeTsv([['', '']]), '\t');
        assert.deepEqual(decodeTsv(encodeTsv([['a'], ['']])), [['a'], ['']]);
        assert.deepEqual(decodeTsv(encodeTsv([[''], ['']])), [[''], ['']]);
    });

    test('rejects malformed quotes and ragged input rather than truncating it', () => {
        for (const text of ['"unclosed', '"a"tail', '"a" \tb', 'a\tb\nc', 'a\nb\tc'])
            assert.throws(() => decodeTsv(text), /quote|rectangular/);
        assert.throws(() => encodeTsv([['a'], ['b', 'c']]), /rectangular/);
    });

    test('enforces cell and text limits before publishing rows or expanding a wide record', () => {
        assert.throws(() => decodeTsv('a\tb\tc', 2), /limit/);
        assert.throws(() => decodeTsv('abc', 2, 2), /limit/);
        assert.throws(() => encodeTsv([['a', 'b']], 1), /limit/);
        assert.throws(() => encodeTsv([['a\tb']], 2, 4), /limit/);
        assert.deepEqual(decodeTsv('"a\tb"', 1, 6), [['a\tb']]);
        assert.throws(() => decodeTsv('x', 0), /limit/);
    });

    test('pins record separators, literal quotes and the stripped terminal separator', () => {
        assert.deepEqual(decodeTsv('a\nb\rc\r\nd'), [['a'], ['b'], ['c'], ['d']]);
        assert.deepEqual(decodeTsv('a\n\n'), [['a'], ['']]);
        assert.deepEqual(decodeTsv('a\r\n\r\n'), [['a'], ['']]);
        assert.deepEqual(decodeTsv('\n'), [['']]);
        assert.deepEqual(decodeTsv('a"b\t"c""d"\r\n"e\tf"\tg'), [
            ['a"b', 'c"d'],
            ['e\tf', 'g'],
        ]);
        assert.deepEqual(decodeTsv('""""\t"\r\n"'), [['"', '\r\n']]);
        assert.deepEqual(decodeTsv('"a"\n'), [['a']]);
        assert.throws(() => decodeTsv('"a\n'), /Unterminated TSV quote/);
        assert.throws(() => decodeTsv('"a"b'), /Invalid text after TSV quote/);
    });

    test('counts every field against the cell limit before reading it', () => {
        assert.deepEqual(decodeTsv('\t\n\t', 4), [
            ['', ''],
            ['', ''],
        ]);
        assert.throws(() => decodeTsv('\t\n\t', 3), /TSV cell limit exceeded/);
        assert.throws(() => decodeTsv('a\t"open', 1), /TSV cell limit exceeded/);
        assert.throws(() => decodeTsv('a\tb\nc\td\te', 10), /rectangular/);
        assert.throws(() => decodeTsv(1 as unknown as string), /TSV input must be text/);
        assert.throws(() => encodeTsv([[1 as unknown as string]]), /TSV fields must be strings/);
        assert.equal(encodeTsv([]), '');
        assert.equal(encodeTsv([['a'], ['']]), 'a\r\n""');
        assert.equal(encodeTsv([['', 'x']]), '\tx');
    });
});
