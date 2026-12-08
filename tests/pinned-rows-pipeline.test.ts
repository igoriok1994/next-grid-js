import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';

interface Row {
    amount: number;
}

test('WP5 supplied commands publish once and late presentation failure preserves accepted pins and versions', () => {
    const columns = new ColumnModel<Row>([{ key: 'amount' }]);
    const events = new GridEventService();
    const trace: string[] = [];
    for (const type of ['pinnedRowsChanged', 'stateChanged', 'modelUpdated'] as const)
        events.addEventListener(type, (event): void => {
            trace.push(event.type);
        });
    let fail = false;
    const pipeline = new GridCommandPipeline<Row>({
        grouping: GROUPING_FEATURE,
        columnModel: columns,
        pinnedRows: { bottom: [{ id: 'initial', data: { amount: 5 } }] },
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        eventService: events,
        valueService: new ValueService<Row>(),
        rowModel: new ClientSideRowModel([{ amount: 1 }]),
        hooks: {
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            preparePresentation: () => {
                if (fail) throw new Error('Future pin geometry rejected');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    assert.equal(pipeline.getPinnedRows('bottom')[0]?.data.amount, 5);
    trace.splice(0);
    pipeline.setPinnedRows('top', [{ id: 'same', data: { amount: 2 } }]);
    assert.deepEqual(trace, ['pinnedRowsChanged']);
    assert.equal(pipeline.getPinnedRows('top')[0].data.amount, 2);
    const snapshot = pipeline.getPinnedRowsSnapshot();
    const versions = pipeline.getVersions();
    fail = true;
    assert.throws(
        () => pipeline.setPinnedRows('bottom', [{ id: 'same', data: { amount: 3 } }]),
        /Future pin geometry/,
    );
    assert.equal(pipeline.getPinnedRowsSnapshot(), snapshot);
    assert.deepEqual(pipeline.getVersions(), versions);
    assert.deepEqual(trace, ['pinnedRowsChanged']);
    fail = false;
    pipeline.clearPinnedRows();
    assert.deepEqual(trace, ['pinnedRowsChanged', 'pinnedRowsChanged']);
    assert.deepEqual(pipeline.getPinnedRows('top'), []);
    pipeline.destroy();
});

test('WP5 clear restores moved totals before pagination and does not reactivate on refresh', () => {
    interface GroupRow {
        id: string;
        region: string;
        amount: number;
    }
    const data = [
        { id: 'a', region: 'North', amount: 10 },
        { id: 'b', region: 'South', amount: 20 },
    ];
    const columns = new ColumnModel<GroupRow>([
        { key: 'id' },
        { key: 'region' },
        { key: 'amount' },
    ]);
    const runtime = normalizeHierarchyOptions(
        {
            rowGrouping: { columns: ['region'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            groupTotals: true,
            grandTotal: true,
            defaultExpandedDepth: 'all',
        },
        columns,
        'client',
        null,
    );
    if (runtime.mode === 'flat') throw new Error('Expected grouping');
    const trace: string[] = [];
    let rejectPresentation = false;
    const events = new GridEventService();
    for (const type of ['pinnedRowsChanged', 'stateChanged', 'modelUpdated'] as const)
        events.addEventListener(type, (event): void => {
            trace.push(event.type);
        });
    const pipeline = new GridCommandPipeline<GroupRow>({
        grouping: GROUPING_FEATURE,
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        eventService: events,
        valueService: new ValueService<GroupRow>(),
        rowModel: new ClientSideRowModel(data),
        hierarchy: runtime,
        rowIdGetter: (row): string => row.id,
        pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
        hooks: {
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            preparePresentation: () => {
                if (rejectPresentation) throw new Error('Late mixed pin geometry rejection');
                return (): void => {};
            },
        },
    });
    pipeline.initialize();
    assert.equal(pipeline.getDisplayedRowCount(), 4);
    assert.equal(pipeline.getPinnedRowsSnapshot()!.top.rows.length, 2);
    assert.equal(pipeline.getPinnedRowsSnapshot()!.bottom.rows.length, 1);
    trace.splice(0);
    pipeline.clearPinnedRows();
    assert.equal(pipeline.getDisplayedRowCount(), 7);
    assert.equal(pipeline.getState().pinnedTotals, false);
    assert.equal(trace.filter((type) => type === 'pinnedRowsChanged').length, 1);
    assert.equal(trace.filter((type) => type === 'stateChanged').length, 1);
    pipeline.refreshRows();
    assert.equal(pipeline.getDisplayedRowCount(), 7);
    assert.equal(pipeline.getPinnedRowsSnapshot()!.top.rows.length, 0);
    const saved = pipeline.getState();
    const beforeRejected = pipeline.getPinnedRowsSnapshot();
    const beforeVersions = pipeline.getVersions();
    const beforeEvents = [...trace];
    rejectPresentation = true;
    assert.throws(
        () =>
            pipeline.applyStatePatch(
                {
                    version: 5,
                    pinnedTotals: { group: 'top', grand: 'bottom', placement: 'move' },
                    columns: {
                        ...saved.columns,
                        columns: saved.columns.columns.map((column) => ({
                            ...column,
                            width: column.width + 10,
                        })),
                    },
                    pagination: { enabled: true, page: 0, pageSize: 1 },
                },
                'stateRestore',
            ),
        /Late mixed pin geometry/,
    );
    assert.equal(pipeline.getPinnedRowsSnapshot(), beforeRejected);
    assert.equal(pipeline.getDisplayedRowCount(), 7);
    assert.deepEqual(pipeline.getVersions(), beforeVersions);
    assert.deepEqual(pipeline.getState(), saved);
    assert.deepEqual(trace, beforeEvents);
    rejectPresentation = false;
    pipeline.setPinnedTotals({ group: 'top', grand: 'bottom', placement: 'move' });
    assert.equal(pipeline.getDisplayedRowCount(), 4);
    pipeline.applyStatePatch(saved, 'stateRestore');
    assert.equal(pipeline.getDisplayedRowCount(), 7);
    assert.equal(pipeline.getState().pinnedTotals, false);
    const snapshot = pipeline.getPinnedRowsSnapshot();
    const versions = pipeline.getVersions();
    pipeline.applyStatePatch({ version: 5, pinnedTotals: false }, 'stateRestore');
    assert.equal(pipeline.getPinnedRowsSnapshot(), snapshot);
    assert.deepEqual(pipeline.getVersions(), versions);
    pipeline.destroy();
});
