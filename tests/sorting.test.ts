import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import {
    createClientSortMapping,
    getNextSortModelForColumn,
    sortClientMapping,
} from '../src/data/client/ClientSideSort.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { SortModel } from '../src/types.ts';

interface SortRow extends Record<string, unknown> {
    id: string;
    group: string;
    score: number | null;
}

const rows: readonly SortRow[] = [
    { id: 'row-0', group: 'b', score: 2 },
    { id: 'row-1', group: 'a', score: 2 },
    { id: 'row-2', group: 'a', score: 1 },
    { id: 'row-3', group: 'b', score: null },
    { id: 'row-4', group: 'a', score: 2 },
];

function createSortContext(): {
    rowModel: ClientSideRowModel<SortRow>;
    columnModel: ColumnModel<SortRow>;
    valueService: ValueService<SortRow>;
} {
    return {
        rowModel: new ClientSideRowModel(rows),
        columnModel: new ColumnModel<SortRow>([
            { key: 'group', cellDataType: 'text', isSortable: true },
            { key: 'score', cellDataType: 'number', isSortable: true },
        ]),
        valueService: new ValueService<SortRow>(),
    };
}

function mappingFor(sort: SortModel): number[] | null {
    const { rowModel, columnModel, valueService } = createSortContext();
    const mapping = createClientSortMapping(rowModel, columnModel, valueService, sort);
    return mapping ? Array.from(mapping) : null;
}

describe('Client-side sorting', () => {
    test('sorts only the supplied source-index working set in place', () => {
        const { rowModel, columnModel, valueService } = createSortContext();
        const originalRows = [
            rowModel.getSourceRow(0),
            rowModel.getSourceRow(2),
            rowModel.getSourceRow(3),
        ];
        const mapping = Uint32Array.of(3, 0, 2);

        const result = sortClientMapping(
            mapping,
            rowModel,
            columnModel,
            valueService,
            [{ colId: 'score', direction: 'asc' }],
        );

        assert.equal(result, mapping);
        assert.deepEqual(Array.from(mapping), [2, 0, 3]);
        assert.deepEqual(
            [
                rowModel.getSourceRow(0),
                rowModel.getSourceRow(2),
                rowModel.getSourceRow(3),
            ],
            originalRows,
        );
    });

    test('builds stable source-index mappings with nulls last', () => {
        assert.equal(mappingFor([]), null);
        assert.deepEqual(
            mappingFor([{ colId: 'score', direction: 'asc' }]),
            [2, 0, 1, 4, 3],
        );
        assert.deepEqual(
            mappingFor([{ colId: 'score', direction: 'desc' }]),
            [0, 1, 4, 2, 3],
        );
    });

    test('applies multi-sort priority before the source-index tie-breaker', () => {
        assert.deepEqual(
            mappingFor([
                { colId: 'score', direction: 'asc' },
                { colId: 'group', direction: 'asc' },
            ]),
            [2, 1, 4, 0, 3],
        );
    });

    test('cycles normal and additive header sort models deterministically', () => {
        assert.deepEqual(getNextSortModelForColumn([], 'score', false), [
            { colId: 'score', direction: 'asc' },
        ]);
        assert.deepEqual(
            getNextSortModelForColumn(
                [{ colId: 'group', direction: 'asc' }],
                'score',
                false,
            ),
            [{ colId: 'score', direction: 'asc' }],
        );

        const multi: SortModel = [
            { colId: 'score', direction: 'asc' },
            { colId: 'group', direction: 'asc' },
        ];
        assert.deepEqual(getNextSortModelForColumn(multi, 'group', true), [
            { colId: 'score', direction: 'asc' },
            { colId: 'group', direction: 'desc' },
        ]);
        assert.deepEqual(
            getNextSortModelForColumn(
                [
                    { colId: 'score', direction: 'asc' },
                    { colId: 'group', direction: 'desc' },
                ],
                'group',
                true,
            ),
            [{ colId: 'score', direction: 'asc' }],
        );
        assert.deepEqual(
            getNextSortModelForColumn(
                [{ colId: 'score', direction: 'asc' }],
                'group',
                true,
            ),
            [
                { colId: 'score', direction: 'asc' },
                { colId: 'group', direction: 'asc' },
            ],
        );
    });
});
