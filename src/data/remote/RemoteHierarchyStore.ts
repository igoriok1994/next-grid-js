import {
    prepareRemoteHierarchyMetadata,
    type RemoteHierarchyAncestor,
    type SourceLocation,
} from './RemoteHierarchyReducer.ts';
import type {
    ExpansionDepth,
    AggregateValue,
    HierarchyState,
    HierarchyExpansionState,
    HierarchyBranchKey,
} from '../hierarchy/HierarchyTypes';
import {
    HierarchyIndex,
    type InternalNode,
    type HierarchyIndexEntry,
    type PreparedHierarchyIndexChange,
    type SparseLocation,
    type HierarchyProjection,
    type HierarchyIndexOptions,
} from '../hierarchy/HierarchyIndex.ts';
import { HierarchyPathInterner, type HierarchyPath } from '../hierarchy/HierarchyKey.ts';
import {
    HierarchyStateModel,
    type PreparedHierarchyStateChange,
} from '../hierarchy/HierarchyStateModel.ts';
import {
    DEFAULT_HIERARCHY_METADATA_LIMIT,
    HierarchyMetadataBudgetError,
    validateHierarchyMetadataBudget,
} from '../hierarchy/HierarchyMetadata.ts';
import { combineExtent } from '../hierarchy/HierarchySequence.ts';
import type {
    RemoteAggregateSnapshot,
    RemoteHierarchyNode,
    RemoteHierarchyResult,
} from './RemoteHierarchyTypes';
import type {
    RemoteDataOptions,
    RemoteDatasource,
    RemoteFlatRowsResult,
    RemoteQuery,
    RemoteRowCount,
    RemoteCacheOptions,
    RemoteDataState,
} from './RemoteTypes';
import { RemoteBlockStore } from './RemoteBlockStore.ts';
import { RemoteRequestBudget } from './RemoteRequestBudget.ts';
import type { RemoteCacheBudget, RemoteMetadataReservation } from './RemoteCacheBudget';
import {
    assertRemoteDatasource,
    normalizeRemoteOptions,
    remoteProcessingQueryKey,
    snapshotRemoteQuery,
    normalizeRemoteCache,
} from './RemoteValidation.ts';
import {
    getRemoteAggregateValue,
    snapshotRemoteHierarchyResult,
    validateRemoteHierarchyRequest,
} from './RemoteHierarchyValidation.ts';

export interface RemoteHierarchyStoreOptions<T extends object> extends RemoteDataOptions {
    readonly requestBudget?: RemoteRequestBudget;
    readonly cacheBudget?: RemoteCacheBudget;
    readonly managesCacheCapacity?: boolean;
    readonly rowHeights?: HierarchyIndexOptions['rowHeights'];
    readonly datasource: RemoteDatasource<T>;
    readonly rowGroupCols: readonly string[];
    readonly getRowId?: (row: T, sourceIndex: number) => string;
    readonly aggregateNames?: ReadonlySet<string>;
    readonly maxHierarchyMetadataEntries?: number;
    readonly defaultExpandedDepth?: ExpansionDepth;
    readonly expansion?: Readonly<HierarchyExpansionState>;
    readonly onChange?: () => void;
    readonly ownsDatasource?: boolean;
    readonly initialGeneration?: number;
}

let hierarchyOwnerSequence = 0;

/** Lightweight metadata only: never retain a previous index, payload or source owner. */
export interface RemoteHierarchyAnchor {
    readonly owner: string;
    readonly generation: number;
    readonly handle: number | undefined;
    readonly parent: Readonly<RemoteHierarchyAncestor> | null;
    readonly siblingIndex: number;
}

interface ParentStore<T extends object> {
    readonly handle: number | null;
    readonly generation: number;
    readonly path: readonly string[];
    readonly store: RemoteBlockStore<RemoteHierarchyNode<T>>;
    readonly access: Map<number, number>;
    available: Set<number>;
    reportedCollision?: string;
}

export interface PreparedRemoteHierarchyExpansion<T extends object> {
    readonly visibleCount: number;
    readonly projection: Readonly<HierarchyProjection<T>>;
    readonly state: Readonly<HierarchyState>;
}
interface ExpansionCandidate<T extends object> {
    readonly generation: number;
    readonly indexVersion: number;
    readonly stateVersion: number;
    index: Readonly<PreparedHierarchyIndexChange<T>> | null;
    readonly state: Readonly<PreparedHierarchyStateChange> | null;
    readonly replacement?: {
        readonly paths: HierarchyPathInterner;
        readonly owner: HierarchyStateModel;
        readonly covered: Map<number, number>;
    };
    readonly key?: Readonly<HierarchyBranchKey>;
}

/** Sparse structural ownership is independent of the shared, evictable payload cache. */
export class RemoteHierarchyStore<T extends object> {
    declare private rowHeights: HierarchyIndexOptions['rowHeights'];
    private datasource: RemoteDatasource<T> | null;
    private readonly config: Readonly<Required<RemoteCacheOptions>>;
    private query: ReturnType<typeof snapshotRemoteQuery>;
    private index: HierarchyIndex<T>;
    private readonly requests: RemoteRequestBudget;
    private readonly ownsRequests: boolean;
    private readonly cache?: RemoteCacheBudget;
    private readonly cacheMetadata?: RemoteMetadataReservation;
    private managesCacheCapacity: boolean;
    private paused = false;
    private acceptedRootResponse = false;
    private readonly parents = new Map<number | null, ParentStore<T>>();
    private readonly aggregates = new Map<number | null, Readonly<RemoteAggregateSnapshot>>();
    private readonly totals = new Map<number, number>();
    private readonly keys = new Map<number | null, Map<string, number>>();
    private readonly ancestry = new Map<number, Readonly<RemoteHierarchyAncestor>>();
    private readonly locations = new Map<number, Readonly<SourceLocation>>();
    private readonly ids = new Map<string, number>();
    private readonly available = new Set<number>();
    private readonly freeSlots: number[] = [];
    private readonly retiredParents = new Set<number>();
    private readonly aggregateNames: ReadonlySet<string>;
    private readonly initialCount: Readonly<RemoteRowCount>;
    private rootCount: Readonly<RemoteRowCount>;
    private readonly depth: ExpansionDepth;
    private paths = new HierarchyPathInterner();
    private stateOwner: HierarchyStateModel;
    private covered = new Map<number, number>();
    private readonly coveredByHandle = new Map<number, HierarchyPath>();
    private readonly expansions = new Map<
        Readonly<PreparedRemoteHierarchyExpansion<T>>,
        ExpansionCandidate<T>
    >();
    private limit: number;
    private nextHandle = 1;
    private nextSlot = 0;
    private generation = 0;
    private sourceIdentityRevision = 0;
    private dataVersion = 0;
    private aggregateVersion = 0;
    private readonly ownerId = `remote-hierarchy-${++hierarchyOwnerSequence}`;
    private serial = 0;
    private accessSerial = 0;
    private capacity: number;
    private demand = new Map<number | null, readonly { first: number; last: number }[]>();
    private desired = new Set<string>();
    private getRowId?: (row: T, sourceIndex: number) => string;
    private onChange?: () => void;
    private dirty = false;
    private batching = 0;
    private trimming = false;
    private destroyed = false;
    private resetting = false;
    private callbackError?: string;
    private readonly ownsDatasource: boolean;

