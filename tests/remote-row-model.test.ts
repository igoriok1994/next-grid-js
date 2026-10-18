import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InfiniteRowModel, ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import type { LegacyGridState } from '../src/types.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/data/remote/RemoteTypes.ts';

interface Row {
    id: string;
    value: number;
}
const initial: LegacyGridState = {
    version: 1,
    sort: [],
    filters: {},
    quickFilter: '',
    pagination: { enabled: false, page: 0, pageSize: 10 },
};
for (const [name, Model] of [
    ['infinite', InfiniteRowModel],
    ['serverSide', ServerSideRowModel],
] as const) {
    test(`${name} reads are pure and page-only state reuses cached blocks`, async () => {
        const requests: Readonly<RemoteRowsRequest>[] = [];
        const model = new Model<Row>({
            datasource: {
                getRows: async (request): Promise<RemoteRowsResult<Row>> => {
                    requests.push(request);
                    return {
                        startRow: request.startRow,
                        rows: Array.from(
                            { length: request.endRow - request.startRow },
                            (_, index) => ({ id: String(request.startRow + index), value: index }),
                        ),
                    };
                },
            },
            initialRowCount: { kind: 'known', count: 100 },
            blockSize: 10,
            prefetchBlocks: 0,
            getRowId: (row): string => row.id,
        });
        const prepared = model.prepareState({
            ...initial,
            pagination: { enabled: true, page: 1, pageSize: 10 },
        });
        assert.equal(model.getDisplayedRowCount(), 100);
        assert.equal(prepared.rowCount, 10);
        assert.equal(requests.length, 0);
        prepared.commit();
        assert.equal(model.getDisplayedRowCount(), 10);
        assert.equal(model.getSourceIndex(0), 10);
        assert.equal(model.getRow(0), undefined);
        model.setRange({ first: 0, last: 9 });
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(model.getRow(0)?.id, '10');
        assert.equal(model.getSourceIndexById('10'), 10);
        assert.equal(model.getDisplayIndex(10), 0);
        const generation = model.getRemoteDataState().generation;
        model
            .prepareState({ ...initial, pagination: { enabled: true, page: 0, pageSize: 10 } })
            .commit();
        model.setRange({ first: 0, last: 9 });
        await Promise.resolve();
        await Promise.resolve();
        model
            .prepareState({ ...initial, pagination: { enabled: true, page: 1, pageSize: 10 } })
            .commit();
        model.setRange({ first: 0, last: 9 });
        assert.equal(requests.length, 2);
        assert.equal(model.getRemoteDataState().generation, generation);
        assert.equal(model.getRow(0)?.id, '10');
        model.destroy();
    });
    test(`${name} query preparation is side-effect free and commit changes request generation`, async () => {
        const requests: Readonly<RemoteRowsRequest>[] = [];
        const model = new Model<Row>({
            datasource: {
                getRows: (request): Promise<RemoteRowsResult<Row>> => {
                    requests.push(request);
                    return new Promise(() => {});
                },
            },
            prefetchBlocks: 0,
            initialRowCount: { kind: 'known', count: 100 },
        });
        model.setRange({ first: 0, last: 5 });
        const before = model.getRemoteDataState();
        const candidate = model.prepareState({
            ...initial,
            sort: [{ colId: 'value', direction: 'desc' }],
            quickFilter: 'sensor',
            filters: { value: { type: 'number', operator: 'greaterThan', value: 4 } },
        });
        assert.equal(model.getRemoteDataState().generation, before.generation);
        assert.equal(requests[0].signal.aborted, false);
        candidate.commit();
        assert.equal(requests[0].signal.aborted, true);
        model.setRange({ first: 0, last: 5 });
        assert.equal(requests.length, 2);
        assert.deepEqual(requests[1].sort, [{ colId: 'value', direction: 'desc' }]);
        assert.equal(requests[1].quickFilter, 'sensor');
        assert.deepEqual(requests[1].filters, {
            value: { type: 'number', operator: 'greaterThan', value: 4 },
        });
        assert.ok(requests[1].generation > requests[0].generation);
        model.destroy();
    });
    test(`${name} stale candidates cannot commit over a newer state`, () => {
        const model = new Model<Row>({
            datasource: { getRows: (): Promise<RemoteRowsResult<Row>> => new Promise(() => {}) },
        });
        const stale = model.prepareState({ ...initial, quickFilter: 'old' });
        model.prepareState({ ...initial, quickFilter: 'new' }).commit();
        assert.throws(() => stale.commit(), /stale/i);
        model.destroy();
    });
}
