import type {
    PivotExpansionState,
    PivotResultNode,
    PivotResultRowAddress,
    PivotResultRowKey,
    RemotePivotNode,
    RemotePivotTotal,
} from '../../types';
import {
    HierarchyIndex,
    type HierarchyIndexEntry,
    type HierarchyProjection,
    type InternalNode,
} from '../hierarchy/HierarchyIndex.ts';
import { getPivotNodeId, getPivotSchemaKey } from '../pivot/PivotKey.ts';
import { RemoteBlockStore } from './RemoteBlockStore.ts';
import type { RemoteCacheBudget, RemoteMetadataReservation } from './RemoteCacheBudget';
import type { RemoteRequestBudget } from './RemoteRequestBudget';
import { RemotePivotValidationError, snapshotRemotePivotResult } from './RemotePivotValidation.ts';
import type { PinnedPivotSchema, ValidatedRemotePivotBlock } from './RemotePivotValidation';
import type {
    RemoteCacheOptions,
    RemoteDataState,
    RemoteRowCount,
    RemoteRowsRequest,
} from './RemoteTypes';
import { normalizeRemoteCache, snapshotRemoteQuery } from './RemoteValidation.ts';
import { mergeRemoteAggregateSnapshot } from './RemoteHierarchyValidation.ts';

interface Options extends RemoteCacheOptions {
    readonly query: Parameters<typeof snapshotRemoteQuery>[0] & {
        readonly pivot: NonNullable<RemoteRowsRequest['pivot']>;
    };
    readonly generation: number;
    readonly dataEpoch: string;
    readonly transport: (request: Readonly<RemoteRowsRequest>) => Promise<unknown>;
    readonly requests: RemoteRequestBudget;
    readonly cache: RemoteCacheBudget;
    readonly columnLimit?: number;
    readonly expansion: Readonly<PivotExpansionState>;
    readonly onChange: () => void;
}

interface ParentCache {
    readonly key: number | null;
    readonly path: readonly string[];
    readonly store: RemoteBlockStore<RemotePivotNode>;
}

interface RowIdentity {
    readonly address: Readonly<PivotResultRowAddress>;
    readonly nodeId: string;
}

export interface RemotePivotProjection {
    getVisibleCount(): number;
    getAt(rank: number): Readonly<PivotResultNode> | undefined;
    getRank(address: Readonly<PivotResultRowAddress>): number | undefined;
    getNode(address: Readonly<PivotResultRowAddress>): Readonly<PivotResultNode> | undefined;
    getStatus(rank: number): PivotResultNode['availability'];
    getTotals(): IterableIterator<Readonly<{ node: Readonly<PivotResultNode>; rank: number }>>;
    getChildren(
        parent: Readonly<PivotResultRowAddress> | null,
    ): readonly Readonly<PivotResultRowAddress>[];
}

const initialCount = Object.freeze({ kind: 'estimated', count: 1 } as const);
const emptyCount = Object.freeze({ kind: 'final', count: 0 } as const);
const emptyValues = Object.freeze({});
const grandHandle = 1;

/** One parent-local block adapter. The attached row model owns the transport and budgets. */
export class RemotePivotStore {
    private readonly options: Readonly<Options>;
    private readonly config: Readonly<Required<RemoteCacheOptions>>;
    private readonly schemaKey: string;
    private readonly index: HierarchyIndex<object>;
    private readonly metadata: RemoteMetadataReservation;
    private readonly parents = new Map<number | null, ParentCache>();
    private readonly rowIds = new Map<number, RowIdentity>();
    private readonly handles = new Map<string, number>();
    private readonly totals = new Map<number | null, Readonly<RemotePivotTotal>>();
    private readonly childHandles = new Map<number | null, Set<number>>();
    private pinned?: Readonly<PinnedPivotSchema>;
    private rootCount: Readonly<RemoteRowCount> = initialCount;
    private sourceCount: Readonly<RemoteRowCount> | null = null;
    private matchingCount: Readonly<RemoteRowCount> | null = null;
    private nextHandle = grandHandle + 1;
    private requestId = 0;
    private revision = 0;
    private expansion: Readonly<PivotExpansionState>;
    private readonly observedCounts = new Map<number, Readonly<RemoteRowCount>>();
    private failure?: Readonly<{ code: string; message: string }>;
    private staging = true;
    private paused = false;
    private destroyed = false;
    private batchDepth = 0;
    private changed = false;
    readonly projection: Readonly<RemotePivotProjection>;