    constructor(options: Readonly<RemoteHierarchyStoreOptions<T>>) {
        const {
            datasource,
            getRowId,
            aggregateNames,
            maxHierarchyMetadataEntries,
            defaultExpandedDepth,
            expansion,
            onChange,
            ownsDatasource,
            initialGeneration,
            rowHeights,
            requestBudget,
            cacheBudget,
            managesCacheCapacity,
            ...remote
        } = options;
        if (rowHeights)
            this.rowHeights = Object.freeze({
                estimate: rowHeights.estimate,
                minHeight: rowHeights.minHeight,
                maxHeight: rowHeights.maxHeight,
            });
        assertRemoteDatasource<T>(datasource);
        if (
            initialGeneration !== undefined &&
            (!Number.isSafeInteger(initialGeneration) || initialGeneration < 0)
        )
            throw new RangeError('Invalid remote initial generation');
        this.generation = initialGeneration ?? 0;
        this.ownsDatasource = ownsDatasource !== false;
        const normalized = normalizeRemoteOptions(remote);
        this.config = normalizeRemoteCache(normalized);
        if (normalized.groupKeys?.length)
            throw new Error('Hierarchy owner requires a root parent, not a pre-routed flat source');
        this.query = snapshotRemoteQuery({
            ...normalized,
            sort: [],
            filters: {},
            quickFilter: '',
        });
        this.aggregateNames = new Set(aggregateNames);
        validateRemoteHierarchyRequest(
            {
                ...this.query,
                startRow: 0,
                endRow: 1,
                generation: 0,
                requestId: 0,
                signal: new AbortController().signal,
            },
            this.aggregateNames,
        );
        this.depth = defaultExpandedDepth ?? 0;
        if (this.depth !== 'all' && (!Number.isSafeInteger(this.depth) || this.depth < 0))
            throw new RangeError('Invalid remote default expansion depth');
        this.limit = maxHierarchyMetadataEntries ?? DEFAULT_HIERARCHY_METADATA_LIMIT;
        this.cache = cacheBudget;
        this.managesCacheCapacity = managesCacheCapacity ?? true;
        this.cacheMetadata = cacheBudget?.createMetadataReservation();
        this.initialCount = normalized.initialRowCount;
        this.rootCount = this.initialCount;
        this.index = this.createIndex();
        this.nextHandle = this.query.grandTotal ? 2 : 1;
        this.stateOwner = new HierarchyStateModel(
            this.authoredState(
                this.query,
                expansion ?? { defaultExpandedDepth: this.depth, overrides: [] },
            ),
            this.paths,
        );
        const metadata = this.metadataCount();
        this.cacheMetadata?.resize(metadata);
        this.capacity = this.config.maxBlocks;
        this.ownsRequests = !requestBudget;
        this.requests =
            requestBudget ??
            new RemoteRequestBudget({
                maxConcurrentRequests: this.config.maxConcurrentRequests,
                maxPendingRequests: this.capacity,
            });
        this.datasource = datasource;
        this.getRowId = getRowId;
        this.onChange = onChange;
    }

