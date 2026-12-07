import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridClipboardController } from '../src/modules/clipboard/GridClipboardController.ts';
import { decodeTsv } from '../src/data/clipboard/TsvCodec.ts';
import type {
    GridCommandPipelineOptions,
    GridPresentationCandidate,
} from '../src/grid/GridCommandPipeline';
import { resolveOverlayState } from '../src/rendering/OverlayModel.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { ColumnLayoutContext } from '../src/model/ColumnLayout';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import { prepareTreeInput } from '../src/data/hierarchy/TreeIngestion.ts';
import type { HierarchyAddressView } from '../src/data/hierarchy/HierarchyView';
import { hierarchyFullWidthKinds } from '../src/grid/GridHierarchyHeightController.ts';
import type { RealRowAddress } from '../src/types/layout';
import type { GridEventMap, GridEventType, ValueChangeParams } from '../src/types.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';

interface Row {
    id: string;
    team: string;
    amount: number;
    children?: readonly Row[];
}
const rows: readonly Row[] = [
    { id: 'a', team: 'A', amount: 2 },
    { id: 'b', team: 'A', amount: 4 },
    { id: 'c', team: 'B', amount: 8 },
];
interface Harness {
    pipeline: GridCommandPipeline<Row>;
    source: ClientSideRowModel<Row>;
    processing: GridStateModel;
    columns: ColumnModel<Row>;
    values: ValueService<Row>;
    prepared: {
        view: HierarchyAddressView<Row> | null;
        presentation?: Readonly<GridPresentationCandidate<Row>>;
    };
    count: {
        scheduled: number;
        presentation: number;
        interaction: number;
        geometryRows: number;
        ids: number;
        disposed: number;
    };
    failure: {
        interaction: boolean;
        geometry: boolean;
        tree: boolean;
        children: boolean;
        preflight: boolean;
        dispose: boolean;
        reentry: boolean;
    };
    events: GridEventMap[GridEventType][];
}
function harness(
    treeMode = false,
    pinGutter = false,
    grandTotal = false,
    setter?: (params: ValueChangeParams<Row>) => Row,
    initiallyFlat = false,
    interaction?: Pick<
        GridCommandPipelineOptions<Row>,
        'rowSelection' | 'cellSelection' | 'initialSelection' | 'rowIdentity' | 'fill'
    >,
    fullWidth?: (row: Row) => boolean,
): Harness {
    const failure = {
        interaction: false,
        geometry: false,
        tree: false,
        children: false,
        preflight: false,
        dispose: false,
        reentry: false,
    };
    const prepared: Harness['prepared'] = { view: null };
    const columns = new ColumnModel<Row>([
        { key: 'id', isSortable: true, isFilterable: true },
        { key: 'team', isSortable: true, isFilterable: true },
        {
            key: 'amount',
            cellDataType: 'number',
            isSortable: true,
            isEditable: true,
            valueSetter: setter,
        },
    ]);
    const treeData = {
        getChildren: (row: Row): readonly Row[] | undefined => {
            if (failure.tree || failure.children) throw new Error('tree getter replayed');
            return row.children;
        },
        getTreeKey: (row: Row): string => {
            if (failure.tree) throw new Error('tree key replayed');
            return row.id;
        },
    };
    const tree = treeMode
        ? prepareTreeInput<Row>(
              [
                  {
                      id: 'root',
                      team: 'A',
                      amount: 10,
                      children: [
                          {
                              id: 'child',
                              team: 'A',
                              amount: 2,
                              children: [{ id: 'grand', team: 'A', amount: 1 }],
                          },
                      ],
                  },
                  { id: 'other', team: 'B', amount: 5 },
              ],
              { treeData },
          )
        : undefined;
    const source = tree?.rowModel ?? new ClientSideRowModel(rows);
    const processing = new GridStateModel(undefined, (id) => columns.hasColumn(id));
    const events: GridEventMap[GridEventType][] = [];
    const service = new GridEventService();
    const eventNames = [
        'rowDataChanged',
        'cellValuesChanged',
        'historyChanged',
        'columnStateChanged',
        'hierarchyChanged',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'focusChanged',
        'selectionChanged',
        'stateChanged',
        'modelUpdated',
    ] as const;
    for (const name of eventNames) service.addEventListener(name, (event) => events.push(event));
    const runtime = normalizeHierarchyOptions(
        treeMode
            ? { treeData, valueColumns: [{ colId: 'amount', aggFunc: 'sum' }], grandTotal }
            : {
                  rowGrouping: {
                      columns: ['team'],
                      autoColumn: pinGutter ? { pinned: 'start', width: 100 } : undefined,
                  },
                  valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                  grandTotal,
              },
        columns,
        'client',
        null,
    );
    if (runtime.mode === 'flat') assert.fail('Expected grouping');
    const count = {
        scheduled: 0,
        presentation: 0,
        interaction: 0,
        geometryRows: -1,
        ids: 0,
        disposed: 0,
    };
    const values = new ValueService<Row>();
    const pipeline = new GridCommandPipeline({
        grouping: GROUPING_FEATURE,
        ...interaction,
        rowModel: source,
        rowIdGetter: (row: Row): string => {
            count.ids++;
            return row.id;
        },
        columnModel: columns,
        valueService: values,
        eventService: service,
        stateModel: processing,
        hierarchy: initiallyFlat ? undefined : runtime,
        tree,
        history: {},
        rowHeights: fullWidth
            ? {
                  estimate: 26,
                  minHeight: 8,
                  maxHeight: 100_000,
                  fullWidthHeight: 26,
                  getFullWidth: (params): boolean => fullWidth(params.data),
              }
            : undefined,
        hooks: {
            prepareRowHeights: fullWidth !== undefined,
            getFullWidthAddress: fullWidth
                ? (rank): Readonly<RealRowAddress> | undefined => {
                      const view = pipeline.getHierarchyView();
                      const node = view?.getDisplayedRowNode(rank);
                      if (
                          !node ||
                          !view?.getIndex().isFullWidth(view.getDisplayRow(rank)!.node.handle!)
                      )
                          return undefined;
                      const key = node.key;
                      return key.kind === 'data'
                          ? { kind: 'node', key }
                          : key.mode === 'tree' && key.kind === 'branch'
                            ? { kind: 'node', key: { ...key, kind: 'branch' } }
                            : undefined;
                  }
                : undefined,
            canFocus: (): boolean => true,
            ensureVisible: (): boolean => true,
            focusDom: (): void => {},
            resetScrollTop: (): void => {},
            updatePresentation: (): void => {
                count.presentation++;
            },
            scheduleRender: (): void => {
                count.scheduled++;
            },
            captureColumnContext: (rowCount): Readonly<ColumnLayoutContext> => {
                count.geometryRows = rowCount;
                if (pinGutter)
                    return {
                        ...columns.getLayoutSnapshot().context,
                        availableWidth: rowCount > 2 ? 170 : 190,
                        minCenterWidth: 80,
                        isMeasurable: true,
                    };
                return columns.getLayoutSnapshot().context;
            },
            preparePresentation: (
                candidate,
            ): import('../src/grid/GridCommandContext').PreparedPresentationCommit<Row> => {
                assert.equal(candidate.rowCount, count.geometryRows);
                if (failure.geometry) throw new Error('final geometry failed');
                prepared.presentation = candidate;
                const commit = (): void => {
                    count.presentation++;
                };
                return fullWidth && candidate.heightHierarchy
                    ? Object.assign(commit, {
                          fullWidth: hierarchyFullWidthKinds(candidate.heightHierarchy),
                      })
                    : commit;
            },
            prepareHierarchyInteraction: (
                hierarchy,
            ): Readonly<{
                assertCanCommit: () => void;
                commit: () => void;
                dispose: () => void;
            }> => {
                prepared.view = hierarchy;
                if (failure.interaction) throw new Error('late selection failed');
                return {
                    assertCanCommit: (): void => {
                        if (failure.preflight) throw new Error('interaction preflight failed');
                    },
                    commit: (): void => {
                        count.interaction++;
                    },
                    dispose: (): void => {
                        count.disposed++;
                        if (failure.reentry) {
                            failure.reentry = false;
                            failure.preflight = false;
                            pipeline.applyRowTransaction({
                                add: [{ id: 'cleanup', team: 'C', amount: 1 }],
                            });
                        }
                        if (failure.dispose) throw new Error('interaction dispose failed');
                    },
                };
            },
        },
    });
    return { pipeline, source, processing, columns, values, prepared, count, failure, events };
}

