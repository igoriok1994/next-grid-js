import { buildClientGrouping } from './ClientGroupingBuilder.ts';
import { buildClientTree } from './ClientTreeBuilder.ts';
import { prepareClientHierarchyPayload } from './ClientHierarchyPayload.ts';
import {
    sameStrings,
    invoke,
    findGroup,
    type ActiveState,
    type GroupRecord,
    type Inventory,
    type HierarchyStructure,
} from './ClientHierarchyBuildContext.ts';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { HierarchyAddressView, HierarchyRow } from './HierarchyView';
import type { ColumnModel } from '../../model/ColumnModel';
import type { ValueService } from '../../model/ValueService';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { LegacyGridState, PaginationState } from '../../types';
import type {
    DisplayNode,
    HierarchyBranchKey,
    HierarchyCounts,
    HierarchyNodeKey,
    AggregateValue,
} from './HierarchyTypes';
import type { NormalizedHierarchyOptions } from './HierarchyNormalization';

import {
    encodeHierarchyKey,
    validateHierarchyNodeKey,
    materializeHierarchyPath,
    type HierarchyPath,
} from './HierarchyKey.ts';
import {
    HierarchyIndex,
    type HierarchyProjection,
    type HierarchyIndexEntry,
    type PreparedHierarchyIndexChange,
    type InternalNode,
} from './HierarchyIndex.ts';
import type { PreparedTreeInventory } from './TreeIngestion';
import { HierarchyStateModel, type PreparedHierarchyStateChange } from './HierarchyStateModel.ts';
import {
    AggregationService,
    type AggregateTopologyNode,
    type PreparedAggregates,
} from './AggregationService.ts';

import { createPaginationProjection } from '../client/ClientSidePagination.ts';
import { prepareClientHierarchyRowHeights } from './ClientHierarchyRowHeights.ts';
import { WindowedRowGeometry } from '../../rendering/WindowedRowGeometry.ts';
import type { RowGeometry } from '../../rendering/RowGeometry';
import type {
    RealRowParams,
    RowHeightCallback,
    PinnedTotalsOptions,
    PinnedRowRegion,
} from '../../types/layout';
import {
    preparePinnedTotals,
    excludePinnedTotals,
    normalizePinnedTotals,
    type PinnedTotalsProjection,
    type PinnedTotalRow,
} from './PinnedTotalsProjection.ts';
import type { ClientRowTransactionCandidate } from '../client/ClientRowTransactions';

export interface ClientHierarchyInput<T extends object> {
    readonly pinnedTotals?: false | Readonly<PinnedTotalsOptions>;
    readonly pinnedSuppliedCounts?: Readonly<Record<PinnedRowRegion, number>>;
    readonly rowHeights?: Readonly<{
        estimate: number;
        minHeight: number;
        maxHeight: number;
        getHeight?: RowHeightCallback<T>;
        getFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
        fullWidthHeight?: number;
    }>;
    readonly tree?: Readonly<PreparedTreeInventory<T>>;
    readonly rowModel: ClientSideRowModel<T>;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly identity: RowIdentityModel<T>;
    readonly runtime: Readonly<Exclude<NormalizedHierarchyOptions<T>, { mode: 'flat' }>>;
    readonly state: Readonly<ActiveState>;
    readonly processing: Readonly<LegacyGridState>;
    readonly runCallback?: <R>(work: () => R) => R;
}
export interface PreparedClientHierarchy<T extends object> {
    readonly hierarchy: ClientHierarchy<T>;
    readonly index: Readonly<HierarchyProjection<T>>;
    readonly aggregates: Readonly<PreparedAggregates>;
    readonly counts: Readonly<HierarchyCounts>;
    readonly pagination: Readonly<PaginationState>;
    readonly baseRevision: number;
    readonly filteredFullWidthSourceIndices?: ReadonlySet<number>;
    bindAuthoredState(state: Readonly<ActiveState>): void;
    assertCanCommit(): void;
    commit(): ClientHierarchy<T>;
    dispose(): void;
}
export interface ClientHierarchyRow<T extends object> extends HierarchyRow<T> {
    readonly node: Readonly<InternalNode<T>>;
}

let ownerSequence = 0;
const EMPTY_VALUES: Readonly<Record<string, AggregateValue>> = Object.freeze({});

/** Optional display projection; the existing client row model continues owning real rows. */
export class ClientHierarchy<T extends object> implements HierarchyAddressView<T> {
    /** Lets the core tell a client hierarchy apart without importing this class. */
    readonly isClientHierarchy = true as const;
    private inventory: Inventory<T> | null;
    private accepted = false;
    private superseded = false;
    private preparing = false;
    private destroyed = false;
    private ownsIndex: boolean;
    private ownsService: boolean;
    private geometry: { source: RowGeometry; value: RowGeometry } | null = null;