    constructor(options: Readonly<Options>) {
        this.options = options;
        this.config = normalizeRemoteCache(options);
        this.schemaKey = getPivotSchemaKey(options.query.pivot);
        this.expansion = options.expansion;
        const grand = options.query.pivot.columnTotals;
        const totals: HierarchyIndexEntry<object>[] = grand
            ? [
                  {
                      node: {
                          kind: 'aggregate',
                          totalKind: 'grandTotal',
                          handle: grandHandle,
                          parentHandle: null,
                          segment: '',
                          siblingIndex: 0,
                      },
                  },
              ]
            : [];
        this.index = new HierarchyIndex(totals, {
            remote: true,
            rootCount: initialCount.count,
            rootTotalHandle: grand ? grandHandle : undefined,
        });
        this.metadata = options.cache.createMetadataReservation();
        this.metadata.resize(this.index.getMetadataCount() + options.expansion.overrides.length);
        if (grand) this.remember(grandHandle, this.identity([], 'grandTotal'));
        this.projection = this.project(() => this.index);
    }

    start(): void {
        this.setRange(0, 0);
        if (!this.parents.get(null)?.store.getSnapshot().blocks.length && !this.pinned)
            this.fail('cacheBudget', 'The shared remote cache has no room for a staging block');
    }

    getSchema(): Readonly<PinnedPivotSchema> | undefined {
        return this.pinned;
    }
    getGeneration(): number {
        return this.options.generation;
    }
    getDataEpoch(): string {
        return this.options.dataEpoch;
    }
    getConfig(): Readonly<Options['query']['pivot']> {
        return this.options.query.pivot;
    }
    getRowCount(): Readonly<RemoteRowCount> {
        return { kind: this.index.getVisibleExtent(), count: this.index.getVisibleCount() };
    }
    hasAcceptedRootResponse(): boolean {
        return this.pinned !== undefined;
    }
    getRow(): undefined {
        return undefined;
    }
    getSourceIndexById(): undefined {
        return undefined;
    }
    getAcceptedRowId(): undefined {
        return undefined;
    }
    *getLoadedSourceIndices(): IterableIterator<number> {}
    getRowStatus(index: number): PivotResultNode['availability'] {
        return this.projection.getStatus(index);
    }
    getRevision(): number {
        return this.revision;
    }
    getFailure(): typeof this.failure {
        if (this.failure) return this.failure;
        for (const { store } of this.parents.values()) {
            const error = store.getSnapshot().blocks.find(({ status }) => status === 'error');
            if (error) {
                const message = error.error ?? 'Remote pivot request failed';
                return Object.freeze({ code: pivotFailureCode(message), message });
            }
        }
        return undefined;
    }
    getExpansion(): Readonly<PivotExpansionState> {
        return this.expansion;
    }
    getCounts(): Readonly<{
        rootRows: Readonly<RemoteRowCount>;
        sourceRows: Readonly<RemoteRowCount> | null;
        matchingRows: Readonly<RemoteRowCount> | null;
    }> {
        return {
            rootRows: this.rootCount,
            sourceRows: this.sourceCount,
            matchingRows: this.matchingCount,
        };
    }
    getSnapshot(): Readonly<RemoteDataState> {
        const states = [...this.parents.values()].map(({ path, store }) => ({
            path,
            state: store.getSnapshot(),
        }));
        return {
            generation: this.options.generation,
            rowCount: this.rootCount,
            blocks: states.flatMap(({ path, state }) =>
                state.blocks.map((block) => ({ ...block, groupKeys: path })),
            ),
            loadedRows: states.reduce((sum, { state }) => sum + state.loadedRows, 0),
            pendingRequests: states.reduce((sum, { state }) => sum + state.pendingRequests, 0),
            queuedBlocks: states.reduce((sum, { state }) => sum + state.queuedBlocks, 0),
            cacheCapacity: this.options.cache.getSnapshot().capacity,
        };
    }

    activate(): void {
        this.staging = false;
    }

    setPaused(paused: boolean): void {
        this.paused = paused;
        for (const parent of [...this.parents.values()]) parent.store.setPaused(paused);
    }

    setRange(first: number, last: number): void {
        this.setRanges([{ first, last }]);
    }

