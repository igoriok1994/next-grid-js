import type { ClientSideRowModel } from '../../model/RowModel';
import type { HierarchyAddressView, HierarchyRow } from './HierarchyView';
import type { ColumnModel, NormalizedColumn } from '../../model/ColumnModel';
import type { ValueService } from '../../model/ValueService';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { LegacyGridState, PaginationState } from '../../types';
import type {
    DisplayNode,
    HierarchyBranchKey,
    HierarchyCounts,
    HierarchyNodeKey,
    HierarchyState,
    AggregateValue,
    HierarchyKeyValue,
} from './HierarchyTypes';
import type { NormalizedHierarchyOptions } from './HierarchyNormalization';
import { normalizeHierarchyState } from './HierarchyNormalization.ts';
import {
    encodeHierarchyKey,
    decodeHierarchyKey,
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
import { createClientDataView } from '../client/ClientDataPipeline.ts';
import {
    createPaginationProjection,
    type PaginationProjection,
} from '../client/ClientSidePagination.ts';
import type { ClientRowTransactionCandidate } from '../client/ClientRowTransactions';

type ActiveState = Exclude<HierarchyState, { mode: 'flat' }>;
export interface ClientHierarchyInput<T extends object> {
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
    bindAuthoredState(state: Readonly<ActiveState>): void;
    assertCanCommit(): void;
    commit(): ClientHierarchy<T>;
    dispose(): void;
}
export interface ClientHierarchyRow<T extends object> extends HierarchyRow<T> {
    readonly node: Readonly<InternalNode<T>>;
}
interface GroupRecord {
    readonly handle: number;
    readonly parent: number | null;
    readonly segment: string;
    readonly level: number;
    readonly firstSource: number;
    readonly keyValue: HierarchyKeyValue;
    readonly label: string;
    readonly path: HierarchyPath;
    readonly sourceIndex?: number;
    readonly children: Map<string, number>;
    readonly leaves: number[];
    totalHandle?: number;
    eligible: boolean;
}
interface LeafRecord<T extends object> {
    readonly handle: number;
    readonly parent: number;
    readonly sourceIndex: number;
    readonly rowId: string;
    readonly data: T;
}
interface Inventory<T extends object> {
    input: Readonly<ClientHierarchyInput<T>>;
    state: Readonly<ActiveState>;
    readonly groups: ReadonlyMap<number, GroupRecord>;
    readonly leaves: ReadonlyMap<number, LeafRecord<T>>;
    readonly sourceLeaves: readonly number[];
    readonly eligibleSourceIndices: ReadonlySet<number> | null;
    readonly visibleChildren: ReadonlyMap<number, readonly number[]>;
    readonly totals: ReadonlyMap<number, number>;
    readonly grandTotal: number | undefined;
    readonly index: HierarchyIndex<T>;
    view: Readonly<HierarchyProjection<T>>;
    readonly service: AggregationService<T>;
    readonly aggregates: Readonly<PreparedAggregates>;
    readonly projection: Readonly<PaginationProjection>;
    readonly counts: Readonly<HierarchyCounts>;
    readonly sourceVersion: number;
    readonly nextHandle: number;
    readonly ownerId: string;
    readonly revision: number;
    readonly keyColumns: readonly Readonly<NormalizedColumn<T>>[];
    readonly keyReader: ValueService<T>['getValue'];
    readonly sourceEpoch: string;
    readonly stableIdentity: boolean;
    readonly aggregateTopology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>;
}
let ownerSequence = 0;
const EMPTY_VALUES: Readonly<Record<string, AggregateValue>> = Object.freeze({});

/** Optional display projection; the existing client row model continues owning real rows. */
export class ClientHierarchy<T extends object> implements HierarchyAddressView<T> {
    private inventory: Inventory<T> | null;
    private accepted = false;
    private superseded = false;
    private preparing = false;
    private destroyed = false;
    private ownsIndex: boolean;
    private ownsService: boolean;

    constructor(inventory: Inventory<T>, ownsService: boolean, ownsIndex: boolean) {
        this.inventory = inventory;
        this.ownsService = ownsService;
        this.ownsIndex = ownsIndex;
    }
    getCounts(): Readonly<HierarchyCounts> {
        return this.context.counts;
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

    /** Hierarchy-owned display scalars; never invoke a leaf callback with fake data. */
    getHierarchyCellValue(displayIndex: number, colId: string, raw: boolean): unknown {
        const context = this.context;
        const row = this.getDisplayRow(displayIndex);
        if (!row) throw new Error('Expected an available hierarchy row');
        const handle = row.node.handle;
        const totalOwner = context.totals.get(handle);
        const group = context.groups.get(totalOwner ?? handle)!;
        if (colId === context.input.runtime.autoColumn.colId) {
            if (!group) return '';
            if (totalOwner === 0) return raw ? null : 'Grand total';
            if (totalOwner !== undefined) return raw ? group.keyValue : `${group.label} total`;
            return raw ? group.keyValue : group.label;
        }
        if (this.getSourceIndex(displayIndex) !== undefined)
            throw new Error('Real data values belong to the source ValueService');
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
        if (input.runtime.mode === 'tree') return prepareTreeStructure(input, previous, changes);
        if (input.state.mode !== 'group') throw new Error('Expected grouped hierarchy state');
        const columns = resolveGroupingColumns(input);
        const schemaMatches =
            old !== undefined &&
            old.state.mode === 'group' &&
            sameStrings(input.state.columns, old.state.columns);
        const sourceEpoch = input.identity.getDataEpoch();
        const keyCacheReusable =
            schemaMatches &&
            old.sourceEpoch === sourceEpoch &&
            input.valueService === old.input.valueService &&
            old.keyReader === input.valueService.getValue &&
            old.input.runtime.mode === 'group' &&
            old.input.runtime.rowGrouping.keyGetter === input.runtime.rowGrouping.keyGetter &&
            columns.every(
                (column, index) =>
                    column.key === old.keyColumns[index].key &&
                    column.valueGetter === old.keyColumns[index].valueGetter,
            ) &&
            ((input.rowModel === old.input.rowModel && sourceVersion === old.sourceVersion) ||
                (changes !== undefined &&
                    old.input.rowModel.getDataVersion() === old.sourceVersion));
        let nextHandle = schemaMatches ? old.nextHandle : 1;
        const allocate = (): number => {
            if (!Number.isSafeInteger(nextHandle + 1))
                throw new RangeError('Hierarchy handle capacity exceeded');
            return nextHandle++;
        };
        const root: GroupRecord = {
            handle: 0,
            parent: null,
            segment: '',
            level: 0,
            firstSource: -1,
            keyValue: undefined,
            label: '',
            path: schemaMatches
                ? old.groups.get(0)!.path
                : Object.freeze({ id: 0, parent: null, segment: '', depth: 0 }),
            children: new Map(),
            leaves: [],
            eligible: false,
        };
        const groups = new Map<number, GroupRecord>([[0, root]]);
        const leaves = new Map<number, LeafRecord<T>>();
        const sourceLeaves: number[] = [];
        const oldLeaves = new Map<number, Map<string, number>>();
        if (schemaMatches)
            for (const leaf of old.leaves.values()) {
                const siblings = oldLeaves.get(leaf.parent) ?? new Map<string, number>();
                siblings.set(leaf.rowId, leaf.handle);
                oldLeaves.set(leaf.parent, siblings);
            }
        const count = input.rowModel.getSourceRowCount();
        const sourceRemap = new Map<number, number>();
        const changedSources = new Map(
            changes?.updated.map((row) => [row.sourceIndex, row.previousSourceIndex]),
        );
        const addedSources = new Set(changes?.added.map((row) => row.sourceIndex));
        const ensureGroup = (
            parent: GroupRecord,
            segment: string,
            sourceIndex: number,
        ): GroupRecord => {
            let handle = parent.children.get(segment);
            if (handle === undefined) {
                handle = schemaMatches
                    ? old.groups.get(parent.handle)?.children.get(segment)
                    : undefined;
                handle ??= allocate();
                parent.children.set(segment, handle);
                const keyValue = decodeHierarchyKey(segment);
                const path = schemaMatches ? old.groups.get(handle)?.path : undefined;
                groups.set(handle, {
                    handle,
                    parent: parent.handle,
                    segment,
                    level: parent.level + 1,
                    firstSource: sourceIndex,
                    keyValue,
                    label: groupLabel(keyValue),
                    path:
                        path?.parent === parent.path
                            ? path
                            : Object.freeze({
                                  id: handle,
                                  parent: parent.path,
                                  segment,
                                  depth: parent.level + 1,
                              }),
                    children: new Map(),
                    leaves: [],
                    eligible: false,
                });
            }
            return groups.get(handle)!;
        };
        for (let sourceIndex = 0; sourceIndex < count; sourceIndex++) {
            const data = input.rowModel.getSourceRow(sourceIndex)!;
            const rowId = invoke(input, () => input.identity.getRowId(sourceIndex, data));
            if (rowId === undefined) throw new Error('Missing hierarchy source row identity');
            const previousSource =
                old === undefined
                    ? undefined
                    : (changedSources.get(sourceIndex) ??
                      (addedSources.has(sourceIndex)
                          ? undefined
                          : old.stableIdentity
                            ? invoke(input, () => old.input.identity.getSourceIndexById(rowId))
                            : old.sourceEpoch === sourceEpoch
                              ? sourceIndex
                              : undefined));
            if (previousSource !== undefined) sourceRemap.set(sourceIndex, previousSource);
            let parent = root;
            const cachedLeaf =
                keyCacheReusable &&
                previousSource !== undefined &&
                (previousSource === sourceIndex ||
                    input.runtime.rowGrouping.keyGetter === undefined)
                    ? old.leaves.get(old.sourceLeaves[previousSource])
                    : undefined;
            if (cachedLeaf?.data === data) {
                // Reuse interned parent links instead of storing a full key path per source row.
                const missing: GroupRecord[] = [];
                let cached = old!.groups.get(cachedLeaf.parent)!;
                while (!groups.has(cached.handle)) {
                    missing.push(cached);
                    cached = old!.groups.get(cached.parent!)!;
                }
                parent = groups.get(cached.handle)!;
                for (let index = missing.length - 1; index >= 0; index--)
                    parent = ensureGroup(parent, missing[index].segment, sourceIndex);
            } else
                for (const column of columns) {
                    let segment: string;
                    try {
                        segment = invoke(input, () => {
                            const value = input.valueService.getValue(column, data, sourceIndex);
                            const key =
                                input.runtime.mode === 'group' &&
                                input.runtime.rowGrouping.keyGetter
                                    ? input.runtime.rowGrouping.keyGetter({
                                          data,
                                          colId: column.colId,
                                          sourceIndex,
                                          value,
                                      })
                                    : value;
                            return encodeHierarchyKey(
                                key as Parameters<typeof encodeHierarchyKey>[0],
                            );
                        });
                    } catch (error) {
                        throw new Error(
                            `Column "${column.colId}" grouping key at source row ${sourceIndex} failed: ${error instanceof Error ? error.message : String(error)}`,
                        );
                    }
                    parent = ensureGroup(parent, segment, sourceIndex);
                }
            const handle = oldLeaves.get(parent.handle)?.get(rowId) ?? allocate();
            if (leaves.has(handle)) throw new Error('Duplicate hierarchy leaf identity');
            leaves.set(handle, { handle, parent: parent.handle, sourceIndex, rowId, data });
            parent.leaves.push(handle);
            sourceLeaves[sourceIndex] = handle;
        }
        const state = normalizeHierarchyState(input.state, {
            columns: input.columnModel,
            rowMode: 'client',
            identity: null,
            runtime: input.runtime,
            getBranchStatus: (key): 'present' | 'absent' =>
                findGroup(groups, key.path) === undefined ? 'absent' : 'present',
        });
        if (state.mode === 'flat') throw new Error('Expected active client hierarchy state');
        const grouped = new Set(state.columns);
        for (const item of input.processing.sort) {
            const column = input.columnModel.getColumnById(item.colId);
            if (!column || column.kind !== undefined || !column.isSortable)
                throw new Error(`Invalid hierarchy sort column "${item.colId}"`);
        }
        const result = invoke(input, () =>
            createClientDataView(input.rowModel, input.columnModel, input.valueService, {
                ...input.processing,
                sort: input.processing.sort.filter((item) => !grouped.has(item.colId)),
                pagination: { ...input.processing.pagination, enabled: false },
            }),
        );
        const eligible = result.view.mapping === null ? null : new Set<number>(result.view.mapping);
        const leafOrder: number[] =
            result.view.mapping === null
                ? sourceLeaves
                : Array.from(result.view.mapping, (sourceIndex) => sourceLeaves[sourceIndex]);
        const visibleChildren = new Map<number, number[]>();
        for (const handle of leafOrder) {
            const leaf = leaves.get(handle)!;
            const siblings = visibleChildren.get(leaf.parent) ?? [];
            siblings.push(handle);
            visibleChildren.set(leaf.parent, siblings);
            let group: GroupRecord | undefined = groups.get(leaf.parent);
            while (group && !group.eligible) {
                group.eligible = true;
                group = group.parent === null ? undefined : groups.get(group.parent);
            }
        }
        for (const group of groups.values()) {
            const children = Array.from(group.children.values());
            const sort = input.processing.sort.find(
                (item) => item.colId === state.columns[group.level],
            );
            if (sort && children.length > 1) {
                const column = Object.freeze({
                    ...columns[group.level],
                    cellDataType: 'auto' as const,
                });
                const prepared = children.map((handle) => {
                    const group = groups.get(handle)!;
                    return { group, data: input.rowModel.getSourceRow(group.firstSource)! };
                });
                prepared.sort(
                    (left, right) =>
                        invoke(input, () =>
                            input.valueService.comparePreparedSortValues(
                                column,
                                left.group.keyValue,
                                right.group.keyValue,
                                left.data,
                                right.data,
                                left.group.firstSource,
                                right.group.firstSource,
                                sort.direction,
                            ),
                        ) || left.group.firstSource - right.group.firstSource,
                );
                for (let position = 0; position < prepared.length; position++)
                    children[position] = prepared[position].group.handle;
            }
            const visible = children.filter((handle) => groups.get(handle)!.eligible);
            visibleChildren.set(group.handle, [
                ...visible,
                ...(visibleChildren.get(group.handle) ?? []),
            ]);
        }
        return prepareHierarchyStructure(
            {
                input,
                state,
                groups,
                leaves,
                sourceLeaves,
                visibleChildren,
                eligible,
                eligibleRows: result.view.totalRowCount,
                leafOrder,
                nextHandle,
                keyColumns: columns,
                sourceRemap,
            },
            previous,
            changes,
        );
    } finally {
        previous?.endPreparation();
    }
}

function prepareTreeStructure<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    previous?: ClientHierarchy<T>,
    changes?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<PreparedClientHierarchy<T>> {
    const tree = input.tree;
    if (
        !tree ||
        tree.rowModel !== input.rowModel ||
        input.runtime.mode !== 'tree' ||
        input.state.mode !== 'tree'
    )
        throw new Error('Tree hierarchy requires the prepared inventory of its owned source');
    const adapter = tree.options.treeData;
    if (
        adapter.getDataPath !== input.runtime.treeData.getDataPath ||
        adapter.getChildren !== input.runtime.treeData.getChildren ||
        adapter.getTreeKey !== input.runtime.treeData.getTreeKey
    )
        throw new Error('Tree hierarchy inventory belongs to a different runtime adapter');
    const old = previous?.getBuildContext();
    const oldTree = old?.state.mode === 'tree' ? old : undefined;
    let nextHandle = oldTree?.nextHandle ?? 1;
    const allocate = (): number => {
        if (!Number.isSafeInteger(nextHandle + 1))
            throw new RangeError('Hierarchy handle capacity exceeded');
        return nextHandle++;
    };
    const groups = new Map<number, GroupRecord>();
    groups.set(0, {
        handle: 0,
        parent: null,
        segment: '',
        label: '',
        keyValue: null,
        level: 0,
        firstSource: -1,
        path: tree.rootPath,
        children: new Map(),
        leaves: [],
        eligible: false,
    });
    const handles = new Map<number, number>();
    const sourceLeaves = new Array<number>(tree.sourceRows.length);
    for (const node of tree.nodes.values()) {
        const parentHandle = node.parentHandle === null ? 0 : handles.get(node.parentHandle);
        if (parentHandle === undefined)
            throw new Error('Tree inventory requires parent-first metadata');
        const parent = groups.get(parentHandle)!;
        const handle = oldTree?.groups.get(parentHandle)?.children.get(node.segment) ?? allocate();
        handles.set(node.handle, handle);
        parent.children.set(node.segment, handle);
        groups.set(handle, {
            handle,
            parent: parentHandle,
            segment: node.segment,
            label: node.label,
            keyValue: node.label,
            level: parent.level + 1,
            firstSource: node.sourceIndex ?? -1,
            sourceIndex: node.sourceIndex,
            path: node.path,
            children: new Map(),
            leaves: [],
            eligible: false,
        });
        if (node.sourceIndex !== undefined) sourceLeaves[node.sourceIndex] = handle;
    }
    const state = normalizeHierarchyState(input.state, {
        columns: input.columnModel,
        rowMode: 'client',
        identity: tree.options.identity ?? null,
        runtime: input.runtime,
        getBranchStatus: (key): 'present' | 'absent' =>
            findGroup(groups, key.path) === undefined ? 'absent' : 'present',
    });
    if (state.mode !== 'tree') throw new Error('Expected tree hierarchy state');
    const filtered = invoke(input, () =>
        createClientDataView(input.rowModel, input.columnModel, input.valueService, {
            ...input.processing,
            sort: [],
            pagination: { ...input.processing.pagination, enabled: false },
        }),
    );
    const eligible = filtered.view.mapping === null ? null : new Set(filtered.view.mapping);
    for (let sourceIndex = 0; sourceIndex < sourceLeaves.length; sourceIndex++) {
        if (eligible !== null && !eligible.has(sourceIndex)) continue;
        let group: GroupRecord | undefined = groups.get(sourceLeaves[sourceIndex]);
        while (group && !group.eligible) {
            group.eligible = true;
            group = group.parent === null ? undefined : groups.get(group.parent);
        }
    }
    const sortColumns = input.processing.sort.map((item) => {
        const column = input.columnModel.getColumnById(item.colId);
        if (!column || column.kind !== undefined || !column.isSortable)
            throw new Error(`Invalid tree sort column "${item.colId}"`);
        return { column, direction: item.direction };
    });
    const sortValues = new Map<
        number,
        { data: T; sourceIndex: number; values: readonly unknown[] }
    >();
    if (sortColumns.length)
        for (const group of groups.values())
            if (group.eligible && group.sourceIndex !== undefined) {
                const data = input.rowModel.getSourceRow(group.sourceIndex)!;
                const sourceIndex = group.sourceIndex;
                sortValues.set(group.handle, {
                    data,
                    sourceIndex,
                    values: sortColumns.map(({ column }) =>
                        invoke(input, () =>
                            input.valueService.prepareSortValue(column, data, sourceIndex),
                        ),
                    ),
                });
            }
    const visibleChildren = new Map<number, readonly number[]>();
    for (const group of groups.values()) {
        const children = [...group.children.values()].filter(
            (handle) => groups.get(handle)!.eligible,
        );
        if (sortColumns.length)
            children.sort((leftHandle, rightHandle) => {
                const left = sortValues.get(leftHandle);
                const right = sortValues.get(rightHandle);
                for (let index = 0; index < sortColumns.length; index++) {
                    const valueA = left?.values[index];
                    const valueB = right?.values[index];
                    const blankA = valueA === null || valueA === undefined;
                    const blankB = valueB === null || valueB === undefined;
                    if (blankA || blankB) {
                        if (blankA !== blankB) return blankA ? 1 : -1;
                        continue;
                    }
                    const { column, direction } = sortColumns[index];
                    const compared = invoke(input, () =>
                        input.valueService.comparePreparedSortValues(
                            column,
                            valueA,
                            valueB,
                            left!.data,
                            right!.data,
                            left!.sourceIndex,
                            right!.sourceIndex,
                            direction,
                        ),
                    );
                    if (compared) return compared;
                }
                return 0;
            });
        visibleChildren.set(group.handle, children);
    }
    const sourceRemap = new Map<number, number>();
    if (old) {
        const previousSources = new Map<T, number>();
        for (let index = 0; index < old.input.rowModel.getSourceRowCount(); index++)
            previousSources.set(old.input.rowModel.getSourceRow(index)!, index);
        const updated = new Map(
            changes?.updated.map((row) => [row.sourceIndex, row.previousSourceIndex]),
        );
        const added = new Set(changes?.added.map((row) => row.sourceIndex));
        tree.sourceRows.forEach((data, index) => {
            const before =
                updated.get(index) ?? (added.has(index) ? undefined : previousSources.get(data));
            if (before !== undefined) sourceRemap.set(index, before);
        });
    }
    return prepareHierarchyStructure(
        {
            input,
            state,
            groups,
            leaves: new Map(),
            sourceLeaves,
            visibleChildren,
            eligible,
            eligibleRows: filtered.view.totalRowCount,
            leafOrder: [],
            nextHandle,
            keyColumns: [],
            sourceRemap,
        },
        previous,
        changes,
    );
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

interface HierarchyStructure<T extends object> {
    readonly input: Readonly<ClientHierarchyInput<T>>;
    readonly state: Readonly<ActiveState>;
    readonly groups: Map<number, GroupRecord>;
    readonly leaves: Map<number, LeafRecord<T>>;
    readonly sourceLeaves: readonly number[];
    readonly visibleChildren: ReadonlyMap<number, readonly number[]>;
    readonly eligible: ReadonlySet<number> | null;
    readonly eligibleRows: number;
    readonly leafOrder: readonly number[];
    readonly nextHandle: number;
    readonly keyColumns: readonly Readonly<NormalizedColumn<T>>[];
    readonly sourceRemap: ReadonlyMap<number, number>;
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
    const index = new HierarchyIndex(entries);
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
            { stateOwner, state, index },
        );
    } finally {
        previous.endPreparation();
    }
}

interface ExpansionParticipants<T extends object> {
    readonly stateOwner: HierarchyStateModel;
    readonly state: Readonly<PreparedHierarchyStateChange>;
    readonly index: Readonly<PreparedHierarchyIndexChange<T>> | null;
}

function finishCandidate<T extends object>(
    inventory: Inventory<T>,
    previous: ClientHierarchy<T> | undefined,
    commitAggregates: boolean,
    expansion?: Readonly<ExpansionParticipants<T>>,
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
        inventory.index !== previous?.getIndex(),
    );
    let consumed = false;
    const assertCanCommit = (): void => {
        if (consumed) throw new Error('Client hierarchy candidate is stale or consumed');
        hierarchy.getBuildContext();
        previous?.assertReady();
        if (inventory.input.rowModel.getDataVersion() !== inventory.sourceVersion)
            throw new Error('Client hierarchy source revision is stale');
        if (commitAggregates) inventory.aggregates.assertCanCommit();
        if (expansion) {
            if (expansion.index) inventory.index.assertCanCommit(expansion.index);
            expansion.stateOwner.assertCanCommit(expansion.state);
        }
    };
    return Object.freeze({
        hierarchy,
        index: inventory.view,
        aggregates: inventory.aggregates,
        counts: inventory.counts,
        pagination: inventory.projection.pagination,
        baseRevision: inventory.aggregates.baseRevision,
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
            if (expansion) {
                if (expansion.index) inventory.index.commitPrepared(expansion.index);
                expansion.stateOwner.commitPrepared(expansion.state);
                inventory.view = inventory.index;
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
function resolveGroupingColumns<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
): readonly Readonly<NormalizedColumn<T>>[] {
    if (
        !input.state.columns.length ||
        new Set(input.state.columns).size !== input.state.columns.length
    )
        throw new Error('Hierarchy requires unique grouping columns');
    if (
        input.runtime.mode !== 'group' ||
        !sameStrings(input.state.columns, input.runtime.rowGrouping.columns)
    )
        throw new Error('Hierarchy runtime grouping schema does not match state');
    return input.state.columns.map((id) => {
        const column = input.columnModel.getColumnById(id);
        if (!column || column.kind !== undefined)
            throw new Error(`Unknown hierarchy data column "${id}"`);
        return column;
    });
}
function sameStrings(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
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
function invoke<T extends object, R>(input: Readonly<ClientHierarchyInput<T>>, work: () => R): R {
    return input.runCallback ? input.runCallback(work) : work();
}
function groupLabel(value: HierarchyKeyValue): string {
    return value === null || value === undefined
        ? ''
        : value instanceof Date
          ? value.toISOString()
          : String(value);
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
function findGroup(
    groups: ReadonlyMap<number, GroupRecord>,
    path: readonly string[],
): number | undefined {
    let group = groups.get(0)!;
    for (const segment of path) {
        const handle = group.children.get(segment);
        if (handle === undefined) return undefined;
        group = groups.get(handle)!;
    }
    return group.handle;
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