    constructor(inventory: Inventory<T>, ownsService: boolean, ownsIndex: boolean) {
        this.inventory = inventory;
        this.ownsService = ownsService;
        this.ownsIndex = ownsIndex;
    }
    getCounts(): Readonly<HierarchyCounts> {
        return this.context.counts;
    }
    isCurrent(): boolean {
        return !this.destroyed && !this.superseded;
    }
    getSourceRow(sourceIndex: number): T | undefined {
        return this.context.input.rowModel.getSourceRow(sourceIndex);
    }
    getAutoColumnId(): string {
        return this.context.input.runtime.autoColumn.colId;
    }
    getIdentity(): RowIdentityModel<T> {
        return this.context.input.identity;
    }
    getSourceModel(): ClientSideRowModel<T> {
        return this.context.input.rowModel;
    }
    getState(): Readonly<ActiveState> {
        return this.context.state;
    }
    getIndex(): Readonly<HierarchyProjection<T>> {
        return this.context.view;
    }
    getUnprojectedIndex(): Readonly<HierarchyProjection<T>> {
        return this.context.unprojectedView ?? this.context.view;
    }
    getPinnedTotals(): Readonly<PinnedTotalsProjection<T>> | undefined {
        return this.context.pinnedTotals;
    }
    getRowGeometry(): RowGeometry | undefined {
        const context = this.context;
        const source = context.view.rowGeometry;
        if (!source) return undefined;
        if (this.geometry?.source !== source)
            this.geometry = {
                source,
                value: new WindowedRowGeometry(
                    source,
                    context.projection.windowStart,
                    context.projection.windowLength,
                ),
            };
        return this.geometry.value;
    }
    /** Height-only publication leaves source, grouping state and data events untouched. */
    prepareHeightPatch(updates: readonly Readonly<{ handle: number; height: number }>[]): {
        readonly geometry: RowGeometry;
        readonly getCommittedGeometry: () => RowGeometry;
        readonly assertCanCommit: () => void;
        readonly commit: () => void;
    } {
        this.assertReady();
        const context = this.context;
        const change = context.index.prepareRowHeights(updates);
        const version = context.index.getVersion();
        const projection = excludePinnedTotals(
            change?.projection ?? context.index,
            context.pinnedTotals?.excludedRanks ?? [],
        );
        const geometry = new WindowedRowGeometry(
            projection.rowGeometry!,
            context.projection.windowStart,
            context.projection.windowLength,
        );
        const assertCanCommit = (): void => {
            this.assertReady();
            if (
                context !== this.context ||
                context.sourceVersion !== context.input.rowModel.getDataVersion() ||
                context.index.getVersion() !== version
            )
                throw new Error('Stale client height patch');
            if (change) context.index.assertCanCommit(change);
        };
        return {
            geometry,
            getCommittedGeometry: (): RowGeometry => this.getRowGeometry()!,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (change) context.index.commitPrepared(change);
                if (change && context.input.pinnedTotals !== undefined) {
                    context.unprojectedView = context.index;
                    context.view = excludePinnedTotals(
                        context.index,
                        context.pinnedTotals?.excludedRanks ?? [],
                    );
                }
            },
        };
    }
    getAggregates(): Readonly<PreparedAggregates> {
        return this.context.aggregates;
    }
    getPagination(): Readonly<PaginationState> {
        return this.context.projection.pagination;
    }
    isSourceEligible(sourceIndex: number): boolean {
        const context = this.context;
        return (
            Number.isSafeInteger(sourceIndex) &&
            sourceIndex >= 0 &&
            sourceIndex < context.sourceLeaves.length &&
            (context.eligibleSourceIndices === null ||
                context.eligibleSourceIndices.has(sourceIndex))
        );
    }
    *getEligibleSourceIndices(): IterableIterator<number> {
        const context = this.context;
        if (context.eligibleSourceIndices !== null) yield* context.eligibleSourceIndices;
        else for (let index = 0; index < context.sourceLeaves.length; index++) yield index;
    }
    getBuildContext(): Inventory<T> {
        this.assertReadable();
        return this.context;
    }

    getSourceIndex(displayIndex: number): number | undefined {
        const context = this.context;
        if (
            !Number.isSafeInteger(displayIndex) ||
            displayIndex < 0 ||
            displayIndex >= context.projection.windowLength
        )
            return undefined;
        const node = context.view.getAt(context.projection.windowStart + displayIndex);
        return node?.kind === 'leaf' || (node?.kind === 'tree' && node.hasData)
            ? node.sourceIndex
            : undefined;
    }

    getSourceDisplayIndex(sourceIndex: number): number | undefined {
        const context = this.context;
        if (!Number.isSafeInteger(sourceIndex) || sourceIndex < 0) return undefined;
        const handle = context.sourceLeaves[sourceIndex];
        if (handle === undefined) return undefined;
        const rank = context.view.getRank(handle);
        return rank === undefined ||
            rank < context.projection.windowStart ||
            rank >= context.projection.windowStart + context.projection.windowLength
            ? undefined
            : rank - context.projection.windowStart;
    }

    getSourceNodeKey(sourceIndex: number): Readonly<HierarchyNodeKey> | undefined {
        const handle = this.context.sourceLeaves[sourceIndex];
        return handle === undefined ? undefined : this.getNodeKey(handle);
    }

    getDisplayNodeKey(displayIndex: number): Readonly<HierarchyNodeKey> | undefined {
        const context = this.context;
        if (
            !Number.isSafeInteger(displayIndex) ||
            displayIndex < 0 ||
            displayIndex >= context.projection.windowLength
        )
            return undefined;
        const node = context.view.getAt(context.projection.windowStart + displayIndex);
        return node?.handle === undefined ? undefined : this.getNodeKey(node.handle);
    }

    getDisplayRow(displayIndex: number): Readonly<ClientHierarchyRow<T>> | undefined {
        const context = this.context;
        if (
            !Number.isSafeInteger(displayIndex) ||
            displayIndex < 0 ||
            displayIndex >= context.projection.windowLength
        )
            return undefined;
        const node = context.view.getAt(context.projection.windowStart + displayIndex);
        if (!node || node.kind === 'sparse') return undefined;
        const group = context.groups.get(node.handle);
        const totalOwner = context.totals.get(node.handle);
        return {
            node,
            level: group
                ? group.level
                : node.kind === 'leaf'
                  ? context.state.columns.length + 1
                  : totalOwner
                    ? context.groups.get(totalOwner)!.level + 1
                    : 1,
            expanded: group ? context.view.isExpanded(node.handle) : null,
            childCount: group ? (context.view.getChildCount(node.handle) ?? 0) : 0,
            expandable: group !== undefined && (context.view.getChildCount(node.handle) ?? 0) > 0,
            availability: 'loaded',
        };
    }

    getNodeDisplayIndex(value: Readonly<HierarchyNodeKey>): number | undefined {
        const handle = this.nodeHandle(value);
        return handle === undefined ? undefined : this.displayIndexOf(handle);
    }

    hasNode(value: Readonly<HierarchyNodeKey>): boolean {
        return this.nodeHandle(value) !== undefined;
    }

    getHeightHandle(value: Readonly<HierarchyNodeKey>): number | undefined {
        return this.nodeHandle(value);
    }
    getHeightSourceIndex(handle: number): number | undefined {
        this.assertReadable();
        return (
            this.context.leaves.get(handle)?.sourceIndex ??
            this.context.groups.get(handle)?.sourceIndex
        );
    }

    /** Hierarchy-owned display scalars; never invoke a leaf callback with fake data. */
    getHierarchyCellValue(displayIndex: number, colId: string, raw: boolean): unknown {
        const row = this.getDisplayRow(displayIndex);
        if (!row) throw new Error('Expected an available hierarchy row');
        if (
            colId !== this.context.input.runtime.autoColumn.colId &&
            this.getSourceIndex(displayIndex) !== undefined
        )
            throw new Error('Real data values belong to the source ValueService');
        const handle = row.node.handle;
        return this.resolveSyntheticCellValue(handle, colId, raw);
    }

    getPinnedTotalCellValue(
        row: Readonly<PinnedTotalRow<T>>,
        colId: string,
        raw: boolean,
    ): unknown {
        this.assertReadable();
        if (this.context.index.getNode(row.handle)?.kind !== 'aggregate')
            throw new Error('Pinned total owner is unavailable');
        return this.resolveSyntheticCellValue(row.handle, colId, raw);
    }

    private resolveSyntheticCellValue(handle: number, colId: string, raw: boolean): unknown {
        const context = this.context;
        const totalOwner = context.totals.get(handle);
        const group = context.groups.get(totalOwner ?? handle)!;
        if (colId === context.input.runtime.autoColumn.colId) {
            if (!group) return '';
            const labels = context.input.runtime.labels;
            if (totalOwner === 0) return raw ? null : labels.grandTotal;
            if (totalOwner !== undefined)
                return raw ? group.keyValue : labels.groupTotal(group.label);
            return raw ? group.keyValue : group.label;
        }
        if (!context.state.valueColumns.some((column) => column.colId === colId)) return '';
        const owner = totalOwner ?? handle;
        const values = context.aggregates.getValues(owner);
        if (values === undefined || !Object.prototype.hasOwnProperty.call(values, colId))
            throw new Error(`Hierarchy aggregate "${colId}" is unavailable`);
        const value = values[colId];
        const formatter = context.input.runtime.aggregateFormatter;
        if (raw || !formatter) return value;
        const result = invoke(context.input, () =>
            formatter(
                Object.freeze({
                    node:
                        owner === 0
                            ? null
                            : (this.getNodeKey(owner) as Readonly<HierarchyBranchKey>),
                    colId,
                    scope: context.state.aggregationScope,
                    value,
                }),
            ),
        );
        if (typeof result !== 'string')
            throw new TypeError('Hierarchy aggregateFormatter must return a string');
        return result;
    }

    private nodeHandle(value: Readonly<HierarchyNodeKey>): number | undefined {
        const context = this.context;
        const key = validateHierarchyNodeKey(value, {
            mode: context.state.mode,
            columns: context.state.columns,
            dataEpoch: context.sourceEpoch,
        });
        if (key.kind === 'grandTotal') return context.grandTotal;
        const group = findGroup(context.groups, key.path);
        if (group === undefined) return undefined;
        if (key.kind === 'data') {
            const sourceIndex =
                key.dataIdentity.kind === 'source'
                    ? key.dataIdentity.sourceIndex
                    : context.input.identity.getSourceIndexById(key.dataIdentity.rowId);
            const leaf =
                sourceIndex === undefined
                    ? undefined
                    : context.leaves.get(context.sourceLeaves[sourceIndex]);
            return leaf?.parent === group ? leaf.handle : undefined;
        }
        const handle = key.kind === 'branch' ? group : context.groups.get(group)?.totalHandle;
        return handle === undefined || (key.kind === 'groupTotal' && !context.totals.has(handle))
            ? undefined
            : handle;
    }

    /** Walk parent handles, not repeated full-path copies for every ancestor. */
    getNearestVisibleAncestorIndex(value: Readonly<HierarchyNodeKey>): number | undefined {
        const context = this.context;
        const key = validateHierarchyNodeKey(value, {
            mode: context.state.mode,
            columns: context.state.columns,
            dataEpoch: context.sourceEpoch,
        });
        let handle = 0;
        for (const segment of key.path) {
            const child = context.groups.get(handle)?.children.get(segment);
            if (child === undefined) break;
            handle = child;
        }
        while (handle !== 0) {
            const index = this.displayIndexOf(handle);
            if (index !== undefined) return index;
            handle = context.groups.get(handle)?.parent ?? 0;
        }
        return undefined;
    }

    private displayIndexOf(handle: number): number | undefined {
        const context = this.context;
        const rank = context.view.getRank(handle);
        return rank === undefined ||
            rank < context.projection.windowStart ||
            rank >= context.projection.windowStart + context.projection.windowLength
            ? undefined
            : rank - context.projection.windowStart;
    }

    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined {
        this.assertReadable();
        const context = this.context;
        if (!Number.isSafeInteger(index) || index < 0 || index >= context.projection.windowLength)
            return undefined;
        const node = context.view.getAt(context.projection.windowStart + index);
        if (!node || node.kind === 'sparse') return undefined;
        return this.getHeightNode(node.handle, index, node);
    }

    /** Internal descriptor for explicit invalidation, including collapsed/off-page metadata. */
    getHeightNode(
        handle: number,
        index = -1,
        preparedNode?: ReturnType<HierarchyIndex<T>['getNode']>,
    ): Readonly<DisplayNode<T>> | undefined {
        this.assertReadable();
        const context = this.context;
        const node = preparedNode ?? context.index.getNode(handle);
        if (!node) return undefined;
        const leaf = context.leaves.get(node.handle);
        const group = context.groups.get(node.handle);
        const totalOwner = context.totals.get(node.handle);
        const parentHandle =
            leaf?.parent ?? (group ? group.parent : totalOwner === 0 ? null : totalOwner);
        const key = this.getNodeKey(node.handle)!;
        const base = {
            nodeId: `${context.ownerId}-${node.handle}`,
            key,
            displayIndex: index,
            level: leaf
                ? context.state.columns.length + 1
                : group
                  ? group.level
                  : totalOwner
                    ? context.groups.get(totalOwner)!.level + 1
                    : 1,
            parent:
                parentHandle === null || parentHandle === undefined || parentHandle === 0
                    ? null
                    : Object.freeze({ kind: 'node' as const, key: this.getNodeKey(parentHandle)! }),
            availability: 'loaded' as const,
            revision: context.revision + context.view.getVersion(),
        };
        if (leaf)
            return Object.freeze({
                ...base,
                kind: 'leaf',
                hasData: true,
                data: leaf.data,
                sourceIndex: leaf.sourceIndex,
                rowId: leaf.rowId,
            });
        if (group)
            if (node.kind === 'tree') {
                const branch = {
                    ...base,
                    kind: 'tree' as const,
                    expanded: context.view.isExpanded(group.handle),
                    childCount: Object.freeze({
                        kind: 'final' as const,
                        count: context.view.getChildCount(group.handle)!,
                    }),
                };
                return node.hasData
                    ? Object.freeze({
                          ...branch,
                          hasData: true,
                          data: node.data!,
                          sourceIndex: node.sourceIndex,
                          rowId: node.rowId,
                      })
                    : Object.freeze({ ...branch, hasData: false });
            } else
                return Object.freeze({
                    ...base,
                    kind: 'group',
                    label: group.label,
                    expanded: context.view.isExpanded(group.handle),
                    childCount: Object.freeze({
                        kind: 'final',
                        count: context.view.getChildCount(group.handle)!,
                    }),
                });
        return Object.freeze({
            ...base,
            kind: 'aggregate',
            totalKind: totalOwner === 0 ? 'grandTotal' : 'groupTotal',
            values: context.aggregates.getValues(totalOwner ?? 0) ?? EMPTY_VALUES,
        });
    }

    getBranchHandle(key: Readonly<HierarchyBranchKey>): number | undefined {
        const context = this.context;
        const branch = validateHierarchyNodeKey(key, {
            mode: context.state.mode,
            columns: context.state.columns,
        });
        if (branch.kind !== 'branch') throw new Error('Expansion requires a hierarchy branch key');
        return findGroup(context.groups, branch.path);
    }

    getNodeKey(handle: number): Readonly<HierarchyNodeKey> | undefined {
        const context = this.context;
        const leaf = context.leaves.get(handle);
        const totalOwner = context.totals.get(handle);
        if (handle === 0 && totalOwner === undefined && !leaf) return undefined;
        const groupHandle = leaf?.parent ?? totalOwner ?? handle;
        if (!context.groups.has(groupHandle)) return undefined;
        const path = groupPath(context.groups, groupHandle);
        if (context.state.mode === 'tree')
            return Object.freeze({
                mode: 'tree',
                columns: Object.freeze([]) as readonly [],
                path,
                kind:
                    totalOwner === 0
                        ? 'grandTotal'
                        : totalOwner === undefined
                          ? 'branch'
                          : 'groupTotal',
            });
        const common = { mode: 'group' as const, columns: context.state.columns, path };
        if (leaf)
            return Object.freeze({
                ...common,
                kind: 'data',
                dataIdentity: context.stableIdentity
                    ? Object.freeze({ kind: 'stable', rowId: leaf.rowId })
                    : Object.freeze({
                          kind: 'source',
                          sourceIndex: leaf.sourceIndex,
                          dataEpoch: context.sourceEpoch,
                      }),
            });
        return Object.freeze({
            ...common,
            kind:
                totalOwner === 0
                    ? 'grandTotal'
                    : totalOwner === undefined
                      ? 'branch'
                      : 'groupTotal',
        });
    }

    beginPreparation(): void {
        this.assertReady();
        this.preparing = true;
    }
    endPreparation(): void {
        this.preparing = false;
    }
    assertReady(): void {
        this.assertReadable();
        if (!this.accepted || this.superseded || this.preparing)
            throw new Error('Stale or reentrant client hierarchy preparation');
    }
    accept(previous?: ClientHierarchy<T>): void {
        if (previous) {
            previous.assertReady();
            previous.superseded = true;
            previous.ownsService = false;
            if (previous.context.index === this.context.index) previous.ownsIndex = false;
        }
        this.accepted = true;
        this.ownsService = true;
        this.ownsIndex = true;
    }
    destroy(): void {
        if (this.preparing) throw new Error('Cannot destroy client hierarchy during preparation');
        if (this.destroyed) return;
        this.destroyed = true;
        const inventory = this.inventory!;
        this.inventory = null;
        this.geometry = null;
        if (this.ownsIndex) inventory.index.destroy();
        if (this.ownsService) inventory.service.destroy();
    }
    private get context(): Inventory<T> {
        if (this.inventory === null) throw new Error('Cannot use a destroyed client hierarchy');
        return this.inventory;
    }
    private assertReadable(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed client hierarchy');
    }
}

