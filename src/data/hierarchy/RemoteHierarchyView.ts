import { DEFAULT_VALUE_LABELS, type GridValueLabels } from '../../locale/valueLabels.ts';
import type { HierarchyAddressView, HierarchyRow } from './HierarchyView';
import type {
    HierarchyCounts,
    AggregateFormatterParams,
    HierarchyState,
    HierarchyNodeKey,
    HierarchyBranchKey,
    DisplayNode,
    AggregateValue,
} from './HierarchyTypes';
import type { HierarchyProjection, InternalNode } from './HierarchyIndex';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { PaginationState } from '../../types';
import type {
    RemoteRowModel,
    PreparedRemoteHierarchyState,
    PreparedRemoteConfiguration,
} from '../../model/RemoteRowModel';
import type { RemoteHierarchyStore } from '../remote/RemoteHierarchyStore';
import {
    createPaginationProjection,
    type PaginationProjection,
} from '../client/ClientSidePagination.ts';
import { decodeHierarchyKey, validateHierarchyNodeKey } from './HierarchyKey.ts';
import { WindowedRowGeometry } from '../../rendering/WindowedRowGeometry.ts';
import type { RowGeometry } from '../../rendering/RowGeometry';
import type { PinnedTotalsOptions, PinnedRowRegion } from '../../types/layout';
import {
    preparePinnedTotals,
    excludePinnedTotals,
    normalizePinnedTotals,
    type PinnedTotalsProjection,
    type PinnedTotalRow,
} from './PinnedTotalsProjection.ts';
import {
    PinnedTotalsRanks,
    PinnedTotalsRowGeometry,
} from '../../rendering/PinnedTotalsRowGeometry.ts';

export interface RemoteHierarchyViewOptions<T extends object> {
    readonly pinnedTotals?: false | Readonly<PinnedTotalsOptions>;
    readonly pinnedSuppliedCounts?: Readonly<Record<PinnedRowRegion, number>>;
    readonly model: RemoteRowModel<T>;
    readonly autoColumnId: string;
    /** Labels of the total rows; English when omitted. */
    readonly labels?: Readonly<GridValueLabels>;
    /** Required for structural/data-address reads; rendering alone needs no identity callback. */
    readonly identity?: RowIdentityModel<T>;
    readonly change?: Readonly<PreparedRemoteHierarchyState<T>>;
    readonly configuration?: Readonly<PreparedRemoteConfiguration<T>>;
    readonly pagination?: Readonly<PaginationState>;
    readonly aggregateFormatter?: (params: Readonly<AggregateFormatterParams>) => string;
    readonly runCallback?: <R>(work: () => R) => R;
}

/** One read projection over the async row strategy; owns no source, cache or DOM. */
export class RemoteHierarchyView<T extends object> implements HierarchyAddressView<T> {
    /** Lets the core tell a remote hierarchy apart without importing this class. */
    readonly isRemoteHierarchy = true as const;
    private readonly options: Readonly<RemoteHierarchyViewOptions<T>>;
    private readonly store: RemoteHierarchyStore<T>;
    private readonly baseIndex: Readonly<HierarchyProjection<T>>;
    private index: Readonly<HierarchyProjection<T>>;
    declare private unprojectedIndex?: Readonly<HierarchyProjection<T>>;
    declare private pinnedTotals?: Readonly<PinnedTotalsProjection<T>>;
    declare private heightGeometry?: RowGeometry;
    private readonly mappingVersion: number;
    private readonly indexVersion: number;
    private readonly aggregateVersion: number;
    private readonly stateVersion: number;
    private readonly generation: number;
    private readonly pagination: Readonly<PaginationProjection>;
    private counts: Readonly<HierarchyCounts>;

