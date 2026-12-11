import { DEFAULT_VALUE_LABELS, type GridValueLabels } from '../../locale/valueLabels.ts';
import type {
    PaginationState,
    PivotCounts,
    PivotExpansionState,
    PivotResultColumn,
    PivotResultNode,
    PivotResultRowAddress,
    SortModel,
    PivotValueFormatterParams,
    ServerPivotCounts,
} from '../../types';
import { decodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import type { PivotResultIndex, PreparedPivotView, PreparedRemotePivotView } from './PivotTypes';
import type { RemotePivotProjection } from '../remote/RemotePivotStore';
import {
    createPaginationProjection,
    type PaginationProjection,
} from '../client/ClientSidePagination.ts';
import { normalizePivotExpansion } from '../../grid/GridPivotState.ts';
import { createPivotColumnGroups } from '../../model/PivotColumnState.ts';
import type { ColumnGroupDef } from '../../types/columns';
import { UniformRowGeometry, type RowGeometry } from '../../rendering/RowGeometry.ts';
import { GridValueError } from '../../model/ValueService.ts';
import { PinnedTotalsRanks } from '../../rendering/PinnedTotalsRowGeometry.ts';
import type { PinnedTotalsOptions, PinnedRowRegion } from '../../types/layout';
import type {
    PinnedTotalsProjection,
    PivotPinnedTotalRow,
} from '../hierarchy/PinnedTotalsProjection';

export interface PivotScrollAnchor {
    readonly row: Readonly<PivotResultRowAddress>;
    readonly intra: number;
    readonly pagination: Readonly<PaginationState>;
}

export class PivotResultView {
    readonly kernel: Readonly<PreparedPivotView | PreparedRemotePivotView>;
    readonly expansion: Readonly<PivotExpansionState>;
    readonly sort: SortModel;
    pagination: Readonly<PaginationState>;
    private readonly index: Readonly<PivotResultIndex | RemotePivotProjection>;
    private page: Readonly<PaginationProjection>;
    private ranks: PinnedTotalsRanks;
    private totals: Readonly<{
        top: readonly Readonly<PivotPinnedTotalRow>[];
        bottom: readonly Readonly<PivotPinnedTotalRow>[];
        excludedRanks: readonly number[];
    }> = Object.freeze({
        top: Object.freeze([]),
        bottom: Object.freeze([]),
        excludedRanks: Object.freeze([]),
    });
    private geometry: RowGeometry;
    /** The height of rows without their own; views built from this one start with it. */
    private height: number;
    private disposed = false;
    private formatter: ((params: Readonly<PivotValueFormatterParams>) => string) | undefined;
    private labels: Readonly<GridValueLabels> = DEFAULT_VALUE_LABELS;
    private columnById: ReadonlyMap<string, Readonly<PivotResultColumn>> | null = null;
    private groupColId: string | null = null;

    /** The header groups over the pivot result columns. */
    createColumnGroups(labels: Readonly<GridValueLabels>): readonly ColumnGroupDef[] {
        return createPivotColumnGroups(this.kernel.schema, labels);
    }

    constructor(
        kernel: Readonly<PreparedPivotView | PreparedRemotePivotView>,
        pagination: Readonly<PaginationState>,
        expansion?: Readonly<PivotExpansionState>,
        sort: SortModel = [],
        height = 26,
        index?: Readonly<PivotResultIndex>,
    ) {
        this.kernel = kernel;
        const policy = normalizePivotExpansion(expansion);
        this.expansion =
            'remote' in kernel
                ? policy
                : Object.freeze({
                      ...policy,
                      overrides: Object.freeze(
                          policy.overrides.filter((item) =>
                              kernel.index.has({
                                  kind: 'pivotResult',
                                  key: {
                                      dataEpoch: kernel.base.dataEpoch,
                                      schemaKey: kernel.schema.schemaKey,
                                      groupPath: item.groupPath,
                                      totalKind: 'none',
                                  },
                              }),
                          ),
                      ),
                  });
        for (const item of sort)
            if (!kernel.schema.columns.some((column) => column.colId === item.colId))
                throw new Error('Pivot sorting requires a result column');
        this.sort = Object.freeze(sort.map((item) => Object.freeze({ ...item })));
        this.index =
            'remote' in kernel
                ? kernel.remote.projection
                : (index ?? kernel.index.project(this.expansion, this.sort));
        this.page = createPaginationProjection(this.index.getVisibleCount(), pagination);
        this.ranks = new PinnedTotalsRanks(this.index.getVisibleCount(), []);
        this.pagination = this.page.pagination;
        this.height = height;
        this.geometry = new UniformRowGeometry(this.page.windowLength, height);
    }
    getCounts(): Readonly<
        Omit<PivotCounts, 'sourceRows' | 'matchingRows'> & {
            sourceRows: number | null;
            matchingRows: number | null;
        }
    > {
        this.assertActive();
        const exact = (count: ServerPivotCounts['sourceRows']): number | null =>
            count && count.kind !== 'estimated' ? count.count : null;
        return Object.freeze({
            sourceRows:
                'remote' in this.kernel
                    ? exact(this.kernel.remote.counts.sourceRows)
                    : this.kernel.counts.source,
            matchingRows:
                'remote' in this.kernel
                    ? exact(this.kernel.remote.counts.matchingRows)
                    : this.kernel.counts.matched,
            visibleResultRows: this.ranks.sourceCount,
            bodyRows: this.ranks.count,
            pageRows: this.page.windowLength,
            resultColumns: this.kernel.schema.columns.length,
        });
    }
    getClientCounts(): Readonly<PivotCounts> | null {
        if ('remote' in this.kernel) return null;
        return Object.freeze({
            ...this.getCounts(),
            sourceRows: this.kernel.counts.source,
            matchingRows: this.kernel.counts.matched,
        });
    }
    getServerCounts(): Readonly<ServerPivotCounts> | null {
        return 'remote' in this.kernel
            ? Object.freeze({ ...this.getCounts(), ...this.kernel.remote.counts })
            : null;
    }
    getEligibleRowCountForOverlay(): number | null {
        const known = this.getCounts().matchingRows;
        if (known !== null || !('remote' in this.kernel)) return known;
        const { rootRows } = this.kernel.remote.counts;
        return rootRows.kind !== 'estimated' && rootRows.count === 0 ? 0 : null;
    }
    isRemote(): boolean {
        return 'remote' in this.kernel;
    }
    getStatus(index: number): PivotResultNode['availability'] {
        if (index < 0 || index >= this.page.windowLength) return 'idle';
        return 'getStatus' in this.index
            ? this.index.getStatus(this.ranks.toSource(this.page.windowStart + index))
            : 'loaded';
    }
    getDemandRanges(
        first: number,
        last: number,
    ): readonly Readonly<{ first: number; last: number }>[] {
        const ranges: { first: number; last: number }[] = [];
        for (
            let index = Math.max(first, 0);
            index <= Math.min(last, this.page.windowLength - 1);
            index++
        ) {
            const rank = this.ranks.toSource(this.page.windowStart + index);
            const range = ranges.at(-1);
            if (range && range.last + 1 === rank) range.last = rank;
            else ranges.push({ first: rank, last: rank });
        }
        return ranges;
    }
    getDisplayedRowNode(index: number): Readonly<PivotResultNode> | undefined {
        this.assertActive();
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.page.windowLength)
            return undefined;
        const node = this.index.getAt(this.ranks.toSource(this.page.windowStart + index));
        return node && Object.freeze({ ...node, displayIndex: index });
    }
    getCellValue(index: number, colId: string, _raw: boolean): unknown {
        const node = this.getDisplayedRowNode(index);
        return node && this.getNodeCellValue(node, colId, _raw);
    }
    setFormatter(
        formatter: ((params: Readonly<PivotValueFormatterParams>) => string) | undefined,
    ): void {
        this.formatter = formatter;
    }
    /** The grid's labels for total rows and blank keys; English until set. */
    setLabels(labels: Readonly<GridValueLabels>): void {
        this.labels = labels;
    }
    private getColumnById(): ReadonlyMap<string, Readonly<PivotResultColumn>> {
        // The schema is fixed for the lifetime of a view; cells read it once per bound cell.
        return (this.columnById ??= new Map(
            this.kernel.schema.columns.map((column) => [column.colId, column]),
        ));
    }
    private getGroupColId(): string {
        return (this.groupColId ??= JSON.stringify(['pivotGroup', this.kernel.schema.schemaKey]));
    }
    getNodeCellValue(node: Readonly<PivotResultNode>, colId: string, raw: boolean): unknown {
        const column = this.getColumnById().get(colId);
        if (!column) {
            if (colId !== this.getGroupColId()) return undefined;
            if (node.address.key.totalKind === 'grandTotal') return this.labels.grandTotal;
            const key = node.address.key.groupPath.at(-1);
            const value = key === undefined ? null : decodeHierarchyKey(key);
            const label =
                value == null
                    ? this.labels.blank
                    : value instanceof Date
                      ? value.toISOString()
                      : String(value);
            return node.address.key.totalKind === 'groupTotal'
                ? this.labels.groupTotal(label)
                : label;
        }
        const value = node.values[colId];
        if (raw || !this.formatter || value === undefined) return value;
        const measure = this.kernel.config.measures.find(
            (item) => item.measureId === column.key.measureId,
        )!;
        try {
            const result = this.formatter(
                Object.freeze({
                    node: null,
                    value,
                    colId: measure.colId,
                    scope: this.kernel.config.aggregationScope,
                    pivot: Object.freeze({
                        measureId: measure.measureId,
                        groupPath: node.address.key.groupPath,
                        pivotPath: column.key.pivotPath,
                        resultRowKind: node.address.key.totalKind,
                        resultColumnKind: column.key.totalKind,
                    }),
                }),
            );
            if (typeof result !== 'string') throw new Error('Pivot formatter must return a string');
            return result;
        } catch (error) {
            throw new GridValueError(
                'aggregateFormatter',
                colId,
                [],
                error instanceof Error ? error.message : String(error),
                error,
            );
        }
    }
    setPreparedGeometry(geometry: RowGeometry): void {
        this.assertActive();
        if (geometry.dataCount !== this.page.windowLength)
            throw new Error('Pivot geometry must match the accepted page');
        this.geometry = geometry;
    }
    /** The body row height of this view; set together with a geometry built for it. */
    getRowHeight(): number {
        return this.height;
    }
    setRowHeight(height: number): void {
        this.assertActive();
        this.height = height;
    }
    preparePinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void {
        this.assertActive();
        const top: Readonly<PivotPinnedTotalRow>[] = [],
            bottom: Readonly<PivotPinnedTotalRow>[] = [],
            excluded: number[] = [];
        if (options)
            for (const { node, rank } of this.index.getTotals()) {
                const totalKind = node.address.key.totalKind;
                if (totalKind === 'none') continue;
                const region: PinnedRowRegion | undefined =
                    totalKind === 'groupTotal' ? options.group : options.grand;
                if (!region) continue;
                const destination = region === 'top' ? top : bottom;
                if (destination.length >= 100)
                    throw new Error('Pinned rows exceed 100 entries per region');
                const owner = Object.freeze({
                    kind: 'pivotResult' as const,
                    key: Object.freeze({ ...node.address.key, totalKind }),
                });
                destination.push(
                    Object.freeze({
                        kind: 'pivotTotal',
                        node,
                        rank,
                        address: Object.freeze({ kind: 'pinnedTotal', region, owner }),
                    }),
                );
                if (options.placement === 'move') excluded.push(rank);
            }
        this.totals = Object.freeze({
            top: Object.freeze(top),
            bottom: Object.freeze(bottom),
            excludedRanks: Object.freeze(excluded),
        });
        this.ranks = new PinnedTotalsRanks(this.index.getVisibleCount(), excluded);
        this.page = createPaginationProjection(this.ranks.count, this.pagination);
        this.pagination = this.page.pagination;
        this.geometry = new UniformRowGeometry(this.page.windowLength, this.height);
    }
    getPinnedTotals<T extends object>(): Readonly<PinnedTotalsProjection<T, PivotPinnedTotalRow>> {
        this.assertActive();
        return this.totals;
    }
    getRowGeometry(): RowGeometry {
        this.assertActive();
        return this.geometry;
    }
    getRowAddress(index: number): Readonly<PivotResultRowAddress> | undefined {
        return this.getDisplayedRowNode(index)?.address;
    }
    getDisplayIndex(address: Readonly<PivotResultRowAddress>): number | undefined {
        this.assertActive();
        const source = this.index.getRank(address);
        const rank = source === undefined ? undefined : this.ranks.fromSource(source);
        return rank !== undefined &&
            rank >= this.page.windowStart &&
            rank < this.page.windowStart + this.page.windowLength
            ? rank - this.page.windowStart
            : undefined;
    }
    has(address: Readonly<PivotResultRowAddress>): boolean {
        this.assertActive();
        return 'has' in this.index
            ? this.index.has(address)
            : this.index.getNode(address) !== undefined;
    }
    getNode(address: Readonly<PivotResultRowAddress>): Readonly<PivotResultNode> | undefined {
        this.assertActive();
        return this.index.getNode(address);
    }
    captureScrollAnchor(logicalTop: number): Readonly<PivotScrollAnchor> | undefined {
        const geometry = this.getRowGeometry();
        const slot = geometry.slotAt(logicalTop);
        const rank = slot === null ? undefined : geometry.dataRankOf(slot);
        const row = rank === undefined ? undefined : this.getRowAddress(rank);
        return row && slot !== null
            ? Object.freeze({
                  row,
                  intra: Math.max(0, logicalTop - geometry.offsetOf(slot)),
                  pagination: this.pagination,
              })
            : undefined;
    }
    resolveScrollAnchor(
        anchor: Readonly<PivotScrollAnchor>,
        geometry = this.getRowGeometry(),
    ): number | undefined {
        this.assertActive();
        if (
            anchor.row.key.dataEpoch !== this.kernel.base.dataEpoch ||
            anchor.row.key.schemaKey !== this.kernel.schema.schemaKey ||
            anchor.pagination.enabled !== this.pagination.enabled ||
            anchor.pagination.page !== this.pagination.page ||
            anchor.pagination.pageSize !== this.pagination.pageSize
        )
            return undefined;
        let row = anchor.row;
        let intra = anchor.intra;
        for (;;) {
            const rank = this.getDisplayIndex(row);
            if (rank !== undefined) {
                const slot = geometry.slotOfDataRank(rank)!;
                const start = geometry.offsetOf(slot);
                const end = start + geometry.heightOf(slot);
                return Math.min(start + intra, Math.max(start, end - end * (Number.EPSILON / 2)));
            }
            const parent = this.getNode(row)?.parent;
            const path = row.key.groupPath;
            const length = path.length - Number(row.key.totalKind !== 'groupTotal');
            if (!parent && length <= 0) return 0;
            row = parent ?? {
                kind: 'pivotResult',
                key: { ...row.key, groupPath: path.slice(0, length), totalKind: 'none' },
            };
            intra = 0;
        }
    }
    prepareExpansion(address: Readonly<PivotResultRowAddress>, expanded: boolean): PivotResultView {
        const node = this.getNode(address);
        if (!node || node.address.key.totalKind !== 'none' || !node.childCount.count)
            throw new Error('Pivot expansion requires a present group with descendants');
        const key = JSON.stringify(address.key.groupPath);
        return this.next(
            {
                ...this.expansion,
                overrides: [
                    ...this.expansion.overrides.filter(
                        (item) => JSON.stringify(item.groupPath) !== key,
                    ),
                    { groupPath: address.key.groupPath, expanded },
                ],
            },
            this.sort,
            this.pagination,
        );
    }
    prepareAllExpanded(expanded: boolean): PivotResultView {
        return this.next(
            { defaultExpandedDepth: expanded ? 'all' : 0, overrides: [] },
            this.sort,
            this.pagination,
        );
    }
    prepareSort(sort: SortModel): PivotResultView {
        return this.next(this.expansion, sort, this.pagination);
    }
    preparePage(page: Readonly<PaginationState>, height = this.height): PivotResultView {
        this.assertActive();
        return new PivotResultView(
            this.kernel,
            page,
            this.expansion,
            this.sort,
            height,
            'fork' in this.index ? this.index.fork() : undefined,
        );
    }
    private next(
        expansion: Readonly<PivotExpansionState>,
        sort: SortModel,
        pagination: Readonly<PaginationState>,
    ): PivotResultView {
        this.assertActive();
        if ('remote' in this.kernel)
            throw new Error('Server pivot processing requires a prepared remote projection');
        return new PivotResultView(this.kernel, pagination, expansion, sort, this.height);
    }
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        if ('dispose' in this.index) this.index.dispose();
    }
    private assertActive(): void {
        if (this.disposed) throw new Error('Pivot result view is disposed');
    }
}