export function prepareClientHierarchy<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    previous?: ClientHierarchy<T>,
    changes?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<PreparedClientHierarchy<T>> {
    previous?.beginPreparation();
    try {
        if (changes !== undefined)
            input = { ...input, rowModel: changes.rowModel, identity: changes.identity };
        // Snapshot the command's references/scalars before invoking application code.
        input = Object.freeze({
            rowModel: input.rowModel,
            columnModel: input.columnModel,
            valueService: input.valueService,
            identity: input.identity,
            runtime: input.runtime,
            state: input.state,
            processing: input.processing,
            runCallback: input.runCallback,
            tree: input.tree,
            rowHeights: input.rowHeights,
            ...(input.pinnedTotals === undefined
                ? {}
                : { pinnedTotals: normalizePinnedTotals(input.pinnedTotals) }),
            ...(input.pinnedSuppliedCounts === undefined
                ? {}
                : { pinnedSuppliedCounts: Object.freeze({ ...input.pinnedSuppliedCounts }) }),
        });
        if (input.runtime.mode !== input.state.mode)
            throw new Error('Hierarchy state does not match its runtime adapter');
        if (!input.identity.ownsRowModel(input.rowModel))
            throw new Error('Hierarchy identity does not own the source row model');
        const old = previous?.getBuildContext();
        const sourceVersion = input.rowModel.getDataVersion();
        const canReuse =
            old !== undefined &&
            input.rowModel === old.input.rowModel &&
            input.identity === old.input.identity &&
            sourceVersion === old.sourceVersion &&
            input.columnModel === old.input.columnModel &&
            input.valueService === old.input.valueService &&
            input.runtime === old.input.runtime &&
            input.tree === old.input.tree &&
            input.rowHeights === old.input.rowHeights &&
            (input.state === old.state ||
                (input.state === old.input.state && Object.isFrozen(input.state))) &&
            sameQuery(input.processing, old.input.processing);
        if (canReuse) {
            const projection = createPaginationProjection(
                old.index.getVisibleCount(),
                input.processing.pagination,
            );
            const counts = Object.freeze({ ...old.counts, pageNodes: projection.windowLength });
            return finishCandidate({ ...old, input, projection, counts }, previous, false);
        }
        const payload = old && changes ? prepareClientHierarchyPayload(input, old, changes) : null;
        if (payload)
            return finishCandidate(payload.inventory, previous, true, { index: payload.index });
        const structure =
            input.runtime.mode === 'tree'
                ? buildClientTree(input, old, changes)
                : buildClientGrouping(input, old, sourceVersion, changes);
        return prepareHierarchyStructure(structure, previous, changes);
    } finally {
        previous?.endPreparation();
    }
}