    setRanges(ranges: readonly Readonly<{ first: number; last: number }>[]): void {
        if (this.destroyed || this.paused) return;
        this.batchDepth++;
        try {
            const demand = new Map<number | null, Map<number, { first: number; last: number }>>();
            const add = (parent: number | null, position: number): void => {
                let blocks = demand.get(parent);
                if (!blocks) demand.set(parent, (blocks = new Map()));
                const start = Math.floor(position / this.config.blockSize) * this.config.blockSize;
                blocks.set(start, {
                    first: start,
                    last: Math.min(Number.MAX_SAFE_INTEGER, start + this.config.blockSize - 1),
                });
            };
            if (this.staging) add(null, 0);
            else
                for (const { first, last } of ranges)
                    for (
                        let rank = first;
                        rank <= Math.min(last, this.index.getVisibleCount() - 1);
                        rank++
                    ) {
                        const entry = this.index.getAt(rank);
                        if (!entry || entry.kind === 'aggregate') continue;
                        add(entry.parentHandle, entry.siblingIndex);
                        if (
                            entry.kind === 'group' &&
                            this.index.isExpanded(entry.handle) &&
                            this.index.getChildCount(entry.handle) === 0 &&
                            this.index.getChildExtent(entry.handle) === 'estimated'
                        )
                            add(entry.handle, 0);
                    }
            const visible = [...demand.values()].reduce((sum, blocks) => sum + blocks.size, 0);
            if (!this.staging) {
                const capacity = Math.max(this.options.cache.getSnapshot().capacity, visible);
                this.options.cache.setVisibleFloor(capacity);
                this.options.requests.setCapacity(
                    Math.max(capacity, this.options.requests.getSnapshot().maxPendingRequests),
                );
            }
            for (const parent of this.parents.values())
                parent.store.setRanges([...(demand.get(parent.key)?.values() ?? [])], true);
            for (const [key, blocks] of demand)
                (this.parents.get(key) ?? this.createParent(key)).store.setRanges(
                    [...blocks.values()],
                    true,
                );
            if (!this.staging) {
                this.options.cache.setVisibleFloor(visible);
                this.options.requests.setCapacity(this.options.cache.getSnapshot().capacity);
            }
            for (const parent of [...this.parents.values()]) {
                parent.store.startPendingRequests();
                if (!demand.has(parent.key) && !parent.store.getSnapshot().blocks.length) {
                    parent.store.destroy();
                    this.parents.delete(parent.key);
                }
            }
        } finally {
            this.batchDepth--;
            this.notify();
        }
    }

    retryFailed(): void {
        this.failure = undefined;
        for (const parent of this.parents.values())
            parent.store.retryFailed(
                (message) =>
                    !/refresh the query generation|invalid server pivot response/i.test(message),
            );
    }