    getIndex(): HierarchyIndex<T> {
        return this.index;
    }
    /**
     * The height of unloaded rows and of rows without their own height, now and in every index this
     * source builds later. Loaded blocks, nodes and expansion stay; nothing is requested.
     */
    setRowHeightEstimate(estimate: number): void {
        this.assertActive();
        const heights = this.rowHeights;
        if (!heights || heights.estimate === estimate) return;
        this.index.setRowHeightEstimate(estimate);
        this.rowHeights = Object.freeze({ ...heights, estimate });
    }
    hasAcceptedRootResponse(): boolean {
        return this.acceptedRootResponse;
    }
    getHierarchyState(): Readonly<HierarchyState> {
        return this.stateOwner.getSnapshot();
    }
    getStateOwner(): HierarchyStateModel {
        this.assertActive();
        return this.stateOwner;
    }
    getHierarchyVersion(): number {
        return this.stateOwner.getVersion();
    }
    getGeneration(): number {
        return this.generation;
    }
    getSourceIdentityRevision(): number {
        return this.sourceIdentityRevision;
    }
    getDataVersion(): number {
        return this.dataVersion;
    }
    getAggregateVersion(): number {
        return this.aggregateVersion;
    }
    getOwnerId(): string {
        return this.ownerId;
    }
    getBranchHandle(path: readonly string[]): number | undefined {
        let parent: number | null = null;
        for (const segment of path) {
            const handle: number | undefined = this.keys.get(parent)?.get(segment);
            if (handle === undefined) return undefined;
            parent = handle;
        }
        return parent ?? undefined;
    }
    getNearestKnownBranchHandle(path: readonly string[]): number | undefined {
        let known: number | undefined;
        for (const segment of path) {
            const handle: number | undefined = this.keys.get(known ?? null)?.get(segment);
            if (handle === undefined) break;
            known = handle;
        }
        return known;
    }
    getNodeBySourceIndex(slot: number): Readonly<InternalNode<T>> | undefined {
        const handle = this.locations.get(slot)?.handle;
        return handle === undefined ? undefined : this.index.getNode(handle);
    }
    getNodeByRowId(id: string): Readonly<InternalNode<T>> | undefined {
        const slot = this.ids.get(id);
        return slot === undefined ? undefined : this.getNodeBySourceIndex(slot);
    }
    getTotalHandle(parent: number | null): number | undefined {
        return parent === null ? (this.query.grandTotal ? 1 : undefined) : this.totals.get(parent);
    }
    getVisibleCount(): number {
        return this.index.getVisibleCount();
    }
    getRowCount(
        projection: Readonly<HierarchyProjection<T>> = this.index,
    ): Readonly<RemoteRowCount> {
        return Object.freeze({
            count: projection.getVisibleCount(),
            kind: combineExtent(this.rootCount.kind, projection.getVisibleExtent()),
        });
    }
    getLoadedDataRowCount(): number {
        return this.available.size;
    }
    getDataCounts(): Readonly<{ sourceRows: number | null; eligibleRows: number | null }> {
        const empty = this.rootCount.kind === 'final' && this.rootCount.count === 0;
        const filtered =
            Boolean(this.query.quickFilter) || Object.keys(this.query.filters).length > 0;
        return Object.freeze({
            sourceRows: empty && !filtered ? 0 : null,
            eligibleRows: empty ? 0 : null,
        });
    }
    /** Internal source-address capacity, not a claim about the server's total leaf count. */
    getSourceSlotCount(): number {
        return this.nextSlot;
    }
    getAt(rank: number): Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined {
        return this.index.getAt(rank);
    }
    captureAnchor(rank: number): Readonly<RemoteHierarchyAnchor> | null {
        const node = this.index.getAt(rank);
        if (!node) return null;
        return Object.freeze({
            owner: this.ownerId,
            generation: this.generation,
            handle: node.kind === 'sparse' ? undefined : node.handle,
            parent:
                node.parentHandle === null ? null : (this.ancestry.get(node.parentHandle) ?? null),
            siblingIndex: node.siblingIndex,
        });
    }
    resolveAnchor(anchor: Readonly<RemoteHierarchyAnchor>): number | undefined {
        if (
            this.destroyed ||
            anchor.owner !== this.ownerId ||
            anchor.generation !== this.generation
        )
            return undefined;
        const rank =
            anchor.handle === undefined
                ? this.index.getChildRank(anchor.parent?.handle ?? null, anchor.siblingIndex)
                : this.index.getRank(anchor.handle);
        if (rank !== undefined) return rank;
        for (let parent = anchor.parent; parent; parent = parent.parent) {
            const ancestor = this.index.getRank(parent.handle);
            if (ancestor !== undefined) return ancestor;
        }
        return undefined;
    }
    getSourceRow(slot: number): T | undefined {
        const location = this.locations.get(slot);
        if (!location || !this.available.has(slot)) return undefined;
        const parent = this.parents.get(location.parent);
        const descriptor = parent?.store.getRow(location.position);
        if (descriptor?.kind !== 'leaf') return undefined;
        parent!.access.set(this.blockStart(location.position), ++this.accessSerial);
        return descriptor.data;
    }
    getSourceIndex(rank: number): number | undefined {
        return this.getNodeSourceIndex(this.index.getAt(rank));
    }
    getNodeSourceIndex(
        node: Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined,
    ): number | undefined {
        return node?.kind === 'leaf' &&
            this.available.has(node.sourceIndex) &&
            this.locations.get(node.sourceIndex)?.handle === node.handle
            ? node.sourceIndex
            : undefined;
    }
    getDisplayIndex(slot: number): number | undefined {
        if (!this.available.has(slot)) return undefined;
        const location = this.locations.get(slot);
        return location === undefined ? undefined : this.index.getRank(location.handle);
    }
    getRow(rank: number): T | undefined {
        const slot = this.getSourceIndex(rank);
        return slot === undefined ? undefined : this.getSourceRow(slot);
    }
    getAcceptedRowId(slot: number): string | undefined {
        return this.available.has(slot) ? this.locations.get(slot)?.id : undefined;
    }
    getSourceIndexById(id: string): number | undefined {
        const slot = this.ids.get(id);
        return slot !== undefined && this.available.has(slot) ? slot : undefined;
    }
    *getLoadedSourceIndices(): IterableIterator<number> {
        yield* [...this.available];
    }
    getAggregate(parent: number | null, colId: string): AggregateValue | undefined {
        return getRemoteAggregateValue(this.aggregates.get(parent), colId);
    }
    isAggregateComplete(parent: number | null): boolean {
        return this.aggregates.get(parent)?.status === 'complete';
    }
    getPath(handle: number): readonly string[] {
        const path: string[] = [];
        let current: number | null = handle;
        while (current !== null) {
            const node = this.index.getNode(current);
            if (!node || node.kind !== 'group')
                throw new Error('Remote group path requires an accepted branch');
            path.push(node.segment);
            current = node.parentHandle;
        }
        return Object.freeze(path.reverse());
    }
    getRowStatus(rank: number): 'idle' | 'loading' | 'loaded' | 'error' {
        return this.getNodeStatus(this.index.getAt(rank));
    }
    getNodeStatus(
        node: Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined,
    ): 'idle' | 'loading' | 'loaded' | 'error' {
        if (!node) return 'idle';
        if (node.kind !== 'sparse' && node.kind !== 'leaf') return 'loaded';
        const parent = this.parents.get(node.parentHandle);
        const status = parent?.store.getRowStatus(node.siblingIndex) ?? 'idle';
        return status === 'queued' || status === 'retrying' ? 'loading' : status;
    }

    setRange(first: number, last: number): void {
        this.assertActive();
        if (
            !Number.isSafeInteger(first) ||
            !Number.isSafeInteger(last) ||
            first < 0 ||
            (last < first && !(first === 0 && last === -1))
        )
            throw new RangeError('Invalid hierarchy demand range');
        const demand = new Map<number | null, { first: number; last: number }[]>();
        const desired = new Set<string>();
        for (let rank = first; rank <= Math.min(last, this.index.getVisibleCount() - 1); rank++) {
            const node = this.index.getAt(rank);
            // An estimated-empty expanded branch has no sparse child rank yet.
            // Demand its first block only when the branch itself reaches the frame.
            if (
                node?.kind === 'group' &&
                this.index.isExpanded(node.handle) &&
                this.index.getChildCount(node.handle) === 0 &&
                this.index.getChildExtent(node.handle) === 'estimated'
            ) {
                demand.set(node.handle, [{ first: 0, last: 0 }]);
                desired.add(this.blockKey(node.handle, 0));
            }
            if (!node || (node.kind !== 'sparse' && node.kind !== 'leaf')) continue;
            const start = this.blockStart(node.siblingIndex);
            const key = this.blockKey(node.parentHandle, start);
            if (desired.has(key)) continue;
            desired.add(key);
            const spans = demand.get(node.parentHandle) ?? [];
            spans.push({ first: start, last: start + this.config.blockSize - 1 });
            demand.set(node.parentHandle, spans);
        }
        if (this.rootCount.count === 0 && this.rootCount.kind === 'estimated' && last >= first) {
            demand.set(null, [{ first: 0, last: 0 }]);
            desired.add(this.blockKey(null, 0));
        }
        this.batching++;
        try {
            this.demand = demand;
            this.desired = desired;
            this.capacity = Math.max(this.config.maxBlocks, desired.size);
            if (!this.paused && this.managesCacheCapacity)
                this.cache?.setVisibleFloor(
                    Math.max(desired.size, this.cache.getSnapshot().capacity),
                );
            if (!this.paused && this.managesCacheCapacity)
                this.requests.setCapacity(
                    Math.max(this.requests.getSnapshot().maxPendingRequests, this.capacity),
                );
            for (const parent of this.parents.values())
                parent.store.setRanges(demand.get(parent.handle) ?? [], true);
            for (const [handle, spans] of demand) {
                const parent = this.parents.get(handle) ?? this.createParent(handle);
                parent.store.setRanges(spans, true);
                for (const span of spans) parent.access.set(span.first, ++this.accessSerial);
            }
            if (!this.paused && this.managesCacheCapacity) {
                this.requests.setCapacity(this.capacity);
                this.cache?.setVisibleFloor(desired.size);
            }
            for (const parent of this.parents.values()) parent.store.startPendingRequests();
            this.trim();
        } finally {
            this.batching--;
            this.flush();
        }
    }

