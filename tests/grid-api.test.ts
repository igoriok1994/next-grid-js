import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { GridEventMap, GridStatePatch } from '../src/types.ts';
import { ColumnModel } from '../src/core/ColumnModel.ts';
import { GridEventService } from '../src/core/GridEventService.ts';
import { GridStateModel } from '../src/core/GridStateModel.ts';

interface TestRow extends Record<string, unknown> {
    id: number;
    name: string;
}

function createStateModel(initialState?: Readonly<GridStatePatch>): GridStateModel {
    const columns = new Set(['id', 'displayName']);
    return new GridStateModel(initialState, (colId) => columns.has(colId));
}

function createEventBase(): Omit<GridEventMap['modelUpdated'], 'type' | 'rowCount'> {
    const state = createStateModel().getSnapshot();
    return {
        source: 'api' as const,
        state,
        transactionVersion: 1,
        modelVersion: 1,
    };
}

describe('Column identity', () => {
    test('uses key by default and accepts explicit IDs for duplicate keys', () => {
        const model = new ColumnModel<TestRow>([
            { key: 'name' },
            { key: 'name', colId: 'displayName', name: 'Display name' },
        ]);

        assert.deepEqual(
            model.getColumns().map(({ key, colId }) => ({ key, colId })),
            [
                { key: 'name', colId: 'name' },
                { key: 'name', colId: 'displayName' },
            ],
        );
        assert.equal(model.getColumnById('displayName')?.name, 'Display name');
        assert.equal(model.hasColumn('missing'), false);
    });

    test('rejects empty and duplicate resolved IDs before rendering', () => {
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id', colId: '   ' }]),
            /non-empty string/,
        );
        assert.throws(
            () => new ColumnModel<TestRow>([
                { key: 'id', colId: 42 as unknown as string },
            ]),
            /non-empty string/,
        );
        assert.throws(
            () => new ColumnModel<TestRow>([{ key: 'id' }, { key: 'id' }]),
            /Duplicate column colId "id"/,
        );
    });
});

describe('GridStateModel', () => {
    test('normalizes immutable state and returns detached snapshots', () => {
        const model = createStateModel({
            version: 1,
            sort: [{ colId: 'displayName', direction: 'asc' }],
            filters: {
                id: { type: 'number', operator: 'greaterThan', value: 10 },
            },
            quickFilter: 'active',
            pagination: { enabled: true, page: 2, pageSize: 25 },
        });

        const first = model.getSnapshot();
        const second = model.getSnapshot();
        assert.notEqual(first, second);
        assert.notEqual(first.sort, second.sort);
        assert.ok(Object.isFrozen(first));
        assert.ok(Object.isFrozen(first.sort));
        assert.ok(Object.isFrozen(first.sort[0]));
        assert.ok(Object.isFrozen(first.filters));
        assert.ok(Object.isFrozen(first.filters.id));
        assert.ok(Object.isFrozen(first.pagination));
    });

    test('applies valid patches and reports changed feature groups', () => {
        const model = createStateModel();
        const change = model.applyPatch({
            version: 1,
            sort: [{ colId: 'id', direction: 'desc' }],
            quickFilter: 'needle',
        });

        assert.ok(change);
        assert.equal(change.sortChanged, true);
        assert.equal(change.filterChanged, true);
        assert.equal(change.paginationChanged, false);
        assert.deepEqual(model.getSnapshot().sort, [{ colId: 'id', direction: 'desc' }]);
        assert.equal(model.getSnapshot().quickFilter, 'needle');
        assert.equal(model.applyPatch({ version: 1, quickFilter: 'needle' }), null);
    });

    test('prepares state changes without publishing them before commit', () => {
        const model = createStateModel();
        const before = model.getSnapshot();
        const change = model.preparePatch({
            version: 1,
            sort: [{ colId: 'id', direction: 'asc' }],
        });

        assert.ok(change);
        assert.deepEqual(model.getSnapshot(), before);
        model.commitPrepared(change);
        assert.deepEqual(model.getSnapshot().sort, [{ colId: 'id', direction: 'asc' }]);
    });

    test('rejects invalid patches atomically', () => {
        const model = createStateModel({
            version: 1,
            quickFilter: 'before',
        });
        const before = model.getSnapshot();

        assert.throws(
            () => model.applyPatch({
                version: 1,
                sort: [{ colId: 'missing', direction: 'asc' }],
                quickFilter: 'after',
            }),
            /Unknown sort column/,
        );
        assert.deepEqual(model.getSnapshot(), before);
        assert.throws(
            () => model.applyPatch({
                version: 1,
                pagination: { enabled: true, page: -1, pageSize: 25 },
            }),
            /non-negative integer/,
        );
        assert.deepEqual(model.getSnapshot(), before);
        assert.throws(
            () => model.applyPatch({
                version: 1,
                filters: {
                    id: {
                        type: 'number',
                        operator: 'inRange',
                        value: 1,
                        valueTo: Number.POSITIVE_INFINITY,
                    },
                },
            }),
            /finite number valueTo/,
        );
        assert.deepEqual(model.getSnapshot(), before);
    });
});

describe('GridEventService', () => {
    test('preserves event and listener order and supports removal', () => {
        const service = new GridEventService();
        const calls: string[] = [];
        const second = (): void => {
            calls.push('state:second');
        };
        service.addEventListener('stateChanged', () => calls.push('state:first'));
        service.addEventListener('stateChanged', second);
        service.addEventListener('modelUpdated', () => calls.push('model'));

        const base = createEventBase();
        const stateChanged: GridEventMap['stateChanged'] = {
            ...base,
            type: 'stateChanged',
            previousState: base.state,
        };
        const modelUpdated: GridEventMap['modelUpdated'] = {
            ...base,
            type: 'modelUpdated',
            rowCount: 0,
        };
        service.emitBatch([stateChanged, modelUpdated]);
        service.removeEventListener('stateChanged', second);
        service.emitBatch([stateChanged]);

        assert.deepEqual(calls, ['state:first', 'state:second', 'model', 'state:first']);
    });

    test('collects listener errors without skipping remaining listeners', () => {
        const service = new GridEventService();
        const calls: string[] = [];
        service.addEventListener('modelUpdated', () => {
            calls.push('first');
            throw new Error('first failed');
        });
        service.addEventListener('modelUpdated', () => {
            calls.push('second');
            throw new Error('second failed');
        });

        const event: GridEventMap['modelUpdated'] = {
            ...createEventBase(),
            type: 'modelUpdated',
            rowCount: 0,
        };
        assert.throws(
            () => service.emitBatch([event]),
            (error: unknown) => error instanceof AggregateError && error.errors.length === 2,
        );
        assert.deepEqual(calls, ['first', 'second']);

        service.destroy();
        service.emitBatch([event]);
        assert.deepEqual(calls, ['first', 'second']);
    });
});