    constructor(options: Readonly<RemoteHierarchyViewOptions<T>>) {
        this.options = Object.freeze({ ...options });
        if (options.change && options.configuration)
            throw new Error('A configuration candidate already includes its expansion state');
        if (options.configuration)
            options.model.assertCanCommitConfiguration(options.configuration);
        const store = options.configuration
            ? options.configuration.hierarchyStore
            : options.model.getHierarchyStore();
        if (!store) throw new Error('Remote hierarchy view requires a hierarchical row strategy');
        options.change?.assertCanCommit();
        if (options.change) store.assertCanCommitExpansion(options.change.hierarchy);
        this.store = store;
        this.baseIndex = store.getIndex();
        this.index =
            options.change?.hierarchy.projection ??
            options.configuration?.hierarchyChange?.projection ??
            store.getIndex();
        this.mappingVersion = options.model.getMappingVersion();
        this.indexVersion = store.getIndex().getVersion();
        this.aggregateVersion = store.getAggregateVersion();
        this.stateVersion = store.getHierarchyVersion();
        this.generation = store.getGeneration();
        if (options.pinnedTotals) {
            this.unprojectedIndex = this.index;
            this.pinnedTotals = preparePinnedTotals({
                source: this.index,
                options: options.pinnedTotals,
                suppliedCounts: options.pinnedSuppliedCounts,
                readTotal: (entry) => {
                    const node = this.describeHeightNode(
                        {
                            node: entry.node,
                            level: entry.node.level ?? 1,
                            expanded: null,
                            childCount: 0,
                            expandable: false,
                            availability: 'loaded',
                        },
                        -1,
                    );
                    return node?.kind === 'aggregate'
                        ? { node, complete: store.isAggregateComplete(entry.node.parentHandle) }
                        : undefined;
                },
            });
            this.index = excludePinnedTotals(this.index, this.pinnedTotals.excludedRanks);
        }
        const count = store.getRowCount(this.index);
        this.pagination = createPaginationProjection(
            count.count,
            options.pagination ??
                options.configuration?.pagination ??
                options.change?.pagination ??
                options.model.getPaginationState(),
        );
        this.counts = Object.freeze({
            ...store.getDataCounts(),
            loadedDataRows: store.getLoadedDataRowCount(),
            visibleNodes: count.count,
            pageNodes: this.pagination.windowLength,
            displayExtent: count.kind,
        });
    }

    getCounts(): Readonly<HierarchyCounts> {
        this.assertCurrent();
        const loadedDataRows = this.store.getLoadedDataRowCount();
        if (this.counts.loadedDataRows !== loadedDataRows)
            this.counts = Object.freeze({ ...this.counts, loadedDataRows });
        return this.counts;
    }
    /** Numeric geometry is immutable and remains readable when this data view retires. */
    getRowGeometry(): RowGeometry | undefined {
        if (this.heightGeometry) return this.heightGeometry;
        this.assertCurrent();
        const source = this.index.rowGeometrySnapshot;
        if (!source) return undefined;
        return (this.heightGeometry = new WindowedRowGeometry(
            source,
            this.pagination.windowStart,
            this.pagination.windowLength,
        ));
    }