describe('Hierarchy participants in the existing command pipeline', () => {
    for (const tree of [false, true])
        test(`full-width hierarchy focus, ranges and row selection commit together (tree=${tree})`, () => {
            let target = '';
            const id = tree ? 'child' : 'b';
            const h = harness(
                tree,
                false,
                false,
                undefined,
                false,
                { rowSelection: { mode: 'multiple' }, cellSelection: { mode: 'range' } },
                (row): boolean => row.id === target,
            );
            try {
                h.pipeline.initialize();
                h.pipeline.expandAllGroups();
                const rank = tree ? 1 : 2;
                h.pipeline.setCellRange(
                    { row: { rowId: id }, colId: 'id' },
                    { row: { rowId: id }, colId: 'amount' },
                );
                h.pipeline.setRowSelected({ rowId: id }, true);
                h.pipeline.setFocusedCell({ row: { rowId: id }, colId: 'amount' });
                target = id;
                h.pipeline.refreshRows();
                const node = h.pipeline.getDisplayedRowNode(rank)!;
                const expected = {
                    kind: 'fullWidth',
                    row: { kind: 'node', key: node.key },
                    preferredColId: 'amount',
                };
                assert.deepEqual(h.pipeline.getFocusPosition(), expected);
                assert.equal(h.pipeline.isFocusProjectionCurrent(), true);
                assert.equal(h.pipeline.getSelectionState().ranges.length, 0);
                assert.deepEqual(h.pipeline.getSelectionState().rowIds, [id]);
                h.pipeline.setColumnWidth('id', 170, 'api');
                assert.deepEqual(h.pipeline.getFocusPosition(), expected);
                assert.equal(h.pipeline.isFocusProjectionCurrent(), true);
                const saved = h.pipeline.getState().focus;
                h.pipeline.setFocusedHeader('id');
                h.pipeline.applyStatePatch(
                    {
                        version: 5,
                        pagination: { enabled: true, page: rank, pageSize: 1 },
                        focus: saved,
                    },
                    'stateRestore',
                );
                assert.deepEqual(h.pipeline.getFocusPosition(), expected);
                const accepted = h.pipeline.getState();
                const versions = h.pipeline.getVersions();
                h.failure.geometry = true;
                assert.throws(
                    () =>
                        h.pipeline.applyStatePatch(
                            {
                                version: 5,
                                columns: {
                                    ...accepted.columns,
                                    columns: accepted.columns.columns.map((column) => ({
                                        ...column,
                                        width: 180,
                                    })),
                                },
                                focus: null,
                            },
                            'stateRestore',
                        ),
                    /geometry/,
                );
                assert.deepEqual(h.pipeline.getState(), accepted);
                assert.deepEqual(h.pipeline.getVersions(), versions);
                h.failure.geometry = false;
                h.pipeline.applyStatePatch({ version: 5, focus: null }, 'stateRestore');
                assert.equal(h.pipeline.getFocusPosition(), null);
                h.pipeline.applyStatePatch({ version: 5, focus: saved }, 'stateRestore');
                assert.deepEqual(h.pipeline.getFocusPosition(), expected);
                target = '';
                h.pipeline.refreshRows();
                const focus = h.pipeline.getFocusPosition();
                assert.ok(focus?.kind === 'cell');
                assert.equal(focus.rowId, id);
                assert.equal(focus.colId, 'amount');
                assert.deepEqual(h.pipeline.getSelectionState().rowIds, [id]);
            } finally {
                h.pipeline.destroy();
            }
        });
    test('collapsing a focused data descendant moves focus into its surviving ancestor group cell', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const group = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setFocusedCell({ row: { displayIndex: 1 }, colId: 'amount' });
        h.pipeline.collapseAllGroups();
        const focus = h.pipeline.getFocusPosition();
        assert.ok(focus?.kind === 'cell' && focus.node);
        assert.deepEqual(focus.node.key, group.key);
        assert.equal(focus.displayIndex, 0);
        assert.equal(focus.colId, '__next_grid_group__');
        h.pipeline.destroy();
    });

    for (const treeMode of [false, true])
        test(`column-only commands retain hierarchy display and eligible counts (${treeMode ? 'tree' : 'group'})`, () => {
            const h = harness(treeMode, false, true);
            h.pipeline.initialize();
            h.pipeline.collapseAllGroups();
            h.pipeline.setColumnWidth('__next_grid_group__', 130, 'api');
            h.pipeline.expandAllGroups();
            h.pipeline.setColumnWidth('__next_grid_group__', 132, 'api');
            const expanded = h.prepared.presentation!;
            assert.equal(expanded.rowCount, treeMode ? 5 : 6);
            assert.equal(expanded.totalRowCount, treeMode ? 5 : 6);
            assert.equal(expanded.eligibleRowCount, treeMode ? 4 : 3);
            assert.deepEqual(
                resolveOverlayState({
                    sourceRowCount: expanded.sourceRowCount,
                    totalRowCount: expanded.eligibleRowCount!,
                    rowCount: Math.min(expanded.rowCount, expanded.eligibleRowCount!),
                }),
                { kind: 'hidden' },
            );

            h.pipeline.applyStatePatch(
                {
                    version: 1,
                    pagination: { enabled: true, page: 0, pageSize: 2 },
                },
                'api',
            );
            h.pipeline.setColumnWidth('__next_grid_group__', 134, 'api');
            assert.equal(h.prepared.presentation!.rowCount, 2);
            assert.equal(h.prepared.presentation!.totalRowCount, treeMode ? 5 : 6);
            assert.equal(h.prepared.presentation!.eligibleRowCount, treeMode ? 4 : 3);

            h.pipeline.applyStatePatch({ version: 1, quickFilter: 'no row matches' }, 'api');
            h.pipeline.setColumnWidth('__next_grid_group__', 136, 'api');
            const empty = h.prepared.presentation!;
            assert.equal(empty.rowCount, 1, 'grand total remains a display node');
            assert.equal(empty.totalRowCount, 1);
            assert.equal(empty.eligibleRowCount, 0);
            assert.equal(
                resolveOverlayState({
                    sourceRowCount: empty.sourceRowCount,
                    totalRowCount: empty.eligibleRowCount!,
                    rowCount: Math.min(empty.rowCount, empty.eligibleRowCount!),
                }).kind,
                'noMatch',
            );
            h.pipeline.destroy();
        });

    test('UI group toggle prepares focus and expansion in one barrier and preserves focus on late failure', () => {
        const h = harness();
        h.pipeline.initialize();
        const key = h.pipeline.getDisplayedRowNode(0)!.key;
        const before = h.pipeline.getVersions();
        h.failure.geometry = true;
        assert.throws(
            () => h.pipeline.toggleHierarchyFromUi({ kind: 'node', key }),
            /geometry failed/,
        );
        assert.equal(h.pipeline.getFocusPosition(), null);
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.equal(h.events.length, 0);
        h.failure.geometry = false;
        assert.equal(h.pipeline.toggleHierarchyFromUi({ kind: 'node', key }), true);
        assert.equal(h.pipeline.getVersions().transactionVersion, before.transactionVersion + 1);
        assert.equal(h.count.scheduled, 1);
        assert.equal(h.events.filter((event) => event.type === 'focusChanged').length, 1);
        assert.equal(h.events.filter((event) => event.type === 'hierarchyChanged').length, 1);
        h.pipeline.destroy();
    });

    test('editing hierarchical display rows uses actual source indices and rejects synthetic and generated-column targets', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        assert.equal(h.pipeline.startEditing({ row: { displayIndex: 0 }, colId: 'amount' }), false);
        assert.equal(
            h.pipeline.startEditing({ row: { displayIndex: 1 }, colId: '__next_grid_group__' }),
            false,
        );
        assert.equal(h.pipeline.startEditing({ row: { displayIndex: 1 }, colId: 'amount' }), true);
        const edit = h.pipeline.getEditSession();
        assert.ok(edit);
        assert.equal(edit.rowId, 'a');
        assert.equal(edit.sourceIndex, 0);
        assert.equal(edit.initialValue, 2);
        h.pipeline.destroy();
    });

    test('logical group navigation expands, enters, focuses parent and collapses with RTL and ordinary-cell fallback', () => {
        const h = harness(true);
        h.pipeline.initialize();
        const root = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setFocusedDisplayCell({
            row: { kind: 'node', key: root.key },
            colId: '__next_grid_group__',
        });
        assert.equal(h.pipeline.handleHierarchyKey('ArrowRight'), true);
        assert.equal(h.pipeline.getHierarchyCounts()!.visibleNodes, 3);
        assert.equal(h.pipeline.handleHierarchyKey('ArrowRight'), true);
        const childFocus = h.pipeline.getFocusPosition();
        assert.ok(childFocus?.kind === 'cell' && childFocus.displayIndex === 1);
        assert.equal(h.pipeline.handleHierarchyKey('ArrowLeft'), true);
        const focus = h.pipeline.getFocusPosition();
        assert.ok(focus?.kind === 'cell' && focus.rowId === 'root');
        assert.equal(h.pipeline.handleHierarchyKey(' '), true);
        assert.equal(h.pipeline.getHierarchyCounts()!.visibleNodes, 2);
        const reflow = h.columns.prepareReflow({
            ...h.columns.getLayoutSnapshot().context,
            direction: 'rtl',
        });
        assert.ok(reflow);
        h.columns.commitPrepared(reflow);
        assert.equal(h.pipeline.handleHierarchyKey('ArrowLeft'), true);
        assert.equal(h.pipeline.getHierarchyCounts()!.visibleNodes, 3);
        assert.equal(h.pipeline.handleHierarchyKey('Enter'), true);
        assert.equal(h.pipeline.getHierarchyCounts()!.visibleNodes, 2);
        h.pipeline.setFocusedCell({ row: { rowId: 'root' }, colId: 'amount' });
        assert.equal(h.pipeline.handleHierarchyKey('ArrowLeft'), false);
        h.pipeline.destroy();
    });

    test('synthetic formatted copy uses only the aggregate formatter, raw bypasses it, and failed formatting preserves state', () => {
        const h = harness(false, false, true);
        h.pipeline.initialize();
        let calls = 0;
        let fail = false;
        h.pipeline.setHierarchyOptions({
            rowGrouping: { columns: ['team'] },
            grandTotal: true,
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            aggregateFormatter: (params) => {
                calls++;
                if (fail) throw new Error('aggregate copy failed');
                return `sum=${params.value}`;
            },
        });
        const clipboard = new GridClipboardController({
            root: new EventTarget() as unknown as HTMLElement,
            commands: h.pipeline,
            columns: h.columns,
            values: h.values,
            config: { maxCells: 100, maxTextLength: 10_000, copyMode: 'formatted' },
        });
        const group = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setFocusedDisplayCell({
            row: { kind: 'node', key: group.key },
            colId: 'amount',
        });
        const versions = h.pipeline.getVersions();
        const state = h.pipeline.getState();
        assert.equal(clipboard.getText(), 'sum=6');
        assert.equal(calls, 1);
        assert.equal(clipboard.getText({ raw: true }), '6');
        assert.equal(calls, 1);
        fail = true;
        assert.throws(() => clipboard.getText(), /aggregate copy failed/);
        assert.deepEqual(h.pipeline.getState(), state);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        clipboard.destroy();
        h.pipeline.destroy();
    });

    test('hierarchy clipboard copies synthetic labels and aggregates without leaf callbacks, and mixed paste/delete/fill reject before setters', () => {
        let setters = 0;
        const h = harness(
            false,
            false,
            true,
            (params) => {
                setters++;
                return { ...params.data, amount: Number(params.newValue) };
            },
            false,
            { cellSelection: { mode: 'range' }, fill: {} },
        );
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const clipboard = new GridClipboardController({
            root: new EventTarget() as unknown as HTMLElement,
            commands: h.pipeline,
            columns: h.columns,
            values: h.values,
            config: { maxCells: 100, maxTextLength: 10_000, copyMode: 'formatted' },
        });
        const groupAddress = { kind: 'node' as const, key: h.pipeline.getDisplayedRowNode(0)!.key };
        const totalAddress = { kind: 'node' as const, key: h.pipeline.getDisplayedRowNode(5)!.key };
        h.pipeline.setFocusedDisplayCell({ row: groupAddress, colId: '__next_grid_group__' });
        const getter = h.values.getValue;
        const formatter = h.values.formatValue;
        h.values.getValue = (): never => {
            throw new Error('Synthetic leaf getter');
        };
        h.values.formatValue = (): never => {
            throw new Error('Synthetic leaf formatter');
        };
        assert.equal(clipboard.getText(), 'A');
        h.pipeline.setFocusedDisplayCell({ row: groupAddress, colId: 'amount' });
        assert.equal(clipboard.getText(), '6');
        h.pipeline.setFocusedDisplayCell({ row: totalAddress, colId: 'amount' });
        assert.equal(clipboard.getText({ raw: true }), '14');
        h.values.getValue = getter;
        h.values.formatValue = formatter;
        h.pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: '__next_grid_group__' },
            { row: { displayIndex: 5 }, colId: 'amount' },
        );
        const matrix = decodeTsv(clipboard.getText()!, 100, 10_000);
        assert.deepEqual(matrix[0], ['A', '', '', '6']);
        assert.deepEqual(matrix[1], ['', 'a', 'A', '2']);
        assert.equal(matrix[5].at(-1), '14');
        const before = h.pipeline.getVersions();
        assert.equal(clipboard.pasteText('99')?.status, 'unavailable');
        assert.equal(clipboard.delete()?.status, 'unavailable');
        assert.equal(setters, 0);
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.throws(
            () =>
                h.pipeline.fillCells(
                    {
                        start: { row: { displayIndex: 1 }, colId: 'amount' },
                        end: { row: { displayIndex: 1 }, colId: 'amount' },
                    },
                    {
                        start: { row: { displayIndex: 1 }, colId: 'amount' },
                        end: { row: { displayIndex: 4 }, colId: 'amount' },
                    },
                ),
            /synthetic|unavailable/,
        );
        assert.equal(setters, 0);
        assert.deepEqual(h.pipeline.getVersions(), before);
        clipboard.destroy();
        h.pipeline.destroy();
    });

    test('ordinary toggle does not serialize accumulated expansion paths', (t) => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.setRowData(
            Array.from({ length: 12 }, (_, index) => ({
                id: `row-${index}`,
                team: `Team-${index}`,
                amount: index,
            })),
        );
        const keys = Array.from(
            { length: 12 },
            (_, index) => h.pipeline.getDisplayedRowNode(index)!.key,
        );
        for (const key of keys.slice(0, 8))
            h.pipeline.setGroupExpanded({ kind: 'node', key }, true);
        const ids = h.count.ids;
        const from = t.mock.method(Array, 'from');
        h.pipeline.setGroupExpanded({ kind: 'node', key: keys[8] }, true);
        const enumerations = from.mock.calls.filter(
            ({ arguments: args }) =>
                Object.prototype.toString.call(args[0]) === '[object Generator]',
        ).length;
        from.mock.restore();
        assert.equal(
            enumerations,
            0,
            'routine change/event detection must not enumerate expansion snapshots',
        );
        assert.equal(h.count.ids, ids);
        const state = h.pipeline.getState().hierarchy;
        assert.ok(state.mode !== 'flat');
        assert.equal(state.expansion.overrides.length, 9);
        h.pipeline.destroy();
        assert.equal(state.expansion.overrides.length, 9);
    });

    test('mixed utility-column writes reject before any earlier value setter', () => {
        let setters = 0;
        const h = harness(false, false, false, (params) => {
            setters++;
            return { ...params.data, amount: Number(params.newValue) };
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.pipeline.moveColumn('__next_grid_group__', 3, 'api');
        const before = h.pipeline.getVersions();
        const result = h.pipeline.applyCellChanges([
            { cell: { row: { rowId: 'a' }, colId: 'amount' }, newValue: 99 },
            { cell: { row: { rowId: 'a' }, colId: '__next_grid_group__' }, newValue: 99 },
        ]);
        assert.equal(result.status, 'readonly');
        assert.equal(setters, 0);
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.amount, 2);
        h.pipeline.destroy();
    });

    test('display cell writes resolve real hierarchy leaves and reject a mixed synthetic batch before setters', () => {
        let setters = 0;
        const h = harness(false, false, true, (params) => {
            setters++;
            return { ...params.data, amount: Number(params.newValue) };
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const versions = h.pipeline.getVersions();
        const result = h.pipeline.applyCellChanges([
            { cell: { row: { displayIndex: 1 }, colId: 'amount' }, newValue: 9 },
            { cell: { row: { displayIndex: 0 }, colId: 'amount' }, newValue: 10 },
        ]);
        assert.equal(result.status, 'unavailable');
        assert.equal(setters, 0);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        const applied = h.pipeline.applyCellChanges([
            { cell: { row: { displayIndex: 1 }, colId: 'amount' }, newValue: 9 },
        ]);
        assert.equal(applied.status, 'applied');
        assert.equal(h.pipeline.getRowModel().getSourceRow(0)!.amount, 9);
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)!.amount, 4);
        h.pipeline.destroy();
    });

    test('cell-range APIs canonicalize group, data and total endpoints without synthesizing row IDs', () => {
        const h = harness(false, false, true, undefined, false, {
            cellSelection: { mode: 'range' },
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const group = h.pipeline.getDisplayedRowNode(0)!;
        const total = h.pipeline.getDisplayedRowNode(5)!;
        assert.equal(
            h.pipeline.setCellRange(
                { row: { kind: 'node', key: group.key }, colId: '__next_grid_group__' },
                { row: { kind: 'node', key: total.key }, colId: 'amount' },
            ),
            true,
        );
        const range = h.pipeline.getSelectionState().ranges[0];
        assert.equal(range.rows.kind, 'hierarchy');
        assert.equal(range.anchor.kind, 'node');
        assert.equal(range.focus.kind, 'node');
        assert.equal(h.pipeline.getSelectionModel()!.isDisplayCellSelected(3, 'id'), true);
        assert.equal(
            h.pipeline.setCellRange(
                { row: { rowId: 'a' }, colId: 'id' },
                { row: { displayIndex: 4 }, colId: 'amount' },
            ),
            true,
        );
        assert.equal(h.pipeline.getSelectionState().ranges[0].anchor.kind, 'node');
        h.pipeline.collapseAllGroups();
        assert.deepEqual(h.pipeline.getSelectionState().ranges, []);
        h.pipeline.selectAllCells();
        assert.equal(h.pipeline.getSelectionState().ranges[0].rows.kind, 'hierarchy');
        assert.equal(h.pipeline.getSelectionModel()!.isDisplayCellSelected(2, 'amount'), true);
        h.pipeline.destroy();
    });

    test('cell gestures can start on synthetic nodes, extend through data and never cascade row selection', () => {
        const h = harness(false, false, true, undefined, false, {
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        assert.equal(
            h.pipeline.canStartCellRange({ displayIndex: 0, colId: '__next_grid_group__' }, false),
            true,
        );
        assert.equal(h.pipeline.selectCellFromUi(0, '__next_grid_group__', 'replace', true), true);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        assert.deepEqual(h.pipeline.getCellGestureAnchor({ displayIndex: 5, colId: 'id' }), {
            displayIndex: 0,
            colId: '__next_grid_group__',
            rangeId: h.pipeline.getSelectionState().ranges[0].rangeId,
        });
        assert.equal(h.pipeline.selectCellFromUi(4, 'amount', 'extend', true), true);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        assert.equal(h.pipeline.getSelectionModel()!.isDisplayCellSelected(3, 'amount'), true);
        const focus = h.pipeline.getFocusPosition();
        assert.ok(focus?.kind === 'cell' && focus.rowId === 'c');
        h.pipeline.selectCellFromUi(1, 'amount', 'replace', true);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
        h.pipeline.selectCellFromUi(5, 'amount', 'add', true);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
        assert.equal(h.pipeline.getFocusPosition()?.kind, 'cell');
        h.pipeline.destroy();
    });

    test('retained hierarchy selection passes a lazy identity cohort without changing selection', (context) => {
        const h = harness(false, false, true, undefined, false, {
            rowSelection: { mode: 'multiple', retainHiddenSelection: true },
        });
        h.pipeline.initialize();
        h.pipeline.selectAllRows('filtered');
        const selection = h.pipeline.getSelectionState();
        const versions = h.pipeline.getVersions();
        const identity = h.pipeline.getIdentityModel();
        const retain = identity.retainSourceIndices.bind(identity);
        const cohorts: Iterable<number>[] = [];
        context.mock.method(identity, 'retainSourceIndices', (indices: Iterable<number>): void => {
            cohorts.push(indices);
            retain(indices);
        });
        h.events.length = 0;
        h.pipeline.expandAllGroups();
        h.pipeline.collapseAllGroups();
        assert.equal(h.pipeline.getIdentityModel(), identity);
        assert.deepEqual(h.pipeline.getSelectionState(), selection);
        assert.equal(h.pipeline.getVersions().selectionVersion, versions.selectionVersion);
        assert.equal(h.pipeline.getVersions().transactionVersion, versions.transactionVersion + 2);
        assert.equal(h.events.filter((event) => event.type === 'selectionChanged').length, 0);
        assert.equal(h.events.filter((event) => event.type === 'hierarchyChanged').length, 2);
        assert.equal(cohorts.length, 2);
        for (const cohort of cohorts) {
            assert.equal(Array.isArray(cohort), false);
            assert.deepEqual([...cohort], [0, 1, 2]);
        }
        h.pipeline.destroy();
    });

    test('row select-all uses eligible source membership, page ranks and not synthetic or collapsed nodes', () => {
        const h = harness(false, false, true, undefined, false, {
            rowSelection: { mode: 'multiple', retainHiddenSelection: true },
        });
        h.pipeline.initialize();
        h.pipeline.selectAllRows('page');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, []);
        h.pipeline.selectAllRows('filtered');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a', 'b', 'c']);
        assert.equal(h.pipeline.getRowSelectionSummary().checked, true);
        h.pipeline.expandAllGroups();
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 2 } },
            'api',
        );
        h.pipeline.selectAllRows('page');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
        assert.equal(h.pipeline.getRowSelectionSummary().mixed, true);
        h.pipeline.applyStatePatch(
            {
                version: 1,
                filters: { team: { type: 'text', operator: 'equals', value: 'B' } },
                pagination: { enabled: false, page: 0, pageSize: 2 },
            },
            'api',
        );
        h.pipeline.toggleFilteredRowSelection();
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a', 'c']);
        assert.equal(h.pipeline.getRowSelectionSummary().checked, true);
        h.pipeline.toggleFilteredRowSelection();
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a']);
        h.pipeline.selectAllRows('filtered');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['c']);
        h.pipeline.selectAllRows('all');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a', 'b', 'c']);
        h.pipeline.applyStatePatch({ version: 1, quickFilter: 'no match' }, 'api');
        assert.equal(h.pipeline.getRowSelectionSummary().disabled, true);
        h.pipeline.destroy();
    });

    test('tree filtered select-all excludes real ancestors retained only for navigation', () => {
        const h = harness(true, false, false, undefined, false, {
            rowSelection: { mode: 'multiple' },
        });
        h.pipeline.initialize();
        h.pipeline.applyStatePatch({ version: 1, quickFilter: 'grand' }, 'api');
        h.pipeline.selectAllRows('filtered');
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['grand']);
        assert.equal(h.pipeline.getRowSelectionSummary().checked, true);
        h.pipeline.destroy();
    });

    test('row shift selection follows hierarchical display order and skips synthetic rows', () => {
        const h = harness(false, false, true, undefined, false, {
            rowSelection: { mode: 'multiple' },
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        assert.equal(h.pipeline.selectRowFromUi(0, 'amount', 'replace'), false);
        assert.equal(h.pipeline.selectRowFromUi(1, 'amount', 'replace'), true);
        assert.equal(h.pipeline.selectRowFromUi(4, 'amount', 'extend'), true);
        assert.deepEqual(h.pipeline.getSelectionState().rowIds, ['a', 'b', 'c']);
        assert.equal(h.pipeline.selectRowFromUi(5, 'amount', 'toggle'), false);
        h.pipeline.destroy();
    });

    test('generated source epoch replacement drops data endpoints but preserves surviving purely structural ranges', () => {
        const h = harness(false, false, false, undefined, false, {
            cellSelection: { mode: 'range' },
            rowIdentity: { kind: 'generated', strategy: 'index' },
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const model = h.pipeline.getSelectionModel()!;
        const group = h.pipeline.getDisplayedRowNode(0)!;
        const data = h.pipeline.getDisplayedRowNode(1)!;
        const base = {
            rows: { kind: 'hierarchy' as const, schemaKey: JSON.stringify(['group', ['team']]) },
            colIds: ['amount'],
            anchor: {
                kind: 'node' as const,
                node: { kind: 'node' as const, key: group.key },
                colId: 'amount',
            },
        };
        h.pipeline.applySelectionState({
            version: 2,
            rowIdentity: model.getSnapshot().rowIdentity,
            rowIds: [],
            ranges: [
                {
                    ...base,
                    rangeId: 'data',
                    focus: { kind: 'node', node: { kind: 'node', key: data.key }, colId: 'amount' },
                },
                { ...base, rangeId: 'group', focus: base.anchor },
            ],
        });
        const epoch = h.pipeline.getIdentityModel().getDataEpoch();
        h.pipeline.applyRowTransaction({ add: [{ id: 'new', team: 'A', amount: 7 }] });
        assert.notEqual(h.pipeline.getIdentityModel().getDataEpoch(), epoch);
        assert.deepEqual(
            model.getSnapshot().ranges.map((range) => range.rangeId),
            ['group'],
        );
        assert.equal(model.isDisplayCellSelected(0, 'amount'), true);
        h.pipeline.destroy();
    });

    test('the real selection owner reconciles row IDs on collapse with the accepted hidden-selection policy and no source reads', () => {
        for (const retainHiddenSelection of [false, true]) {
            const h = harness(false, false, false, undefined, false, {
                rowSelection: { mode: 'multiple', retainHiddenSelection },
                cellSelection: { mode: 'range' },
            });
            h.pipeline.initialize();
            const model = h.pipeline.getSelectionModel();
            assert.ok(model);
            assert.equal(model.getSnapshot().version, 2);
            h.pipeline.expandAllGroups();
            h.pipeline.applySelectionState({
                version: 2,
                rowIdentity: { kind: 'stable' },
                rowIds: ['a', 'c'],
                ranges: [],
            });
            const root = h.pipeline.getDisplayedRowNode(0)!;
            const before = model.getSnapshot();
            const source = h.pipeline.getRowModel();
            const read = source.getSourceRow;
            source.getSourceRow = (): never => {
                throw new Error('Selection collapse source read');
            };
            h.events.length = 0;
            h.count.scheduled = 0;
            h.failure.preflight = true;
            assert.throws(
                () => h.pipeline.setGroupExpanded({ kind: 'node', key: root.key }, false),
                /preflight failed/,
            );
            assert.equal(model.getSnapshot(), before);
            assert.equal(h.events.length, 0);
            h.failure.preflight = false;
            h.pipeline.setGroupExpanded({ kind: 'node', key: root.key }, false);
            assert.equal(h.pipeline.getSelectionModel(), model);
            assert.deepEqual(
                model.getSnapshot().rowIds,
                retainHiddenSelection ? ['a', 'c'] : ['c'],
            );
            assert.equal(h.count.scheduled, 1);
            assert.equal(
                h.events.filter((event) => event.type === 'selectionChanged').length,
                retainHiddenSelection ? 0 : 1,
            );
            source.getSourceRow = read;
            h.pipeline.destroy();
        }
    });

    test('real hierarchy ranges restore with rows/columns as one candidate, survive round-trip and drop hidden endpoints independently of retained row IDs', () => {
        const h = harness(false, false, false, undefined, false, {
            rowSelection: { mode: 'multiple', retainHiddenSelection: true },
            cellSelection: { mode: 'range' },
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const model = h.pipeline.getSelectionModel();
        assert.ok(model);
        const first = h.pipeline.getDisplayedRowNode(0)!;
        const last = h.pipeline.getDisplayedRowNode(3)!;
        const schemaKey = JSON.stringify(['group', ['team']]);
        const selection = {
            version: 2 as const,
            rowIdentity: { kind: 'stable' as const },
            rowIds: ['a'],
            ranges: [
                {
                    rangeId: 'node-range',
                    rows: { kind: 'hierarchy' as const, schemaKey },
                    colIds: ['__next_grid_group__'],
                    anchor: {
                        kind: 'node' as const,
                        node: { kind: 'node' as const, key: first.key },
                        colId: '__next_grid_group__',
                    },
                    focus: {
                        kind: 'node' as const,
                        node: { kind: 'node' as const, key: last.key },
                        colId: '__next_grid_group__',
                    },
                },
            ],
        };
        h.pipeline.applySelectionState(selection);
        assert.equal(model.isDisplayCellSelected(2, '__next_grid_group__'), true);
        const saved = h.pipeline.getState();
        h.pipeline.setHierarchyOptions(false);
        assert.equal(model.getSnapshot().version, 1);
        assert.equal(model.getSnapshot().ranges.length, 0);
        assert.deepEqual(model.getSnapshot().rowIds, ['a']);
        const flat = h.pipeline.getState();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        h.failure.preflight = true;
        assert.throws(() => h.pipeline.applyStatePatch(saved, 'stateRestore'), /preflight failed/);
        assert.deepEqual(h.pipeline.getState(), flat);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.failure.preflight = false;
        h.pipeline.applyStatePatch(saved, 'stateRestore');
        assert.equal(h.pipeline.getSelectionModel(), model);
        assert.deepEqual(model.getSnapshot(), saved.selection);
        assert.equal(model.isDisplayCellSelected(2, '__next_grid_group__'), true);
        h.pipeline.applyStatePatch({ version: 1, quickFilter: 'no data match' }, 'api');
        assert.deepEqual(model.getSnapshot().rowIds, ['a']);
        assert.deepEqual(model.getSnapshot().ranges, []);
        h.pipeline.destroy();
    });

    test('invalid initial selection is rejected before installing hierarchy or its generated column', () => {
        const h = harness(false, false, false, undefined, false, {
            rowSelection: { mode: 'multiple' },
            initialSelection: {
                version: 2,
                rowIdentity: { kind: 'stable' },
                rowIds: ['missing'],
                ranges: [],
            },
        });
        assert.throws(() => h.pipeline.initialize(), /Unknown selected row/);
        assert.equal(h.pipeline.getSelectionModel(), null);
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        assert.equal(h.columns.hasColumn('__next_grid_group__'), false);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('hierarchy focus is structural for synthetic cells, real-data focus uses actual IDs and collapse reconciles atomically without source reads', () => {
        const h = harness(true);
        h.pipeline.initialize();
        const root = h.pipeline.getDisplayedRowNode(0)!;
        h.pipeline.setGroupExpanded({ kind: 'node', key: root.key }, true);
        const child = h.pipeline.getDisplayedRowNode(1)!;
        h.pipeline.setFocusedDisplayCell({
            row: { kind: 'node', key: child.key },
            colId: '__next_grid_group__',
        });
        const before = h.pipeline.getFocusPosition();
        if (before?.kind !== 'cell' || before.node) assert.fail('Expected real child focus');
        assert.equal(before.rowId, 'child');
        assert.equal(before.displayIndex, 1);
        const source = h.pipeline.getRowModel();
        const read = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Collapse source read');
        };
        h.events.length = 0;
        h.count.scheduled = 0;
        h.failure.preflight = true;
        assert.throws(
            () => h.pipeline.setGroupExpanded({ kind: 'node', key: root.key }, false),
            /preflight failed/,
        );
        assert.equal(h.pipeline.getFocusPosition(), before);
        assert.equal(h.events.length, 0);
        h.failure.preflight = false;
        h.pipeline.setGroupExpanded({ kind: 'node', key: root.key }, false);
        const after = h.pipeline.getFocusPosition();
        if (after?.kind !== 'cell' || after.node) assert.fail('Expected real parent focus');
        assert.equal(after.rowId, 'root');
        assert.equal(after.displayIndex, 0);
        assert.equal(h.count.scheduled, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['hierarchyChanged', 'focusChanged', 'stateChanged', 'modelUpdated'],
        );
        source.getSourceRow = read;
        h.pipeline.destroy();
        assert.equal(
            Reflect.get(Reflect.get(h.pipeline, 'navigationCommands'), 'focusHierarchy'),
            null,
        );

        const groups = harness();
        groups.pipeline.initialize();
        const group = groups.pipeline.getDisplayedRowNode(0)!;
        groups.pipeline.setFocusedDisplayCell({
            row: { kind: 'node', key: group.key },
            colId: '__next_grid_group__',
        });
        const focus = groups.pipeline.getFocusPosition();
        if (focus?.kind !== 'cell' || !focus.node) assert.fail('Expected structural focus');
        assert.equal(Object.prototype.hasOwnProperty.call(focus, 'rowId'), false);
        assert.deepEqual(focus.node.key, group.key);
        groups.pipeline.setColumnWidth('amount', 230, 'api');
        assert.equal(groups.pipeline.getFocusPosition(), focus);
        groups.pipeline.destroy();
    });

    test('hierarchy source addressing follows displayed ranks and filtered focus falls back to a new explicit target', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        assert.equal(h.pipeline.resolveRowId('a'), 1);
        assert.equal(h.pipeline.setFocusedCell({ row: { rowId: 'a' }, colId: 'amount' }), true);
        assert.deepEqual(h.pipeline.getFocusPosition(), {
            kind: 'cell',
            rowId: 'a',
            colId: 'amount',
            displayIndex: 1,
        });
        h.pipeline.applyStatePatch({ version: 1, quickFilter: 'not present' }, 'api');
        assert.equal(h.pipeline.getFocusPosition(), null);
        assert.equal(h.pipeline.resolveRowId('a'), undefined);
        h.pipeline.destroy();
    });

    test('tree input-kind changes require explicit source replacement in both directions, even while display is disabled', () => {
        for (const nested of [false, true]) {
            const h = harness(nested);
            h.pipeline.initialize();
            if (!nested)
                h.pipeline.setHierarchyOptions({
                    treeData: { getDataPath: (row: Row): readonly string[] => [row.id] },
                });
            let callbacks = 0;
            const options = nested
                ? {
                      treeData: {
                          getDataPath: (row: Row): readonly string[] => {
                              callbacks++;
                              return [row.id];
                          },
                      },
                  }
                : {
                      treeData: {
                          getTreeKey: (row: Row): string => {
                              callbacks++;
                              return row.id;
                          },
                          getChildren: (row: Row): readonly Row[] | undefined => {
                              callbacks++;
                              return row.children;
                          },
                      },
                  };
            const source = h.pipeline.getRowModel();
            const identity = h.pipeline.getIdentityModel();
            const state = h.pipeline.getState();
            const counts = h.pipeline.getHierarchyCounts();
            const versions = h.pipeline.getVersions();
            h.events.length = 0;
            assert.throws(() => h.pipeline.setHierarchyOptions(options), /input kind.*setRowData/i);
            assert.equal(callbacks, 0);
            assert.equal(h.pipeline.getRowModel(), source);
            assert.equal(h.pipeline.getIdentityModel(), identity);
            assert.equal(h.pipeline.getGroupingState(), state.hierarchy);
            assert.equal(h.columns.getColumnState(), state.columns);
            assert.equal(h.pipeline.getHierarchyCounts(), counts);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.equal(h.events.length, 0);
            h.pipeline.setHierarchyOptions({ rowGrouping: { columns: ['team'] } });
            const grouped = h.pipeline.getVersions();
            h.events.length = 0;
            assert.throws(() => h.pipeline.setHierarchyOptions(options), /input kind.*setRowData/i);
            assert.equal(callbacks, 0);
            assert.equal(h.pipeline.getGroupingState().mode, 'group');
            assert.deepEqual(h.pipeline.getVersions(), grouped);
            assert.equal(h.events.length, 0);
            h.pipeline.setHierarchyOptions(false);
            const flat = h.pipeline.getVersions();
            h.events.length = 0;
            assert.throws(() => h.pipeline.setHierarchyOptions(options), /input kind.*setRowData/i);
            assert.equal(callbacks, 0);
            assert.deepEqual(h.pipeline.getVersions(), flat);
            assert.equal(h.events.length, 0);
            h.pipeline.setRowData([
                {
                    id: 'fresh',
                    team: 'N',
                    amount: 1,
                    ...(nested ? {} : { children: [{ id: 'new-child', team: 'N', amount: 2 }] }),
                },
            ]);
            h.pipeline.setHierarchyOptions(options);
            assert.equal(h.pipeline.getRowModel().getSourceRowCount(), nested ? 1 : 2);
            assert.equal(h.pipeline.getGroupingState().mode, 'tree');
            assert.ok(callbacks > 0);
            h.pipeline.destroy();
        }
    });

    test('runtime registry equality is callback-free and replacing a reducer changes values without authored state events', () => {
        const h = harness();
        h.pipeline.initialize();
        const compute = (): number => 11;
        const options = {
            rowGrouping: { columns: ['team'] },
            aggregateFunctions: { custom: { compute } },
            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
            grandTotal: true,
        };
        h.pipeline.setHierarchyOptions(options);
        const source = h.pipeline.getRowModel();
        const read = source.getSourceRow;
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        source.getSourceRow = (): never => {
            throw new Error('Registry no-op source read');
        };
        h.pipeline.setHierarchyOptions({ ...options, aggregateFunctions: { custom: { compute } } });
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        assert.throws(
            () => h.pipeline.setHierarchyOptions({ ...options, aggregateFunctions: {} }),
            /custom|aggregate/i,
        );
        source.getSourceRow = read;
        h.pipeline.setHierarchyOptions({
            ...options,
            aggregateFunctions: { custom: { compute: (): number => 42 } },
        });
        const total = h.pipeline.getDisplayedRowNode(
            h.pipeline.getHierarchyCounts()!.pageNodes - 1,
        )!;
        if (total.kind !== 'aggregate') assert.fail('Expected total');
        assert.equal(total.values.amount, 42);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['modelUpdated'],
        );
        h.pipeline.destroy();
    });

    test('a failed runtime installation does not authorize a later serialized tree restore', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        const options = { treeData: { getDataPath: (row: Row): readonly string[] => [row.id] } };
        const normalized = normalizeHierarchyOptions(options, h.columns, 'client', null);
        if (normalized.mode === 'flat') assert.fail('Expected tree');
        h.failure.geometry = true;
        assert.throws(() => h.pipeline.setHierarchyOptions(options), /geometry failed/);
        h.failure.geometry = false;
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    { version: 4, hierarchy: normalized.state },
                    'stateRestore',
                ),
            /runtime adapter/i,
        );
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('flat refresh updates dormant tree keys without re-ingesting stale nested collections', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        h.pipeline.setRowData([
            {
                id: 'parent',
                team: 'P',
                amount: 5,
                children: [{ id: 'child', team: 'P', amount: 2 }],
            },
        ]);
        let prefix = 'Old';
        const options = {
            treeData: {
                getTreeKey: (row: Row): string => `${prefix} ${row.id}`,
                getChildren: (row: Row): readonly Row[] | undefined => {
                    if (h.failure.children) throw new Error('Re-ingested stale children');
                    return row.children;
                },
            },
        };
        h.pipeline.setHierarchyOptions(options);
        h.pipeline.applyRowTransaction({ remove: ['child'] });
        h.pipeline.setHierarchyOptions(false);
        prefix = 'New';
        h.failure.children = true;
        h.pipeline.refreshRows();
        h.pipeline.setHierarchyOptions(options);
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 1);
        assert.deepEqual(h.pipeline.getDisplayedRowNode(0)!.key.path, [
            encodeHierarchyKey('New parent'),
        ]);
        h.pipeline.destroy();
    });

    test('installing or changing tree source ownership clears incompatible source history, but hiding tree display does not', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        h.pipeline.applyRowTransaction({
            update: [{ rowId: 'a', data: { id: 'a', team: 'A', amount: 3 } }],
        });
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.events.length = 0;
        const getDataPath = (row: Row): readonly string[] => [row.team, row.id];
        h.pipeline.setHierarchyOptions({ treeData: { getDataPath } });
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        const effect = h.events.find((event) => event.type === 'historyChanged');
        if (effect?.type !== 'historyChanged') assert.fail('Missing history effect');
        assert.equal(effect.reason, 'dataChange');
        h.pipeline.applyRowTransaction({ remove: ['b'] });
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.pipeline.setHierarchyOptions(false);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.pipeline.setHierarchyOptions({ treeData: { getDataPath } });
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        h.pipeline.setHierarchyOptions({
            treeData: { getDataPath: (row: Row): readonly string[] => [row.id] },
        });
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        assert.equal(h.pipeline.undo().status, 'empty');
        h.pipeline.destroy();
    });

    test('full v4 restores flat/group/tree modes with installed callbacks and shared source ownership', () => {
        const h = harness();
        h.pipeline.initialize();
        const options = {
            rowGrouping: {
                columns: ['team'],
                keyGetter: ({ data }: { data: Row }): string => `Key ${data.team}`,
            },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            defaultExpandedDepth: 'all' as const,
            grandTotal: true,
        };
        h.pipeline.setHierarchyOptions(options);
        const group = h.pipeline.getState();
        const key = h.pipeline.getDisplayedRowNode(0)!.key;
        h.pipeline.setHierarchyOptions({
            treeData: { getDataPath: (row: Row): readonly string[] => ['All', row.id] },
            defaultExpandedDepth: 'all',
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        });
        const tree = h.pipeline.getState();
        const source = h.pipeline.getRowModel();
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        h.pipeline.applyStatePatch(group, 'stateRestore');
        assert.equal(h.pipeline.getGroupingState().mode, 'group');
        assert.deepEqual(h.pipeline.getDisplayedRowNode(0)!.key, key);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 6);
        assert.equal(h.pipeline.getRowModel(), source);
        h.pipeline.applyStatePatch(tree, 'stateRestore');
        assert.equal(h.pipeline.getGroupingState().mode, 'tree');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        h.pipeline.setHierarchyOptions(false);
        h.pipeline.applyStatePatch(group, 'stateRestore');
        assert.equal(h.pipeline.getGroupingState().mode, 'group');
        assert.deepEqual(h.pipeline.getDisplayedRowNode(0)!.key, key);
        h.pipeline.setHierarchyOptions(false);
        h.pipeline.applyStatePatch(tree, 'stateRestore');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        assert.equal(h.pipeline.getRowModel(), source);
        h.pipeline.destroy();
    });

    test('v4 group restore can activate canonical keys while tree restore requires an installed adapter before callbacks', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        const normalized = normalizeHierarchyOptions(
            {
                rowGrouping: { columns: ['team'] },
                valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            },
            h.columns,
            'client',
            null,
        );
        if (normalized.mode === 'flat') assert.fail('Expected group');
        const source = h.pipeline.getRowModel();
        const read = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Source before runtime validation');
        };
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    { version: 4, hierarchy: { ...normalized.state, mode: 'tree', columns: [] } },
                    'stateRestore',
                ),
            /runtime adapter/i,
        );
        assert.equal(h.events.length, 0);
        source.getSourceRow = read;
        h.pipeline.applyStatePatch({ version: 4, hierarchy: normalized.state }, 'stateRestore');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        h.pipeline.destroy();
    });

    test('runtime grouping activates from flat, rolls back late failures and accepts equivalent options without callbacks', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        const source = h.pipeline.getRowModel();
        const identity = h.pipeline.getIdentityModel();
        const columns = h.columns.getColumnState();
        const versions = h.pipeline.getVersions();
        const options = {
            rowGrouping: { columns: ['team'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            grandTotal: true,
        };
        h.failure.preflight = true;
        assert.throws(() => h.pipeline.setHierarchyOptions(options), /preflight failed/);
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        assert.equal(h.columns.getColumnState(), columns);
        assert.equal(h.pipeline.getRowModel(), source);
        assert.equal(h.pipeline.getIdentityModel(), identity);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.failure.preflight = false;
        h.pipeline.setHierarchyOptions(options);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 3);
        assert.equal(h.pipeline.getSelectionState().version, 2);
        h.pipeline.setGroupExpanded(
            { kind: 'node', key: h.pipeline.getDisplayedRowNode(0)!.key },
            true,
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 5);
        const state = h.pipeline.getGroupingState();
        const counts = h.pipeline.getHierarchyCounts();
        const accepted = h.pipeline.getVersions();
        h.events.length = 0;
        h.count.scheduled = 0;
        const read = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Equivalent options source callback');
        };
        h.pipeline.setHierarchyOptions({
            ...options,
            rowGrouping: { columns: ['team'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        });
        assert.equal(h.pipeline.getGroupingState(), state);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), accepted);
        assert.equal(h.events.length, 0);
        assert.equal(h.count.scheduled, 0);
        source.getSourceRow = read;
        h.pipeline.setHierarchyOptions(false);
        const flatVersions = h.pipeline.getVersions();
        h.events.length = 0;
        h.pipeline.setHierarchyOptions(false);
        assert.deepEqual(h.pipeline.getVersions(), flatVersions);
        assert.equal(h.events.length, 0);
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        h.pipeline.destroy();
    });

    test('setRowGrouping replaces only grouping while retaining accepted aggregate policy and expansion depth', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.setHierarchyOptions({
            rowGrouping: { columns: ['team'] },
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            aggregationScope: 'all',
            groupTotals: true,
            grandTotal: true,
            defaultExpandedDepth: 'all',
        });
        h.pipeline.setRowGrouping({ columns: ['team', 'id'] });
        const state = h.pipeline.getGroupingState();
        if (state.mode !== 'group') assert.fail('Expected grouping');
        assert.deepEqual(state.columns, ['team', 'id']);
        assert.deepEqual(state.valueColumns, [{ colId: 'amount', aggFunc: 'sum' }]);
        assert.equal(state.aggregationScope, 'all');
        assert.equal(state.groupTotals, true);
        assert.equal(state.grandTotal, true);
        assert.equal(state.expansion.defaultExpandedDepth, 'all');
        h.pipeline.setRowGrouping(false);
        assert.equal(h.pipeline.getGroupingState().mode, 'flat');
        h.pipeline.setRowGrouping({ columns: ['team'] });
        assert.equal(h.pipeline.getGroupingState().mode, 'group');
        h.pipeline.destroy();
    });

    test('runtime nested activation stages flattened source and reactivation never re-ingests removed children', () => {
        const h = harness(false, false, false, undefined, true);
        h.pipeline.initialize();
        h.pipeline.setRowData([
            {
                id: 'parent',
                team: 'P',
                amount: 5,
                children: [{ id: 'child', team: 'P', amount: 2 }],
            },
        ]);
        const source = h.pipeline.getRowModel();
        const identity = h.pipeline.getIdentityModel();
        const treeData = {
            getTreeKey: (row: Row): string => row.id,
            getChildren: (row: Row): readonly Row[] | undefined => {
                if (h.failure.children) throw new Error('Stale nested children re-ingested');
                return row.children;
            },
        };
        const options = {
            treeData,
            valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
            grandTotal: true,
            defaultExpandedDepth: 'all' as const,
        };
        h.events.length = 0;
        h.failure.geometry = true;
        assert.throws(() => h.pipeline.setHierarchyOptions(options), /geometry failed/);
        assert.equal(h.pipeline.getRowModel(), source);
        assert.equal(source.getSourceRowCount(), 1);
        assert.equal(h.pipeline.getIdentityModel(), identity);
        assert.equal(h.events.length, 0);
        h.failure.geometry = false;
        h.pipeline.setHierarchyOptions(options);
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 3);
        h.pipeline.applyRowTransaction({ remove: ['child'] });
        h.pipeline.setHierarchyOptions(false);
        h.failure.children = true;
        h.pipeline.setHierarchyOptions(options);
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 1);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        assert.throws(
            () => h.pipeline.setRowGrouping({ columns: ['team'] }),
            /tree|mutually exclusive/i,
        );
        assert.equal(h.pipeline.getGroupingState().mode, 'tree');
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        h.pipeline.destroy();
    });

    test('subtree-replacing cell setter remaps other changed source indices and history never replays setters', () => {
        let setters = 0;
        const h = harness(true, false, false, (params) => {
            setters++;
            return {
                ...params.data,
                amount: Number(params.newValue),
                ...(params.data.id === 'root'
                    ? { children: [{ id: 'replace', team: 'A', amount: 3 }] }
                    : {}),
            };
        });
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.events.length = 0;
        const result = h.pipeline.applyCellChanges([
            { cell: { row: { rowId: 'root' }, colId: 'amount' }, newValue: 20 },
            { cell: { row: { rowId: 'other' }, colId: 'amount' }, newValue: 12 },
        ]);
        if (result.status !== 'applied') assert.fail('Expected edits');
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 3);
        assert.deepEqual(
            result.changes.map((change) => [change.rowId, change.sourceIndex]),
            [
                ['root', 0],
                ['other', 1],
            ],
        );
        const event = h.events.find((item) => item.type === 'cellValuesChanged');
        if (event?.type !== 'cellValuesChanged') assert.fail('Missing cell event');
        assert.deepEqual(event.changes, result.changes);
        for (const change of result.changes)
            assert.equal(
                h.pipeline.getRowModel().getSourceRow(change.sourceIndex)?.id,
                change.rowId,
            );
        assert.equal(setters, 2);
        h.failure.tree = true;
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 4);
        assert.equal(h.pipeline.getRowModel().getSourceRow(3)?.amount, 5);
        h.pipeline.redo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 3);
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)?.amount, 12);
        assert.equal(setters, 2);
        h.pipeline.destroy();
    });

    test('v4 flat restore atomically removes hierarchy/generated column and publishes the ordinary source view', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.setColumnWidth('amount', 219, 'api');
        h.pipeline.expandAllGroups();
        const before = h.pipeline.getState();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.events.length = 0;
        h.count.scheduled = 0;
        h.failure.geometry = true;
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    { version: 4, hierarchy: { mode: 'flat' } },
                    'stateRestore',
                ),
            /geometry failed/,
        );
        assert.equal(h.pipeline.getGroupingState(), before.hierarchy);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.equal(h.columns.getColumnState(), before.columns);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.failure.geometry = false;
        h.pipeline.applyStatePatch({ version: 4, hierarchy: { mode: 'flat' } }, 'stateRestore');
        assert.deepEqual(h.pipeline.getGroupingState(), { mode: 'flat' });
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        assert.equal(h.pipeline.getDisplayedRowNode(0), undefined);
        assert.equal(h.columns.hasColumn('__next_grid_group__'), false);
        assert.equal(h.columns.getColumnById('amount')?.width, 219);
        assert.equal(h.pipeline.getRowModel(), h.source);
        assert.equal(h.source.getDisplayedRowCount(), 3);
        assert.equal(h.pipeline.getSelectionState().version, 1);
        assert.equal(h.count.scheduled, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['columnStateChanged', 'hierarchyChanged', 'stateChanged', 'modelUpdated'],
        );
        h.events.length = 0;
        const after = h.pipeline.getVersions();
        h.pipeline.applyStatePatch({ version: 4, hierarchy: { mode: 'flat' } }, 'stateRestore');
        assert.deepEqual(h.pipeline.getVersions(), after);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('flat display retains authoritative nested ownership for later source transactions and history', () => {
        const h = harness(true);
        h.pipeline.initialize();
        h.pipeline.applyStatePatch({ version: 4, hierarchy: { mode: 'flat' } }, 'stateRestore');
        h.pipeline.applyRowTransaction({ remove: ['child'] });
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        h.pipeline.applyRowTransaction({
            update: [{ rowId: 'other', data: { id: 'other', team: 'B', amount: 12 } }],
        });
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        h.failure.tree = true;
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)?.amount, 5);
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 4);
        h.pipeline.redo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        assert.equal(h.pipeline.getHierarchyCounts(), null);
        h.pipeline.destroy();
    });

    test('late flat transition preflight and disposer failures preserve all accepted owners and mapping', () => {
        const h = harness();
        h.pipeline.initialize();
        const state = h.pipeline.getState();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        const source = h.pipeline.getRowModel();
        const mappingVersion = source.getMappingVersion();
        const processingVersion = source.getAcceptedProcessingVersion();
        h.failure.preflight = true;
        h.failure.dispose = true;
        const patch = {
            version: 4 as const,
            hierarchy: { mode: 'flat' as const },
            sort: [{ colId: 'amount', direction: 'desc' as const }],
            pagination: { enabled: true, page: 9, pageSize: 2 },
        };
        assert.throws(
            () => h.pipeline.applyStatePatch(patch, 'stateRestore'),
            (error: unknown): boolean =>
                error instanceof AggregateError && error.errors.length === 2,
        );
        assert.equal(h.count.disposed, 1);
        assert.equal(h.pipeline.getGroupingState(), state.hierarchy);
        assert.equal(h.columns.getColumnState(), state.columns);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.equal(source.getMappingVersion(), mappingVersion);
        assert.equal(source.getAcceptedProcessingVersion(), processingVersion);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        assert.equal(h.pipeline.getDisplayedRowNode(0)?.kind, 'group');
        h.failure.preflight = false;
        h.failure.dispose = false;
        h.pipeline.applyStatePatch(patch, 'stateRestore');
        assert.equal(h.pipeline.getState().pagination.page, 1);
        assert.equal(source.getDisplayedRowCount(), 1);
        assert.equal(source.getRow(0)?.id, 'a');
        assert.equal(h.count.geometryRows, 1);
        assert.equal(h.count.scheduled, 1);
        h.pipeline.destroy();
    });

    test('explicit source replacement after disabling nested display discards obsolete source sidecars', () => {
        const h = harness(true);
        h.pipeline.initialize();
        h.pipeline.applyStatePatch({ version: 4, hierarchy: { mode: 'flat' } }, 'stateRestore');
        h.failure.tree = true;
        h.pipeline.setRowData([{ id: 'fresh', team: 'F', amount: 1 }]);
        h.pipeline.applyRowTransaction({ add: [{ id: 'new', team: 'N', amount: 2 }] });
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 1);
        h.pipeline.destroy();
    });

    test('complete same-mode v4 restore is a callback-free no-op with stable accepted references', () => {
        for (const tree of [false, true]) {
            const h = harness(tree);
            h.pipeline.initialize();
            h.pipeline.expandAllGroups();
            const state = h.pipeline.getState();
            const restored = structuredClone(state);
            const counts = h.pipeline.getHierarchyCounts();
            const versions = h.pipeline.getVersions();
            h.events.length = 0;
            h.count.scheduled = 0;
            const source = h.pipeline.getRowModel();
            const read = source.getSourceRow;
            source.getSourceRow = (): never => {
                throw new Error('Restore no-op source read');
            };
            h.pipeline.applyStatePatch(restored, 'stateRestore');
            assert.equal(h.pipeline.getGroupingState(), state.hierarchy);
            assert.equal(h.columns.getColumnState(), state.columns);
            assert.equal(h.pipeline.getHierarchyCounts(), counts);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.equal(h.count.scheduled, 0);
            assert.equal(h.events.length, 0);
            source.getSourceRow = read;
            h.pipeline.destroy();
        }
    });

    test('absent expansion overrides normalize to a genuine callback-free restore no-op', () => {
        const h = harness();
        h.pipeline.initialize();
        const state = h.pipeline.getGroupingState();
        if (state.mode !== 'group') assert.fail('Expected grouping');
        const branch = h.pipeline.getDisplayedRowNode(0)!.key;
        if (branch.kind !== 'branch') assert.fail('Expected branch');
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        const source = h.pipeline.getRowModel();
        const read = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Unexpected absent-override reprocessing');
        };
        h.pipeline.applyStatePatch(
            {
                version: 4,
                hierarchy: {
                    ...state,
                    expansion: {
                        ...state.expansion,
                        overrides: [
                            {
                                key: {
                                    ...branch,
                                    kind: 'branch',
                                    path: [encodeHierarchyKey('absent')],
                                },
                                expanded: true,
                            },
                        ],
                    },
                },
            },
            'stateRestore',
        );
        assert.equal(h.pipeline.getGroupingState(), state);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        assert.equal(h.count.scheduled, 0);
        source.getSourceRow = read;
        h.pipeline.destroy();
    });

    test('mixed active hierarchy restore publishes final totals, page and columns atomically', () => {
        const h = harness();
        h.pipeline.initialize();
        const before = h.pipeline.getState();
        if (before.hierarchy.mode !== 'group') assert.fail('Expected grouping');
        const state = {
            ...before,
            hierarchy: {
                ...before.hierarchy,
                grandTotal: true,
                expansion: { defaultExpandedDepth: 'all' as const, overrides: [] },
            },
            columns: {
                version: 1 as const,
                columns: before.columns.columns.map((column) => ({
                    ...column,
                    width: column.colId === 'amount' ? 231 : column.width,
                })),
            },
            pagination: { enabled: true, page: 2, pageSize: 2 },
            sort: [{ colId: 'amount', direction: 'desc' as const }],
        };
        const versions = h.pipeline.getVersions();
        const counts = h.pipeline.getHierarchyCounts();
        h.failure.geometry = true;
        assert.throws(() => h.pipeline.applyStatePatch(state, 'stateRestore'), /geometry failed/);
        assert.equal(h.pipeline.getGroupingState(), before.hierarchy);
        assert.equal(h.columns.getColumnState(), before.columns);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.failure.geometry = false;
        h.pipeline.applyStatePatch(state, 'stateRestore');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 6);
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 2);
        assert.equal(h.pipeline.getState().pagination.page, 2);
        assert.equal(h.columns.getColumnById('amount')?.width, 231);
        const total = h.pipeline.getDisplayedRowNode(1)!;
        if (total.kind !== 'aggregate') assert.fail('Expected grand total on final page');
        assert.equal(total.values.amount, 14);
        assert.equal(h.count.scheduled, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            [
                'columnStateChanged',
                'hierarchyChanged',
                'sortChanged',
                'paginationChanged',
                'stateChanged',
                'modelUpdated',
            ],
        );
        h.pipeline.destroy();
    });

    test('invalid restored hierarchy/columns reject before data callbacks', () => {
        const h = harness();
        h.pipeline.initialize();
        const state = h.pipeline.getState();
        if (state.hierarchy.mode !== 'group') assert.fail('Expected grouping');
        const hierarchy = state.hierarchy;
        const source = h.pipeline.getRowModel();
        source.getSourceRow = (): never => {
            throw new Error('Data callback before shape validation');
        };
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        ...state,
                        hierarchy: {
                            ...hierarchy,
                            valueColumns: [{ colId: 'amount', aggFunc: 'missing' }],
                        },
                    },
                    'stateRestore',
                ),
            /aggregate.*missing|missing.*aggregate/i,
        );
        assert.throws(
            () =>
                h.pipeline.applyStatePatch(
                    {
                        ...state,
                        columns: { version: 1, columns: [] },
                        hierarchy: { ...hierarchy, grandTotal: true },
                    },
                    'stateRestore',
                ),
            /column.*complete|column.*count|complete.*column/i,
        );
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('active schema restore rejects late failure and keeps following expansion/page commands coherent', () => {
        const h = harness();
        h.pipeline.initialize();
        const before = h.pipeline.getState();
        if (before.hierarchy.mode !== 'group') assert.fail('Expected grouping');
        const hierarchy = {
            ...before.hierarchy,
            columns: ['amount'],
            expansion: { defaultExpandedDepth: 'all' as const, overrides: [] },
        };
        h.failure.preflight = true;
        assert.throws(
            () => h.pipeline.applyStatePatch({ version: 4, hierarchy }, 'stateRestore'),
            /preflight failed/,
        );
        assert.equal(h.pipeline.getGroupingState(), before.hierarchy);
        assert.equal(h.events.length, 0);
        h.failure.preflight = false;
        h.pipeline.applyStatePatch({ version: 4, hierarchy }, 'stateRestore');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 6);
        assert.deepEqual(
            h.pipeline.getGroupingState().mode === 'group' && h.pipeline.getGroupingState(),
            hierarchy,
        );
        const source = h.pipeline.getRowModel();
        const read = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Unexpected schema reprocessing');
        };
        assert.equal(h.pipeline.collapseAllGroups(), true);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 3);
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 2 } },
            'api',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 1);
        source.getSourceRow = read;
        h.pipeline.destroy();
    });

    test('restore snapshots hierarchy and column collections before value callbacks can mutate callers', () => {
        const h = harness();
        h.pipeline.initialize();
        const before = h.pipeline.getState();
        if (before.hierarchy.mode !== 'group') assert.fail('Expected grouping');
        const valueColumns = [{ colId: 'amount', aggFunc: 'sum' }];
        const columnItems = before.columns.columns.map((column) => ({
            ...column,
            width: column.colId === 'amount' ? 227 : column.width,
        }));
        const hierarchy = { ...before.hierarchy, grandTotal: true, valueColumns };
        const read = h.values.getValue.bind(h.values);
        let changed = false;
        h.values.getValue = (column, row, index): unknown => {
            if (!changed) {
                changed = true;
                valueColumns[0].aggFunc = 'missing';
                columnItems.find((item) => item.colId === 'amount')!.width = 999;
                hierarchy.grandTotal = false;
            }
            return read(column, row, index);
        };
        h.pipeline.applyStatePatch(
            { version: 4, hierarchy, columns: { version: 1, columns: columnItems } },
            'stateRestore',
        );
        assert.equal(changed, true);
        assert.equal(h.columns.getColumnById('amount')?.width, 227);
        const total = h.pipeline.getDisplayedRowNode(
            h.pipeline.getHierarchyCounts()!.pageNodes - 1,
        )!;
        if (total.kind !== 'aggregate') assert.fail('Expected snapshotted total');
        assert.equal(total.values.amount, 14);
        const accepted = h.pipeline.getGroupingState();
        if (accepted.mode !== 'group') assert.fail('Expected grouping');
        assert.equal(accepted.valueColumns[0].aggFunc, 'sum');
        assert.equal(accepted.grandTotal, true);
        h.pipeline.destroy();
    });

    test('client restore checks full structural membership before filtering and prunes removed paths', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const state = h.pipeline.getState();
        if (state.hierarchy.mode !== 'group') assert.fail('Expected grouping');
        const branch = h.pipeline.getDisplayedRowNode(0)!;
        if (branch.key.kind !== 'branch') assert.fail('Expected branch');
        const key = { ...branch.key, kind: 'branch' as const };
        const missing = { ...key, path: [encodeHierarchyKey('missing')] };
        h.pipeline.applyStatePatch(
            {
                version: 4,
                hierarchy: {
                    ...state.hierarchy,
                    expansion: {
                        defaultExpandedDepth: 0,
                        overrides: [
                            { key, expanded: true },
                            { key: missing, expanded: true },
                        ],
                    },
                },
                quickFilter: 'no matching data',
            },
            'stateRestore',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 0);
        const accepted = h.pipeline.getGroupingState();
        if (accepted.mode !== 'group') assert.fail('Expected grouping');
        assert.equal(accepted.expansion.overrides.length, 1);
        assert.deepEqual(accepted.expansion.overrides[0].key, branch.key);
        h.pipeline.applyStatePatch({ version: 1, quickFilter: '' }, 'api');
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        h.pipeline.destroy();
    });

    test('failed candidate cleanup cannot reenter source mutation', () => {
        const h = harness();
        h.pipeline.initialize();
        const node = h.pipeline.getDisplayedRowNode(0)!;
        const source = h.pipeline.getRowModel();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.failure.preflight = true;
        h.failure.reentry = true;
        assert.throws(
            () => h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true),
            (error: unknown): boolean =>
                error instanceof AggregateError &&
                error.errors.length === 2 &&
                error.errors.every(
                    (entry: unknown) =>
                        entry instanceof Error &&
                        /preflight failed|value processing/.test(entry.message),
                ),
        );
        assert.equal(h.pipeline.getRowModel(), source);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        assert.throws(() => h.prepared.view!.getCounts(), /destroy/i);
        h.pipeline.destroy();
    });

    test('failed interaction disposal cannot skip hierarchy disposal or hide the preparation failure', () => {
        const h = harness();
        h.pipeline.initialize();
        const node = h.pipeline.getDisplayedRowNode(0)!;
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.failure.preflight = true;
        h.failure.dispose = true;
        assert.throws(
            () => h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true),
            (error: unknown): boolean =>
                error instanceof AggregateError &&
                error.errors.length === 2 &&
                error.errors.every(
                    (entry: unknown) =>
                        entry instanceof Error &&
                        /interaction (preflight|dispose) failed/.test(entry.message),
                ),
        );
        assert.equal(h.count.disposed, 1);
        assert.throws(() => h.prepared.view!.getCounts(), /destroy/i);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('refresh reevaluates external keys/aggregates atomically, preserves DTOs and keeps the next page callback-free', () => {
        const h = harness(false, false, true);
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.pipeline.applyCellChanges([
            { cell: { row: { rowId: 'a' }, colId: 'amount' }, newValue: 3 },
        ]);
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        const before = h.pipeline.getRowModel();
        const identity = h.pipeline.getIdentityModel();
        const versions = h.pipeline.getVersions();
        const row = before.getSourceRow(0)!;
        const dataVersion = before.getDataVersion();
        const counts = h.pipeline.getHierarchyCounts();
        const total = h.pipeline.getDisplayedRowNode(counts!.pageNodes - 1)!;
        if (total.kind !== 'aggregate') assert.fail('Expected total');
        assert.equal(total.values.amount, 15);
        const read = h.values.getValue.bind(h.values);
        h.values.getValue = (column, data, index): unknown => {
            const value = read(column, data, index);
            return column.colId === 'amount'
                ? Number(value) * 2
                : column.colId === 'team'
                  ? `R${String(value)}`
                  : value;
        };
        h.failure.geometry = true;
        h.events.length = 0;
        h.count.scheduled = 0;
        assert.throws(() => h.pipeline.refreshRows(), /geometry failed/);
        assert.equal(h.pipeline.getRowModel(), before);
        assert.equal(h.pipeline.getIdentityModel(), identity);
        assert.equal(before.getDataVersion(), dataVersion);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.failure.geometry = false;
        h.pipeline.refreshRows();
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), row);
        assert.equal(h.pipeline.getRowModel().getDataVersion(), dataVersion + 1);
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        const refreshed = h.pipeline.getDisplayedRowNode(
            h.pipeline.getHierarchyCounts()!.pageNodes - 1,
        )!;
        if (refreshed.kind !== 'aggregate') assert.fail('Expected refreshed total');
        assert.equal(refreshed.values.amount, 30);
        const group = h.pipeline.getDisplayedRowNode(0)!;
        if (group.kind !== 'group') assert.fail('Expected refreshed group');
        assert.equal(group.label, 'RA');
        const source = h.pipeline.getRowModel();
        source.getSourceRow = (): never => {
            throw new Error('Unexpected source read after refresh');
        };
        h.values.getValue = (): never => {
            throw new Error('Unexpected getter after refresh');
        };
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 2 } },
            'api',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 2);
        assert.equal(total.values.amount, 15);
        h.pipeline.destroy();
    });

    test('nested refresh preserves authoritative edges without re-ingesting stale child arrays', () => {
        const h = harness(true);
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.pipeline.applyRowTransaction({ remove: ['child'] });
        const root = h.pipeline.getRowModel().getSourceRow(0)!;
        h.failure.children = true;
        h.pipeline.refreshRows();
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), root);
        assert.equal(root.children!.length, 1);
        h.pipeline.getRowModel().getSourceRow = (): never => {
            throw new Error('Unexpected nested source processing on page');
        };
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
            'api',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 1);
        h.pipeline.destroy();
    });

    test('explicit row data replacement re-ingests nested roots and is prepared before publishing any owner', () => {
        for (const treeMode of [false, true]) {
            const h = harness(treeMode);
            h.pipeline.initialize();
            h.pipeline.expandAllGroups();
            const child: Row = { id: 'nx', team: 'N', amount: 8 };
            const incoming: readonly Row[] = treeMode
                ? [{ id: 'n', team: 'N', amount: 7, children: Object.freeze([child]) }]
                : [{ id: 'n', team: 'N', amount: 7 }, child];
            const previous = h.pipeline.getRowModel();
            const counts = h.pipeline.getHierarchyCounts();
            const versions = h.pipeline.getVersions();
            h.failure.interaction = true;
            h.events.length = 0;
            assert.throws(() => h.pipeline.setRowData(incoming), /selection failed/);
            assert.equal(h.pipeline.getRowModel(), previous);
            assert.equal(h.pipeline.getHierarchyCounts(), counts);
            assert.deepEqual(h.pipeline.getVersions(), versions);
            assert.equal(h.events.length, 0);
            h.failure.interaction = false;
            h.pipeline.setRowData(incoming);
            assert.equal(h.pipeline.getHierarchyCounts()?.sourceRows, 2);
            assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, treeMode ? 2 : 3);
            assert.equal(h.pipeline.getRowModel().getSourceRow(0), incoming[0]);
            assert.equal(h.pipeline.getRowModel().getSourceRow(1), child);
            h.pipeline.destroy();
        }
    });

    test('a direct source cannot silently replace an active client hierarchy', () => {
        const h = harness();
        h.pipeline.initialize();
        const previous = h.pipeline.getRowModel();
        let reads = 0;
        assert.throws(
            () =>
                h.pipeline.setRowSource({
                    getRowCount: (): number => {
                        reads++;
                        return 1;
                    },
                    getRow: (): Row => rows[0],
                }),
            /hierarchy.*direct|disable.*hierarchy/i,
        );
        assert.equal(reads, 0);
        assert.equal(h.pipeline.getRowModel(), previous);
        h.pipeline.destroy();
    });

    test('a future scrollbar reflows unchanged pins with external degradation rather than rejecting expansion', () => {
        const h = harness(false, true);
        h.pipeline.initialize();
        const state = h.columns.getColumnState();
        assert.equal(h.columns.getLayoutSnapshot().pinBudgetExceeded, false);
        h.pipeline.expandAllGroups();
        assert.equal(h.count.geometryRows, 5);
        assert.equal(h.columns.getLayoutSnapshot().context.availableWidth, 170);
        assert.equal(h.columns.getLayoutSnapshot().pinBudgetExceeded, true);
        assert.equal(h.columns.getColumnState(), state);
        h.pipeline.collapseAllGroups();
        assert.equal(h.columns.getLayoutSnapshot().pinBudgetExceeded, false);
        assert.equal(h.columns.getColumnState(), state);
        h.pipeline.destroy();
    });

    test('a nested transaction batch builds one source/identity and publishes once, including positioned subtrees and cascade undo', () => {
        const h = harness(true);
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.count.ids = 0;
        h.count.scheduled = 0;
        h.events.length = 0;
        h.pipeline.applyRowTransactions([
            {
                add: [
                    {
                        id: 'n',
                        team: 'N',
                        amount: 4,
                        children: [{ id: 'nx', team: 'N', amount: 3 }],
                    },
                ],
                addIndex: 1,
            },
            { remove: ['child'] },
        ]);
        const model = h.pipeline.getRowModel();
        assert.equal(model.getDataVersion(), 1);
        assert.equal(h.count.ids, 4);
        assert.equal(h.count.scheduled, 1);
        assert.equal(h.events.filter((event) => event.type === 'rowDataChanged').length, 1);
        assert.deepEqual(
            Array.from(
                { length: model.getSourceRowCount() },
                (_, index) => model.getSourceRow(index)!.id,
            ),
            ['root', 'n', 'nx', 'other'],
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        h.failure.tree = true;
        h.pipeline.undo();
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)!.id, 'child');
        h.pipeline.redo();
        assert.equal(h.pipeline.getRowModel().getSourceRow(1)!.id, 'n');
        h.pipeline.destroy();
    });

    test('nested batch last-update semantics retain no-op references and reject conflicting later operands atomically', () => {
        const h = harness(true);
        h.pipeline.initialize();
        const original = h.pipeline.getRowModel().getSourceRow(0)!;
        const source = h.pipeline.getRowModel();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.count.ids = 0;
        const noop = h.pipeline.applyRowTransactions([
            { update: [{ rowId: 'root', data: { ...original, amount: 11, children: [] } }] },
            { update: [{ rowId: 'root', data: original }] },
        ]);
        assert.equal(noop.status, 'unchanged');
        assert.equal(h.pipeline.getRowModel(), source);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.count.ids, 0);
        assert.throws(
            () =>
                h.pipeline.applyRowTransactions([
                    { remove: ['child'] },
                    { update: [{ rowId: 'grand', data: { id: 'grand', team: 'A', amount: 9 } }] },
                ]),
            /conflict/i,
        );
        assert.equal(h.pipeline.getRowModel(), source);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('nested source cascades and cell writes preserve owned edges, including undo/redo without tree getters', () => {
        const h = harness(true);
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        const originalRoot = h.source.getSourceRow(0)!;
        h.pipeline.applyRowTransaction({ remove: ['child'] });
        assert.equal(h.pipeline.getRowModel().getSourceRowCount(), 2);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        h.failure.tree = true;
        h.pipeline.undo();
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), originalRoot);
        h.pipeline.redo();
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        h.failure.tree = false;
        h.pipeline.applyCellChanges([
            { cell: { row: { rowId: 'root' }, colId: 'amount' }, newValue: 11 },
        ]);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        h.failure.tree = true;
        h.pipeline.undo();
        assert.equal(h.pipeline.getRowModel().getSourceRow(0), originalRoot);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 2);
        assert.equal(originalRoot.children!.length, 1);
        h.pipeline.destroy();
    });

    test('source transactions and cell writes update the shared hierarchy and undo/redo through existing history', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.events.length = 0;
        h.count.scheduled = 0;
        h.pipeline.applyRowTransaction({
            update: [{ rowId: 'a', data: { id: 'a', team: 'B', amount: 3 } }],
        });
        const moved = h.pipeline.getDisplayedRowNode(1)!;
        assert.equal(moved.kind, 'leaf');
        if (moved.kind !== 'leaf') assert.fail('Expected moved source row');
        assert.equal(moved.data.team, 'B');
        assert.equal(h.pipeline.getHistoryState().undoCount, 1);
        assert.equal(h.count.scheduled, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['rowDataChanged', 'historyChanged', 'modelUpdated'],
        );
        h.pipeline.undo();
        const restored = h.pipeline.getDisplayedRowNode(1)!;
        assert.equal(restored.kind, 'leaf');
        if (restored.kind !== 'leaf') assert.fail('Expected restored source row');
        assert.equal(restored.data, rows[0]);
        h.pipeline.redo();
        const amount = h.pipeline.getRowModel().getSourceRow(0)!.amount;
        assert.equal(amount, 3);
        const result = h.pipeline.applyCellChanges([
            { cell: { row: { rowId: 'a' }, colId: 'amount' }, newValue: 9 },
        ]);
        assert.equal(result.status, 'applied');
        const edited = h.pipeline.getDisplayedRowNode(1)!;
        if (edited.kind !== 'leaf') assert.fail('Expected edited source row');
        assert.equal(edited.data.amount, 9);
        h.pipeline.destroy();
    });

    test('late hierarchy preparation failures discard source/identity/history and preserve all accepted versions', () => {
        const h = harness();
        h.pipeline.initialize();
        const source = h.pipeline.getRowModel();
        const identity = h.pipeline.getIdentityModel();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.failure.interaction = true;
        assert.throws(
            () => h.pipeline.applyRowTransaction({ add: [{ id: 'new', team: 'C', amount: 1 }] }),
            /late selection failed/,
        );
        assert.equal(h.pipeline.getRowModel(), source);
        assert.equal(h.pipeline.getIdentityModel(), identity);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.pipeline.getHistoryState().undoCount, 0);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('page-only processing is callback-free and a clamped unchanged request schedules nothing', () => {
        const h = harness();
        h.pipeline.initialize();
        h.pipeline.expandAllGroups();
        h.events.length = 0;
        h.count.scheduled = 0;
        const source = h.pipeline.getRowModel();
        const get = source.getSourceRow;
        source.getSourceRow = (): never => {
            throw new Error('Unexpected source processing on page');
        };
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 2 } },
            'api',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 5);
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 2);
        assert.equal(h.pipeline.getState().pagination.page, 1);
        assert.equal(h.count.scheduled, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['paginationChanged', 'stateChanged', 'modelUpdated'],
        );
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 2, pageSize: 2 } },
            'api',
        );
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 1);
        const before = h.pipeline.getVersions();
        const schedules = h.count.scheduled;
        h.pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 999, pageSize: 2 } },
            'api',
        );
        assert.deepEqual(h.pipeline.getVersions(), before);
        assert.equal(h.count.scheduled, schedules);
        source.getSourceRow = get;
        h.pipeline.destroy();
    });

    test('expansion publishes one ordered event batch and no-op expansion preserves every revision', () => {
        const h = harness();
        h.pipeline.initialize();
        h.count.scheduled = 0;
        h.count.presentation = 0;
        h.events.length = 0;
        const node = h.pipeline.getDisplayedRowNode(0)!;
        const before = h.pipeline.getVersions();
        const oldState = h.pipeline.getState();
        assert.equal(h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true), true);
        assert.equal(h.pipeline.getHierarchyCounts()?.visibleNodes, 4);
        assert.equal(h.count.scheduled, 1);
        assert.equal(h.count.presentation, 1);
        assert.deepEqual(
            h.events.map((event) => event.type),
            ['hierarchyChanged', 'stateChanged', 'modelUpdated'],
        );
        assert.equal(h.pipeline.getVersions().modelVersion, before.modelVersion + 1);
        const versions = h.pipeline.getVersions();
        assert.equal(h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true), false);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.count.scheduled, 1);
        assert.equal(oldState.hierarchy.mode, 'group');
        if (oldState.hierarchy.mode === 'group')
            assert.equal(oldState.hierarchy.expansion.overrides.length, 0);
        h.pipeline.destroy();
    });

    test('rejected expansion keeps authored policy, accepted ranks and all versions unchanged', () => {
        const h = harness();
        h.pipeline.initialize();
        const node = h.pipeline.getDisplayedRowNode(0)!;
        const state = h.pipeline.getState();
        const counts = h.pipeline.getHierarchyCounts();
        const versions = h.pipeline.getVersions();
        h.failure.interaction = true;
        assert.throws(
            () => h.pipeline.setGroupExpanded({ kind: 'node', key: node.key }, true),
            /late selection failed/,
        );
        assert.equal(h.pipeline.getState().hierarchy, state.hierarchy);
        assert.equal(h.pipeline.getHierarchyCounts(), counts);
        assert.deepEqual(h.pipeline.getVersions(), versions);
        assert.equal(h.count.scheduled, 0);
        assert.equal(h.events.length, 0);
        h.pipeline.destroy();
    });

    test('initial preparation uses final display counts and installs the generated column only at commit', () => {
        const h = harness();
        assert.equal(h.columns.hasColumn('__next_grid_group__'), false);
        const state = h.pipeline.initialize();
        assert.equal(h.count.geometryRows, 2);
        assert.equal(h.count.presentation, 1);
        assert.equal(h.count.interaction, 1);
        assert.equal(h.columns.hasColumn('__next_grid_group__'), true);
        assert.equal(state.hierarchy.mode, 'group');
        assert.equal(state.selection.version, 2);
        assert.equal(h.pipeline.getHierarchyCounts()?.pageNodes, 2);
        assert.equal(h.pipeline.getRowModel(), h.source);
        assert.equal(h.source.getSourceRowCount(), 3);
        h.pipeline.destroy();
    });

    test('failed final geometry or injected selection preparation publishes no hierarchy, columns, source mapping or events', () => {
        for (const failure of ['geometry', 'interaction'] as const) {
            const h = harness();
            h.failure[failure] = true;
            assert.throws(() => h.pipeline.initialize(), /geometry failed|selection failed/);
            assert.equal(h.columns.hasColumn('__next_grid_group__'), false);
            assert.equal(h.pipeline.getHierarchyCounts(), null);
            assert.equal(h.source.getMappingVersion(), 0);
            assert.equal(h.events.length, 0);
            h.pipeline.destroy();
        }
    });
});