    setPaused(paused: boolean): void {
        if (this.destroyed || this.paused === paused) return;
        this.paused = paused;
        for (const parent of [...this.parents.values()]) parent.store.setPaused(paused);
    }

    activate(): void {
        this.managesCacheCapacity = true;
    }

    prepareExpansion(
        handle: number,
        expanded: boolean,
    ): Readonly<PreparedRemoteHierarchyExpansion<T>> | null {
        this.assertActive();
        const key = this.branchKey(handle);
        const state = this.stateOwner.prepareExpansion(key, expanded);
        const index = this.index.prepareExpansion(handle, expanded);
        if (!state && !index) return null;
        this.assertMetadata(
            index?.metadataCount ?? this.index.getMetadataCount(),
            this.paths.getSize(),
            this.covered.size,
        );
        return this.stageExpansion({
            generation: this.generation,
            indexVersion: this.index.getVersion(),
            stateVersion: this.stateOwner.getVersion(),
            index,
            state,
            key,
        });
    }
    prepareExpansionState(
        expansion: Readonly<HierarchyExpansionState>,
    ): Readonly<PreparedRemoteHierarchyExpansion<T>> | null {
        this.assertActive();
        const authored = this.authoredState(this.query, expansion);
        const state = this.stateOwner.prepareState(authored);
        const paths = new HierarchyPathInterner();
        const owner = new HierarchyStateModel(authored, paths);
        try {
            const index = this.index.prepareExpansionPolicy((node) =>
                owner.isExpanded(this.branchKey(node.handle)),
            );
            if (!state && !index) {
                owner.destroy();
                paths.destroy();
                return null;
            }
            const covered = this.pathCoverage(paths);
            this.assertMetadata(
                index?.metadataCount ?? this.index.getMetadataCount(),
                paths.getSize(),
                covered.size,
            );
            return this.stageExpansion({
                generation: this.generation,
                indexVersion: this.index.getVersion(),
                stateVersion: this.stateOwner.getVersion(),
                index,
                state: null,
                replacement: { paths, owner, covered },
            });
        } catch (cause) {
            owner.destroy();
            paths.destroy();
            throw cause;
        }
    }

    prepareKnownExpansion(expanded: boolean): Readonly<PreparedRemoteHierarchyExpansion<T>> | null {
        this.assertActive();
        if (typeof expanded !== 'boolean')
            throw new TypeError('Hierarchy expansion must be boolean');
        const current = this.stateOwner.getSnapshot();
        if (current.mode === 'flat') throw new Error('Remote hierarchy is disabled');
        const overrides = new Map(
            current.expansion.overrides.map((entry) => [JSON.stringify(entry.key.path), entry]),
        );
        for (const node of this.index.getBranches()) {
            const key = this.branchKey(node.handle);
            const encoded = JSON.stringify(key.path);
            const implicit =
                current.expansion.defaultExpandedDepth === 'all' ||
                key.path.length <= current.expansion.defaultExpandedDepth;
            if (expanded === implicit) overrides.delete(encoded);
            else overrides.set(encoded, { key, expanded });
        }
        return this.prepareExpansionState({
            defaultExpandedDepth: current.expansion.defaultExpandedDepth,
            overrides: [...overrides.values()],
        });
    }