    getHeightOwner(): object {
        return this.store;
    }
    getHeightContext(prepared = true): string {
        const page = this.pagination.pagination;
        const candidate = prepared && (this.options.change || this.options.configuration);
        return `${this.store.getGeneration()}:${this.options.model.getMappingVersion()}:${this.options.model.getDataVersion()}:${this.store.getAggregateVersion()}:${this.store.getHierarchyVersion()}:${page.enabled}:${page.page}:${page.pageSize}:${candidate ? 'prepared' : 'accepted'}`;
    }
    prepareHeightPatch(
        updates: readonly Readonly<{ handle: number; height: number; fullWidth?: boolean }>[],
    ): {
        readonly geometry: RowGeometry;
        readonly assertCanCommit: () => void;
        readonly getCommittedGeometry: () => RowGeometry;
        readonly commit: () => void;
    } {
        this.assertCurrent();
        const expansion =
            this.options.change?.hierarchy ?? this.options.configuration?.hierarchyChange;
        const patch = this.store.prepareRowHeights(updates, expansion);
        if (expansion) {
            if (this.pinnedTotals) this.unprojectedIndex = expansion.projection;
            this.index = excludePinnedTotals(
                expansion.projection,
                this.pinnedTotals?.excludedRanks ?? [],
            );
        }
        const projected = this.pinnedTotals?.excludedRanks.length
            ? new PinnedTotalsRowGeometry(
                  patch.geometry,
                  new PinnedTotalsRanks(patch.geometry.dataCount, this.pinnedTotals.excludedRanks),
              )
            : patch.geometry;
        const geometry = new WindowedRowGeometry(
            projected,
            this.pagination.windowStart,
            this.pagination.windowLength,
        );
        return {
            geometry,
            getCommittedGeometry: (): RowGeometry => geometry,
            commit: patch.commit,
            assertCanCommit: patch.assertCanCommit,
        };
    }
    isCurrent(): boolean {
        try {
            this.assertCurrent();
            return true;
        } catch {
            return false;
        }
    }
    getState(): Readonly<Exclude<HierarchyState, { mode: 'flat' }>> {
        this.assertCurrent();
        const state =
            this.options.change?.hierarchy.state ??
            this.options.configuration?.hierarchyChange?.state ??
            this.store.getHierarchyState();
        if (state.mode !== 'group') throw new Error('Remote hierarchy requires grouping state');
        return state;
    }
    getIndex(): Readonly<HierarchyProjection<T>> {
        this.assertCurrent();
        return this.index;
    }
    getUnprojectedIndex(): Readonly<HierarchyProjection<T>> {
        this.assertCurrent();
        return this.unprojectedIndex ?? this.index;
    }
    getPinnedTotals(): Readonly<PinnedTotalsProjection<T>> | undefined {
        this.assertCurrent();
        return this.pinnedTotals;
    }
    withPinnedTotals(
        options: false | Readonly<PinnedTotalsOptions>,
        suppliedCounts?: Readonly<Record<PinnedRowRegion, number>>,
    ): RemoteHierarchyView<T> {
        this.assertCurrent();
        return new RemoteHierarchyView({
            ...this.options,
            pinnedTotals: normalizePinnedTotals(options),
            pinnedSuppliedCounts:
                suppliedCounts === undefined
                    ? this.options.pinnedSuppliedCounts
                    : Object.freeze({ ...suppliedCounts }),
            pagination: this.getPagination(),
        });
    }
    getPagination(): Readonly<PaginationState> {
        this.assertCurrent();
        return this.pagination.pagination;
    }
    getIdentity(): RowIdentityModel<T> {
        this.assertCurrent();
        const identity = this.options.identity;
        if (!identity || !identity.ownsRowModel(this.options.model))
            throw new Error('Structural hierarchy reads require the grid row identity owner');
        return identity;
    }
    getSourceModel(): RemoteRowModel<T> {
        this.assertCurrent();
        return this.options.model;
    }
    getSourceDisplayIndex(sourceIndex: number): number | undefined {
        this.assertCurrent();
        const node = this.store.getNodeBySourceIndex(sourceIndex);
        return this.store.getNodeSourceIndex(node) === undefined || !node
            ? undefined
            : this.displayIndexOf(node.handle);
    }
    getSourceIndexById(rowId: string): number | undefined {
        this.assertCurrent();
        return this.store.getSourceIndexById(rowId);
    }
    getSourceNodeKey(sourceIndex: number): Readonly<HierarchyNodeKey> | undefined {
        this.assertCurrent();
        const node = this.store.getNodeBySourceIndex(sourceIndex);
        return node === undefined ? undefined : this.getNodeKey(node.handle);
    }
    getDisplayNodeKey(index: number): Readonly<HierarchyNodeKey> | undefined {
        const node = this.getDisplayRow(index)?.node;
        return node === undefined || node.kind === 'sparse'
            ? undefined
            : this.getNodeKey(node.handle);
    }
    getNodeKey(handle: number): Readonly<HierarchyNodeKey> | undefined {
        this.assertCurrent();
        const node = this.store.getIndex().getNode(handle);
        if (!node) return undefined;
        const state = this.getState();
        const parent =
            node.kind === 'leaf' || node.kind === 'aggregate' ? node.parentHandle : node.handle;
        const path = parent === null ? Object.freeze([]) : this.store.getPath(parent);
        const base = { mode: 'group' as const, columns: state.columns, path };
        if (node.kind === 'leaf') {
            const identity = this.getIdentity();
            if (identity.isStable() && !this.options.model.hasRowIdProvider())
                throw new Error('Stable hierarchy data keys require accepted source row IDs');
            return Object.freeze({
                ...base,
                kind: 'data',
                dataIdentity: identity.isStable()
                    ? Object.freeze({ kind: 'stable', rowId: node.rowId })
                    : Object.freeze({
                          kind: 'source',
                          sourceIndex: node.sourceIndex,
                          dataEpoch: identity.getDataEpoch(),
                      }),
            });
        }
        if (node.kind !== 'group' && node.kind !== 'aggregate')
            throw new Error('Server hierarchy cannot contain tree nodes');
        return Object.freeze({ ...base, kind: node.kind === 'group' ? 'branch' : node.totalKind });
    }
    getBranchHandle(value: Readonly<HierarchyBranchKey>): number | undefined {
        const key = this.validateKey(value);
        if (key.kind !== 'branch') throw new Error('Expansion requires a hierarchy branch key');
        return this.store.getBranchHandle(key.path);
    }
    getNodeDisplayIndex(value: Readonly<HierarchyNodeKey>): number | undefined {
        const handle = this.nodeHandle(value);
        return handle === undefined ? undefined : this.displayIndexOf(handle);
    }
    hasNode(value: Readonly<HierarchyNodeKey>): boolean {
        return this.nodeHandle(value) !== undefined;
    }
    getNearestVisibleAncestorIndex(value: Readonly<HierarchyNodeKey>): number | undefined {
        const key = this.validateKey(value);
        let handle = this.store.getNearestKnownBranchHandle(key.path);
        while (handle !== undefined) {
            const index = this.displayIndexOf(handle);
            if (index !== undefined) return index;
            handle = this.store.getIndex().getNode(handle)?.parentHandle ?? undefined;
        }
        return undefined;
    }
    isSourceEligible(sourceIndex: number): boolean {
        this.assertCurrent();
        return (
            this.store.getNodeSourceIndex(this.store.getNodeBySourceIndex(sourceIndex)) !==
            undefined
        );
    }
    *getEligibleSourceIndices(): IterableIterator<number> {
        this.assertCurrent();
        yield* this.store.getLoadedSourceIndices();
    }
    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        const row = this.getDisplayRow(index);
        return row === undefined ? undefined : this.describeHeightNode(row, index);
    }
    getHeightHandle(key: Readonly<HierarchyNodeKey>): number | undefined {
        return this.nodeHandle(key);
    }
    getHeightHandleByRowId(rowId: string): number | undefined {
        this.assertCurrent();
        return this.store.getNodeByRowId(rowId)?.handle;
    }
    getHeightSourceIndex(handle: number): number | undefined {
        this.assertCurrent();
        const node = this.store.getIndex().getNode(handle);
        return node?.kind === 'leaf' || (node?.kind === 'tree' && node.hasData)
            ? node.sourceIndex
            : undefined;
    }
    *getKnownHeightHandles(): IterableIterator<number> {
        this.assertCurrent();
        for (const node of this.store.getIndex().getKnownNodes()) yield node.handle;
    }
    getHeightNode(handle: number): Readonly<DisplayNode<T>> | undefined {
        this.assertCurrent();
        const node = this.store.getIndex().getNode(handle);
        if (!node) return undefined;
        const index = this.displayIndexOf(handle) ?? -1;
        return this.describeHeightNode(
            {
                node,
                level: node.level ?? 1,
                expanded: node.kind === 'group' ? this.index.isExpanded(handle) : null,
                childCount: this.index.getChildCount(handle) ?? 0,
                expandable: node.kind === 'group',
                availability: this.store.getNodeStatus(node),
            },
            index,
        );
    }
    private describeHeightNode(
        row: Readonly<HierarchyRow<T>>,
        index: number,
    ): Readonly<DisplayNode<T>> | undefined {
        if (!row || row.node.kind === 'sparse') return undefined;
        const node = row.node;
        const key = this.getNodeKey(node.handle)!;
        const parentKey =
            node.parentHandle === null ? undefined : this.getNodeKey(node.parentHandle);
        const base = {
            nodeId: `${this.store.getOwnerId()}-${this.generation}-${node.handle}`,
            key,
            displayIndex: index,
            level: row.level,
            parent:
                parentKey === undefined
                    ? null
                    : Object.freeze({ kind: 'node' as const, key: parentKey }),
            availability: row.availability,
            revision:
                this.options.model.getDataVersion() +
                this.index.getVersion() +
                this.store.getAggregateVersion(),
        };
        if (node.kind === 'leaf') {
            const sourceIndex = this.store.getNodeSourceIndex(node);
            const data =
                sourceIndex === undefined ? undefined : this.store.getSourceRow(sourceIndex);
            if (sourceIndex === undefined || data === undefined) return undefined;
            const rowId = this.getIdentity().getRowId(sourceIndex, data);
            this.assertCurrent();
            if (rowId === undefined) return undefined;
            return Object.freeze({
                ...base,
                kind: 'leaf',
                hasData: true,
                data,
                rowId,
                sourceIndex,
            });
        }
        if (node.kind === 'group')
            return Object.freeze({
                ...base,
                kind: 'group',
                label: node.label,
                expanded: row.expanded === true,
                childCount: Object.freeze({
                    kind: this.store.getIndex().getChildExtent(node.handle) ?? 'estimated',
                    count: row.childCount,
                }),
            });
        if (node.kind !== 'aggregate')
            throw new Error('Server hierarchy cannot contain tree nodes');
        const values: [string, AggregateValue][] = [];
        for (const { colId } of this.getState().valueColumns) {
            const value = this.store.getAggregate(node.parentHandle, colId);
            if (value !== undefined) values.push([colId, value]);
        }
        return Object.freeze({
            ...base,
            kind: 'aggregate',
            totalKind: node.totalKind,
            values: Object.freeze(Object.fromEntries<AggregateValue>(values)),
        });
    }

    private validateKey(value: Readonly<HierarchyNodeKey>): Readonly<HierarchyNodeKey> {
        const state = this.getState();
        const key = validateHierarchyNodeKey(value, {
            mode: 'group',
            columns: state.columns,
            dataEpoch: this.options.identity?.getDataEpoch(),
        });
        if (key.kind === 'data') this.getIdentity();
        return key;
    }
    private nodeHandle(value: Readonly<HierarchyNodeKey>): number | undefined {
        const key = this.validateKey(value);
        if (key.kind === 'grandTotal') return this.store.getTotalHandle(null);
        const branch = this.store.getBranchHandle(key.path);
        if (branch === undefined) return undefined;
        if (key.kind === 'branch') return branch;
        if (key.kind === 'groupTotal') return this.store.getTotalHandle(branch);
        if (key.mode !== 'group' || key.kind !== 'data') return undefined;
        if (key.dataIdentity.kind === 'stable' && !this.getIdentity().isStable()) return undefined;
        const node =
            key.dataIdentity.kind === 'stable'
                ? this.store.getNodeByRowId(key.dataIdentity.rowId)
                : this.store.getNodeBySourceIndex(key.dataIdentity.sourceIndex);
        return node?.kind === 'leaf' && node.parentHandle === branch ? node.handle : undefined;
    }
    private displayIndexOf(handle: number): number | undefined {
        const rank = this.index.getRank(handle);
        return rank === undefined ||
            rank < this.pagination.windowStart ||
            rank >= this.pagination.windowStart + this.pagination.windowLength
            ? undefined
            : rank - this.pagination.windowStart;
    }
    getAutoColumnId(): string {
        this.assertCurrent();
        return this.options.autoColumnId;
    }
    getDisplayRow(index: number): Readonly<HierarchyRow<T>> | undefined {
        this.assertCurrent();
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.pagination.windowLength)
            return undefined;
        const node = this.index.getAt(this.pagination.windowStart + index);
        if (!node) return undefined;
        const branch = node.kind === 'group';
        const childCount = branch ? (this.index.getChildCount(node.handle) ?? 0) : 0;
        return {
            node,
            level:
                node.kind === 'sparse'
                    ? node.parentHandle === null
                        ? 1
                        : (this.store.getIndex().getNode(node.parentHandle)?.level ?? 1) + 1
                    : (node.level ?? 1),
            expanded: branch ? this.index.isExpanded(node.handle) : null,
            childCount,
            expandable:
                branch &&
                (childCount > 0 ||
                    this.store.getIndex().getChildExtent(node.handle) === 'estimated'),
            availability: this.store.getNodeStatus(node),
        };
    }
    getSourceIndex(index: number): number | undefined {
        return this.store.getNodeSourceIndex(this.getDisplayRow(index)?.node);
    }
    getSourceRow(sourceIndex: number): T | undefined {
        this.assertCurrent();
        return this.store.getSourceRow(sourceIndex);
    }
    getHierarchyCellValue(index: number, colId: string, raw: boolean): unknown {
        const row = this.getDisplayRow(index);
        if (!row || row.availability !== 'loaded' || row.node.kind === 'sparse') return undefined;
        const node = row.node;
        return this.resolveSyntheticCellValue(node, colId, raw);
    }

    getPinnedTotalCellValue(
        row: Readonly<PinnedTotalRow<T>>,
        colId: string,
        raw: boolean,
    ): unknown {
        this.assertCurrent();
        const node = this.store.getIndex().getNode(row.handle);
        if (node?.kind !== 'aggregate') throw new Error('Pinned total owner is unavailable');
        return this.resolveSyntheticCellValue(node, colId, raw);
    }

    private resolveSyntheticCellValue(
        node: Readonly<InternalNode<T>>,
        colId: string,
        raw: boolean,
    ): unknown {
        const owner = node.kind === 'aggregate' ? node.parentHandle : node.handle;
        const group = owner === null ? undefined : this.store.getIndex().getNode(owner);
        if (colId === this.options.autoColumnId) {
            const labels = this.options.labels ?? DEFAULT_VALUE_LABELS;
            if (node.kind === 'aggregate' && node.totalKind === 'grandTotal')
                return raw ? null : labels.grandTotal;
            if (node.kind === 'leaf') return '';
            if (group?.kind !== 'group') return '';
            return raw
                ? decodeHierarchyKey(group.segment)
                : node.kind === 'aggregate'
                  ? labels.groupTotal(group.label)
                  : group.label;
        }
        if (node.kind === 'leaf')
            throw new Error('Real data values belong to the source ValueService');
        const value = this.store.getAggregate(owner, colId);
        if (value === undefined || raw || !this.options.aggregateFormatter) return value;
        const state = this.options.change?.hierarchy.state ?? this.store.getHierarchyState();
        if (state.mode !== 'group') throw new Error('Remote hierarchy requires grouping state');
        const params: Readonly<AggregateFormatterParams> = Object.freeze({
            node:
                owner === null
                    ? null
                    : Object.freeze({
                          mode: 'group',
                          kind: 'branch',
                          columns: state.columns,
                          path: this.store.getPath(owner),
                      }),
            colId,
            scope: state.aggregationScope,
            value,
        });
        const work = (): string => this.options.aggregateFormatter!(params);
        const result = this.options.runCallback ? this.options.runCallback(work) : work();
        this.assertCurrent();
        if (typeof result !== 'string')
            throw new TypeError('Hierarchy aggregateFormatter must return a string');
        return result;
    }

    private assertCurrent(): void {
        if (this.options.configuration)
            this.options.model.assertCanCommitConfiguration(this.options.configuration);
        if (
            (!this.options.configuration &&
                this.options.model.getHierarchyStore() !== this.store) ||
            this.store.getIndex() !== this.baseIndex ||
            this.options.model.getMappingVersion() !== this.mappingVersion ||
            this.store.getGeneration() !== this.generation ||
            this.store.getHierarchyVersion() !== this.stateVersion ||
            this.store.getAggregateVersion() !== this.aggregateVersion ||
            this.store.getIndex().getVersion() !== this.indexVersion
        )
            throw new Error('Remote hierarchy view is stale');
        this.options.change?.assertCanCommit();
    }
}
