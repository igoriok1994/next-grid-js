import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeGridOptions } from '../src/grid/GridOptionsModel.ts';
import type { GridOptions } from '../src/types.ts';
import { createRemoteRowModel } from '../src/grid/GridRemoteRowModels.ts';
import { isAsyncRowModel } from '../src/model/AsyncRowModel.ts';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';

function container(): HTMLElement {
    class Element {}
    const instance = new Element();
    Object.defineProperty(instance, 'ownerDocument', {
        value: { defaultView: { HTMLElement: Element } },
    });
    return instance as HTMLElement;
}
const base = (): { container: HTMLElement; columnDefs: [] } => ({
    container: container(),
    columnDefs: [],
});
const datasource = { getRows: (): Promise<never> => new Promise(() => {}) };

test('constructor metadata budget is snapshotted and survives late grouping, refresh and mode changes without I/O', () => {
    for (const initiallyActive of [false, true]) {
        let requests = 0;
        let destroys = 0;
        const remoteOptions = { maxHierarchyMetadataEntries: 64 };
        const options = normalizeGridOptions<{ id: string }>({
            ...base(),
            columnDefs: [{ key: 'id' }],
            rowModelType: 'serverSide',
            remoteOptions,
            datasource: {
                getRows: (): Promise<never> => {
                    requests++;
                    return new Promise(() => {});
                },
                destroy: (): void => {
                    destroys++;
                },
            },
        });
        assert.equal(options.rowMode, 'serverSide');
        if (options.rowMode !== 'serverSide') assert.fail('Expected serverSide');
        assert.equal(options.remoteOptions.maxHierarchyMetadataEntries, 64);
        remoteOptions.maxHierarchyMetadataEntries = 1;
        const runtime = normalizeHierarchyOptions(
            { rowGrouping: { columns: ['id'] } },
            new ColumnModel(options.columnDefs),
            'serverSide',
            options.rowIdentity,
        );
        const model = createRemoteRowModel(
            options,
            (): void => {},
            undefined,
            initiallyActive ? runtime : undefined,
        );
        assert.ok(model instanceof ServerSideRowModel);
        if (!initiallyActive)
            model.prepareHierarchyConfiguration({ rowGroupCols: ['id'] })!.commit();
        assert.equal(model.getHierarchyStore()!.getMetadataLimit(), 64);
        model.setHierarchyMetadataLimit(128);
        model.prepareRefresh().commit();
        assert.equal(model.getHierarchyStore()!.getMetadataLimit(), 128);
        model.prepareHierarchyConfiguration(null)!.commit();
        model.prepareHierarchyConfiguration({ rowGroupCols: ['id'] })!.commit();
        assert.equal(model.getHierarchyStore()!.getMetadataLimit(), 128);
        assert.equal(requests, 0);
        model.destroy();
        assert.equal(destroys, 1);
    }
});

test('constructor metadata budget defaults to 10000 and rejects invalid positive safe integers', () => {
    const options = normalizeGridOptions({ ...base(), rowModelType: 'serverSide', datasource });
    if (options.rowMode !== 'serverSide') assert.fail('Expected serverSide');
    assert.equal(options.remoteOptions.maxHierarchyMetadataEntries, 10_000);
    for (const value of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, '64']) {
        assert.throws(
            () =>
                normalizeGridOptions({
                    ...base(),
                    rowModelType: 'serverSide',
                    datasource,
                    remoteOptions: { maxHierarchyMetadataEntries: value },
                } as unknown as GridOptions<object>),
            /Remote.*maxHierarchyMetadataEntries/i,
        );
    }
});

test('async row identity preparation passes through the injected grid callback guard', async () => {
    let guarded = 0;
    const options = normalizeGridOptions<{ id: string }>({
        ...base(),
        rowModelType: 'infinite',
        getRowId: (row): string => row.id,
        remoteOptions: {
            blockSize: 1,
            initialRowCount: { kind: 'known', count: 1 },
            prefetchBlocks: 0,
        },
        datasource: {
            getRows: async (): Promise<{ startRow: number; rows: { id: string }[] }> => ({
                startRow: 0,
                rows: [{ id: 'a' }],
            }),
        },
    });
    const rows = createRemoteRowModel(
        options,
        (): void => {},
        <R>(work: () => R): R => {
            guarded++;
            return work();
        },
    );
    assert.ok(isAsyncRowModel(rows));
    rows.setRange({ first: 0, last: 0 });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(guarded, 1);
    assert.equal(rows.getRow(0)?.id, 'a');
    rows.destroy();
});