    assertCanCommitExpansion(change: Readonly<PreparedRemoteHierarchyExpansion<T>>): void {
        this.assertActive();
        const candidate = this.expansions.get(change);
        if (
            !candidate ||
            candidate.generation !== this.generation ||
            candidate.indexVersion !== this.index.getVersion() ||
            candidate.stateVersion !== this.stateOwner.getVersion()
        )
            throw new Error('Stale or foreign remote hierarchy expansion candidate');
        if (candidate.index) this.index.assertCanCommit(candidate.index);
        if (candidate.state) this.stateOwner.assertCanCommit(candidate.state);
        const paths = candidate.replacement?.paths ?? this.paths;
        const covered = candidate.replacement?.covered ?? this.covered;
        this.assertMetadata(
            candidate.index?.metadataCount ?? this.index.getMetadataCount(),
            paths.getSize(),
            covered.size,
        );
    }
    /** Geometry-only publication shares the structural candidate but owns no source ack/notification. */
    prepareRowHeights(
        updates: readonly Readonly<{ handle: number; height: number; fullWidth?: boolean }>[],
        expansion?: Readonly<PreparedRemoteHierarchyExpansion<T>>,
    ): {
        readonly geometry: import('../../rendering/RowGeometry').RowGeometry;
        readonly assertCanCommit: () => void;
        readonly commit: () => void;
    } {
        this.assertActive();
        if (expansion) this.assertCanCommitExpansion(expansion);
        const owner = expansion ? this.expansions.get(expansion)! : undefined;
        const change = this.index.prepareRowHeights(updates, owner?.index ?? undefined);
        const geometry = (change?.projection ?? this.index).rowGeometrySnapshot!;
        const index = this.index;
        const version = index.getVersion();
        const generation = this.generation;
        if (owner) owner.index = change;
        let consumed = false;
        const assertCanCommit = (): void => {
            this.assertActive();
            if (consumed || this.index !== index || generation !== this.generation)
                throw new Error('Hierarchy height candidate is stale or consumed');
            if (owner) {
                if (
                    this.expansions.has(expansion!) ||
                    index.getVersion() !== version + (change ? 1 : 0) ||
                    index.rowGeometrySnapshot !== geometry
                )
                    throw new Error('Hierarchy expansion heights were not published');
            } else if (change) index.assertCanCommit(change);
            else if (index.getVersion() !== version)
                throw new Error('Hierarchy height candidate is stale');
        };
        return {
            geometry,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (!owner && change) index.commitPrepared(change);
                consumed = true;
            },
        };
    }
    commitExpansion(change: Readonly<PreparedRemoteHierarchyExpansion<T>>): void {
        this.assertCanCommitExpansion(change);
        const candidate = this.expansions.get(change)!;
        const touched: HierarchyPath[] = [];
        let path = candidate.key ? this.paths.find(candidate.key.path) : undefined;
        while (path?.parent) {
            touched.push(path);
            path = path.parent;
        }
        if (candidate.index) this.index.commitPrepared(candidate.index);
        if (candidate.replacement) {
            this.stateOwner.destroy();
            this.paths.destroy();
            this.stateOwner = candidate.replacement.owner;
            this.paths = candidate.replacement.paths;
            this.covered = candidate.replacement.covered;
            this.coveredByHandle.clear();
            for (const path of this.paths.entries()) {
                const handle = this.covered.get(path.id);
                if (handle !== undefined) this.coveredByHandle.set(handle, path);
            }
        } else if (candidate.state) {
            this.stateOwner.commitPrepared(candidate.state);
            for (const path of touched)
                if (!this.paths.has(path)) {
                    const handle = this.covered.get(path.id);
                    this.covered.delete(path.id);
                    if (handle !== undefined) this.coveredByHandle.delete(handle);
                }
            if (candidate.key) this.coverBranchPath(candidate.key.path);
        }
        this.expansions.delete(change);
        this.batching++;
        try {
            for (const parent of this.parents.values()) {
                if (parent.handle === null || this.isVisibleExpanded(parent.handle)) continue;
                parent.store.setRanges([], true);
            }
            this.dirty = true;
        } finally {
            this.batching--;
            this.flush();
        }
    }
    discardExpansion(change: Readonly<PreparedRemoteHierarchyExpansion<T>>): void {
        const candidate = this.expansions.get(change);
        this.expansions.delete(change);
        candidate?.replacement?.owner.destroy();
        candidate?.replacement?.paths.destroy();
    }

    private discardExpansions(): void {
        for (const change of this.expansions.keys()) this.discardExpansion(change);
    }
    setMetadataLimit(limit: number): boolean {
        this.assertActive();
        if (limit === this.limit) return false;
        let candidate: Readonly<PreparedHierarchyIndexChange<T>> | null = null;
        let reclaimed: readonly number[] = [];
        try {
            this.assertMetadata(
                this.index.getMetadataCount(),
                this.paths.getSize(),
                this.covered.size,
                limit,
            );
        } catch (error) {
            if (!(error instanceof HierarchyMetadataBudgetError)) throw error;
            reclaimed = this.reclaimableBranches(null);
            candidate = this.index.preparePruneCollapsedBranches(reclaimed);
            if (!candidate) throw error;
            const removedCovered = (candidate.removedHandles ?? []).filter((handle) =>
                this.coveredByHandle.has(handle),
            ).length;
            this.assertMetadata(
                candidate.metadataCount,
                this.paths.getSize(),
                this.covered.size - removedCovered,
                limit,
            );
        }
        const removed = (candidate?.removedHandles ?? []).map(
            (handle) => this.index.getNode(handle)!,
        );
        this.batching++;
        try {
            if (candidate) {
                this.index.commitPrepared(candidate);
                if (this.retireMetadata(removed)) this.aggregateVersion++;
                for (const handle of reclaimed) this.retiredParents.add(handle);
                this.dirty = true;
            }
            this.index.setMetadataLimit(limit);
            this.limit = limit;
            this.freeSlots.length = Math.min(this.freeSlots.length, limit);
            if (candidate) this.trim();
            return true;
        } finally {
            this.batching--;
            this.flush();
        }
    }
    getMetadataLimit(): number {
        return this.limit;
    }
    retryFailed(): void {
        this.assertActive();
        for (const parent of this.parents.values())
            if (this.demand.has(parent.handle)) parent.store.retryFailed();
    }

    setQuery(query: Readonly<RemoteQuery>): void {
        this.assertActive();
        const next = snapshotRemoteQuery(query);
        validateRemoteHierarchyRequest(
            {
                ...next,
                startRow: 0,
                endRow: 1,
                generation: this.generation,
                requestId: 0,
                signal: new AbortController().signal,
            },
            this.aggregateNames,
        );
        if (
            remoteProcessingQueryKey(next) === remoteProcessingQueryKey(this.query) &&
            next.context === this.query.context
        )
            return;
        this.reset(next);
    }
    refresh(): void {
        this.assertActive();
        this.reset(this.query);
    }
    setDatasource(datasource: RemoteDatasource<T>): void {
        this.assertActive();
        assertRemoteDatasource<T>(datasource);
        const previous = this.datasource;
        this.reset(this.query, datasource);
        if (this.destroyed) return;
        if (previous !== datasource) this.disposeSource(previous);
    }
    getDiagnostics(): Readonly<{
        generation: number;
        visibleCount: number;
        metadataEntries: number;
        payloadRows: number;
        cachedBlocks: number;
        parentStores: number;
        requests: ReturnType<RemoteRequestBudget['getSnapshot']>;
        callbackError?: string;
    }> {
        return Object.freeze({
            generation: this.generation,
            visibleCount: this.index.getVisibleCount(),
            metadataEntries: this.metadataCount(),
            payloadRows: this.available.size,
            cachedBlocks: [...this.parents.values()].reduce(
                (sum, parent) => sum + parent.store.getSnapshot().blocks.length,
                0,
            ),
            parentStores: this.parents.size,
            requests: this.requests.getSnapshot(),
            ...(this.callbackError === undefined ? {} : { callbackError: this.callbackError }),
        });
    }
    getSnapshot(): Readonly<RemoteDataState> {
        const requests = this.requests.getSnapshot();
        const blocks = [...this.parents.values()].flatMap((parent) =>
            parent.store.getSnapshot().blocks.map((block) =>
                Object.freeze({
                    ...block,
                    groupKeys: parent.path,
                }),
            ),
        );
        return Object.freeze({
            generation: this.generation,
            rowCount: this.getRowCount(),
            blocks: Object.freeze(blocks),
            loadedRows: this.available.size,
            pendingRequests: requests.active,
            queuedBlocks:
                requests.queued + blocks.filter((block) => block.status === 'queued').length,
            cacheCapacity: this.capacity,
            ...(this.callbackError === undefined ? {} : { callbackError: this.callbackError }),
        });
    }
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.onChange = undefined;
        this.discardExpansions();
        for (const parent of this.parents.values()) parent.store.destroy();
        this.parents.clear();
        if (this.ownsRequests) this.requests.destroy();
        this.cacheMetadata?.release();
        this.index.destroy();
        this.stateOwner.destroy();
        this.paths.destroy();
        this.clearMetadata();
        const datasource = this.datasource;
        this.datasource = null;
        this.getRowId = undefined;
        this.query = snapshotRemoteQuery({ sort: [], filters: {}, quickFilter: '' });
        this.disposeSource(datasource);
    }

    private createIndex(query = this.query, count = this.rootCount): HierarchyIndex<T> {
        const total: HierarchyIndexEntry<T>[] = query.grandTotal
            ? [
                  {
                      node: {
                          handle: 1,
                          parentHandle: null,
                          siblingIndex: 0,
                          segment: '',
                          kind: 'aggregate',
                          totalKind: 'grandTotal',
                          level: 1,
                      },
                  },
              ]
            : [];
        return new HierarchyIndex<T>(total, {
            rowHeights: this.rowHeights,
            remote: true,
            rootCount: count.count,
            maxMetadataEntries: this.limit,
            ...(total.length ? { rootTotalHandle: 1 } : {}),
        });
    }
    private createParent(handle: number | null): ParentStore<T> {
        const path = handle === null ? Object.freeze([]) : this.getPath(handle);
        const generation = this.generation;
        const envelopes = new WeakMap<object, Readonly<RemoteHierarchyResult<T>>>();
        const count =
            handle === null
                ? this.rootCount
                : {
                      kind: this.index.getChildExtent(handle) ?? 'estimated',
                      count: this.index.getChildCount(handle) ?? 0,
                  };
        const store = new RemoteBlockStore<RemoteHierarchyNode<T>>({
            ...this.config,
            ...this.query,
            transport: (request): Promise<unknown> =>
                this.datasource!.getRows(
                    Object.freeze({ ...request, generation, requestId: ++this.serial }),
                ),
            groupKeys: path,
            initialRowCount: count,
            maxBlocks: 1,
            prefetchBlocks: 0,
            ownsDatasource: false,
            requestBudget: this.requests,
            cacheBudget: this.cache,
            managesCacheCapacity: false,
            projectResponse: (
                raw,
                request,
            ): Readonly<RemoteFlatRowsResult<RemoteHierarchyNode<T>>> => {
                const envelope = snapshotRemoteHierarchyResult<T>(
                    raw,
                    request,
                    this.aggregates.get(handle),
                );
                const result = Object.freeze({
                    startRow: envelope.startRow,
                    rows: envelope.nodes,
                    ...(envelope.rowCount ? { rowCount: envelope.rowCount } : {}),
                });
                envelopes.set(result, envelope);
                return result;
            },
            prepareAcceptance: (result, _request, count): (() => void) =>
                this.prepare(parent, result, count, envelopes.get(result)!),
            onChange: (): void => this.changed(parent),
        });
        store.setPaused(this.paused);
        const parent: ParentStore<T> = {
            handle,
            path,
            generation,
            store,
            available: new Set(),
            access: new Map(),
        };
        this.parents.set(handle, parent);
        // Flat block-store construction starts with empty processing state.
        // Install the owner's current query after the parent exists for notifications.
        if (
            this.query.sort.length ||
            Object.keys(this.query.filters).length ||
            this.query.quickFilter
        )
            store.setQuery({ ...this.query, groupKeys: path });
        return parent;
    }

    private prepare(
        parent: ParentStore<T>,
        result: Readonly<RemoteFlatRowsResult<RemoteHierarchyNode<T>>>,
        count: Readonly<RemoteRowCount>,
        envelope: Readonly<RemoteHierarchyResult<T>>,
    ): () => void {
        const index = this.index;
        const reduction = prepareRemoteHierarchyMetadata(
            {
                index,
                nextHandle: this.nextHandle,
                nextSlot: this.nextSlot,
                generation: this.generation,
                freeSlots: this.freeSlots,
                ancestry: this.ancestry,
                keys: this.keys,
                paths: this.paths,
                covered: this.covered,
                query: this.query,
                totals: this.totals,
                aggregates: this.aggregates,
                ids: this.ids,
                locations: this.locations,
                stateOwner: this.stateOwner,
                getRowId: (data, slot) => this.getRowId?.(data, slot),
                isCurrent: () =>
                    !this.destroyed &&
                    this.generation === parent.generation &&
                    index === this.index,
                reportCollision: (id, previous, slot, position): void => {
                    const collision = `${id.slice(0, 512)}:${previous}:${position}`;
                    if (parent.reportedCollision !== collision) {
                        parent.reportedCollision = collision;
                        try {
                            console.warn('NextGrid remote duplicate row ID', {
                                strategy: 'remoteHierarchy',
                                generation: this.generation,
                                rowId: id.slice(0, 512),
                                sourceIndices: [previous, slot],
                                groupKeys: parent.path,
                                parentLocalIndex: position,
                            });
                        } catch {
                            /* Diagnostics cannot accept an invalid response. */
                        }
                    }
                },
            },
            parent,
            result,
            count,
        );
        if (!reduction) return (): void => {};
        const {
            handleSerial,
            slotSerial,
            freeUsed,
            entries,
            totals,
            locations,
            ids,
            childAggregates,
            newTotals,
            keys,
            coverage,
            ancestry,
        } = reduction;
        let reclaimed: readonly number[] = [];
        let candidate: Readonly<PreparedHierarchyIndexChange<T>> | null;
        const prepare = (): Readonly<PreparedHierarchyIndexChange<T>> | null => {
            const change = index.prepareChildren(parent.handle, entries, count.count, count.kind, {
                totals,
                truncate: count.kind !== 'estimated',
                pruneCollapsed: reclaimed,
            });
            const removedCovered = (change?.removedHandles ?? []).filter((handle) =>
                this.coveredByHandle.has(handle),
            ).length;
            this.assertMetadata(
                change?.metadataCount ?? index.getMetadataCount(),
                this.paths.getSize(),
                this.covered.size + coverage.size - removedCovered,
            );
            return change;
        };
        try {
            candidate = prepare();
        } catch (error) {
            if (!(error instanceof HierarchyMetadataBudgetError)) throw error;
            reclaimed = this.reclaimableBranches(parent.handle);
            if (!reclaimed.length) throw error;
            candidate = prepare();
        }
        const removed = (candidate?.removedHandles ?? []).map((handle) => index.getNode(handle)!);
        return (): void => {
            if (this.destroyed || this.generation !== parent.generation || this.index !== index)
                throw new Error('Stale hierarchy response candidate');
            if (candidate) index.commitPrepared(candidate);
            for (let i = 0; i < freeUsed; i++) this.freeSlots.pop();
            const aggregatesRetired = this.retireMetadata(removed);
            for (const handle of reclaimed) this.retiredParents.add(handle);
            for (const [slot, location] of locations)
                this.locations.set(slot, Object.freeze(location));
            for (const [id, slot] of ids) this.ids.set(id, slot);
            for (const [handle, total] of newTotals) this.totals.set(handle, total);
            if (keys.size) {
                const acceptedKeys = this.keys.get(parent.handle) ?? new Map<string, number>();
                for (const [key, handle] of keys) acceptedKeys.set(key, handle);
                this.keys.set(parent.handle, acceptedKeys);
            }
            let aggregatesChanged = aggregatesRetired;
            for (const [handle, aggregate] of childAggregates) {
                if (this.aggregates.get(handle) !== aggregate) aggregatesChanged = true;
                this.aggregates.set(handle, aggregate);
            }
            for (const [handle, path] of coverage) {
                this.covered.set(path.id, handle);
                this.coveredByHandle.set(handle, path);
            }
            for (const [handle, link] of ancestry) this.ancestry.set(handle, link);
            if (envelope.parentAggregate) {
                if (this.aggregates.get(parent.handle) !== envelope.parentAggregate)
                    aggregatesChanged = true;
                this.aggregates.set(parent.handle, envelope.parentAggregate);
            }
            if (aggregatesChanged) this.aggregateVersion++;
            if (locations.size) this.dataVersion++;
            if (parent.handle === null) {
                this.rootCount = count;
                this.acceptedRootResponse = true;
            }
            this.nextHandle = handleSerial;
            this.nextSlot = slotSerial;
            parent.reportedCollision = undefined;
        };
    }

    private retireMetadata(nodes: readonly Readonly<InternalNode<T>>[]): boolean {
        let retiredData = false;
        let retiredAggregates = false;
        for (const node of nodes) {
            if (node.kind === 'leaf') {
                retiredData = true;
                this.locations.delete(node.sourceIndex);
                this.ids.delete(node.rowId);
                this.available.delete(node.sourceIndex);
                this.freeSlots.push(node.sourceIndex);
            } else if (node.kind === 'group') {
                this.ancestry.delete(node.handle);
                this.retiredParents.add(node.handle);
                this.totals.delete(node.handle);
                if (this.aggregates.delete(node.handle)) retiredAggregates = true;
                this.keys.get(node.parentHandle)?.delete(node.segment);
                this.keys.delete(node.handle);
                const path = this.coveredByHandle.get(node.handle);
                if (path) {
                    this.covered.delete(path.id);
                    this.coveredByHandle.delete(node.handle);
                }
            }
        }
        if (retiredData) this.sourceIdentityRevision++;
        return retiredAggregates;
    }

    /** Bounded metadata scan only on pressure; retain every expanded intent and its ancestors. */
    private reclaimableBranches(incomingParent: number | null): readonly number[] {
        const branches = [...this.index.getBranches()].sort(
            (a, b) => (a.level ?? 0) - (b.level ?? 0),
        );
        const protectedHandles = new Set<number>();
        const protect = (handle: number | null): void => {
            while (handle !== null && !protectedHandles.has(handle)) {
                protectedHandles.add(handle);
                handle = this.index.getNode(handle)?.parentHandle ?? null;
            }
        };
        protect(incomingParent);
        for (const node of branches) if (this.index.isExpanded(node.handle)) protect(node.handle);
        const covered = new Set<number>();
        const roots: number[] = [];
        for (const node of branches) {
            if (protectedHandles.has(node.handle)) continue;
            if (node.parentHandle === null || !covered.has(node.parentHandle))
                roots.push(node.handle);
            covered.add(node.handle);
        }
        return roots;
    }

    private changed(parent: ParentStore<T>): void {
        if (
            !parent ||
            this.destroyed ||
            parent.generation !== this.generation ||
            this.parents.get(parent.handle) !== parent
        )
            return;
        this.batching++;
        try {
            for (const slot of parent.available) this.available.delete(slot);
            const available = new Set<number>();
            for (const position of parent.store.getLoadedSourceIndices()) {
                const node = this.index.getChildAt(parent.handle, position);
                if (node?.kind === 'leaf') {
                    available.add(node.sourceIndex);
                    this.available.add(node.sourceIndex);
                }
            }
            parent.available = available;
            const blocks = parent.store.getSnapshot().blocks;
            const starts = new Set(blocks.map((block) => block.startRow));
            for (const start of parent.access.keys())
                if (!starts.has(start)) parent.access.delete(start);
            for (const block of blocks)
                if (!parent.access.has(block.startRow))
                    parent.access.set(block.startRow, ++this.accessSerial);
            this.pruneAbsentIntent(parent);
            this.dirty = true;
            this.trim();
        } finally {
            this.batching--;
            this.flush();
        }
    }

    private trim(): void {
        if (this.trimming) return;
        this.trimming = true;
        try {
            for (const handle of this.retiredParents) {
                const parent = this.parents.get(handle);
                if (parent) this.dropParent(parent);
            }
            this.retiredParents.clear();
            const cached = [...this.parents.values()].flatMap((parent) =>
                parent.store.getSnapshot().blocks.map((block) => ({
                    parent,
                    start: block.startRow,
                    age: parent.access.get(block.startRow) ?? 0,
                })),
            );
            cached.sort((a, b) => a.age - b.age);
            let count = cached.length;
            for (const entry of cached) {
                if (count <= this.capacity) break;
                if (this.desired.has(this.blockKey(entry.parent.handle, entry.start))) continue;
                if (entry.parent.store.releaseCachedBlock(entry.start)) {
                    entry.parent.access.delete(entry.start);
                    count--;
                }
            }
            for (const parent of this.parents.values())
                if (!this.demand.has(parent.handle) && !parent.store.getSnapshot().blocks.length)
                    this.dropParent(parent);
        } finally {
            this.trimming = false;
        }
    }

    private pruneAbsentIntent(parent: ParentStore<T>): void {
        const extent =
            parent.handle === null ? this.rootCount.kind : this.index.getChildExtent(parent.handle);
        if (extent === 'estimated' || !this.index.hasCompleteChildren(parent.handle)) return;
        const prefix = parent.handle === null ? undefined : this.paths.find(parent.path);
        if (parent.handle !== null && !prefix) return;
        const known = this.keys.get(parent.handle);
        const absent = [...this.paths.children(prefix)].filter((path) => !known?.has(path.segment));
        if (!absent.length) return;
        const candidate = this.stateOwner.prepareRemovePrefixes(absent);
        if (!candidate) return;
        const touched = new Map<number, HierarchyPath>();
        const stack = [...absent];
        while (stack.length) {
            const path = stack.pop()!;
            touched.set(path.id, path);
            for (const child of this.paths.children(path)) stack.push(child);
        }
        for (const prefix of absent) {
            let path: HierarchyPath | null = prefix.parent;
            while (path?.parent) {
                touched.set(path.id, path);
                path = path.parent;
            }
        }
        this.stateOwner.commitPrepared(candidate);
        for (const path of touched.values())
            if (!this.paths.has(path)) {
                const handle = this.covered.get(path.id);
                this.covered.delete(path.id);
                if (handle !== undefined) this.coveredByHandle.delete(handle);
            }
    }
    private dropParent(parent: ParentStore<T>): void {
        this.parents.delete(parent.handle);
        for (const slot of parent.available) this.available.delete(slot);
        parent.store.destroy();
    }
    private isVisibleExpanded(handle: number): boolean {
        let current: number | null = handle;
        while (current !== null) {
            if (!this.index.isExpanded(current)) return false;
            current = this.index.getNode(current)?.parentHandle ?? null;
        }
        return true;
    }
    private reset(
        query: ReturnType<typeof snapshotRemoteQuery>,
        datasource = this.datasource,
    ): void {
        const authored = this.stateOwner.getSnapshot();
        const expansion =
            authored.mode !== 'flat' &&
            JSON.stringify(authored.columns) === JSON.stringify(query.rowGroupCols)
                ? authored.expansion
                : { defaultExpandedDepth: this.depth, overrides: [] };
        const paths = new HierarchyPathInterner();
        const owner = new HierarchyStateModel(this.authoredState(query, expansion), paths);
        let index: HierarchyIndex<T>;
        try {
            index = this.createIndex(query, this.initialCount);
            this.assertMetadata(index.getMetadataCount(), paths.getSize(), 0);
        } catch (cause) {
            owner.destroy();
            paths.destroy();
            throw cause;
        }
        this.resetting = true;
        this.batching++;
        try {
            this.generation++;
            for (const parent of this.parents.values()) parent.store.destroy();
            if (this.destroyed) {
                index.destroy();
                owner.destroy();
                paths.destroy();
                return;
            }
            this.parents.clear();
            this.index.destroy();
            this.stateOwner.destroy();
            this.paths.destroy();
            this.clearMetadata();
            this.query = query;
            this.rootCount = this.initialCount;
            this.acceptedRootResponse = false;
            this.index = index;
            this.nextHandle = this.query.grandTotal ? 2 : 1;
            this.stateOwner = owner;
            this.paths = paths;
            this.datasource = datasource;
            this.discardExpansions();
            if (this.managesCacheCapacity) this.requests.setCapacity(this.config.maxBlocks);
            this.capacity = this.config.maxBlocks;
            this.dirty = true;
        } finally {
            this.resetting = false;
            this.batching--;
            this.flush();
        }
    }
    private clearMetadata(): void {
        this.dataVersion++;
        this.aggregateVersion++;
        this.aggregates.clear();
        this.totals.clear();
        this.keys.clear();
        this.ancestry.clear();
        this.covered.clear();
        this.coveredByHandle.clear();
        this.locations.clear();
        this.ids.clear();
        this.available.clear();
        this.freeSlots.length = 0;
        this.retiredParents.clear();
        this.demand.clear();
        this.desired.clear();
        this.nextHandle = 1;
        this.nextSlot = 0;
    }
    private flush(): void {
        if (this.batching || !this.dirty || this.destroyed) return;
        this.cacheMetadata?.resize(this.metadataCount());
        this.dirty = false;
        try {
            this.onChange?.();
        } catch (cause) {
            this.callbackError = errorMessage(cause);
        }
    }
    private authoredState(
        query: ReturnType<typeof snapshotRemoteQuery>,
        expansion: Readonly<HierarchyExpansionState>,
    ): Readonly<HierarchyState> {
        return {
            mode: 'group',
            columns: query.rowGroupCols,
            valueColumns: query.valueCols,
            aggregationScope: query.aggregationScope ?? 'filtered',
            groupTotals: query.groupTotals ?? false,
            grandTotal: query.grandTotal ?? false,
            expansion,
        };
    }
    private branchKey(handle: number): Readonly<HierarchyBranchKey> {
        return {
            mode: 'group',
            columns: this.query.rowGroupCols,
            path: this.getPath(handle),
            kind: 'branch',
        };
    }
    private pathCoverage(paths: HierarchyPathInterner): Map<number, number> {
        const covered = new Map<number, number>();
        for (const path of paths.entries()) {
            const parent = path.parent!.id === 0 ? null : covered.get(path.parent!.id);
            if (parent === undefined) continue;
            const handle = this.keys.get(parent)?.get(path.segment);
            if (handle !== undefined) covered.set(path.id, handle);
        }
        return covered;
    }
    private coverBranchPath(segments: readonly string[]): void {
        let path = this.paths.find(segments);
        let handle: number | null | undefined = null;
        for (const segment of segments) {
            handle = this.keys.get(handle)?.get(segment);
            if (handle === undefined) return;
        }
        while (path?.parent && handle !== null && handle !== undefined) {
            this.covered.set(path.id, handle);
            this.coveredByHandle.set(handle, path);
            handle = this.index.getNode(handle)?.parentHandle;
            path = path.parent;
        }
    }
    private assertMetadata(
        structural: number,
        paths: number,
        covered: number,
        limit = this.limit,
    ): number {
        const size = validateHierarchyMetadataBudget(
            {
                structuralAndSparse: structural,
                internedPathSegments: paths,
                structuralPathSegments: covered,
            },
            limit,
        );
        this.cacheMetadata?.assertSize(size);
        return size;
    }
    private metadataCount(): number {
        if (this.destroyed) return 0;
        return this.assertMetadata(
            this.index.getMetadataCount(),
            this.paths.getSize(),
            this.covered.size,
        );
    }
    private stageExpansion(
        candidate: ExpansionCandidate<T>,
    ): Readonly<PreparedRemoteHierarchyExpansion<T>> {
        const projection = candidate.index?.projection ?? this.index;
        const change = Object.freeze({
            visibleCount: projection.getVisibleCount(),
            get projection(): Readonly<HierarchyProjection<T>> {
                return candidate.index?.projection ?? projection;
            },
            state:
                candidate.replacement?.owner.getSnapshot() ??
                candidate.state?.state ??
                this.stateOwner.getSnapshot(),
        });
        this.expansions.set(change, candidate);
        return change;
    }
    private disposeSource(source: RemoteDatasource<T> | null): void {
        try {
            if (this.ownsDatasource) source?.destroy?.();
        } catch (cause) {
            this.callbackError = errorMessage(cause);
        }
    }
    private blockStart(position: number): number {
        return Math.floor(position / this.config.blockSize) * this.config.blockSize;
    }
    private blockKey(parent: number | null, start: number): string {
        return `${parent ?? 'root'}:${start}`;
    }
    private assertActive(): void {
        if (this.destroyed || this.resetting)
            throw new Error('Cannot mutate a destroyed/resetting hierarchy source');
    }
}

function errorMessage(cause: unknown): string {
    try {
        return (cause instanceof Error ? cause.message : String(cause)).slice(0, 512);
    } catch {
        return 'Remote hierarchy callback failed';
    }
}