    prepareExpansion(expansion: Readonly<PivotExpansionState>): Readonly<{
        projection: Readonly<RemotePivotProjection>;
        assertCanCommit(): void;
        commit(): void;
    }> {
        const change = this.index.prepareExpansionPolicy((node) => {
            const path = this.rowIds.get(node.handle)!.address.key.groupPath;
            return this.expanded(path, expansion);
        });
        const version = this.revision;
        let committed = false;
        const size =
            (change?.metadataCount ?? this.index.getMetadataCount()) +
            expansion.overrides.length +
            (this.pinned?.schema.length ?? 0);
        const assertCanCommit = (): void => {
            if (committed || this.destroyed || this.revision !== version)
                throw new Error('Stale remote pivot expansion');
            this.metadata.assertSize(size);
            if (change) this.index.assertCanCommit(change);
        };
        return {
            projection: this.project(() =>
                committed ? this.index : (change?.projection ?? this.index),
            ),
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (change) this.index.commitPrepared(change);
                this.metadata.resize(size);
                this.expansion = expansion;
                this.revision++;
                committed = true;
            },
        };
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        for (const parent of this.parents.values()) parent.store.destroy();
        this.parents.clear();
        this.index.destroy();
        this.rowIds.clear();
        this.handles.clear();
        this.childHandles.clear();
        this.totals.clear();
        this.observedCounts.clear();
        this.pinned = undefined;
        this.metadata.release();
    }

    private createParent(key: number | null): ParentCache {
        const path = key === null ? Object.freeze([]) : this.rowIds.get(key)!.address.key.groupPath;
        const initialRowCount =
            key === null
                ? this.rootCount
                : {
                      count: this.index.getChildCount(key)!,
                      kind: this.index.getChildExtent(key)!,
                  };
        const raw = new WeakMap<object, Readonly<ValidatedRemotePivotBlock>>();
        const store = new RemoteBlockStore<RemotePivotNode>({
            ...this.config,
            prefetchBlocks: 0,
            initialRowCount,
            initialQuery: {
                ...this.options.query,
                groupKeys: path,
                pivotSchemaRevision: this.pinned?.schemaRevision,
            },
            initialGeneration: this.options.generation,
            ownsDatasource: false,
            transport: (request): Promise<unknown> =>
                this.options.transport(Object.freeze({ ...request, requestId: ++this.requestId })),
            requestBudget: this.options.requests,
            cacheBudget: this.options.cache,
            managesCacheCapacity: false,
            projectResponse: (
                input,
                request,
            ): Readonly<import('./RemoteTypes').RemoteFlatRowsResult<RemotePivotNode>> => {
                const candidate = checkedPivotResponse(() =>
                    snapshotRemotePivotResult(input, {
                        request,
                        config: this.options.query.pivot,
                        dataEpoch: this.options.dataEpoch,
                        columnLimit: this.options.columnLimit,
                        pinned: this.pinned,
                    }),
                );
                const result = {
                    startRow: candidate.startRow,
                    rowCount: candidate.rowCount,
                    rows: candidate.nodes,
                };
                raw.set(result, candidate);
                return result;
            },
            prepareAcceptance: (result, _request, count): (() => void) =>
                checkedPivotResponse(() => this.prepareBlock(key, raw.get(result)!, count)),
            shouldRetry: (cause): boolean => !(cause instanceof RemotePivotValidationError),
            onChange: (): void => {
                this.changed = true;
                this.notify();
            },
        });
        const parent = { key, path, store };
        this.parents.set(key, parent);
        return parent;
    }

    private prepareBlock(
        parent: number | null,
        block: Readonly<ValidatedRemotePivotBlock>,
        count: Readonly<RemoteRowCount>,
    ): () => void {
        const pivot = this.options.query.pivot;
        const acceptedCount =
            parent === null ? this.pinned && this.rootCount : this.observedCounts.get(parent);
        assertCountCompatible(acceptedCount, block.rowCount);
        const source = mergeCount(this.sourceCount, block.sourceRowCount);
        const matching = mergeCount(this.matchingCount, block.matchingRowCount);
        if (
            source &&
            matching &&
            source.kind !== 'estimated' &&
            matching.kind !== 'estimated' &&
            matching.count > source.count
        )
            throw new Error('Remote pivot matching count exceeds source count');
        const incomingTotal = block.totals[0];
        const oldTotal = this.totals.get(parent);
        const total =
            oldTotal && incomingTotal
                ? {
                      ...incomingTotal,
                      ...mergeRemoteAggregateSnapshot(
                          { ...oldTotal, revision: block.aggregateRevision },
                          { ...incomingTotal, revision: block.aggregateRevision },
                      ),
                  }
                : (incomingTotal ?? oldTotal);
        const groupTotals: Extract<InternalNode<object>, { kind: 'aggregate' }>[] = [];
        const additions = new Map<number, RowIdentity>();
        let nextHandle = this.nextHandle;
        const entries = block.nodes.map((node, offset): HierarchyIndexEntry<object> => {
            const siblingIndex = block.startRow + offset;
            const identity = this.identity(node.groupPath, 'none');
            const existing = this.handles.get(identity.nodeId);
            const previous = this.index.getChildAt(parent, siblingIndex);
            if (previous?.handle !== existing)
                throw new RemotePivotValidationError(
                    'revisionConflict',
                    'Conflicting remote pivot sibling identity. Refresh the query generation.',
                );
            const handle = existing ?? nextHandle++;
            const current = this.parents.get(parent)?.store.getRow(siblingIndex);
            if (
                current?.status === 'complete' &&
                node.status === 'complete' &&
                !sameValues(current.values, node.values)
            )
                throw new RemotePivotValidationError(
                    'revisionConflict',
                    'Conflicting remote pivot values. Refresh the query generation.',
                );
            const initial = this.observedCounts.get(handle);
            const children = mergeCount(initial ?? null, node.childCount)!;
            const isBranch = node.groupPath.length < pivot.rowGroupColumns.length;
            let totalHandle: number | undefined;
            if (isBranch && pivot.groupTotals) {
                const totalIdentity = this.identity(node.groupPath, 'groupTotal');
                totalHandle = this.handles.get(totalIdentity.nodeId);
                if (totalHandle === undefined) {
                    totalHandle = nextHandle++;
                    groupTotals.push({
                        kind: 'aggregate',
                        totalKind: 'groupTotal',
                        handle: totalHandle,
                        parentHandle: handle,
                        siblingIndex: 0,
                        segment: '',
                    });
                    additions.set(totalHandle, totalIdentity);
                }
            }
            if (existing === undefined) additions.set(handle, identity);
            return {
                node: {
                    kind: 'group',
                    handle,
                    parentHandle: parent,
                    siblingIndex,
                    segment: node.groupPath.at(-1) ?? '',
                    label: '',
                },
                childCount: children.count,
                childCountKind: children.kind,
                expanded: isBranch && this.expanded(node.groupPath, this.expansion),
                totalHandle,
            };
        });
        const change = this.index.prepareChildren(parent, entries, count.count, count.kind, {
            totals: groupTotals,
        });
        const size =
            (change?.metadataCount ?? this.index.getMetadataCount()) +
            block.schema.length +
            this.expansion.overrides.length;
        this.metadata.assertSize(size);
        if (change) this.index.assertCanCommit(change);
        return (): void => {
            this.metadata.resize(size);
            if (change) this.index.commitPrepared(change);
            for (const [handle, identity] of additions) this.remember(handle, identity);
            for (const { node, childCount, childCountKind } of entries) {
                this.observedCounts.set(
                    node.handle,
                    Object.freeze({ count: childCount!, kind: childCountKind! }),
                );
                let siblings = this.childHandles.get(parent);
                if (!siblings) this.childHandles.set(parent, (siblings = new Set()));
                siblings.add(node.handle);
            }
            if (parent === null) this.rootCount = count;
            else this.observedCounts.set(parent, count);
            if (total) this.totals.set(parent, total);
            this.sourceCount = source;
            this.matchingCount = matching;
            if (!this.pinned) {
                const { schema, schemaKey, schemaRevision, schemaDigest, aggregateRevision } =
                    block;
                this.pinned = Object.freeze({
                    schema,
                    schemaKey,
                    schemaRevision,
                    schemaDigest,
                    aggregateRevision,
                });
                for (const entry of this.parents.values())
                    entry.store.pinPivotSchemaRevision(schemaRevision);
            }
            this.nextHandle = nextHandle;
            this.revision++;
        };
    }

    private project(
        readIndex: () => Readonly<HierarchyProjection<object>>,
    ): Readonly<RemotePivotProjection> {
        const handleAt = (address: Readonly<PivotResultRowAddress>): number | undefined =>
            this.handles.get(getPivotNodeId(address.key));
        return {
            getVisibleCount: () => readIndex().getVisibleCount(),
            getAt: (rank) => this.read(readIndex(), rank),
            getRank: (address): number | undefined => {
                const index = readIndex();
                const handle = handleAt(address);
                const rank = handle === undefined ? undefined : index.getRank(handle);
                return rank !== undefined && this.read(index, rank) ? rank : undefined;
            },
            getNode: (address): Readonly<PivotResultNode> | undefined => {
                const index = readIndex();
                const handle = handleAt(address);
                const rank = handle === undefined ? undefined : index.getRank(handle);
                return rank === undefined ? undefined : this.read(index, rank);
            },
            getStatus: (rank): PivotResultNode['availability'] => {
                const entry = readIndex().getAt(rank);
                if (!entry) return 'idle';
                if (entry.kind === 'aggregate') return 'loaded';
                const status = this.parents
                    .get(entry.parentHandle)
                    ?.store.getRowStatus(entry.siblingIndex);
                return status === 'loaded' || status === 'error'
                    ? status
                    : status && status !== 'idle'
                      ? 'loading'
                      : 'idle';
            },
            getTotals: () => this.visibleTotals(readIndex()),
            getChildren: (parent): readonly Readonly<PivotResultRowAddress>[] => {
                const handle = parent === null ? null : handleAt(parent);
                if (handle === undefined) return [];
                return Array.from(
                    this.childHandles.get(handle) ?? [],
                    (child) => this.rowIds.get(child)!.address,
                );
            },
        };
    }

    private *visibleTotals(
        index: Readonly<HierarchyProjection<object>>,
    ): ReturnType<RemotePivotProjection['getTotals']> {
        for (const { rank, node: total } of index.getVisibleTotals?.() ?? []) {
            if (this.totals.get(total.parentHandle)?.status !== 'complete') continue;
            const node = this.read(index, rank);
            if (node) yield { node, rank };
        }
    }

    private read(
        index: Readonly<HierarchyProjection<object>>,
        rank: number,
    ): Readonly<PivotResultNode> | undefined {
        const entry = index.getAt(rank);
        if (!entry || entry.kind === 'sparse') return undefined;
        const identity = this.rowIds.get(entry.handle)!;
        const aggregate = entry.kind === 'aggregate';
        const wire = aggregate
            ? this.totals.get(entry.parentHandle)
            : this.parents.get(entry.parentHandle)?.store.getRow(entry.siblingIndex);
        if (!aggregate && !wire) return undefined;
        return Object.freeze({
            kind: 'pivotResult',
            ...identity,
            displayIndex: rank,
            level: Math.max(
                1,
                identity.address.key.groupPath.length +
                    (aggregate && entry.totalKind === 'groupTotal' ? 1 : 0),
            ),
            parent:
                entry.parentHandle === null ? null : this.rowIds.get(entry.parentHandle)!.address,
            availability: 'loaded',
            revision: this.revision,
            expanded: index.isExpanded(entry.handle),
            childCount: aggregate
                ? emptyCount
                : (this.observedCounts.get(entry.handle) ?? emptyCount),
            values: wire?.values ?? emptyValues,
        });
    }

    private identity(
        groupPath: readonly string[],
        totalKind: PivotResultRowKey['totalKind'],
    ): RowIdentity {
        const key = Object.freeze({
            dataEpoch: this.options.dataEpoch,
            schemaKey: this.schemaKey,
            groupPath,
            totalKind,
        });
        return {
            address: Object.freeze({ kind: 'pivotResult', key }),
            nodeId: getPivotNodeId(key),
        };
    }

    private remember(handle: number, identity: RowIdentity): void {
        this.rowIds.set(handle, identity);
        this.handles.set(identity.nodeId, handle);
    }

    private expanded(path: readonly string[], expansion: Readonly<PivotExpansionState>): boolean {
        if (path.length >= this.options.query.pivot.rowGroupColumns.length) return false;
        const override = expansion.overrides.find(
            ({ groupPath }) =>
                groupPath.length === path.length &&
                groupPath.every((key, index) => key === path[index]),
        );
        return (
            override?.expanded ??
            (expansion.defaultExpandedDepth === 'all' ||
                path.length <= expansion.defaultExpandedDepth)
        );
    }

    private fail(code: string, message: string): void {
        this.failure = Object.freeze({ code, message: message.slice(0, 512) });
        this.changed = true;
        this.notify();
    }

    private notify(): void {
        if (!this.changed || this.batchDepth || this.destroyed) return;
        this.changed = false;
        this.options.onChange();
    }
}

