import { Grid, encodeHierarchyKey } from '../../src';
import type {
    GridOptions,
    GridRenderDiagnostics,
    HierarchyState,
    RemoteRowsResult,
} from '../../src';
import { ClientSideRowModel } from '../../src/model/RowModel';
import { RowIdentityModel } from '../../src/model/RowIdentityModel';
import { ColumnModel } from '../../src/model/ColumnModel';
import { ValueService } from '../../src/model/ValueService';
import { GridStateModel } from '../../src/grid/GridStateModel';
import { prepareClientHierarchy } from '../../src/data/hierarchy/ClientHierarchy';
import { normalizeHierarchyOptions } from '../../src/data/hierarchy/HierarchyNormalization';
import {
    benchmarkRows,
    benchmarkColumns,
    domCounts,
    runFlatGridBenchmark,
    type BenchmarkRow,
    type GridBenchmarkCase,
} from './flat-grid-benchmark';
import {
    invariant,
    measure,
    settleFrames,
    summarize,
    waitFor,
    type OperationSample,
} from './benchmarkMeasurements';

export type HierarchyBenchmarkCase = GridBenchmarkCase;

export interface HierarchyBenchmarkReport {
    readonly fixtureId: string;
    readonly samples: number;
    readonly warmups: number;
    readonly environment: Readonly<{
        userAgent: string;
        hardwareConcurrency: number;
        viewport: readonly number[];
        longTaskSupported: boolean;
    }>;
    readonly measurementScope: string;
    readonly cases: readonly HierarchyBenchmarkCase[];
}

const host = document.querySelector<HTMLElement>('#grid')!;
const rowHeight = 28;
const hierarchyOptions = {
    rowGrouping: {
        columns: ['region', 'team'],
        autoColumn: { width: 200, pinned: 'start' as const },
    },
    valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
    groupTotals: true,
    grandTotal: true,
    defaultExpandedDepth: 'all' as const,
};

async function headlessBuild(
    rowCount: number,
    samples: number,
    warmups: number,
): Promise<HierarchyBenchmarkCase> {
    const dataStart = performance.now();
    const rows = benchmarkRows(rowCount);
    const sourceArrayConstructionMs = performance.now() - dataStart;
    const sourceStages: OperationSample[] = [];
    const observations: OperationSample[] = [];
    let details: Record<string, unknown> = {};
    for (let sample = 0; sample < samples + warmups; sample++) {
        const config = {
            kind: 'getter' as const,
            sourceProvided: false,
            getRowId: (row: BenchmarkRow): string => row.id,
        };
        let model!: ClientSideRowModel<BenchmarkRow>;
        let identity!: RowIdentityModel<BenchmarkRow>;
        const sourceStage = await measure(() => {
            model = new ClientSideRowModel(rows);
            identity = new RowIdentityModel(model, config);
            identity.prepareClient();
        });
        const columns = new ColumnModel<BenchmarkRow>(benchmarkColumns);
        const runtime = normalizeHierarchyOptions(hierarchyOptions, columns, 'client', config);
        invariant(runtime.mode === 'group', 'headless grouping runtime');
        let prepared!: ReturnType<typeof prepareClientHierarchy<BenchmarkRow>>;
        const observation = await measure(() => {
            prepared = prepareClientHierarchy({
                rowModel: model,
                identity,
                columnModel: columns,
                valueService: new ValueService(),
                runtime,
                state: runtime.state,
                processing: new GridStateModel(undefined, (id) =>
                    columns.hasColumn(id),
                ).getCommittedState(),
            });
            prepared.commit();
        });
        const hierarchy = prepared.hierarchy;
        const context = hierarchy.getBuildContext();
        invariant(
            hierarchy.getCounts().visibleNodes === rowCount + 221,
            'headless complete node count',
        );
        const first = context.index.getAt(0)!;
        invariant(first.kind !== 'sparse', 'headless first group');
        const toggle = context.index.prepareExpansion(first.handle, false)!;
        invariant(
            toggle.work.fullMapCopies === 0 && toggle.work.nodesVisited === 1,
            'index diagnostic does not traverse source',
        );
        details = {
            sourceArrayConstructionMs,
            metadataEntries: context.index.getMetadataCount(),
            groupRecords: context.groups.size,
            leafRecords: context.leaves.size,
            sourceIndexSlots: context.sourceLeaves.length,
            indexToggleWork: toggle.work,
            aggregateWork: hierarchy.getAggregates().work,
        };
        if (sample >= warmups) {
            observations.push(observation);
            sourceStages.push(sourceStage);
        }
        hierarchy.destroy();
        identity.destroy();
    }
    return {
        rowCount,
        workload: 'headless-build',
        ...summarize(observations),
        dom: { rows: 0, cells: 0 },
        renderDurationsMs: [],
        createdDuringScroll: null,
        details: {
            ...details,
            sourceStages,
            memoryScope:
                'Real record/slot counts only; ordinary JS arrays are not reported as typed allocations. Heap/object byte sizes are not estimated.',
        },
    };
}

