import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    prepareClientHierarchy,
    prepareClientHierarchyExpansion,
    prepareClientHierarchyHeightReset,
    type ClientHierarchyInput,
    type ClientHierarchy,
} from '../src/data/hierarchy/ClientHierarchy.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { HierarchyStateModel } from '../src/data/hierarchy/HierarchyStateModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { prepareGridHierarchy } from '../src/grid/commands/ClientHierarchyCommands.ts';
import { GridRowHeightController } from '../src/grid/GridRowHeightController.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { WindowedRowGeometry } from '../src/rendering/WindowedRowGeometry.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';
import { DetailRowGeometry } from '../src/rendering/DetailRowGeometry.ts';
import type { HeightParams, RowHeightCallback } from '../src/types/layout';
import { RowHeightMeasurements } from '../src/rendering/RowHeightMeasurements.ts';
import type { FullWidthRowDescriptor } from '../src/grid/GridRowContentController';
import { bindFullWidthMeasurements } from './fixtures/fullWidthMeasurements.ts';

interface Row {
    id: string;
    team: string;
    height: number;
}
function input(
    getHeight?: RowHeightCallback<Row>,
    expanded = true,
    pageSize?: number,
): ClientHierarchyInput<Row> {
    const rows = new ClientSideRowModel<Row>([
        { id: 'a', team: 'A', height: 10 },
        { id: 'b', team: 'A', height: 20 },
        { id: 'c', team: 'B', height: 40 },
    ]);
    const config = {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row: Row): string => row.id,
    } as const;
    const identity = new RowIdentityModel(rows, config);
    identity.prepareClient();
    const columns = new ColumnModel<Row>([
        { key: 'id' },
        { key: 'team', isFilterable: true },
        { key: 'height' },
    ]);
    const runtime = normalizeHierarchyOptions(
        {
            rowGrouping: { columns: ['team'] },
            groupTotals: true,
            grandTotal: true,
            defaultExpandedDepth: expanded ? 'all' : 0,
        },
        columns,
        'client',
        config,
    );
    if (runtime.mode !== 'group') throw new Error('Expected grouped input');
    return {
        rowModel: rows,
        identity,
        columnModel: columns,
        runtime,
        state: runtime.state,
        valueService: new ValueService<Row>(),
        processing: new GridStateModel(
            pageSize ? { version: 1, pagination: { enabled: true, page: 0, pageSize } } : undefined,
            (id) => columns.hasColumn(id),
        ).getCommittedState(),
        rowHeights: { estimate: 26, minHeight: 8, maxHeight: 100_000, getHeight },
    };
}
function height(params: Readonly<HeightParams<Row>>): number | undefined {
    if (params.kind === 'data') return params.data.height;
    if (params.kind === 'synthetic') return params.node.kind === 'group' ? 31 : 12;
    return undefined;
}
function branchHandle(view: ClientHierarchy<Row>, index = 0): number {
    const key = view.getDisplayedRowNode(index)!.key;
    if (key.kind === 'data') throw new Error('Expected a branch');
    return view.getBranchHandle({ ...key, kind: 'branch' })!;
}

