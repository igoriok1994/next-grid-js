import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    createClientDataView,
    type ClientDataResult,
} from '../src/data/client/ClientDataPipeline.ts';
import {
    DEFAULT_PAGE_SIZE,
    PAGE_SIZE_OPTIONS,
    createPaginationProjection,
} from '../src/data/client/ClientSidePagination.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { ColumnDef, PaginationState } from '../src/types.ts';

function pagination(
    enabled: boolean,
    page: number,
    pageSize: number,
): Readonly<PaginationState> {
    return { enabled, page, pageSize };
}

describe('client pagination projection', () => {
    test('keeps the complete row range when pagination is disabled', () => {
        const input = pagination(false, 7, 25);
        const projection = createPaginationProjection(53, input);

        assert.deepEqual(projection, {
            pagination: { enabled: false, page: 0, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 0,
            windowLength: 53,
        });
        assert.ok(Object.isFrozen(projection));
        assert.ok(Object.isFrozen(projection.pagination));
        assert.notEqual(projection.pagination, input);
    });

    test('projects exact and partial pages with zero-based indices', () => {
        assert.deepEqual(createPaginationProjection(100, pagination(true, 3, 25)), {
            pagination: { enabled: true, page: 3, pageSize: 25 },
            totalRowCount: 100,
            windowStart: 75,
            windowLength: 25,
        });
        assert.deepEqual(createPaginationProjection(53, pagination(true, 2, 25)), {
            pagination: { enabled: true, page: 2, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 50,
            windowLength: 3,
        });
    });

    test('clamps out-of-range and empty results deterministically', () => {
        assert.deepEqual(createPaginationProjection(53, pagination(true, 99, 25)), {
            pagination: { enabled: true, page: 2, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 50,
            windowLength: 3,
        });
        assert.deepEqual(createPaginationProjection(0, pagination(true, 99, 25)), {
            pagination: { enabled: true, page: 0, pageSize: 25 },
            totalRowCount: 0,
            windowStart: 0,
            windowLength: 0,
        });
    });

    test('supports custom sizes and exports immutable presets', () => {
        assert.equal(DEFAULT_PAGE_SIZE, 100);
        assert.deepEqual(PAGE_SIZE_OPTIONS, [25, 50, 100, 250]);
        assert.ok(Object.isFrozen(PAGE_SIZE_OPTIONS));
        assert.deepEqual(createPaginationProjection(40, pagination(true, 1, 17)), {
            pagination: { enabled: true, page: 1, pageSize: 17 },
            totalRowCount: 40,
            windowStart: 17,
            windowLength: 17,
        });
    });

    test('rejects invalid total row counts', () => {
        for (const rowCount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
            assert.throws(
                () => createPaginationProjection(rowCount, pagination(true, 0, 25)),
                /total row count must be a non-negative safe integer/i,
            );
        }
    });
});

describe('client row-model page windows', () => {
    interface WindowRow {
        id: number;
    }

    const rows: readonly WindowRow[] = Array.from(
        { length: 6 },
        (_, id): WindowRow => ({ id }),
    );

    test('translates page-local display indices through identity and transformed views', () => {
        const model = new ClientSideRowModel(rows, (row) => String(row.id));

        assert.equal(model.commitDisplayView({
            mapping: null,
            totalRowCount: 6,
            windowStart: 2,
            windowLength: 2,
        }, 1), true);
        assert.equal(model.getTotalRowCount(), 6);
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.equal(model.isIdentityMapping(), true);
        assert.equal(model.getSourceIndex(0), 2);
        assert.equal(model.getRow(1), rows[3]);
        assert.deepEqual(model.getRowNode(1), {
            id: '3',
            data: rows[3],
            displayIndex: 1,
            sourceIndex: 3,
        });

        assert.equal(model.commitDisplayView({
            mapping: Uint32Array.of(5, 3, 1),
            totalRowCount: 3,
            windowStart: 1,
            windowLength: 2,
        }, 2), true);
        assert.equal(model.getTotalRowCount(), 3);
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.equal(model.getSourceIndex(0), 3);
        assert.equal(model.getSourceIndex(1), 1);
    });

    test('commits views idempotently and rejects invalid candidates atomically', () => {
        const model = new ClientSideRowModel(rows);
        const view = {
            mapping: Uint32Array.of(5, 3, 1),
            totalRowCount: 3,
            windowStart: 1,
            windowLength: 2,
        };

        assert.equal(model.commitDisplayView(view, 1), true);
        assert.equal(model.commitDisplayView(view, 2), false);
        assert.equal(model.getMappingVersion(), 1);
        assert.equal(model.getAcceptedProcessingVersion(), 2);
        const before = model.getRowNode(0);

        assert.throws(() => model.commitDisplayView({
            ...view,
            totalRowCount: 2,
        }, 3), /total row count 2.*mapping length 3/i);
        assert.throws(() => model.commitDisplayView({
            ...view,
            windowStart: 2,
            windowLength: 2,
        }, 3), /window.*out of range/i);
        assert.deepEqual(model.getRowNode(0), before);
        assert.equal(model.getMappingVersion(), 1);
        assert.equal(model.getAcceptedProcessingVersion(), 2);
    });
    test('commits pagination windows without reading or replacing the accepted mapping', () => {
        const model = new ClientSideRowModel(rows);
        const mapping = Uint32Array.of(5, 3, 1);
        model.commitDisplayView(
            {
                mapping,
                totalRowCount: 3,
                windowStart: 0,
                windowLength: 1,
            },
            1,
            'owned',
        );
        const unreadableMapping = new Proxy(mapping, {
            get(): never {
                throw new Error('Accepted mapping must not be read by pagination commit');
            },
        });
        Reflect.set(model, 'displayMapping', unreadableMapping);

        assert.equal(model.commitPaginationWindow(1, 2, 2), true);
        assert.equal(Reflect.get(model, 'displayMapping'), unreadableMapping);
        assert.equal(model.getDisplayedRowCount(), 2);
        assert.equal(model.getMappingVersion(), 2);
        assert.equal(model.getAcceptedProcessingVersion(), 2);
    });

    test('handles identity and empty windows and rejects invalid changes atomically', () => {
        const identityModel = new ClientSideRowModel(rows);
        assert.equal(identityModel.commitPaginationWindow(2, 2, 1), true);
        assert.equal(identityModel.isIdentityMapping(), true);
        assert.equal(identityModel.getSourceIndex(0), 2);

        const emptyModel = new ClientSideRowModel<WindowRow>([]);
        assert.equal(emptyModel.commitPaginationWindow(0, 0, 1), false);
        assert.equal(emptyModel.getMappingVersion(), 0);
        assert.equal(emptyModel.getAcceptedProcessingVersion(), 1);

        const before = identityModel.getRowNode(0);
        assert.throws(() => identityModel.commitPaginationWindow(5, 2, 2), /window.*out of range/i);
        assert.deepEqual(identityModel.getRowNode(0), before);
        assert.equal(identityModel.getMappingVersion(), 1);
        assert.equal(identityModel.getAcceptedProcessingVersion(), 1);
        assert.throws(
            () => identityModel.commitPaginationWindow(3, 2, 1),
            /already accepted with a different display view/i,
        );
    });
});

describe('client data pagination pipeline', () => {
    interface PipelineRow {
        id: number;
        group: string;
        score: number;
    }

    const rows: readonly PipelineRow[] = [
        { id: 0, group: 'x', score: 2 },
        { id: 1, group: 'x', score: 1 },
        { id: 2, group: 'y', score: 4 },
        { id: 3, group: 'x', score: 3 },
        { id: 4, group: 'x', score: 6 },
        { id: 5, group: 'x', score: 5 },
    ];
    const columns: readonly ColumnDef<PipelineRow>[] = [
        { key: 'group', cellDataType: 'text', isFilterable: true },
        { key: 'score', cellDataType: 'number', isSortable: true },
    ];

    function createView(page: number, enabled = true): Readonly<ClientDataResult> {
        return createClientDataView(
            new ClientSideRowModel(rows),
            new ColumnModel(columns),
            new ValueService<PipelineRow>(),
            {
                filters: {
                    group: { type: 'text', operator: 'equals', value: 'x' },
                },
                quickFilter: '',
                sort: [{ colId: 'score', direction: 'desc' }],
                pagination: { enabled, page, pageSize: 2 },
            },
        );
    }

    test('applies pagination after filtering and sorting without slicing the mapping', () => {
        const result = createView(1);

        assert.deepEqual(Array.from(result.view.mapping ?? []), [4, 5, 3, 0, 1]);
        assert.deepEqual(result.view, {
            mapping: result.view.mapping,
            totalRowCount: 5,
            windowStart: 2,
            windowLength: 2,
        });
        assert.deepEqual(result.pagination, {
            enabled: true,
            page: 1,
            pageSize: 2,
        });
        assert.ok(Object.isFrozen(result));
        assert.ok(Object.isFrozen(result.view));
    });

    test('clamps late pages and preserves allocation-free identity views', () => {
        const clamped = createView(99);
        assert.equal(clamped.pagination.page, 2);
        assert.equal(clamped.view.windowStart, 4);
        assert.equal(clamped.view.windowLength, 1);

        const identityModel = new ClientSideRowModel(rows);
        const enabled = createClientDataView(
            identityModel,
            new ColumnModel(columns),
            new ValueService<PipelineRow>(),
            {
                filters: {},
                quickFilter: '',
                sort: [],
                pagination: { enabled: true, page: 1, pageSize: 2 },
            },
        );
        assert.equal(enabled.view.mapping, null);
        assert.deepEqual(enabled.view, {
            mapping: null,
            totalRowCount: 6,
            windowStart: 2,
            windowLength: 2,
        });
        identityModel.commitDisplayView(enabled.view, 1);
        assert.equal(identityModel.isIdentityMapping(), true);
        assert.deepEqual(
            [identityModel.getSourceIndex(0), identityModel.getSourceIndex(1)],
            [2, 3],
        );

        const disabled = createClientDataView(
            new ClientSideRowModel(rows),
            new ColumnModel(columns),
            new ValueService<PipelineRow>(),
            {
                filters: {},
                quickFilter: '',
                sort: [],
                pagination: { enabled: false, page: 5, pageSize: 2 },
            },
        );
        assert.equal(disabled.view.mapping, null);
        assert.deepEqual(disabled.view, {
            mapping: null,
            totalRowCount: 6,
            windowStart: 0,
            windowLength: 6,
        });
        assert.equal(disabled.pagination.page, 0);
    });
});