async function clientCases(
    rowCount: number,
    samples: number,
    warmups: number,
): Promise<HierarchyBenchmarkCase[]> {
    const cases: HierarchyBenchmarkCase[] = [];
    const rows = benchmarkRows(rowCount);
    for (const cohort of ['none', 'selected', 'retained'] as const) {
        const counters = { identity: 0, amountGetter: 0, keyGetter: 0 };
        const frames: Readonly<GridRenderDiagnostics>[] = [];
        const errors: string[] = [];
        let eventCount = 0;
        let savedHierarchy: Readonly<HierarchyState> | undefined;
        let savedJson: string | undefined;
        const base: GridOptions<BenchmarkRow> = {
            container: host,
            rowData: rows,
            columnDefs: benchmarkColumns.map((column) =>
                column.key === 'amount'
                    ? {
                          ...column,
                          isEditable: true,
                          valueGetter: ({ data }): number => {
                              counters.amountGetter++;
                              return data.amount;
                          },
                      }
                    : column,
            ),
            getRowId: (row): string => {
                counters.identity++;
                return row.id;
            },
            rowHeight,
            defaultColDef: { isSortable: true, isFilterable: true },
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
            onError: (event): void => {
                errors.push(event.message);
            },
            onStateChanged: (): void => {
                eventCount++;
            },
            onHierarchyChanged: (event): void => {
                if (!savedHierarchy) {
                    savedHierarchy = event.hierarchy;
                    savedJson = JSON.stringify(savedHierarchy);
                }
            },
        };
        let grid!: Grid<BenchmarkRow>;
        const construction = await measure(
            () => {
                grid = new Grid({
                    ...base,
                    ...hierarchyOptions,
                    rowGrouping: {
                        ...hierarchyOptions.rowGrouping,
                        keyGetter: ({ value }): string => {
                            counters.keyGetter++;
                            invariant(typeof value === 'string', 'group key fixture');
                            return value;
                        },
                    },
                    rowSelection:
                        cohort === 'none'
                            ? false
                            : {
                                  mode: 'multiple' as const,
                                  retainHiddenSelection: cohort === 'retained',
                              },
                });
            },
            settleFrames,
            frames,
        );
        invariant(grid.getHierarchyCounts()?.sourceRows === rowCount, 'client source count');
        invariant(
            grid.getHierarchyCounts()?.visibleNodes === rowCount + 221,
            'client full node count',
        );
        const branch = grid.getDisplayedRowNode(0)!;
        invariant(branch.kind === 'group', 'client first branch');
        const observations: OperationSample[] = [];
        const commandCallbacks: Array<typeof counters> = [];
        for (let sample = 0; sample < samples + warmups; sample++) {
            if (cohort !== 'none') {
                grid.selectAllRows('page');
                await settleFrames();
            }
            const before = { ...counters };
            let calls = { ...counters };
            const observation = await measure(
                () => {
                    invariant(
                        grid.setGroupExpanded({ kind: 'node', key: branch.key }, false),
                        'collapse accepted',
                    );
                    invariant(
                        grid.setGroupExpanded({ kind: 'node', key: branch.key }, true),
                        'expand accepted',
                    );
                    calls = {
                        identity: counters.identity - before.identity,
                        amountGetter: counters.amountGetter - before.amountGetter,
                        keyGetter: counters.keyGetter - before.keyGetter,
                    };
                },
                settleFrames,
                frames,
            );
            invariant(
                calls.amountGetter === 0 && calls.keyGetter === 0,
                'toggle does not rerun source value processing',
            );
            const selected = grid.getSelectionState().rowIds.length;
            invariant(
                selected ===
                    (cohort === 'none' ? 0 : cohort === 'retained' ? rowCount : rowCount * 0.9),
                'toggle selection policy',
            );
            invariant(
                grid.getHierarchyCounts()?.visibleNodes === rowCount + 221,
                'toggle final ranks',
            );
            if (sample >= warmups) {
                observations.push(observation);
                commandCallbacks.push(calls);
            }
        }
        const dom = domCounts(host);
        invariant(dom.rows < 150 && dom.cells < 1500, 'client pooled DOM');
        cases.push({
            rowCount,
            workload: `toggle-${cohort}`,
            ...summarize(observations),
            dom,
            renderDurationsMs: observations.flatMap((sample) => sample.renderDurationsMs),
            createdDuringScroll: null,
            details: {
                construction,
                commandCallbacks,
                eventCount,
                selectedRows: grid.getSelectionState().rowIds.length,
                operation: 'collapse+expand of one 10% root branch; select-all setup excluded',
            },
        });
        if (cohort === 'none') {
            let filtered = false;
            let value = 0;
            const viewport = host.querySelector<HTMLElement>('.grid-body-viewport')!;
            for (const workload of ['filter', 'edit', 'transaction', 'scroll'] as const) {
                const measured: OperationSample[] = [];
                let created = 0;
                for (let sample = 0; sample < samples + warmups; sample++) {
                    const createElement = document.createElement;
                    if (workload === 'scroll')
                        document.createElement = function (
                            tag: string,
                            options?: ElementCreationOptions,
                        ): HTMLElement {
                            created++;
                            return createElement.call(document, tag, options);
                        };
                    let observation: OperationSample;
                    try {
                        observation = await measure(
                            () => {
                                if (workload === 'filter') {
                                    filtered = !filtered;
                                    grid.setQuickFilter(filtered ? 'Region-3' : '');
                                } else if (workload === 'edit') {
                                    value++;
                                    invariant(
                                        grid.applyCellChanges([
                                            {
                                                cell: { row: { rowId: 'r0' }, colId: 'amount' },
                                                newValue: value,
                                            },
                                        ]).status === 'applied',
                                        'owned leaf edit',
                                    );
                                } else if (workload === 'transaction') {
                                    value++;
                                    invariant(
                                        grid.applyRowTransaction({
                                            update: [
                                                {
                                                    rowId: 'r0',
                                                    data: { ...rows[0], amount: value },
                                                },
                                            ],
                                        }).status === 'applied',
                                        'owned transaction',
                                    );
                                } else
                                    viewport.scrollTop =
                                        (viewport.scrollHeight - viewport.clientHeight) *
                                        (sample % 2 ? 0.8 : 0.2);
                            },
                            settleFrames,
                            frames,
                        );
                    } finally {
                        document.createElement = createElement;
                    }
                    invariant(
                        grid.getHierarchyCounts()?.eligibleRows ===
                            (filtered ? rowCount / 10 : rowCount),
                        `${workload} eligibility`,
                    );
                    if (workload === 'edit' || workload === 'transaction') {
                        const node = grid.getDisplayedRowNode(2);
                        invariant(
                            node?.kind === 'leaf' &&
                                node.data.id === 'r0' &&
                                node.data.amount === value,
                            `${workload} real data parity`,
                        );
                        invariant(rows[0].amount === 0, 'source objects remain immutable');
                    }
                    if (sample >= warmups) measured.push(observation);
                }
                if (workload === 'scroll')
                    invariant(created === 0, 'hierarchy steady scroll allocates no nodes');
                cases.push({
                    rowCount,
                    workload,
                    ...summarize(measured),
                    dom: domCounts(host),
                    renderDurationsMs: measured.flatMap((sample) => sample.renderDurationsMs),
                    createdDuringScroll: workload === 'scroll' ? created : null,
                    details: { eventCount },
                });
                if (workload === 'filter') {
                    grid.setQuickFilter('');
                    filtered = false;
                    await settleFrames();
                }
            }
            viewport.scrollTop = viewport.scrollHeight;
            await settleFrames();
            invariant(
                host.querySelector(
                    `.grid-body-center-content .grid-row[data-row-index="${rowCount + 220}"] [data-column-id="amount"]`,
                )?.textContent === String((rowCount * (rowCount - 1)) / 2 + value),
                'final aggregate is reachable and updated',
            );
        }
        invariant(errors.length === 0, `client errors: ${errors.join(', ')}`);
        grid.destroy();
        await settleFrames();
        invariant(host.childElementCount === 0, 'client destroy');
        invariant(
            savedJson === JSON.stringify(savedHierarchy),
            'old hierarchy snapshot survives toggle/destroy',
        );
    }
    return cases;
}