describe('Owned hierarchy height preparation', () => {
    test('two measured real leaves commit through one hierarchy index without height or classifier callbacks', () => {
        let callbacks = 0;
        const source = input((params) => {
            callbacks++;
            return height(params);
        });
        const stateOwner = new HierarchyStateModel(source.state);
        let view = prepareGridHierarchy(
            {
                ...source,
                rowHeights: {
                    ...source.rowHeights!,
                    fullWidthHeight: 26,
                    getFullWidth: (): boolean => {
                        callbacks++;
                        return true;
                    },
                },
            },
            stateOwner,
        ).commit();
        const viewport = new ViewportModel(26, 0);
        viewport.update({ width: 400, height: 100, scrollTop: 0, scrollLeft: 0 });
        const measurements = new RowHeightMeasurements(8, 100_000);
        let rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<Row>>> = new Map();
        const controller = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getHierarchy: (): ClientHierarchy<Row> => view,
            getFullWidth: view.getBuildContext().input.rowHeights?.getFullWidth,
            getContentRows: (): typeof rows => rows,
            getContentContext: (): string => 'accepted:1',
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        });
        try {
            const initial = controller.prepareHierarchy(view);
            assert.deepEqual([...(initial.fullWidth?.ranks ?? [])], [1, 2, 5]);
            assert.equal(initial.fullWidth?.has(0), false);
            assert.equal(initial.fullWidth?.has(1), true);
            initial.accept!();
            viewport.setRowGeometry(initial.getCommittedGeometry!());
            initial.commit(100);
            const bindings = bindFullWidthMeasurements(
                controller.getFullWidthRows({ first: 0, last: 7 }, view),
                view.getRowGeometry()!,
                measurements,
                new Map([
                    [1, 40],
                    [2, 50],
                ]),
            );
            rows = bindings.rows;
            const before = callbacks;
            const candidate = controller.prepareMeasuredHeights(measurements, bindings.inputs)!;
            assert.equal(view.getRowGeometry()!.heightOf(1), 26);
            candidate.assertCanCommit!();
            candidate.accept!();
            viewport.setRowGeometry(candidate.getCommittedGeometry!());
            candidate.commit(100);
            assert.equal(view.getRowGeometry()!.heightOf(1), 40);
            assert.equal(view.getRowGeometry()!.heightOf(2), 50);
            assert.equal(callbacks, before);
            assert.equal(view.getSourceModel().getDataVersion(), 0);
            const handle = branchHandle(view);
            const expand = (expanded: boolean): void => {
                const change = prepareClientHierarchyExpansion(view, stateOwner, handle, expanded)!;
                const nextPixels = controller.prepareHierarchy(change.hierarchy);
                const old = view;
                view = change.commit();
                old.destroy();
                nextPixels.accept!();
                viewport.setRowGeometry(nextPixels.getCommittedGeometry!());
                nextPixels.commit(100);
            };
            for (const expanded of [false, true]) {
                expand(expanded);
            }
            assert.equal(view.getRowGeometry()!.heightOf(1), 40);
            assert.equal(view.getRowGeometry()!.heightOf(2), 50);
            expand(false);
            const resetCalls = callbacks;
            const reset = controller.prepareFullWidthMeasurementReset([
                { sourceIndex: 2, rowId: 'a', sourceEpoch: 'old-epoch' },
                { sourceIndex: 1, rowId: 'b', sourceEpoch: source.identity.getDataEpoch() },
                { sourceIndex: 2, sourceEpoch: 'old-epoch' },
            ]);
            reset.assertCanCommit?.();
            reset.accept?.();
            viewport.setRowGeometry(reset.getCommittedGeometry!());
            reset.commit(100);
            assert.equal(callbacks, resetCalls);
            expand(true);
            assert.equal(view.getRowGeometry()!.heightOf(1), 26);
            assert.equal(view.getRowGeometry()!.heightOf(2), 26);
        } finally {
            controller.destroy();
            measurements.destroy();
            view.destroy();
        }
    });
    test('full-width classification shares prepared index records and excludes synthetic nodes', () => {
        const seen: string[] = [];
        let fail = false;
        const source = input(height);
        const options = {
            ...source,
            rowHeights: {
                ...source.rowHeights!,
                fullWidthHeight: 120,
                getFullWidth: (
                    params: Readonly<import('../src/types/layout').RealRowParams<Row>>,
                ): boolean => {
                    seen.push(params.data.id);
                    assert.equal('kind' in params.address && params.address.kind, 'node');
                    if (fail) throw new Error('classifier failed');
                    return params.data.id === 'a';
                },
            },
        };
        let view = prepareClientHierarchy(options).commit();
        assert.deepEqual(seen, ['a', 'b', 'c']);
        const handle = view.getBuildContext().sourceLeaves[0];
        assert.equal(view.getRowGeometry()!.heightOf(1), 120);
        assert.equal(view.getIndex().isFullWidth(handle), true);
        const viewport = new ViewportModel(26);
        const controller = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: 0,
                scrollLeft: 0,
            }),
            writeOffsets: (): void => {},
        });
        const contexts = controller.getFullWidthRows({ first: 0, last: 7 }, view);
        assert.equal(contexts.size, 1);
        assert.deepEqual(contexts.get(1)?.address, {
            kind: 'node',
            key: view.getDisplayedRowNode(1)!.key,
        });
        assert.equal(contexts.get(1)?.data.id, 'a');
        const before = view.getRowGeometry();
        seen.length = 0;
        fail = true;
        assert.throws(
            () => prepareClientHierarchyHeightReset(view, new Set([handle])),
            /classifier failed/,
        );
        assert.equal(view.getIndex().isFullWidth(handle), true);
        assert.equal(view.getRowGeometry(), before);
        fail = false;
        const next = prepareClientHierarchyHeightReset(view, new Set([handle]));
        assert.equal(next.index.isFullWidth(handle), true);
        view = next.commit();
        assert.equal(view.getIndex().isFullWidth(handle), true);
        controller.destroy();
        view.destroy();
    });
    test('height reset validates filtered-out real source rows without adding display slots', () => {
        const seen: string[] = [];
        let invalid = false;
        const options = input((params) => {
            if (params.kind === 'data') {
                seen.push(params.data.id);
                if (invalid && params.data.id === 'a') return 1;
            }
            return height(params);
        });
        const processing = {
            ...options.processing,
            filters: { team: { type: 'text' as const, operator: 'equals' as const, value: 'B' } },
        };
        let view = prepareClientHierarchy({ ...options, processing }).commit();
        const handle = view.getBuildContext().sourceLeaves[0];
        assert.equal(view.getBuildContext().index.getNode(handle), undefined);
        const before = view.getRowGeometry()!;
        seen.length = 0;
        invalid = true;
        assert.throws(
            () => prepareClientHierarchyHeightReset(view, new Set([handle])),
            /height|bounds/i,
        );
        assert.deepEqual(seen, ['a']);
        assert.equal(view.getRowGeometry(), before);
        invalid = false;
        seen.length = 0;
        view = prepareClientHierarchyHeightReset(view).commit();
        assert.deepEqual(seen.sort(), ['a', 'b', 'c']);
        assert.equal(view.getCounts().pageNodes, 4);
        view.destroy();
    });
    test('height reset includes collapsed and off-page known nodes without expanding or fetching', () => {
        let calls = 0;
        const options = input(
            (params) => {
                calls++;
                return height(params);
            },
            false,
            1,
        );
        let view = prepareClientHierarchy(options).commit();
        calls = 0;
        view = prepareClientHierarchyHeightReset(view).commit();
        assert.equal(calls, 8);
        assert.equal(view.getCounts().pageNodes, 1);
        const firstLeaf = view.getBuildContext().sourceLeaves[0];
        assert.equal(view.getIndex().getRank(firstLeaf), undefined);
        const expanded = view.getBuildContext().index.prepareExpansion(branchHandle(view), true)!;
        assert.equal(expanded.projection.rowGeometry!.heightOf(1), 10);
        view.destroy();
    });
    test('height-only reset evaluates only addressed nodes and publishes atomically', () => {
        const seen: string[] = [];
        let fail = false;
        const candidate = prepareClientHierarchy(
            input((params) => {
                seen.push(params.kind);
                if (fail) throw new Error('height reset failed');
                return height(params);
            }),
        );
        let view = candidate.commit();
        seen.length = 0;
        const before = view.getRowGeometry()!;
        fail = true;
        const handles = new Set([view.getBuildContext().sourceLeaves[0]]);
        assert.throws(
            () => prepareClientHierarchyHeightReset(view, handles),
            /height reset failed/,
        );
        assert.equal(view.getRowGeometry(), before);
        fail = false;
        seen.length = 0;
        const reset = prepareClientHierarchyHeightReset(view, handles);
        assert.deepEqual(seen, ['data']);
        assert.equal(view.getRowGeometry(), before);
        view = reset.commit();
        assert.equal(view.getRowGeometry()!.heightOf(1), 10);
        assert.equal(view.getCounts().pageNodes, 8);
        view.destroy();
    });
    test('fractional page geometry keeps local ranks and exclusive endpoints over a sparse source', () => {
        const source = new RowHeightIndex(1_000_000, 13.5).withHeight(999_998, 20);
        const geometry = new WindowedRowGeometry(source, 999_998, 2);
        assert.equal(geometry.totalHeight, 33.5);
        assert.equal(geometry.offsetOf(0), 0);
        assert.equal(geometry.offsetOf(1), 20);
        assert.equal(geometry.heightOf(1), 13.5);
        assert.equal(geometry.slotAt(20), 1);
        assert.equal(geometry.slotAt(33.5), null);
        assert.equal(geometry.dataRankOf(1), 1);
        assert.equal(geometry.slotOfDataRank(2), undefined);
        assert.ok(Object.isFrozen(geometry));
    });

    test('empty/invalid page windows and detail-slot sources cannot escape ordinary-rank bounds', () => {
        const source = new RowHeightIndex(2, 26);
        const empty = new WindowedRowGeometry(source, 2, 0);
        assert.equal(empty.totalHeight, 0);
        assert.equal(empty.slotAt(0), null);
        assert.equal(empty.slotOfDataRank(0), undefined);
        assert.throws(() => empty.offsetOf(0), /slot/);
        assert.throws(() => empty.slotAt(-1), /offset/);
        for (const [start, count] of [
            [-1, 1],
            [0, 3],
            [3, 0],
            [0.5, 1],
            [0, Infinity],
        ])
            assert.throws(() => new WindowedRowGeometry(source, start, count), /window/);
        assert.throws(
            () => new WindowedRowGeometry(new DetailRowGeometry(source, [0], 100), 0, 2),
            /window/,
        );
    });
    test('presentation reacquires published geometry and keeps repair anchor without retired views', () => {
        const source = input(height);
        const owner = new HierarchyStateModel(source.state);
        let accepted = prepareGridHierarchy(source, owner).commit();
        const viewport = new ViewportModel(26, 0);
        viewport.update({ width: 100, height: 20, scrollTop: 0, scrollLeft: 0 });
        let top = 0;
        const controller = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: top,
                scrollLeft: 0,
            }),
            writeOffsets: (_left, next): void => {
                top = next;
            },
        });
        const first = controller.prepareHierarchy(accepted);
        first.accept?.();
        viewport.setRowGeometry(first.getCommittedGeometry!());
        first.commit(20);
        top = 45;
        const handle = branchHandle(accepted);
        const change = prepareClientHierarchyExpansion(accepted, owner, handle, false)!;
        const presentation = controller.prepareHierarchy(change.hierarchy);
        const old = accepted;
        accepted = change.commit();
        old.destroy();
        presentation.accept!();
        // Simulate a failed native surface application before the offset-write phase.
        const repair = controller.prepareHierarchy(accepted);
        repair.accept!();
        const geometry = repair.getCommittedGeometry!();
        assert.equal(geometry.totalHeight, 126);
        viewport.setRowGeometry(geometry);
        repair.commit(20);
        assert.equal(top, 0, 'collapsed child anchors to its surviving parent');
        assert.equal(viewport.getRowGeometry(5).heightOf(0), 31);
        controller.destroy();
        accepted.destroy();
    });

    test('new user intent cancels a prepared structural anchor without cancelling logical acceptance', () => {
        const source = input(height);
        const owner = new HierarchyStateModel(source.state);
        let accepted = prepareGridHierarchy(source, owner).commit();
        const viewport = new ViewportModel(26, 0);
        viewport.update({ width: 100, height: 20, scrollTop: 0, scrollLeft: 0 });
        let top = 0;
        const controller = new GridRowHeightController<Row>({
            viewport,
            getRowHeight: (): number => 26,
            bounds: { minHeight: 8, maxHeight: 100_000 },
            options: {},
            getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
                scrollTop: top,
                scrollLeft: 0,
            }),
            writeOffsets: (_left, next): void => {
                top = next;
            },
        });
        let prepared = controller.prepareHierarchy(accepted);
        prepared.accept!();
        viewport.setRowGeometry(prepared.getCommittedGeometry!());
        prepared.commit(20);
        top = 45;
        const handle = branchHandle(accepted);
        const change = prepareClientHierarchyExpansion(accepted, owner, handle, false)!;
        prepared = controller.prepareHierarchy(change.hierarchy);
        top = 40;
        controller.cancelAnchor();
        const old = accepted;
        accepted = change.commit();
        old.destroy();
        prepared.accept!();
        viewport.setRowGeometry(prepared.getCommittedGeometry!());
        prepared.commit(20);
        assert.equal(top, 40);
        assert.equal(accepted.getCounts().visibleNodes, 5);
        controller.destroy();
        accepted.destroy();
    });
    test('real rows and synthetic descriptors prepare one pixel candidate before publication', () => {
        const seen: HeightParams<Row>['kind'][] = [];
        const source = input((params) => {
            seen.push(params.kind);
            assert.ok('kind' in params.address && params.address.kind === 'node');
            if (params.kind === 'synthetic') assert.ok(!('data' in params));
            return height(params);
        });
        const prepared = prepareClientHierarchy(source);
        assert.deepEqual(seen, [
            'synthetic',
            'data',
            'data',
            'synthetic',
            'synthetic',
            'data',
            'synthetic',
            'synthetic',
        ]);
        const before = prepared.hierarchy.getRowGeometry()!;
        assert.equal(before.totalHeight, 168);
        const accepted = prepared.commit();
        const geometry = accepted.getRowGeometry()!;
        assert.equal(accepted.getRowGeometry(), geometry);
        assert.equal(geometry.totalHeight, 168);
        assert.deepEqual(
            [0, 1, 2, 3, 4, 5, 6, 7].map((i) => geometry.heightOf(i)),
            [31, 10, 20, 12, 31, 40, 12, 12],
        );
        assert.throws(() => before.offsetOf(0), /stale/);
        accepted.destroy();
    });

    test('expansion and height callbacks commit together and throwing preparation leaves both unchanged', () => {
        let fail = false;
        const source = input((params) => {
            if (fail && params.kind === 'data') throw new Error('height rejected');
            return height(params);
        }, false);
        const owner = new HierarchyStateModel(source.state);
        let accepted = prepareGridHierarchy(source, owner).commit();
        const handle = branchHandle(accepted);
        const before = accepted.getRowGeometry()!;
        fail = true;
        assert.throws(
            () => prepareClientHierarchyExpansion(accepted, owner, handle!, true),
            /height rejected/,
        );
        assert.equal(accepted.getRowGeometry(), before);
        assert.equal(accepted.getCounts().visibleNodes, 3);
        const state = owner.getSnapshot();
        if (state.mode === 'flat') throw new Error('Expected grouped state');
        assert.equal(state.expansion.overrides.length, 0);
        fail = false;
        const prepared = prepareClientHierarchyExpansion(accepted, owner, handle!, true)!;
        assert.equal(prepared.hierarchy.getRowGeometry()!.totalHeight, 116);
        assert.equal(accepted.getCounts().visibleNodes, 3);
        const previous = accepted;
        accepted = prepared.commit();
        previous.destroy();
        assert.equal(accepted.getRowGeometry()!.totalHeight, 116);
        assert.equal(accepted.getCounts().visibleNodes, 6);
        accepted.destroy();
    });

    test('page windows expose only page pixels and prepare callbacks against the candidate page', () => {
        let calls = 0;
        const source = input(
            (params) => {
                calls++;
                return height(params);
            },
            true,
            2,
        );
        let accepted = prepareClientHierarchy(source).commit();
        assert.equal(calls, 2);
        assert.equal(accepted.getRowGeometry()!.totalHeight, 41);
        const page = { ...source.processing, pagination: { enabled: true, page: 1, pageSize: 2 } };
        const prepared = prepareClientHierarchy(
            { ...source, state: accepted.getState(), processing: page },
            accepted,
        );
        assert.equal(calls, 4);
        const previous = accepted;
        accepted = prepared.commit();
        previous.destroy();
        const geometry = accepted.getRowGeometry()!;
        assert.equal(geometry.dataCount, 2);
        assert.equal(geometry.totalHeight, 32);
        assert.equal(geometry.offsetOf(0), 0);
        assert.equal(geometry.offsetOf(1), 20);
        assert.equal(geometry.slotAt(20), 1);
        assert.equal(geometry.slotAt(32), null);
        assert.equal(accepted.getPagination().page, 1);
        accepted.destroy();
    });

    test('default heights reuse structural expansion without invoking data callbacks', () => {
        const source = input(undefined, false);
        const owner = new HierarchyStateModel(source.state);
        const accepted = prepareGridHierarchy(source, owner).commit();
        assert.equal(accepted.getRowGeometry()!.totalHeight, 78);
        const handle = branchHandle(accepted);
        const prepared = prepareClientHierarchyExpansion(accepted, owner, handle!, true)!;
        assert.equal(prepared.hierarchy.getRowGeometry()!.totalHeight, 156);
        prepared.dispose();
        assert.equal(accepted.getRowGeometry()!.totalHeight, 78);
        accepted.destroy();
    });
});