function assertCountCompatible(
    oldCount: Readonly<RemoteRowCount> | undefined,
    next: Readonly<RemoteRowCount>,
): void {
    if (
        oldCount &&
        oldCount.kind !== 'estimated' &&
        next.kind !== 'estimated' &&
        oldCount.count !== next.count
    )
        throw new RemotePivotValidationError(
            'revisionConflict',
            'Conflicting remote pivot count. Refresh the query generation.',
        );
}

function mergeCount(
    before: Readonly<RemoteRowCount> | null,
    after?: Readonly<RemoteRowCount>,
): Readonly<RemoteRowCount> | null {
    if (!after) return before;
    assertCountCompatible(before ?? undefined, after);
    return before?.kind === 'final' || (before?.kind === 'known' && after.kind === 'estimated')
        ? before
        : after;
}

function sameValues(a: RemotePivotNode['values'], b: RemotePivotNode['values']): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]));
}

function checkedPivotResponse<T>(read: () => T): T {
    try {
        return read();
    } catch (cause) {
        if (cause instanceof RemotePivotValidationError) throw cause;
        const message = cause instanceof Error ? cause.message : 'Unexpected payload';
        const code = pivotFailureCode(message);
        throw new RemotePivotValidationError(
            code === 'requestFailed' ? 'invalidResult' : code,
            code === 'requestFailed' ? `Invalid server pivot response: ${message}` : message,
        );
    }
}

function pivotFailureCode(message: string): RemotePivotValidationError['code'] | 'requestFailed' {
    if (/refresh the query generation/i.test(message)) return 'revisionConflict';
    if (/column limit/i.test(message)) return 'columnLimit';
    if (/metadata.*budget/i.test(message)) return 'cacheBudget';
    if (/invalid server pivot response/i.test(message)) return 'invalidResult';
    return 'requestFailed';
}