async function deepCase(samples: number, warmups: number): Promise<HierarchyBenchmarkCase> {
    const rowCount = 10_000;
    let child: BenchmarkRow | undefined;
    const sourceStart = performance.now();
    for (let index = rowCount - 1; index >= 0; index--)
        child = {
            id: `r${index}`,
            label: `Node ${index}`,
            region: '',
            team: '',
            amount: 1,
            ...(child ? { children: [child] } : {}),
        };
    const sourceConstructionMs = performance.now() - sourceStart;
    const observations: OperationSample[] = [];
    const renders: number[] = [];
    let dom = { rows: 0, cells: 0 };
    let childrenCalls = 0;
    for (let sample = 0; sample < samples + warmups; sample++) {
        let grid!: Grid<BenchmarkRow>;
        const observation = await measure(
            () => {
                grid = new Grid({
                    container: host,
                    rowData: [child!],
                    columnDefs: benchmarkColumns,
                    getRowId: (row): string => row.id,
                    rowHeight,
                    treeData: {
                        getChildren: (row): readonly BenchmarkRow[] | undefined => {
                            childrenCalls++;
                            return row.children;
                        },
                        getTreeKey: (row): string => row.id,
                        autoColumn: { width: 200, pinned: 'start' },
                    },
                    valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
                    grandTotal: true,
                    defaultExpandedDepth: 'all',
                    diagnostics: {
                        onFrame: (frame): void => {
                            renders.push(frame.renderDurationMs);
                        },
                    },
                });
            },
            settleFrames,
            renders,
        );
        invariant(
            grid.getHierarchyCounts()?.sourceRows === rowCount &&
                grid.getHierarchyCounts()?.visibleNodes === rowCount + 1,
            'actual deep nested ingestion/count',
        );
        invariant(
            grid.ensureRowVisible({ displayIndex: rowCount - 1 }, 'end'),
            'deep final leaf reachability',
        );
        await settleFrames();
        invariant(
            host.querySelector(
                `.grid-body-center-content .grid-row[data-row-index="${rowCount - 1}"] [data-column-id="id"]`,
            )?.textContent === `r${rowCount - 1}`,
            'deep final real row binding',
        );
        const before = childrenCalls;
        grid.collapseAllGroups();
        grid.expandAllGroups();
        invariant(childrenCalls === before, 'deep toggle does not repeat ingestion');
        await settleFrames();
        dom = domCounts(host);
        invariant(dom.rows < 150 && dom.cells < 1500, 'deep DOM bounds');
        if (sample >= warmups) observations.push(observation);
        grid.destroy();
        invariant(host.childElementCount === 0, 'deep cleanup');
    }
    invariant(
        childrenCalls === rowCount * (samples + warmups),
        'one getChildren call per source node per ingestion',
    );
    return {
        rowCount,
        workload: 'deep-build',
        ...summarize(observations),
        dom,
        renderDurationsMs: observations.flatMap((sample) => sample.renderDurationsMs),
        createdDuringScroll: null,
        details: { sourceConstructionMs, childrenCalls, depth: rowCount },
    };
}