test('async models reject local history and fill before acquiring resources', () => {
    for (const capability of [{ history: {} }, { fill: {} }]) {
        assert.throws(
            () =>
                normalizeGridOptions({
                    ...base(),
                    rowModelType: 'infinite',
                    datasource,
                    ...capability,
                }),
            /remote.*history|remote.*fill/i,
        );
    }
});

test('remote options normalize distinct strategies with copied bounded defaults and no I/O', () => {
    for (const rowModelType of ['infinite', 'serverSide'] as const) {
        const result = normalizeGridOptions({ ...base(), rowModelType, datasource });
        assert.equal(result.rowMode, rowModelType);
        if (result.rowMode !== 'infinite' && result.rowMode !== 'serverSide')
            assert.fail('not remote');
        assert.equal(result.datasource, datasource);
        assert.equal(result.remoteOptions.blockSize, 100);
        assert.equal(result.remoteOptions.maxBlocks, 10);
        assert.equal(result.remoteOptions.maxConcurrentRequests, 2);
        assert.deepEqual(result.remoteOptions.initialRowCount, { kind: 'estimated', count: 1000 });
        assert.ok(Object.isFrozen(result.remoteOptions));
    }
});
test('viewport options normalize without acquiring a live subscription', () => {
    let connections = 0;
    const result = normalizeGridOptions({
        ...base(),
        rowModelType: 'viewport',
        viewportDatasource: {
            connect: (): never => {
                connections++;
                throw new Error('not yet');
            },
        },
    });
    assert.equal(result.rowMode, 'viewport');
    assert.equal(connections, 0);
});
test('remote strategies require mutually exclusive compatible data options', () => {
    for (const extra of [
        { rowModelType: 'other', datasource },
        { rowModelType: 'infinite' },
        { rowModelType: 'serverSide', datasource: {} },
        { rowModelType: 'viewport', datasource },
        { rowModelType: 'infinite', datasource, rowData: [] },
        {
            rowModelType: 'infinite',
            datasource,
            rowSource: { getRowCount: (): number => 0, getRow: (): undefined => undefined },
        },
        { datasource },
        { rowModelType: 'infinite', datasource, viewportDatasource: {} },
        {
            rowModelType: 'viewport',
            viewportDatasource: {
                connect: (): never => {
                    throw new Error();
                },
            },
            remoteOptions: {},
        },
    ])
        assert.throws(
            () => normalizeGridOptions({ ...base(), ...extra } as unknown as GridOptions<object>),
            /rowModelType|datasource|data options|remoteOptions/i,
        );
});
test('remote cache/count/group options reject malformed values before requests', () => {
    for (const remoteOptions of [
        null,
        [],
        { blockSize: 0 },
        { maxBlocks: Infinity },
        { maxConcurrentRequests: 33 },
        { prefetchBlocks: -1 },
        { retryCount: 11 },
        { retryDelayMs: NaN },
        { initialRowCount: { kind: 'final', count: -1 } },
        { groupKeys: ['a', 1] },
        { rowGroupCols: ['a', 'a'] },
        { valueCols: [{ colId: 'a', aggFunc: (): number => 0 }] },
        { unknown: true },
    ])
        assert.throws(
            () =>
                normalizeGridOptions({
                    ...base(),
                    rowModelType: 'serverSide',
                    datasource,
                    remoteOptions,
                } as unknown as GridOptions<object>),
            /Remote|remote/i,
        );
});
test('remote identity is required only for selection and UUID generation is rejected', () => {
    assert.throws(
        () =>
            normalizeGridOptions({
                ...base(),
                rowModelType: 'infinite',
                datasource,
                rowSelection: { mode: 'multiple' },
            } as unknown as GridOptions<object>),
        /identity/,
    );
    assert.doesNotThrow(() =>
        normalizeGridOptions({
            ...base(),
            rowModelType: 'infinite',
            datasource,
            rowKey: 'id',
            rowSelection: { mode: 'multiple' },
        }),
    );
    assert.throws(
        () =>
            normalizeGridOptions({
                ...base(),
                rowModelType: 'infinite',
                datasource,
                generateRowId: 'uuid',
            }),
        /UUID/,
    );
});