type IndexBranchData<T extends object> =
    | { readonly kind: 'group'; readonly label: string }
    | { readonly kind: 'tree'; readonly hasData: false }
    | {
          readonly kind: 'tree';
          readonly hasData: true;
          readonly data: T;
          readonly sourceIndex: number;
          readonly rowId: string;
      };
function branchIndexNode<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    state: Readonly<ActiveState>,
    group: Readonly<GroupRecord>,
): IndexBranchData<T> {
    if (state.mode === 'group') return { kind: 'group', label: group.label };
    if (group.sourceIndex === undefined) return { kind: 'tree', hasData: false };
    const sourceIndex = group.sourceIndex;
    const data = input.rowModel.getSourceRow(sourceIndex)!;
    const rowId = invoke(input, () => input.identity.getRowId(sourceIndex, data));
    if (rowId === undefined) throw new Error('Tree data node requires source identity');
    return { kind: 'tree', hasData: true, sourceIndex, data, rowId };
}

function prepareHierarchyStructure<T extends object>(
    structure: Readonly<HierarchyStructure<T>>,
    previous?: ClientHierarchy<T>,
    changes?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<PreparedClientHierarchy<T>> {
    const {
        input,
        state,
        groups,
        leaves,
        sourceLeaves,
        visibleChildren,
        eligible,
        eligibleRows,
        leafOrder,
        keyColumns: columns,
        sourceRemap,
    } = structure;
    const old = previous?.getBuildContext();
    const schemaMatches =
        old !== undefined &&
        old.state.mode === state.mode &&
        sameStrings(old.state.columns, state.columns);
    const count = input.rowModel.getSourceRowCount();
    const sourceVersion = input.rowModel.getDataVersion();
    const sourceEpoch = input.identity.getDataEpoch();
    let nextHandle = structure.nextHandle;
    const allocate = (): number => {
        if (!Number.isSafeInteger(nextHandle + 1))
            throw new RangeError('Hierarchy handle capacity exceeded');
        return nextHandle++;
    };
    const totals = new Map<number, number>();
    if (state.groupTotals)
        for (const group of groups.values())
            // Terminal tree rows retain branch keys for stable identity, but own no subtotal.
            if (group.handle !== 0 && (state.mode === 'group' || group.children.size > 0)) {
                group.totalHandle = schemaMatches
                    ? old.groups.get(group.handle)?.totalHandle
                    : undefined;
                group.totalHandle ??= allocate();
                totals.set(group.totalHandle, group.handle);
            }
    const grandTotal = state.grandTotal
        ? schemaMatches && old.grandTotal !== undefined
            ? old.grandTotal
            : allocate()
        : undefined;
    if (grandTotal !== undefined) totals.set(grandTotal, 0);
    const overrides = expansionTrie(state);
    const expanded = new Map<number, boolean>();
    const cursors = new Map<number, ExpansionTrie | undefined>([[0, overrides]]);
    for (const group of groups.values())
        if (group.handle !== 0) {
            const cursor = cursors.get(group.parent!)?.children.get(group.segment);
            cursors.set(group.handle, cursor);
            expanded.set(
                group.handle,
                cursor?.expanded ??
                    (state.expansion.defaultExpandedDepth === 'all' ||
                        group.level <= state.expansion.defaultExpandedDepth),
            );
        }
    const entries: HierarchyIndexEntry<T>[] = [];
    const rootChildren = visibleChildren.get(0) ?? [];
    const positions = new Map<number, number>();
    for (const children of visibleChildren.values())
        children.forEach((handle, position) => positions.set(handle, position));
    for (const group of groups.values())
        if (group.handle !== 0 && group.eligible) {
            const children = visibleChildren.get(group.handle) ?? [];
            entries.push({
                node: {
                    handle: group.handle,
                    parentHandle: group.parent === 0 ? null : group.parent,
                    siblingIndex: positions.get(group.handle)!,
                    segment: group.segment,
                    ...branchIndexNode(input, state, group),
                },
                expanded: expanded.get(group.handle),
                childCount: children.length,
                totalHandle: group.totalHandle,
            });
            if (group.totalHandle !== undefined)
                entries.push({
                    node: {
                        handle: group.totalHandle,
                        parentHandle: group.handle,
                        siblingIndex: children.length,
                        segment: group.segment,
                        kind: 'aggregate',
                        totalKind: 'groupTotal',
                    },
                });
        }
    for (const handle of leafOrder) {
        const leaf = leaves.get(handle)!;
        entries.push({
            node: {
                ...leaf,
                parentHandle: leaf.parent,
                siblingIndex: positions.get(handle)!,
                segment: encodeHierarchyKey(leaf.rowId),
                kind: 'leaf',
            },
        });
    }
    if (grandTotal !== undefined)
        entries.push({
            node: {
                handle: grandTotal,
                parentHandle: null,
                siblingIndex: rootChildren.length,
                segment: '',
                kind: 'aggregate',
                totalKind: 'grandTotal',
            },
        });
    const index = new HierarchyIndex(entries, { rowHeights: input.rowHeights });
    const preparedTopology = new Map<number, AggregateTopologyNode>();
    for (const group of groups.values())
        preparedTopology.set(group.handle, {
            handle: group.handle,
            parentHandle: group.parent,
            children: [...group.children.values(), ...group.leaves],
            sourceIndex: group.sourceIndex,
            aggregate: group.handle === 0 || group.eligible,
            getKey: groupKeyReader(state.columns, group.path, state.mode),
        });
    for (const leaf of leaves.values())
        preparedTopology.set(leaf.handle, {
            handle: leaf.handle,
            parentHandle: leaf.parent,
            children: [],
            sourceIndex: leaf.sourceIndex,
            aggregate: false,
            getKey: (): null => null,
        });
    const topology = retainAggregateTopology(
        preparedTopology,
        schemaMatches ? old.aggregateTopology : undefined,
    );
    const affected =
        old &&
        changes !== undefined &&
        schemaMatches &&
        sameQuery(input.processing, old.input.processing)
            ? new Set<number>()
            : undefined;
    if (affected && old && changes) {
        for (const row of changes.added) affected.add(sourceLeaves[row.sourceIndex]);
        for (const row of changes.updated) {
            affected.add(sourceLeaves[row.sourceIndex]);
            affected.add(old.sourceLeaves[row.previousSourceIndex]);
        }
        for (const row of changes.removed) affected.add(old.sourceLeaves[row.sourceIndex]);
    }
    const service = old?.service ?? new AggregationService<T>();
    const aggregates = service.prepare(
        {
            rowModel: input.rowModel,
            columnModel: input.columnModel,
            valueService: input.valueService,
            topology,
            valueColumns: state.valueColumns,
            registry: input.runtime.aggregateFunctions,
            scope: state.aggregationScope,
            eligibleSourceIndices: eligible,
            sourceEpoch: input.identity.getDataEpoch(),
            sourceRemap: changes === undefined ? undefined : sourceRemap,
            forceValueRefresh:
                old !== undefined &&
                changes === undefined &&
                (input.rowModel !== old.input.rowModel || sourceVersion !== old.sourceVersion),
            runCallback: input.runCallback,
        },
        old?.aggregates,
        affected,
    );
    const projection = createPaginationProjection(
        index.getVisibleCount(),
        input.processing.pagination,
    );
    const counts: Readonly<HierarchyCounts> = Object.freeze({
        sourceRows: count,
        eligibleRows,
        loadedDataRows: count,
        visibleNodes: index.getVisibleCount(),
        pageNodes: projection.windowLength,
        displayExtent: 'final',
    });
    return finishCandidate(
        {
            input,
            state,
            groups,
            leaves,
            sourceLeaves: Object.freeze(sourceLeaves),
            eligibleSourceIndices: eligible,
            visibleChildren,
            totals,
            grandTotal,
            index,
            view: index,
            service,
            aggregates,
            projection,
            counts,
            sourceVersion,
            nextHandle,
            ownerId: schemaMatches ? old.ownerId : `hierarchy${++ownerSequence}`,
            revision: old ? old.revision + old.index.getVersion() + 1 : 1,
            keyColumns: columns,
            keyReader: input.valueService.getValue,
            sourceEpoch,
            stableIdentity: input.identity.isStable(),
            aggregateTopology: topology,
        },
        previous,
        true,
    );
}

/** Composes the existing authored-state owner with a persistent rank-index change. */
export function prepareClientHierarchyExpansion<T extends object>(
    previous: ClientHierarchy<T>,
    stateOwner: HierarchyStateModel,
    handle: number,
    expanded: boolean,
): Readonly<PreparedClientHierarchy<T>> | null {
    return prepareExpansionView(previous, stateOwner, handle, expanded);
}

/** Client inventory is complete; remote known-only policy is prepared by its own adapter. */
export function prepareClientHierarchyKnownExpansion<T extends object>(
    previous: ClientHierarchy<T>,
    stateOwner: HierarchyStateModel,
    expanded: boolean,
): Readonly<PreparedClientHierarchy<T>> | null {
    return prepareExpansionView(previous, stateOwner, null, expanded);
}

function prepareExpansionView<T extends object>(
    previous: ClientHierarchy<T>,
    stateOwner: HierarchyStateModel,
    handle: number | null,
    expanded: boolean,
): Readonly<PreparedClientHierarchy<T>> | null {
    previous.beginPreparation();
    try {
        const old = previous.getBuildContext();
        const authored = stateOwner.getSnapshot();
        if (authored !== old.input.state && authored !== old.state)
            throw new Error('Client hierarchy authored state is stale');
        if (typeof expanded !== 'boolean')
            throw new Error('Invalid client hierarchy expansion policy');
        let state: Readonly<PreparedHierarchyStateChange> | null;
        let index: Readonly<PreparedHierarchyIndexChange<T>> | null;
        if (handle === null) {
            state = stateOwner.prepareState({
                ...authored,
                expansion: {
                    defaultExpandedDepth: expanded ? 'all' : 0,
                    overrides: [],
                },
            });
            index = old.index.prepareKnownExpansion(expanded);
        } else {
            if (!old.groups.has(handle) || handle === 0)
                throw new Error('Expansion requires a known hierarchy branch');
            const key = previous.getNodeKey(handle);
            if (key?.kind !== 'branch') throw new Error('Expansion requires a branch key');
            state = stateOwner.prepareExpansion({ ...key, kind: 'branch' }, expanded);
            index = old.index.getNode(handle) ? old.index.prepareExpansion(handle, expanded) : null;
        }
        if (!state && !index) return null;
        if (!state || state.state.mode === 'flat')
            throw new Error('Client hierarchy expansion state does not match its index');
        const view = index?.projection ?? old.index;
        const visibleCount = view.getVisibleCount();
        const projection = createPaginationProjection(
            visibleCount,
            old.input.processing.pagination,
        );
        const counts = Object.freeze({
            ...old.counts,
            visibleNodes: visibleCount,
            pageNodes: projection.windowLength,
        });
        return finishCandidate(
            {
                ...old,
                input: Object.freeze({ ...old.input, state: state.state }),
                state: state.state,
                view,
                projection,
                counts,
            },
            previous,
            false,
            { state: { owner: stateOwner, change: state }, index },
        );
    } finally {
        previous.endPreparation();
    }
}

interface HierarchyParticipants<T extends object> {
    readonly state?: Readonly<{
        owner: HierarchyStateModel;
        change: Readonly<PreparedHierarchyStateChange>;
    }>;
    readonly index: Readonly<PreparedHierarchyIndexChange<T>> | null;
}

/**
 * Re-reads row heights. New height input (a runtime row height change) rebuilds the hierarchy
 * index, whose estimate is fixed at construction; the structure and expansion stay the same.
 */
export function prepareClientHierarchyHeightReset<T extends object>(
    previous: ClientHierarchy<T>,
    handles?: ReadonlySet<number>,
    rowHeights?: ClientHierarchyInput<T>['rowHeights'],
): Readonly<PreparedClientHierarchy<T>> {
    previous.assertReady();
    const context = previous.getBuildContext();
    if (rowHeights !== undefined && rowHeights !== context.input.rowHeights)
        return prepareClientHierarchy({ ...context.input, rowHeights }, previous);
    const known =
        handles ??
        new Set([
            ...context.leaves.keys(),
            ...context.groups.keys(),
            ...context.totals.keys(),
            ...(context.grandTotal === undefined ? [] : [context.grandTotal]),
        ]);
    return finishCandidate({ ...context }, previous, false, undefined, known);
}

export function prepareClientHierarchyPinnedTotals<T extends object>(
    previous: ClientHierarchy<T>,
    options: false | Readonly<PinnedTotalsOptions>,
    suppliedCounts?: Readonly<Record<PinnedRowRegion, number>>,
): Readonly<PreparedClientHierarchy<T>> {
    previous.beginPreparation();
    try {
        const old = previous.getBuildContext();
        return finishCandidate(
            {
                ...old,
                input: Object.freeze({
                    ...old.input,
                    pinnedTotals: normalizePinnedTotals(options),
                    pinnedSuppliedCounts:
                        suppliedCounts === undefined
                            ? old.input.pinnedSuppliedCounts
                            : Object.freeze({ ...suppliedCounts }),
                }),
            },
            previous,
            false,
        );
    } finally {
        previous.endPreparation();
    }
}

function finishCandidate<T extends object>(
    inventory: Inventory<T>,
    previous: ClientHierarchy<T> | undefined,
    commitAggregates: boolean,
    participants?: Readonly<HierarchyParticipants<T>>,
    heightIndices?: ReadonlySet<number>,
): Readonly<PreparedClientHierarchy<T>> {
    inventory = {
        ...inventory,
        input: Object.freeze({
            ...inventory.input,
            processing: Object.freeze({
                ...inventory.input.processing,
                pagination: inventory.projection.pagination,
            }),
        }),
    };
    const hierarchy = new ClientHierarchy(
        inventory,
        previous === undefined,
        inventory.index !== previous?.getBuildContext().index,
    );
    const raw =
        inventory.view === previous?.getBuildContext().view
            ? (inventory.unprojectedView ?? inventory.view)
            : inventory.view;
    const filteredFullWidthSources =
        heightIndices && inventory.input.rowHeights?.getFullWidth ? new Set<number>() : undefined;
    try {
        if (inventory.input.pinnedTotals !== undefined) {
            inventory.view = raw;
            inventory.pinnedTotals =
                inventory.input.pinnedTotals === false
                    ? undefined
                    : preparePinnedTotals({
                          source: raw,
                          options: inventory.input.pinnedTotals,
                          suppliedCounts: inventory.input.pinnedSuppliedCounts,
                          readTotal: (entry) => {
                              const node = hierarchy.getHeightNode(
                                  entry.node.handle,
                                  -1,
                                  entry.node,
                              );
                              return node?.kind === 'aggregate'
                                  ? { node, complete: true }
                                  : undefined;
                          },
                      });
            inventory.unprojectedView = raw;
            inventory.view = excludePinnedTotals(raw, inventory.pinnedTotals?.excludedRanks ?? []);
            inventory.projection = createPaginationProjection(
                inventory.view.getVisibleCount(),
                inventory.input.processing.pagination,
            );
            inventory.counts = Object.freeze({
                ...inventory.counts,
                visibleNodes: inventory.view.getVisibleCount(),
                pageNodes: inventory.projection.windowLength,
            });
            inventory.input = Object.freeze({
                ...inventory.input,
                processing: Object.freeze({
                    ...inventory.input.processing,
                    pagination: inventory.projection.pagination,
                }),
            });
        }
        const heights = prepareClientHierarchyRowHeights(
            hierarchy,
            inventory,
            participants?.index,
            heightIndices,
            previous,
            filteredFullWidthSources,
        );
        if (heights) {
            participants = { ...participants, index: heights };
            inventory.view = excludePinnedTotals(
                heights.projection,
                inventory.pinnedTotals?.excludedRanks ?? [],
            );
            if (inventory.input.pinnedTotals !== undefined)
                inventory.unprojectedView = heights.projection;
        }
    } catch (error) {
        hierarchy.destroy();
        throw error;
    }
    let consumed = false;
    const assertCanCommit = (): void => {
        if (consumed) throw new Error('Client hierarchy candidate is stale or consumed');
        hierarchy.getBuildContext();
        previous?.assertReady();
        if (inventory.input.rowModel.getDataVersion() !== inventory.sourceVersion)
            throw new Error('Client hierarchy source revision is stale');
        if (commitAggregates) inventory.aggregates.assertCanCommit();
        if (participants) {
            if (participants.index) inventory.index.assertCanCommit(participants.index);
            if (participants.state)
                participants.state.owner.assertCanCommit(participants.state.change);
        }
    };
    return Object.freeze({
        hierarchy,
        index: inventory.view,
        aggregates: inventory.aggregates,
        counts: inventory.counts,
        pagination: inventory.projection.pagination,
        baseRevision: inventory.aggregates.baseRevision,
        ...(filteredFullWidthSources?.size
            ? { filteredFullWidthSourceIndices: filteredFullWidthSources }
            : undefined),
        bindAuthoredState: (state: Readonly<ActiveState>): void => {
            assertCanCommit();
            // The coordinator supplies its normalized authored participant for this view.
            if (
                state.mode !== inventory.state.mode ||
                !sameStrings(state.columns, inventory.state.columns)
            )
                throw new Error('Authored hierarchy binding belongs to another schema');
            inventory.state = state;
            inventory.input = Object.freeze({ ...inventory.input, state });
        },
        assertCanCommit,
        commit: (): ClientHierarchy<T> => {
            assertCanCommit();
            if (commitAggregates) inventory.aggregates.commit();
            if (participants) {
                if (participants.index) inventory.index.commitPrepared(participants.index);
                if (participants.state)
                    participants.state.owner.commitPrepared(participants.state.change);
                inventory.view = excludePinnedTotals(
                    inventory.index,
                    inventory.pinnedTotals?.excludedRanks ?? [],
                );
                if (inventory.input.pinnedTotals !== undefined)
                    inventory.unprojectedView = inventory.index;
            }
            hierarchy.accept(previous);
            consumed = true;
            return hierarchy;
        },
        dispose: (): void => {
            if (consumed) throw new Error('Cannot dispose a consumed hierarchy candidate');
            consumed = true;
            hierarchy.destroy();
        },
    });
}

function retainAggregateTopology(
    next: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    previous?: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
): ReadonlyMap<number, Readonly<AggregateTopologyNode>> {
    const result = new Map<number, Readonly<AggregateTopologyNode>>();
    let unchanged = previous !== undefined && next.size === previous.size;
    for (const [handle, node] of next) {
        const old = previous?.get(handle);
        if (
            old &&
            old.parentHandle === node.parentHandle &&
            old.sourceIndex === node.sourceIndex &&
            old.aggregate === node.aggregate &&
            old.children.length === node.children.length &&
            old.children.every((child, index) => child === node.children[index])
        )
            result.set(handle, old);
        else {
            unchanged = false;
            result.set(
                handle,
                Object.freeze({ ...node, children: Object.freeze([...node.children]) }),
            );
        }
    }
    return unchanged ? previous! : result;
}
function sameQuery(left: Readonly<LegacyGridState>, right: Readonly<LegacyGridState>): boolean {
    return (
        left.quickFilter === right.quickFilter &&
        JSON.stringify(left.sort) === JSON.stringify(right.sort) &&
        JSON.stringify(left.filters) === JSON.stringify(right.filters)
    );
}

function groupPath(groups: ReadonlyMap<number, GroupRecord>, handle: number): readonly string[] {
    return materializeHierarchyPath(groups.get(handle)!.path);
}
function groupKeyReader(
    columns: readonly string[],
    path: HierarchyPath,
    mode: 'group' | 'tree' = 'group',
): () => Readonly<HierarchyBranchKey> | null {
    return (): Readonly<HierarchyBranchKey> | null =>
        path.depth === 0
            ? null
            : mode === 'tree'
              ? Object.freeze({
                    mode,
                    kind: 'branch',
                    columns: Object.freeze([]) as readonly [],
                    path: materializeHierarchyPath(path),
                })
              : branchKey(columns, materializeHierarchyPath(path));
}
function branchKey(
    columns: readonly string[],
    path: readonly string[],
): Readonly<HierarchyBranchKey> {
    return Object.freeze({ mode: 'group', kind: 'branch', columns, path });
}

interface ExpansionTrie {
    expanded?: boolean;
    readonly children: Map<string, ExpansionTrie>;
}
function expansionTrie(state: Readonly<ActiveState>): ExpansionTrie {
    const root: ExpansionTrie = { children: new Map() };
    for (const item of state.expansion.overrides) {
        const key = validateHierarchyNodeKey(item.key, {
            mode: state.mode,
            columns: state.columns,
        });
        let current = root;
        for (const segment of key.path) {
            let next = current.children.get(segment);
            if (!next) {
                next = { children: new Map() };
                current.children.set(segment, next);
            }
            current = next;
        }
        current.expanded = item.expanded;
    }
    return root;
}