async function sparseCase(samples: number, warmups: number): Promise<HierarchyBenchmarkCase> {
    const rowCount = 1_000_000;
    let requests = 0;
    let destroys = 0;
    const frames: Readonly<GridRenderDiagnostics>[] = [];
    const errors: string[] = [];
    const grid = new Grid<BenchmarkRow>({
        container: host,
        columnDefs: benchmarkColumns,
        getRowId: (row): string => row.id,
        rowHeight,
        rowModelType: 'serverSide',
        remoteOptions: {
            blockSize: 20,
            maxBlocks: 4,
            maxConcurrentRequests: 2,
            prefetchBlocks: 0,
            retryCount: 0,
            initialRowCount: { kind: 'known', count: 1 },
        },
        rowGrouping: { columns: ['region'], autoColumn: { width: 200, pinned: 'start' } },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        datasource: {
            getRows: async (request): Promise<RemoteRowsResult<BenchmarkRow>> => {
                requests++;
                if (!request.groupKeys.length)
                    return {
                        startRow: 0,
                        nodes: [
                            {
                                kind: 'group',
                                key: encodeHierarchyKey('Root'),
                                label: 'Root',
                                childCount: { kind: 'final', count: rowCount },
                                childAggregate: {
                                    revision: 'root',
                                    status: 'complete',
                                    values: { amount: rowCount },
                                },
                            },
                        ],
                        rowCount: { kind: 'final', count: 1 },
                    };
                return {
                    startRow: request.startRow,
                    nodes: Array.from(
                        { length: Math.min(request.endRow, rowCount) - request.startRow },
                        (_, offset) => ({
                            kind: 'leaf',
                            data: {
                                id: `r${request.startRow + offset}`,
                                label: `Item ${request.startRow + offset}`,
                                region: 'Root',
                                team: '',
                                amount: 1,
                            },
                        }),
                    ),
                    rowCount: { kind: 'final', count: rowCount },
                    parentAggregate: {
                        revision: 'root',
                        status: 'complete',
                        values: { amount: rowCount },
                    },
                };
            },
            destroy: (): void => {
                destroys++;
            },
        },
        diagnostics: {
            onFrame: (frame): void => {
                frames.push(frame);
            },
        },
        onError: (event): void => {
            errors.push(event.message);
        },
    });
    await waitFor(() => grid.getDisplayedRowNode(0)?.kind === 'group', 'sparse root');
    const root = grid.getDisplayedRowNode(0)!;
    grid.setGroupExpanded({ kind: 'node', key: root.key }, true);
    await waitFor(() => grid.getDisplayedRowNode(1)?.kind === 'leaf', 'first remote leaf');
    const viewport = host.querySelector<HTMLElement>('.grid-body-viewport')!;
    const observations: OperationSample[] = [];
    const beforeDom = domCounts(host);
    for (let sample = 0; sample < samples + warmups; sample++) {
        const fraction = sample === samples + warmups - 1 ? 1 : sample % 2 ? 0.8 : 0.2;
        const observation = await measure(
            () => {
                viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) * fraction;
            },
            async () => {
                await settleFrames();
                await waitFor(() => {
                    const data = grid.getDatasourceState();
                    return (
                        data !== null &&
                        data.rowModelType !== 'viewport' &&
                        data.pendingRequests === 0
                    );
                }, 'remote jump');
                await settleFrames();
            },
            frames,
        );
        const data = grid.getDatasourceState();
        invariant(data !== null && data.rowModelType !== 'viewport', 'remote diagnostics');
        invariant(
            data.loadedRows <= 80 && data.pendingRequests <= 2,
            'one global remote payload/request budget',
        );
        invariant(
            grid.getHierarchyCounts()?.visibleNodes === rowCount + 1 &&
                grid.getHierarchyCounts()?.sourceRows === null,
            'remote skeleton does not invent exact source rows',
        );
        if (sample >= warmups) observations.push(observation);
    }
    const last = grid.getDisplayedRowNode(rowCount);
    invariant(
        last?.kind === 'leaf' && last.data.id === `r${rowCount - 1}`,
        'million-per-parent final leaf',
    );
    const afterDom = domCounts(host);
    invariant(
        afterDom.rows === beforeDom.rows && afterDom.cells === beforeDom.cells,
        'sparse jumps retain DOM capacity',
    );
    invariant(requests < 40 && errors.length === 0, 'sparse bounded demand, no grid errors');
    const details = {
        requests,
        data: grid.getDatasourceState(),
        counts: grid.getHierarchyCounts(),
        metadataEntries: null,
        metadataScope:
            'Grid public diagnostics do not expose metadata cardinality; a separate typed store probe is required, never guess a private field.',
    };
    grid.destroy();
    const stopped = frames.length;
    await settleFrames();
    invariant(
        destroys === 1 && host.childElementCount === 0 && frames.length === stopped,
        'remote cleanup',
    );
    return {
        rowCount,
        workload: 'sparse-jump',
        ...summarize(observations),
        dom: afterDom,
        renderDurationsMs: observations.flatMap((sample) => sample.renderDurationsMs),
        createdDuringScroll: null,
        details,
    };
}

