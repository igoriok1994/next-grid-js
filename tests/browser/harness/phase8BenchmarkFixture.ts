import { getPivotColumnId, getPivotSchemaKey } from '../../../src/data/pivot/PivotKey';
import { encodeHierarchyKey } from '../../../src/data/hierarchy/HierarchyKey';
import { Grid } from '../../../src/grid/FullGrid';
import type { RemoteRowsResult } from '../../../src/data/remote/RemoteTypes';
import type { DetailRenderer, FullWidthRenderer } from '../../../src/types/layout';
import type {
    CellSpan,
    ColumnDef,
    ColumnGroupDef,
    GridOptions,
    PivotConfig,
    RemoteDatasource,
    RemotePivotNode,
} from '../../../src';
import type { Variant } from '../../fixtures/phase8Workloads';
import { invariant } from './benchmarkMeasurements';

type Row = { id: string } & Record<`c${number}`, number>;
const col = (index: number): `c${number}` => `c${index}`;
const address = (index: number): { rowId: string } => ({ rowId: `r:${index}` });
const parity = { c3: { type: 'number', operator: 'equals', value: 0 } } as const;

const pivot: PivotConfig = {
    rowGroupColumns: ['c0'],
    pivotColumns: ['c1'],
    measures: [{ measureId: 'sum-m', colId: 'c2', aggFunc: 'sum' }],
    aggregationScope: 'filtered',
    rowTotals: false,
    groupTotals: false,
    columnTotals: false,
};

// CPU pages build the same immutable dataset for every sample; Memory B must not retain it.
const rowCache = new Map<string, readonly Row[]>();
let cacheRows = false;
export function enableRowCache(): void {
    cacheRows = true;
}

function makeRows(count: number, keys: number, seed = 8, width = 104): Row[] {
    const key = `${count}|${keys}|${seed}|${width}`;
    const cached = cacheRows ? rowCache.get(key) : undefined;
    if (cached) return cached.slice();
    const rows = buildRows(count, keys, seed, width);
    if (cacheRows) rowCache.set(key, rows);
    return rows.slice();
}

function buildRows(count: number, keys: number, seed: number, width: number): Row[] {
    return Array.from({ length: count }, (_, i) => {
        const value = (37 * i + seed) % 100003;
        const row: Row = {
            id: `${seed === 8 ? 'r' : 'child'}:${i}`,
            c0: i % 100,
            c1: i % keys,
            c2: (13 * i + seed) % 997,
            c3: value,
        };
        for (let j = 4; j < width; j++) row[col(j)] = (value + j) % 100003;
        return row;
    });
}

function createServer(rows: readonly Row[], keys: number, stats: Counters): RemoteDatasource<Row> {
    const schemaKey = getPivotSchemaKey(pivot);
    const schema = Array.from({ length: keys }, (_, index) => {
        const key = {
            schemaKey,
            pivotPath: [encodeHierarchyKey(index)],
            measureId: 'sum-m',
            totalKind: 'none' as const,
        };
        return { key, colId: getPivotColumnId(key), name: String(index) };
    });
    const summary = (filtered: boolean): { matching: number; nodes: RemotePivotNode[] } => {
        const sums = Array.from({ length: 100 }, () => Array<number>(keys).fill(0));
        const counts = Array.from({ length: 100 }, () => Array<number>(keys).fill(0));
        let matching = 0;
        for (const row of rows) {
            if (filtered && row.c3 % 2 !== 0) continue;
            matching++;
            sums[row.c0][row.c1] += row.c2;
            counts[row.c0][row.c1]++;
        }
        return {
            matching,
            nodes: sums.map((sum, group) => ({
                groupPath: [encodeHierarchyKey(group)],
                childCount: { kind: 'final' as const, count: 0 },
                status: 'complete' as const,
                values: Object.fromEntries(
                    schema.flatMap(({ colId }, index) =>
                        counts[group][index] ? [[colId, sum[index]]] : [],
                    ),
                ),
            })),
        };
    };
    const all = summary(false);
    const filtered = summary(true);
    return {
        getRows(request): Promise<RemoteRowsResult<Row>> {
            stats.requests++;
            return new Promise((resolve) =>
                setTimeout(() => {
                    const { startRow, endRow, groupKeys } = request;
                    if (!request.pivot) {
                        resolve({
                            startRow,
                            rows: rows.slice(startRow, endRow),
                            rowCount: { kind: 'final', count: rows.length },
                        });
                        return;
                    }
                    const result = request.filters.c3 ? filtered : all;
                    resolve({
                        kind: 'pivot',
                        startRow,
                        groupPath: groupKeys,
                        schemaKey,
                        schemaRevision: 'wp12-schema',
                        aggregateRevision: request.filters.c3 ? 'wp12-filtered' : 'wp12-all',
                        ...(!request.pivotSchemaRevision ? { schema } : {}),
                        rowCount: { kind: 'final', count: result.nodes.length },
                        nodes: result.nodes.slice(startRow, endRow),
                        sourceRowCount: { kind: 'final', count: rows.length },
                        matchingRowCount: { kind: 'final', count: result.matching },
                    });
                }, 20),
            );
        },
    };
}