async function run(): Promise<HierarchyBenchmarkReport> {
    const samples = 5;
    const warmups = 1;
    const cases: HierarchyBenchmarkCase[] = [
        ...(await runFlatGridBenchmark(Grid, host, samples, warmups)),
    ];
    for (const count of [10_000, 100_000])
        cases.push(
            await headlessBuild(count, samples, warmups),
            ...(await clientCases(count, samples, warmups)),
        );
    cases.push(await deepCase(samples, warmups), await sparseCase(samples, warmups));
    return {
        fixtureId: 'phase7-hierarchy-v1',
        samples,
        warmups,
        environment: {
            userAgent: navigator.userAgent,
            hardwareConcurrency: navigator.hardwareConcurrency,
            viewport: [innerWidth, innerHeight],
            longTaskSupported: PerformanceObserver.supportedEntryTypes.includes('longtask'),
        },
        measurementScope:
            'Synchronous complete commands separately from settled/render observations. Source/headless build includes aggregation, not pure index CPU. Queued timer delay is not native input latency. Five samples: empirical p95 is the largest sample; no FPS promise or heap/object byte estimate.',
        cases,
    };
}

async function stress(): Promise<readonly HierarchyBenchmarkCase[]> {
    return [...(await clientCases(100_000, 1, 1)), await deepCase(1, 1), await sparseCase(1, 1)];
}

declare global {
    interface Window {
        nextGridHierarchyBenchmark: { run: typeof run; stress: typeof stress };
    }
}
window.nextGridHierarchyBenchmark = { run, stress };