interface Counters {
    sourceReads: number;
    fullMount: number;
    fullDispose: number;
    detailMount: number;
    detailDispose: number;
    childMount: number;
    childDispose: number;
    requests: number;
    eventCalls: number;
    eventMs: number;
}

interface Fixture {
    setup(
        settle: (ready: () => boolean) => Promise<void>,
        scope?: (work: () => void) => void,
    ): Promise<void>;
    execute(): void;
    verify(): void;
    ready(): boolean;
    grid(): Grid<Row>;
    child(): Grid<Row> | null;
    viewport(): HTMLElement;
    stats: Counters;
    destroy(): void;
}

export function createFixture(
    host: HTMLElement,
    id: string,
    smoke: boolean,
    reportError: (message: string) => void,
): Fixture {
    const [fixture, operation] = id.split('/') as [Variant, string];
    const keys = fixture.startsWith('Q256') ? 256 : 16;
    const rows = makeRows(smoke ? 2048 : 100_000, keys);
    const childRows = fixture === 'N' ? makeRows(1000, 16, 9, 3) : null;
    const isCombined = fixture === 'X' || fixture === 'XQ' || fixture === 'N';
    const isFull = isCombined || fixture === 'F' || fixture === 'D';
    const isDetail = isCombined || fixture === 'D';
    const measureDetail = fixture === 'D' && operation === 'async-measure';
    const asyncDetail = measureDetail || (fixture === 'D' && operation === 'async-accept');
    const isSpans = isCombined || fixture === 'S';
    const isServer = fixture === 'Q-server' || fixture === 'Q256-server';
    const isTotals = fixture === 'P' && operation.startsWith('totals');
    let grid: Grid<Row> | null = null;
    let child: Grid<Row> | null = null;
    let viewport: HTMLElement | null = null;
    let expectReady: () => boolean = () => true;
    let before: Counters;
    const stats: Counters = {
        sourceReads: 0,
        fullMount: 0,
        fullDispose: 0,
        detailMount: 0,
        detailDispose: 0,
        childMount: 0,
        childDispose: 0,
        requests: 0,
        eventCalls: 0,
        eventMs: 0,
    };
    const heightAdds = new Set<string>();
    const height = (sourceIndex: number, data: Row): number =>
        8 + 8 * (sourceIndex % 4) + (heightAdds.has(data.id) ? 8 : 0);
    const ids = Array.from({ length: 104 }, (_, i) => col(i));
    const cols: ColumnDef<Row>[] = ids.map((key, index) => ({
        key,
        colId: key,
        width: 96,
        isSortable: true,
        isFilterable: true,
        pinned: index <= 1 ? 'start' : index >= 102 ? 'end' : null,
        valueGetter: ({ data }): number => {
            stats.sourceReads++;
            return data[key];
        },
        ...(index === 3
            ? { filterPredicate: ({ data }: { data: Row }): boolean => data.c3 % 2 === 0 }
            : {}),
    }));
    const groups: ColumnGroupDef[] = Array.from({ length: 11 }, (_, i) => ({
        groupId: `outer:${i}`,
        children: [{ groupId: `inner:${i}`, children: ids.slice(i * 10, i * 10 + 10) }],
    }));
    const spans = Array.from({ length: 10 }, (_, block): CellSpan => {
        const members = Array.from({ length: 100 }, (_v, i) => address(1000 + block * 100 + i));
        return {
            spanId: `s:${block}`,
            rows: members,
            colIds: ids.slice(2, 102),
            anchor: { row: members[0], colId: 'c2' },
        };
    });
    const pins = (end: 't' | 'b', count = 2): { id: string; data: Row }[] =>
        Array.from({ length: count }, (_, i) => ({
            id: `${end}:${i}`,
            data: { ...rows[i], id: `${end}:${i}` },
        }));
    const datasource = isServer ? createServer(rows, keys, stats) : null;
    const app = (heightPx: number, kind: 'detail' | 'full'): HTMLDivElement => {
        const root = document.createElement('div');
        root.dataset.phase8App = kind;
        root.style.cssText = `height:${heightPx}px;box-sizing:border-box;padding:0;margin:0`;
        const label = document.createElement('span');
        label.textContent = kind;
        const button = document.createElement('button');
        const caption = document.createElement('span');
        caption.textContent = 'Details';
        button.append(caption);
        root.append(label, button);
        return root;
    };
    const observeEvent = (): void => {
        const start = performance.now();
        stats.eventCalls++;
        stats.eventMs += performance.now() - start;
    };
    const options = {
        container: host,
        columnDefs: cols,
        getRowId: (row): string => row.id,
        rowHeight: 26,
        rowOverscan: 8,
        columnOverscan: 1,
        rowHeightBounds: { minHeight: 8, maxHeight: 100000 },
        defaultColDef: { width: 96 },
        pivotColumnLimit: 256,
        pivotGroupColumn: { width: 96, pinned: 'start' },
        ...(fixture.startsWith('Q')
            ? {}
            : {
                  variableRowHeights: {
                      getHeight: (p): number =>
                          p.kind === 'data' ? height(p.sourceIndex, p.data) : 26,
                  },
              }),
        onStateChanged: observeEvent,
        onModelUpdated: observeEvent,
        onError: (error): void => reportError(`${error.operation ?? 'grid'}: ${error.message}`),
        ...(isCombined ? { columnGroups: groups } : {}),
        ...(fixture === 'P' || isCombined
            ? {
                  pinnedRows: {
                      top: pins('t', isTotals ? 1 : 2),
                      bottom: pins('b', isTotals ? 1 : 2),
                  },
              }
            : {}),
        ...(isSpans && operation !== 'rebuild' ? { cellSpans: spans } : {}),
        ...(isFull
            ? {
                  getFullWidth: (p: { sourceIndex: number }): boolean =>
                      p.sourceIndex <= 112 && p.sourceIndex % 16 === 0,
                  fullWidthHeight: { estimatedHeight: 120, measureHeight: false },
                  fullWidthRenderer: (): ReturnType<FullWidthRenderer<Row>> => {
                      stats.fullMount++;
                      return {
                          element: app(120, 'full'),
                          destroy: (): void => {
                              stats.fullDispose++;
                          },
                      };
                  },
              }
            : {}),
        ...(isDetail
            ? {
                  detail: {
                      isMaster: (p: { data: Row }): boolean => p.data.id === 'r:4',
                      estimatedHeight: measureDetail ? 192 : fixture === 'N' ? 230 : 200,
                      measureHeight: measureDetail,
                      renderer: (params): ReturnType<DetailRenderer<Row>> => {
                          const mount = (): { element: HTMLElement; destroy(): void } => {
                              const element = app(fixture === 'N' ? 230 : 200, 'detail');
                              stats.detailMount++;
                              if (childRows && !params.signal.aborted) {
                                  const inner = element.querySelector('span')!;
                                  inner.style.cssText = 'display:block;width:320px;height:230px';
                                  const instance = new Grid<Row>({
                                      container: inner,
                                      columnDefs: ids
                                          .slice(0, 3)
                                          .map((key) => ({ key, width: 96 })),
                                      rowData: childRows,
                                      getRowId: (row): string => row.id,
                                      rowHeight: 8,
                                      rowOverscan: 8,
                                      columnOverscan: 1,
                                      rowHeightBounds: { minHeight: 8, maxHeight: 100000 },
                                  });
                                  child = instance;
                                  stats.childMount++;
                                  params.registerChild({
                                      destroy: () => {
                                          instance.destroy();
                                          if (child === instance) child = null;
                                          stats.childDispose++;
                                      },
                                  });
                              }
                              return {
                                  element,
                                  destroy: (): void => {
                                      stats.detailDispose++;
                                  },
                              };
                          };
                          return asyncDetail
                              ? new Promise((done) => setTimeout(() => done(mount()), 20))
                              : mount();
                      },
                  },
              }
            : {}),
    } satisfies GridOptions<Row>;
    const make = (activePivot = false): void => {
        if (datasource) {
            grid = new Grid({
                ...options,
                rowModelType: 'serverSide',
                datasource,
                remoteOptions: {
                    blockSize: 100,
                    maxBlocks: 2,
                    maxConcurrentRequests: 1,
                    prefetchBlocks: 0,
                    retryCount: 0,
                    initialRowCount: { kind: 'known', count: rows.length },
                },
            });
        } else if (isTotals) {
            grid = new Grid({
                ...options,
                rowData: rows,
                rowGrouping: { columns: ['c0'], autoColumn: { width: 96 } },
                defaultExpandedDepth: 'all',
                valueColumns: [{ colId: 'c2', aggFunc: 'sum' }],
                groupTotals: true,
                grandTotal: true,
            });
        } else grid = new Grid({ ...options, rowData: rows, ...(activePivot ? { pivot } : {}) });
        viewport = host.querySelector<HTMLElement>('.grid-body-viewport')!;
    };
    const g = (): Grid<Row> => {
        invariant(grid, 'fixture grid exists');
        return grid;
    };
    const scroll = (away: boolean): void => {
        viewport!.scrollTop = away ? viewport!.scrollHeight : 0;
    };
    const detail = (expanded: boolean): void => {
        g().setDetailExpanded(address(4), expanded);
    };
    const present = (kind: 'full' | 'detail'): boolean =>
        Boolean(host.querySelector(`[data-phase8-app="${kind}"]`));
    let saved: ReturnType<Grid<Row>['getState']>;
    let savedColumns = '';
    const checkPivot = (): boolean =>
        g().getPivotRequestState().status === 'idle' &&
        (isServer ? g().getServerPivotCounts() : g().getPivotCounts())?.resultColumns === keys &&
        g().getDisplayedPivotNode(0)?.availability === 'loaded';
    const owned = (work: () => void): void => {
        work();
    };

    async function setup(
        settle: (ready: () => boolean) => Promise<void>,
        scope: (work: () => void) => void = owned,
    ): Promise<void> {
        if (operation === 'build') return;
        scope(() => make(fixture.startsWith('Q') && !isServer && operation !== 'accept'));
        await settle(() => {
            const state = g().getDatasourceState();
            return (
                !isServer || (state?.rowModelType === 'serverSide' && state.pendingRequests === 0)
            );
        });
        scope(() => {
            if (isTotals)
                g().setFilterModel({ c0: { type: 'number', operator: 'equals', value: 0 } });
            if (fixture === 'S' && operation === 'restore') g().setFilterModel(parity);
            if (
                isDetail &&
                (operation === 'remount' ||
                    operation === 'collapse' ||
                    (fixture === 'N' && operation === 'scroll') ||
                    operation === 'dispose' ||
                    operation === 'restore' ||
                    (fixture === 'XQ' && ['enter', 'exit'].includes(operation)))
            )
                detail(true);
            if (isServer && operation !== 'accept') g().setPivot(pivot);
        });
        await settle(() => !isServer || operation === 'accept' || checkPivot());
        if (operation === 'remount') {
            invariant(
                present(fixture === 'F' ? 'full' : 'detail'),
                'remount starts with mounted content',
            );
            scope(() => scroll(true));
            await settle(() => !present(fixture === 'F' ? 'full' : 'detail'));
        }
        scope(() => {
            if (isCombined && operation === 'restore') {
                saved = g().getState();
                savedColumns = JSON.stringify(g().getColumnState());
                // Mutate every restored owner: details, column width/order/pin and span declarations.
                detail(false);
                g().setColumnWidth('c3', 120);
                g().moveColumn('c5', 8);
                g().setCellSpans([]);
                g().setColumnPinned('c6', 'start');
            }
            if (fixture === 'XQ' && operation === 'exit') g().setPivot(pivot);
        });
        await settle(() => fixture !== 'XQ' || operation !== 'exit' || checkPivot());
    }

    function execute(): void {
        before = { ...stats };
        expectReady = (): boolean => true;
        if (operation === 'build') {
            make(true);
            expectReady = checkPivot;
            return;
        }
        const target = g();
        if (fixture === 'V') {
            if (operation === 'rebuild') {
                target.resetRowHeights();
                return;
            }
            if (operation === 'reset64') {
                const members = Array.from({ length: 64 }, (_, index) => address(index));
                for (const member of members) heightAdds.add(member.rowId);
                target.resetRowHeights(members);
                return;
            }
            if (operation === 'filter') {
                target.setFilterModel(parity);
                expectReady = (): boolean => target.getFilterModel().c3 !== undefined;
                return;
            }
            if (operation === 'sort') {
                target.setSortModel([{ colId: 'c3', direction: 'asc' }]);
                return;
            }
        }
        if (fixture === 'F') {
            scroll(operation === 'dispose');
            expectReady = (): boolean =>
                operation === 'dispose' ? stats.fullDispose > before.fullDispose : present('full');
            return;
        }
        if (fixture === 'D' || fixture === 'N') {
            if (operation === 'remount') scroll(false);
            else detail(operation === 'expand' || asyncDetail);
            expectReady = (): boolean => {
                if (operation === 'collapse' || operation === 'dispose')
                    return (
                        stats.detailDispose > before.detailDispose && !present('detail') && !child
                    );
                if (fixture === 'N') return Boolean(child && present('detail'));
                if (!measureDetail) return present('detail');
                const shell = host
                    .querySelector('[data-phase8-app="detail"]')
                    ?.closest<HTMLElement>('.grid-row-content-shell');
                return Boolean(shell && Number.parseFloat(shell.style.height) >= 199.5);
            };
            return;
        }
        if (fixture === 'P') {
            if (operation === 'replace') {
                const next = pins('t');
                next[0].data.c2++;
                target.setPinnedRows('top', next);
            } else
                target.setPinnedTotals({
                    group: 'top',
                    grand: 'bottom',
                    placement: operation === 'totals-copy' ? 'copy' : 'move',
                });
            return;
        }
        if (fixture.startsWith('Q')) {
            if (operation === 'accept') {
                target.setPivot(pivot);
                expectReady = checkPivot;
            } else if (operation === 'filter' || operation === 'query') {
                target.setFilterModel(parity);
                expectReady = checkPivot;
            } else if (operation === 'transaction')
                target.applyRowTransaction({
                    update: rows
                        .slice(0, 100)
                        .map((row) => ({ rowId: row.id, data: { ...row, c2: row.c2 + 1 } })),
                });
            else {
                const accepted = target.getPivotState();
                invariant(accepted.enabled, 'active pivot before edit rejection');
                invariant(
                    !target.startEditing({ row: address(0), colId: 'c2' }),
                    'pivot rejects editing',
                );
            }
            return;
        }
        if (fixture === 'S') {
            if (operation === 'rebuild') target.setCellSpans(spans);
            else if (operation === 'suppress') target.setFilterModel(parity);
            else if (operation === 'restore') target.setFilterModel({});
            else {
                let rejected = false;
                try {
                    target.setCellSpans([
                        {
                            ...spans[0],
                            colIds: ['c1', 'c2'],
                            anchor: { row: address(1000), colId: 'c1' },
                        },
                    ]);
                } catch {
                    rejected = true;
                }
                invariant(rejected, 'pinned boundary rejects invalid span');
            }
            return;
        }
        if (fixture === 'X') {
            target.applyState(saved);
            // Spans belong to their runtime declaration owner, not to saved grid state.
            target.setCellSpans(spans);
            expectReady = (): boolean => present('detail');
            return;
        }
        if (fixture === 'XQ') {
            target.setPivot(operation === 'enter' ? pivot : false);
            return;
        }
        throw new Error(`Unsupported operation: ${id}`);
    }

    function verify(): void {
        const target = g();
        if (isTotals) {
            const members = rows.filter((row) => row.c0 === 0).length;
            invariant(
                target.getHierarchyCounts()?.visibleNodes ===
                    members + (operation === 'totals-copy' ? 3 : 1),
                'pinned totals visible count',
            );
        }
        if (fixture === 'S') {
            const state = target.getCellSpanState();
            invariant(
                operation === 'suppress'
                    ? state.suppressed.length === 10
                    : state.active.length === 10,
                'rectangular membership',
            );
        }
        if (fixture.startsWith('Q') && operation !== 'scroll') {
            invariant(checkPivot(), 'accepted pivot block and schema');
            const first = target.getDisplayedPivotNode(0)!;
            const id = getPivotColumnId({
                schemaKey: getPivotSchemaKey(pivot),
                pivotPath: [encodeHierarchyKey(0)],
                measureId: 'sum-m',
                totalKind: 'none',
            });
            const expected = rows.reduce(
                (sum, row, i) =>
                    sum +
                    (row.c0 === 0 &&
                    row.c1 === 0 &&
                    ((operation !== 'filter' && operation !== 'query') || row.c3 % 2 === 0)
                        ? row.c2 + (operation === 'transaction' && i < 100 ? 1 : 0)
                        : 0),
                0,
            );
            invariant(
                first.values[id] === expected,
                'first pivot aggregate matches source formula',
            );
        }
        if (fixture === 'V') {
            // Every bound row must carry the height its callback currently reports.
            const bound = host.querySelectorAll<HTMLElement>(
                '.grid-body-center-content .grid-row[data-source-index]',
            );
            invariant(bound.length > 0, 'bound rows exist for height verification');
            for (const element of bound) {
                const sourceIndex = Number(element.dataset.sourceIndex);
                invariant(
                    parseFloat(element.style.height) === height(sourceIndex, rows[sourceIndex]),
                    `row ${sourceIndex} uses its callback height`,
                );
            }
            const idAt = (index: number): string | undefined => {
                const row = target.getRowAddress(index);
                return row && 'rowId' in row ? row.rowId : undefined;
            };
            if (operation === 'filter') {
                const even = rows.filter((row) => row.c3 % 2 === 0);
                invariant(idAt(0) === even[0].id, 'filter keeps the first matching row first');
                invariant(idAt(even.length - 1) === even.at(-1)!.id, 'filter keeps all matches');
                invariant(idAt(even.length) === undefined, 'filter removes non-matching rows');
            }
            if (operation === 'sort') {
                const first = rows.reduce((best, row) => (row.c3 < best.c3 ? row : best));
                invariant(idAt(0) === first.id, 'ascending sort starts with the stable minimum');
                invariant(idAt(rows.length - 1) !== undefined, 'sort retains every row');
            }
            if (operation === 'reset64')
                invariant(heightAdds.size === 64, '64 height invalidations');
        }
        if (fixture === 'P' && operation === 'replace')
            invariant(
                target.getPinnedRows('top')[0].data.c2 === rows[0].c2 + 1,
                'replacement pin carries its new data',
            );
        if (isTotals) {
            const totals = target.getState().pinnedTotals;
            invariant(
                totals !== false &&
                    totals.group === 'top' &&
                    totals.grand === 'bottom' &&
                    totals.placement === (operation === 'totals-copy' ? 'copy' : 'move'),
                'pinned totals configuration is the one requested',
            );
        }
        if (fixture === 'N' && operation === 'dispose')
            invariant(!child, 'nested grid is disposed with its detail');
        if (fixture === 'N' && operation !== 'dispose') {
            invariant(child, 'nested grid exists');
            const row = child.getRowAddress(0);
            invariant(row && 'rowId' in row && row.rowId === 'child:0', 'child grid owns its rows');
            invariant(child.getRowAddress(999) !== null, 'child grid has all 1000 rows');
            invariant(child.getRowAddress(1000) === null, 'child grid has no extra rows');
            invariant(child.getColumnState().columns.length === 3, 'child grid has 3 columns');
        }
        if (fixture === 'X') {
            invariant(
                JSON.stringify(target.getColumnState()) === savedColumns,
                'restored column width, order and pinning',
            );
            invariant(target.getCellSpanState().active.length === 10, 'rebuilt span declarations');
            invariant(present('detail'), 'restored detail expansion');
        }
        if (fixture === 'XQ') {
            const spanState = target.getCellSpanState();
            invariant(
                operation === 'enter'
                    ? spanState.active.length === 0
                    : spanState.active.length === 10,
                'spans are suspended in pivot and restored in source mode',
            );
            invariant(
                target.getPivotState().enabled === (operation === 'enter'),
                'pivot transition',
            );
            invariant(
                present('detail') === (operation === 'exit'),
                'detail resumes only in source mode',
            );
            const toggle = host.querySelector<HTMLButtonElement>(
                '.grid-detail-toggle:not([hidden])',
            );
            if (operation === 'exit') {
                invariant(
                    toggle?.getAttribute('aria-expanded') === 'true',
                    'restored detail toggle',
                );
                const controlled = document.getElementById(
                    toggle.getAttribute('aria-controls') ?? '',
                );
                invariant(
                    controlled?.querySelector('[data-phase8-app="detail"]'),
                    'restored toggle owns detail region',
                );
            } else invariant(!toggle, 'pivot has no displayed detail toggle');
        }
    }
    return {
        setup,
        execute,
        verify,
        ready: (): boolean => expectReady(),
        grid: g,
        child: (): Grid<Row> | null => child,
        viewport: (): HTMLElement => viewport!,
        stats,
        destroy: (): void => {
            grid?.destroy();
            grid = null;
            viewport = null;
        },
    };
}
