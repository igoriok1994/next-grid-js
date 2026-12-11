import {
    buildSequence,
    sequenceAt,
    sequencePrefix,
    sequenceWeight,
    sequenceSparseRuns,
    sequenceExtent,
    combineExtent,
    sequenceEntries,
    sequenceEntriesFrom,
    truncateSequence,
    setSequence,
    sequencePixels,
    getSequenceEntry,
    removeSequence,
    type WeightedSequence,
    type HierarchyPixelRecord,
    type HierarchyExtent,
} from './HierarchySequence.ts';
import {
    DEFAULT_HIERARCHY_METADATA_LIMIT,
    validateHierarchyMetadataBudget,
} from './HierarchyMetadata.ts';
import type { RowGeometry } from '../../rendering/RowGeometry';
import {
    createHierarchyRowGeometry,
    createHierarchyPixelSnapshot,
} from './HierarchyRowGeometry.ts';

interface InternalNodeBase {
    readonly handle: number;
    readonly parentHandle: number | null;
    readonly siblingIndex: number;
    readonly segment: string;
    readonly level?: number;
}
interface InternalData<T extends object> {
    readonly data?: T;
    readonly sourceIndex: number;
    readonly rowId: string;
}
export type InternalNode<T extends object> = InternalNodeBase &
    (
        | { readonly kind: 'group'; readonly label: string }
        | ({ readonly kind: 'leaf' } & InternalData<T>)
        | ({ readonly kind: 'tree'; readonly hasData: true } & InternalData<T>)
        | { readonly kind: 'tree'; readonly hasData: false }
        | { readonly kind: 'aggregate'; readonly totalKind: 'groupTotal' | 'grandTotal' }
    );

export interface HierarchyIndexEntry<T extends object> {
    readonly node: Readonly<InternalNode<T>>;
    readonly expanded?: boolean;
    readonly childCount?: number;
    readonly totalHandle?: number;
    readonly childCountKind?: 'estimated' | 'known' | 'final';
    readonly height?: number;
}
/**
 * A row height for a hierarchy node: a height of its own, or `estimate` for a row that follows the
 * row height estimate (and takes a new one when the estimate changes).
 */
export type HierarchyHeightUpdate = Readonly<
    { handle: number; fullWidth?: boolean } & (
        | { height: number; estimate?: never }
        | { estimate: true; height?: never }
    )
>;
export interface SparseLocation {
    readonly kind: 'sparse';
    readonly handle?: never;
    readonly parentHandle: number | null;
    readonly siblingIndex: number;
    readonly availability: 'idle' | 'loading' | 'error';
}
export interface HierarchyProjection<T extends object> {
    readonly rowGeometry?: RowGeometry;
    readonly rowGeometrySnapshot?: RowGeometry;
    getVersion(): number;
    isExpanded(handle: number): boolean;
    isFullWidth(handle: number): boolean;
    getRowHeight(handle: number): number | undefined;
    getChildCount(handle: number): number | undefined;
    getVisibleCount(): number;
    getVisibleExtent(): HierarchyExtent;
    getAt(rank: number): Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined;
    getRank(handle: number): number | undefined;
    getVisibleTotals?(): IterableIterator<Readonly<HierarchyVisibleTotal<T>>>;
}

export interface HierarchyVisibleTotal<T extends object> {
    readonly node: Readonly<Extract<InternalNode<T>, { kind: 'aggregate' }>>;
    readonly rank: number;
}
export interface HierarchyIndexWork {
    readonly nodesVisited: number;
    readonly recordsPatched: number;
    readonly sequenceNodesCopied: number;
    readonly fullMapCopies: 0;
    readonly pixelRecordNodesCopied?: number;
}
export interface PreparedHierarchyIndexChange<T extends object> {
    readonly previousVersion: number;
    readonly visibleCount: number;
    readonly work: Readonly<HierarchyIndexWork>;
    readonly projection: Readonly<HierarchyProjection<T>>;
    readonly removedHandles?: readonly number[];
    readonly metadataCount: number;
}
interface NodeRecord<T extends object> {
    readonly node: Readonly<InternalNode<T>>;
    readonly expanded: boolean;
    readonly childCount: number;
    readonly children: WeightedSequence | null;
    readonly totalHandle: number | undefined;
    readonly weight: number;
    readonly extent: HierarchyExtent;
    readonly childCountKind: 'estimated' | 'known' | 'final';
    readonly rowHeight?: number;
    /** The row has a height of its own; without it the row follows the estimate. */
    readonly ownHeight?: true;
    readonly fullWidth?: boolean;
    readonly pixelDelta?: number;
}
interface ReplacedHeights<T extends object> {
    readonly rowHeights: NonNullable<HierarchyIndexOptions['rowHeights']>;
    readonly records: ReadonlyMap<number, NodeRecord<T>>;
    readonly roots: WeightedSequence | null;
    readonly pixelRecords: WeightedSequence | null | undefined;
    readonly pixelSnapshot: RowGeometry | undefined;
    /** The version the change published; a later publication makes the inventory stale. */
    readonly version: number;
}
interface Candidate<T extends object> {
    readonly records: ReadonlyMap<number, NodeRecord<T>>;
    readonly roots: WeightedSequence | null;
    readonly baseVersion: number;
    readonly rootCount: number;
    readonly metadataCount: number;
    readonly removed: ReadonlySet<number>;
    readonly ranksChanged: boolean;
    readonly pixelRecords?: WeightedSequence | null;
}

export interface HierarchyIndexOptions {
    readonly rootCount?: number;
    readonly remote?: boolean;
    readonly maxMetadataEntries?: number;
    readonly rootTotalHandle?: number;
    readonly rowHeights?: Readonly<{
        estimate: number;
        minHeight: number;
        maxHeight: number;
    }>;
}

export interface RemoteChildrenAcceptance<T extends object> {
    readonly truncate?: boolean;
    readonly totals?: readonly Readonly<Extract<InternalNode<T>, { kind: 'aggregate' }>>[];
    readonly pruneCollapsed?: readonly number[];
}

const EMPTY_SIBLINGS = Object.freeze({ root: null, count: 0 });

/** Payload inventory is separate from the persistent weighted sibling sequences. */
export class HierarchyIndex<T extends object> implements HierarchyProjection<T> {
    private readonly records = new Map<number, NodeRecord<T>>();
    private roots: WeightedSequence | null = null;
    private rootCount = 0;
    private version = 0;
    private rankVersion = 0;
    private destroyed = false;
    private metadataCount = 0;
    private metadataLimit: number;
    private readonly remote: boolean;
    private rootTotalHandle?: number;
    private candidates = new WeakMap<Readonly<PreparedHierarchyIndexChange<T>>, Candidate<T>>();
    private rowHeights: HierarchyIndexOptions['rowHeights'];
    /** The inventory the last estimate change replaced, while nothing was published after it. */
    declare private replacedHeights?: Readonly<ReplacedHeights<T>>;
    private pixelGeometry: RowGeometry | undefined;
    declare private pixelRecords?: WeightedSequence | null;
    declare private pixelSnapshot?: RowGeometry;

    constructor(
        entries: readonly Readonly<HierarchyIndexEntry<T>>[],
        options: Readonly<HierarchyIndexOptions> = {},
    ) {
        const heights = options.rowHeights;
        if (
            heights !== undefined &&
            (!heights ||
                !Number.isFinite(heights.estimate) ||
                !Number.isFinite(heights.minHeight) ||
                !Number.isFinite(heights.maxHeight) ||
                heights.minHeight < 8 ||
                heights.maxHeight < heights.minHeight ||
                heights.estimate < heights.minHeight ||
                heights.estimate > heights.maxHeight)
        )
            throw new Error('Invalid hierarchy row height bounds or estimate');
        this.rowHeights =
            heights === undefined
                ? undefined
                : Object.freeze({
                      estimate: heights.estimate,
                      minHeight: heights.minHeight,
                      maxHeight: heights.maxHeight,
                  });
        if (options.remote !== undefined && typeof options.remote !== 'boolean')
            throw new Error('Invalid remote hierarchy flag');
        if (options.maxMetadataEntries !== undefined && !options.remote)
            throw new Error('Hierarchy metadata budget is remote-only');
        this.remote = options.remote === true;
        if (options.rootTotalHandle !== undefined && !this.remote)
            throw new Error('Detached root total is remote-only');
        this.rootTotalHandle = options.rootTotalHandle;
        this.metadataLimit = options.remote
            ? (options.maxMetadataEntries ?? DEFAULT_HIERARCHY_METADATA_LIMIT)
            : Infinity;
        if (options.remote && (!Number.isSafeInteger(this.metadataLimit) || this.metadataLimit < 1))
            throw new Error('Invalid hierarchy metadata budget');
        const children = new Map<number | null, number[]>();
        for (const entry of entries) {
            const node = snapshotIndexNode(entry.node);
            if (
                !Number.isSafeInteger(node.handle) ||
                node.handle < 1 ||
                this.records.has(node.handle)
            )
                throw new Error('Hierarchy handles must be unique positive safe integers');
            assertCount(node.siblingIndex);
            if (typeof node.segment !== 'string')
                throw new Error('Hierarchy node segment must be a string');
            if (entry.expanded !== undefined && typeof entry.expanded !== 'boolean')
                throw new Error('Hierarchy expanded state must be boolean');
            if (entry.childCount !== undefined) assertCount(entry.childCount);
            if (entry.childCountKind !== undefined) assertExtent(entry.childCountKind);
            const rowHeight = this.readHeight(entry.height);
            this.records.set(node.handle, {
                ...(entry.height === undefined ? undefined : { ownHeight: true as const }),
                node,
                expanded: entry.expanded ?? false,
                childCount: entry.childCount ?? -1,
                children: null,
                totalHandle: entry.totalHandle,
                weight: 1,
                extent: 'final',
                childCountKind: entry.childCountKind ?? 'final',
                ...(rowHeight === undefined ? undefined : { rowHeight }),
            });
            const siblings = children.get(node.parentHandle) ?? [];
            siblings.push(node.handle);
            children.set(node.parentHandle, siblings);
        }
        for (const record of this.records.values()) {
            if (record.node.parentHandle !== null && !this.records.has(record.node.parentHandle))
                throw new Error('Unknown hierarchy parent handle');
            if (record.totalHandle !== undefined) {
                const total = this.records.get(record.totalHandle)?.node;
                if (
                    !isBranch(record.node) ||
                    total?.kind !== 'aggregate' ||
                    total.totalKind !== 'groupTotal' ||
                    total.parentHandle !== record.node.handle
                )
                    throw new Error('Invalid hierarchy group total owner');
            }
            if (record.node.kind === 'aggregate') {
                const parent =
                    record.node.parentHandle === null
                        ? undefined
                        : this.records.get(record.node.parentHandle);
                if (
                    record.node.totalKind === 'groupTotal'
                        ? parent?.totalHandle !== record.node.handle
                        : parent !== undefined
                )
                    throw new Error('Invalid hierarchy aggregate parent/owner');
            }
        }
        if (this.rootTotalHandle !== undefined) {
            const total = this.records.get(this.rootTotalHandle)?.node;
            if (
                total?.kind !== 'aggregate' ||
                total.totalKind !== 'grandTotal' ||
                total.parentHandle !== null
            )
                throw new Error('Invalid remote root total owner');
        }
        const order: number[] = [];
        const stack = [...(children.get(null) ?? [])];
        const seen = new Set<number>();
        while (stack.length) {
            const handle = stack.pop()!;
            if (seen.has(handle)) throw new Error('Hierarchy parent cycle');
            seen.add(handle);
            order.push(handle);
            const descendants = children.get(handle);
            if (descendants) for (const child of descendants) stack.push(child);
        }
        if (seen.size !== this.records.size)
            throw new Error('Hierarchy parent cycle or disconnected node');
        const prepareSiblings = (
            handles: readonly number[],
            totalHandle?: number,
        ): { root: WeightedSequence | null; count: number } => {
            if (handles.length === 0) return EMPTY_SIBLINGS;
            const sorted = handles
                .filter((handle) => handle !== totalHandle)
                .map((handle) => this.records.get(handle)!)
                .sort((a, b) => a.node.siblingIndex - b.node.siblingIndex);
            for (let index = 1; index < sorted.length; index++)
                if (sorted[index - 1].node.siblingIndex === sorted[index].node.siblingIndex)
                    throw new Error('Duplicate hierarchy sibling position');
            return {
                root: buildSequence(
                    sorted.map((record) => ({
                        position: record.node.siblingIndex,
                        handle: record.node.handle,
                        weight: record.weight,
                        extent: record.extent,
                        ...(record.pixelDelta === undefined
                            ? undefined
                            : { pixelDelta: record.pixelDelta }),
                    })),
                ),
                count: sorted.length ? sorted[sorted.length - 1].node.siblingIndex + 1 : 0,
            };
        };
        for (let index = order.length - 1; index >= 0; index--) {
            const handle = order[index];
            const record = this.records.get(handle)!;
            // Most records are leaves: no temporary filter/map/sort arrays for absent children.
            const descendants = children.get(handle);
            const prepared = descendants
                ? prepareSiblings(descendants, record.totalHandle)
                : EMPTY_SIBLINGS;
            const count = record.childCount === -1 ? prepared.count : record.childCount;
            assertCount(count);
            if (
                count < prepared.count ||
                (!isBranch(record.node) && (count !== 0 || record.totalHandle !== undefined))
            )
                throw new Error('Invalid hierarchy child inventory/count');
            const preparedRecord = { ...record, children: prepared.root, childCount: count };
            this.records.set(
                handle,
                Object.freeze(Object.assign(preparedRecord, this.metrics(preparedRecord))),
            );
        }
        const rootHandles = children.get(null);
        const roots = rootHandles
            ? prepareSiblings(rootHandles, this.rootTotalHandle)
            : EMPTY_SIBLINGS;
        if (options.rootCount !== undefined) assertCount(options.rootCount);
        this.rootCount = options.rootCount ?? roots.count;
        if (this.rootCount < roots.count)
            throw new Error('Hierarchy root count excludes known nodes');
        this.roots = roots.root;
        this.rootVisibleCount(this.roots, this.rootCount);
        if (this.rowHeights) this.pixelHeight(this.roots, this.rootCount);
        this.metadataCount = this.records.size + sequenceSparseRuns(this.roots, this.rootCount);
        for (const record of this.records.values())
            this.metadataCount += sequenceSparseRuns(record.children, record.childCount);
        this.assertBudget(this.metadataCount);
        if (this.remote && this.rowHeights)
            this.pixelRecords = buildSequence(
                Array.from(this.records, ([handle, record]) => ({
                    position: handle,
                    handle,
                    weight: 1,
                    geometryRecord: snapshotPixelRecord(record),
                })).sort((a, b) => a.position - b.position),
            );
    }

    getVersion(): number {
        return this.version;
    }
    get rowGeometry(): RowGeometry | undefined {
        if (!this.rowHeights) return undefined;
        this.assertActive();
        const version = this.version;
        return (this.pixelGeometry ??= this.createRowGeometry(
            this.roots,
            this.rootCount,
            undefined,
            (): void => {
                this.assertActive();
                if (this.version !== version) throw new Error('Hierarchy pixel geometry is stale');
            },
            version,
        ));
    }
    getRankVersion(): number {
        return this.rankVersion;
    }
    get rowGeometrySnapshot(): RowGeometry | undefined {
        if (this.pixelRecords === undefined) return undefined;
        this.assertActive();
        return (this.pixelSnapshot ??= createHierarchyPixelSnapshot(
            this.roots,
            this.rootCount,
            this.rootTotalHandle,
            this.rowHeights!,
            this.version,
            this.pixelRecords,
        ));
    }
    getVisibleCount(): number {
        return this.rootVisibleCount(this.roots, this.rootCount);
    }
    getVisibleExtent(): HierarchyExtent {
        return sequenceExtent(this.roots, this.rootCount);
    }
    getAt(rank: number): Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined {
        return this.readAt(rank, this.roots);
    }
    getRank(handle: number): number | undefined {
        return this.readRank(handle, this.roots);
    }
    getVisibleTotals(): IterableIterator<Readonly<HierarchyVisibleTotal<T>>> {
        const version = this.version;
        return this.readVisibleTotals(this.roots, undefined, this.rootCount, (): void => {
            this.assertActive();
            if (version !== this.version) throw new Error('Stale hierarchy total enumeration');
        });
    }
    getChildRank(parentHandle: number | null, position: number): number | undefined {
        const parent = parentHandle === null ? undefined : this.records.get(parentHandle);
        if (parentHandle !== null && (!parent || !parent.expanded)) return undefined;
        const count = parent?.childCount ?? this.rootCount;
        if (!Number.isSafeInteger(position) || position < 0 || position >= count) return undefined;
        const parentRank = parentHandle === null ? -1 : this.getRank(parentHandle);
        if (parentRank === undefined) return undefined;
        return (
            parentRank +
            1 +
            sequencePrefix(parentHandle === null ? this.roots : parent!.children, position)
        );
    }
    getParent(handle: number): number | undefined {
        return this.records.get(handle)?.node.parentHandle ?? undefined;
    }
    getNode(handle: number): Readonly<InternalNode<T>> | undefined {
        return this.records.get(handle)?.node;
    }
    *getKnownNodes(): IterableIterator<Readonly<InternalNode<T>>> {
        this.assertActive();
        for (const record of this.records.values()) yield record.node;
    }

    getChildAt(
        parentHandle: number | null,
        siblingIndex: number,
    ): Readonly<InternalNode<T>> | undefined {
        const parent = parentHandle === null ? undefined : this.records.get(parentHandle);
        if (parentHandle !== null && !parent) return undefined;
        const count = parent?.childCount ?? this.rootCount;
        if (!Number.isSafeInteger(siblingIndex) || siblingIndex < 0 || siblingIndex >= count)
            return undefined;
        const children = parent?.children ?? (parentHandle === null ? this.roots : null);
        const location = sequenceAt(children, sequencePrefix(children, siblingIndex), count);
        return location && 'handle' in location
            ? this.records.get(location.handle)?.node
            : undefined;
    }
    isExpanded(handle: number): boolean {
        return this.records.get(handle)?.expanded ?? false;
    }
    isFullWidth(handle: number): boolean {
        return this.records.get(handle)?.fullWidth ?? false;
    }
    getRowHeight(handle: number): number | undefined {
        return this.records.get(handle)?.rowHeight;
    }
    getChildCount(handle: number): number | undefined {
        return this.records.get(handle)?.childCount;
    }

    getChildExtent(handle: number): 'estimated' | 'known' | 'final' | undefined {
        return this.records.get(handle)?.childCountKind;
    }
    getMetadataCount(): number {
        return this.metadataCount;
    }

    hasCompleteChildren(parentHandle: number | null): boolean {
        const parent = parentHandle === null ? undefined : this.records.get(parentHandle);
        if (parentHandle !== null && !parent) return false;
        return (
            sequenceSparseRuns(
                parent?.children ?? (parentHandle === null ? this.roots : null),
                parent?.childCount ?? this.rootCount,
            ) === 0
        );
    }

    *getBranches(): IterableIterator<Readonly<InternalNode<T>>> {
        for (const record of this.records.values()) if (isBranch(record.node)) yield record.node;
    }

    setMetadataLimit(limit: number): boolean {
        this.assertActive();
        if (!this.remote) throw new Error('Hierarchy metadata budget is remote-only');
        validateHierarchyMetadataBudget(
            {
                structuralAndSparse: this.metadataCount,
                internedPathSegments: 0,
                structuralPathSegments: 0,
            },
            limit,
        );
        if (limit === this.metadataLimit) return false;
        this.metadataLimit = limit;
        return true;
    }

    prepareChildren(
        parentHandle: number | null,
        entries: readonly Readonly<HierarchyIndexEntry<T>>[],
        count: number,
        kind: 'estimated' | 'known' | 'final' = 'final',
        acceptance: Readonly<RemoteChildrenAcceptance<T>> = {},
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        assertCount(count);
        if (kind !== 'estimated' && kind !== 'known' && kind !== 'final')
            throw new Error('Invalid hierarchy child count extent');
        const parent = parentHandle === null ? undefined : this.records.get(parentHandle);
        if (parentHandle !== null && (!parent || !isBranch(parent.node)))
            throw new Error('Child insertion requires a known hierarchy branch');
        let siblings = parent?.children ?? (parentHandle === null ? this.roots : null);
        if (
            (acceptance.truncate ||
                acceptance.totals?.length ||
                acceptance.pruneCollapsed?.length) &&
            !this.remote
        )
            throw new Error('Remote child acceptance is remote-only');
        if (acceptance.truncate && kind === 'estimated')
            throw new Error('Estimated hierarchy count cannot discard accepted children');
        if (siblings && siblings.last >= count && !acceptance.truncate)
            throw new Error('Hierarchy child count excludes known sibling positions');
        if (
            !entries.length &&
            !acceptance.totals?.length &&
            !acceptance.pruneCollapsed?.length &&
            count === (parent?.childCount ?? this.rootCount) &&
            (parent === undefined || parent.childCountKind === kind)
        )
            return null;
        const patches = new Map<number, NodeRecord<T>>();
        const work = { copied: 0 };
        const removed = new Set<number>();
        let ranksChanged = count !== (parent?.childCount ?? this.rootCount);
        if (acceptance.truncate) siblings = this.truncateChildren(siblings, count, removed, work);
        const incoming = new Map(entries.map((entry) => [entry.node.handle, entry]));
        for (const total of acceptance.totals ?? []) {
            const node = snapshotIndexNode(total);
            const owner = node.parentHandle === null ? undefined : incoming.get(node.parentHandle);
            if (
                node.kind !== 'aggregate' ||
                node.totalKind !== 'groupTotal' ||
                !owner ||
                !isBranch(owner.node) ||
                owner.totalHandle !== node.handle ||
                this.records.has(node.handle) ||
                incoming.has(node.handle) ||
                patches.has(node.handle)
            )
                throw new Error('Invalid hierarchy incoming total owner/identity');
            patches.set(
                node.handle,
                Object.freeze({
                    node,
                    expanded: false,
                    childCount: 0,
                    children: null,
                    totalHandle: undefined,
                    weight: 1,
                    extent: 'final',
                    childCountKind: 'final',
                    ...(this.rowHeights
                        ? { rowHeight: this.rowHeights.estimate, pixelDelta: 0 }
                        : undefined),
                }),
            );
        }
        const seen = new Set<number>();
        for (const entry of entries) {
            const node = snapshotIndexNode(entry.node);
            if (entry.childCountKind !== undefined) assertExtent(entry.childCountKind);
            assertCount(node.siblingIndex);
            if (
                !Number.isSafeInteger(node.handle) ||
                node.handle < 1 ||
                node.parentHandle !== parentHandle ||
                node.siblingIndex >= count ||
                seen.has(node.handle)
            )
                throw new Error('Invalid hierarchy child identity/position');
            seen.add(node.handle);
            const previous = this.records.get(node.handle);
            if (
                previous &&
                (previous.node.parentHandle !== parentHandle ||
                    previous.node.siblingIndex !== node.siblingIndex ||
                    previous.node.kind !== node.kind ||
                    previous.node.segment !== node.segment)
            )
                throw new Error('Hierarchy child identity cannot change its accepted position');
            const location = sequenceAt(
                siblings,
                sequencePrefix(siblings, node.siblingIndex),
                count,
            );
            if (location && 'handle' in location && location.handle !== node.handle)
                throw new Error('Hierarchy sibling position already has an accepted identity');
            const childCount = entry.childCount ?? previous?.childCount ?? 0;
            assertCount(childCount);
            if (previous?.children && previous.children.last >= childCount && !acceptance.truncate)
                throw new Error('Hierarchy child count excludes known descendants');
            const expanded = entry.expanded ?? previous?.expanded ?? false;
            if (typeof expanded !== 'boolean' || (!isBranch(node) && childCount !== 0))
                throw new Error('Invalid hierarchy branch metadata');
            const totalHandle = entry.totalHandle ?? previous?.totalHandle;
            if (previous && totalHandle !== previous.totalHandle)
                throw new Error('Hierarchy total owner cannot change its accepted identity');
            if (totalHandle !== undefined) {
                const total = (patches.get(totalHandle) ?? this.records.get(totalHandle))?.node;
                if (
                    !isBranch(node) ||
                    total?.kind !== 'aggregate' ||
                    total.totalKind !== 'groupTotal' ||
                    total.parentHandle !== node.handle
                )
                    throw new Error('Invalid hierarchy group total owner');
            }
            const children = acceptance.truncate
                ? this.truncateChildren(previous?.children ?? null, childCount, removed, work)
                : (previous?.children ?? null);
            const rowHeight = this.readHeight(entry.height, previous?.rowHeight);
            const preparedRecord = {
                ...(entry.height !== undefined || previous?.ownHeight
                    ? { ownHeight: true as const }
                    : undefined),
                node,
                childCount,
                expanded,
                children,
                totalHandle,
                childCountKind: entry.childCountKind ?? previous?.childCountKind ?? 'final',
                ...(rowHeight === undefined ? undefined : { rowHeight }),
            };
            const record = Object.freeze(
                Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
            );
            patches.set(node.handle, record);
            if (
                record.weight !== (previous?.weight ?? 1) ||
                (previous?.expanded && record.expanded && previous.childCount !== childCount)
            )
                ranksChanged = true;
            siblings = setSequence(
                siblings,
                {
                    position: node.siblingIndex,
                    handle: node.handle,
                    weight: record.weight,
                    extent: record.extent,
                    ...(record.pixelDelta === undefined
                        ? undefined
                        : { pixelDelta: record.pixelDelta }),
                },
                work,
            );
        }
        let roots = this.roots;
        if (parent) {
            const preparedRecord = {
                ...parent,
                children: siblings,
                childCount: count,
                childCountKind: kind,
            };
            const changed = Object.freeze(
                Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
            );
            roots = this.propagate(patches, changed, work);
        } else roots = siblings;
        this.stageCollapsedPruning(acceptance.pruneCollapsed ?? [], patches, removed);
        return this.createCandidate(
            patches,
            roots,
            {
                nodesVisited: patches.size,
                recordsPatched: patches.size,
                sequenceNodesCopied: work.copied,
                fullMapCopies: 0,
            },
            parentHandle === null ? count : this.rootCount,
            removed,
            ranksChanged &&
                (parentHandle === null ||
                    (parent!.expanded && this.getRank(parentHandle) !== undefined)),
        );
    }

    private truncateChildren(
        children: WeightedSequence | null,
        count: number,
        removed: Set<number>,
        work: { copied: number },
    ): WeightedSequence | null {
        const stack = Array.from(sequenceEntriesFrom(children, count), (entry) => entry.handle);
        while (stack.length) {
            const handle = stack.pop()!;
            if (removed.has(handle)) continue;
            const record = this.records.get(handle)!;
            removed.add(handle);
            for (const child of sequenceEntries(record.children)) stack.push(child.handle);
            if (record.totalHandle !== undefined) stack.push(record.totalHandle);
        }
        return truncateSequence(children, count, work);
    }

    /** Client-only data replacement; structural records and weighted sequences stay shared. */
    prepareClientPayloadUpdates(
        updates: readonly Readonly<{ handle: number; data: T }>[],
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        if (this.remote) throw new Error('Client payload patches cannot own remote payloads');
        if (!Array.isArray(updates)) throw new TypeError('Client payload updates must be an array');
        const patches = new Map<number, NodeRecord<T>>();
        const seen = new Set<number>();
        for (const { handle, data } of updates) {
            if (seen.has(handle)) throw new Error('Duplicate client payload handle');
            seen.add(handle);
            const record = this.records.get(handle);
            const node = record?.node;
            if (
                !record ||
                !node ||
                (node.kind !== 'leaf' && !(node.kind === 'tree' && node.hasData))
            )
                throw new Error('Client payload updates require an existing data node');
            if (data === null || typeof data !== 'object')
                throw new TypeError('Client payload must be an object');
            if (node.data === data) continue;
            patches.set(
                handle,
                Object.freeze({ ...record, node: Object.freeze({ ...node, data }) }),
            );
        }
        return patches.size
            ? this.createCandidate(patches, this.roots, {
                  nodesVisited: updates.length,
                  recordsPatched: patches.size,
                  sequenceNodesCopied: 0,
                  fullMapCopies: 0,
              })
            : null;
    }

    preparePayloadEviction(
        handles: readonly number[],
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        const patches = new Map<number, NodeRecord<T>>();
        const work = this.rowHeights ? { copied: 0 } : undefined;
        let roots = this.roots;
        for (const handle of handles) {
            const record = patches.get(handle) ?? this.records.get(handle);
            if (!record) continue;
            const node = record.node;
            if (node.kind !== 'leaf' && !(node.kind === 'tree' && node.hasData)) continue;
            if (!Object.prototype.hasOwnProperty.call(node, 'data')) continue;
            const { data, ...structural } = node;
            void data;
            if (
                this.rowHeights &&
                (record.rowHeight !== this.rowHeights.estimate || record.ownHeight)
            ) {
                // An evicted row follows the estimate again until its height is read anew.
                const preparedRecord = {
                    ...withoutOwnHeight(record),
                    node: Object.freeze(structural),
                    rowHeight: this.rowHeights.estimate,
                };
                const changed = Object.freeze(
                    Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
                );
                roots = this.propagate(patches, changed, work!, roots);
            } else
                patches.set(handle, Object.freeze({ ...record, node: Object.freeze(structural) }));
        }
        return patches.size
            ? this.createCandidate(patches, roots, {
                  nodesVisited: Math.max(handles.length, patches.size),
                  recordsPatched: patches.size,
                  sequenceNodesCopied: work?.copied ?? 0,
                  fullMapCopies: 0,
              })
            : null;
    }

    prepareRowHeights(
        updates: readonly HierarchyHeightUpdate[],
        prepared?: Readonly<PreparedHierarchyIndexChange<T>>,
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        if (!this.rowHeights) throw new Error('Hierarchy row heights are not configured');
        if (prepared) this.assertCanCommit(prepared);
        const base = prepared ? this.candidates.get(prepared)! : undefined;
        const patches = new Map<number, NodeRecord<T>>(base?.records);
        const seen = new Set<number>();
        const work = { copied: 0 };
        let roots = base ? base.roots : this.roots;
        let changedHeight = false;
        for (const update of updates) {
            const { handle, fullWidth } = update;
            const own = update.estimate !== true;
            const height = own ? update.height : undefined;
            if (own && !Number.isFinite(height))
                throw new Error('Hierarchy row height must be finite');
            if (seen.has(handle)) throw new Error('Duplicate hierarchy height handle');
            seen.add(handle);
            const record = base?.removed.has(handle)
                ? undefined
                : (patches.get(handle) ?? this.records.get(handle));
            if (!record) throw new Error('Unknown hierarchy height node handle');
            if (fullWidth !== undefined && typeof fullWidth !== 'boolean')
                throw new Error('Hierarchy full-width classification must be boolean');
            if (
                fullWidth &&
                record.node.kind !== 'leaf' &&
                !(record.node.kind === 'tree' && record.node.hasData)
            )
                throw new Error('Only real hierarchy rows can be full-width');
            const rowHeight = this.readHeight(height);
            if (
                rowHeight === record.rowHeight &&
                own === (record.ownHeight === true) &&
                (fullWidth === undefined || fullWidth === (record.fullWidth ?? false))
            )
                continue;
            changedHeight = true;
            const preparedRecord = {
                ...withoutOwnHeight(record),
                ...(own ? { ownHeight: true as const } : undefined),
                rowHeight,
                ...(fullWidth === undefined ? undefined : { fullWidth }),
            };
            const changed = Object.freeze(
                Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
            );
            roots = this.propagate(patches, changed, work, roots);
        }
        return changedHeight
            ? this.createCandidate(
                  patches,
                  roots,
                  {
                      nodesVisited: Math.max(patches.size, prepared?.work.nodesVisited ?? 0),
                      recordsPatched: patches.size,
                      sequenceNodesCopied: work.copied + (prepared?.work.sequenceNodesCopied ?? 0),
                      fullMapCopies: 0,
                  },
                  base?.rootCount ?? this.rootCount,
                  base?.removed,
                  base?.ranksChanged,
              )
            : (prepared ?? null);
    }

    /**
     * Rebuilds every pixel delta for a new estimate, children before parents; counts, extents and
     * positions are unchanged. Nothing is assigned until every record is rebuilt.
     */
    private rebaseHeights(next: NonNullable<HierarchyIndexOptions['rowHeights']>): void {
        const previous = this.rowHeights!;
        const rebased = new Map<number, NodeRecord<T>>();
        const rebuild = (root: WeightedSequence | null): WeightedSequence | null =>
            buildSequence(
                Array.from(sequenceEntries(root), (entry) => ({
                    position: entry.position,
                    handle: entry.handle,
                    weight: entry.weight,
                    extent: entry.extent,
                    pixelDelta: rebase(entry.handle).pixelDelta,
                })),
            );
        const rebase = (handle: number): NodeRecord<T> => {
            const done = rebased.get(handle);
            if (done) return done;
            const record = this.records.get(handle)!;
            if (record.totalHandle !== undefined) rebase(record.totalHandle);
            const prepared = {
                ...record,
                children: record.children && rebuild(record.children),
                rowHeight: record.ownHeight ? record.rowHeight : next.estimate,
            };
            const changed = Object.freeze(Object.assign(prepared, this.metrics(prepared, rebased)));
            rebased.set(handle, changed);
            return changed;
        };
        this.rowHeights = next;
        let roots: WeightedSequence | null;
        try {
            roots = rebuild(this.roots);
            for (const handle of this.records.keys()) rebase(handle);
            this.pixelHeight(roots, this.rootCount, rebased);
        } catch (error) {
            this.rowHeights = previous;
            throw error;
        }
        for (const [handle, record] of rebased) this.records.set(handle, record);
        this.roots = roots;
        if (this.pixelRecords !== undefined) {
            this.pixelRecords = buildSequence(
                Array.from(this.records, ([handle, record]) => ({
                    position: handle,
                    handle,
                    weight: 1,
                    geometryRecord: snapshotPixelRecord(record),
                })).sort((a, b) => a.position - b.position),
            );
            this.pixelSnapshot = undefined;
        }
    }

    private propagate(
        patches: Map<number, NodeRecord<T>>,
        initial: NodeRecord<T>,
        work: { copied: number },
        roots = this.roots,
    ): WeightedSequence | null {
        let changed = initial;
        while (true) {
            patches.set(changed.node.handle, changed);
            const parentHandle = changed.node.parentHandle;
            const entry = {
                position: changed.node.siblingIndex,
                handle: changed.node.handle,
                weight: changed.weight,
                extent: changed.extent,
                ...(changed.pixelDelta === undefined
                    ? undefined
                    : { pixelDelta: changed.pixelDelta }),
            };
            if (parentHandle === null) {
                if (changed.node.handle !== this.rootTotalHandle)
                    roots = setSequence(roots, entry, work);
                break;
            }
            const parent = patches.get(parentHandle) ?? this.records.get(parentHandle)!;
            const isTotal = parent.totalHandle === changed.node.handle;
            const children = isTotal ? parent.children : setSequence(parent.children, entry, work);
            if (children === parent.children && !isTotal) break;
            const preparedRecord = {
                ...parent,
                children,
            };
            changed = Object.freeze(
                Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
            );
        }
        return roots;
    }

    prepareExpansion(
        handle: number,
        expanded: boolean,
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        if (typeof expanded !== 'boolean')
            throw new Error('Hierarchy expanded state must be boolean');
        const record = this.records.get(handle);
        if (!record || !isBranch(record.node))
            throw new Error('Expansion requires a known hierarchy branch');
        if (record.expanded === expanded) return null;
        const patches = new Map<number, NodeRecord<T>>();
        const work = { copied: 0 };
        const preparedRecord = {
            ...record,
            expanded,
        };
        const changed = Object.freeze(Object.assign(preparedRecord, this.metrics(preparedRecord)));
        const roots = this.propagate(patches, changed, work);
        return this.createCandidate(
            patches,
            roots,
            {
                nodesVisited: patches.size,
                recordsPatched: patches.size,
                sequenceNodesCopied: work.copied,
                fullMapCopies: 0,
            },
            this.rootCount,
            new Set(),
            changed.weight !== record.weight && this.getRank(handle) !== undefined,
        );
    }

    prepareKnownExpansion(expanded: boolean): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        if (typeof expanded !== 'boolean')
            throw new Error('Hierarchy expanded state must be boolean');
        return this.prepareExpansionPolicy(() => expanded);
    }

    /** Independent inventory sharing immutable weighted sequences and payload records. */
    fork(): HierarchyIndex<T> {
        this.assertActive();
        const next = new HierarchyIndex<T>([], {
            remote: this.remote,
            ...(this.remote
                ? { maxMetadataEntries: this.metadataLimit, rootTotalHandle: this.rootTotalHandle }
                : {}),
            rowHeights: this.rowHeights,
        });
        for (const [handle, record] of this.records) next.records.set(handle, record);
        next.roots = this.roots;
        next.rootCount = this.rootCount;
        next.rootTotalHandle = this.rootTotalHandle;
        next.metadataCount = this.metadataCount;
        next.version = this.version;
        next.rankVersion = this.rankVersion;
        next.pixelRecords = this.pixelRecords;
        next.pixelSnapshot = this.pixelSnapshot;
        return next;
    }

    prepareSiblingOrder(
        compare: (a: Readonly<InternalNode<T>>, b: Readonly<InternalNode<T>>) => number,
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        if (this.remote) throw new Error('Sibling ordering requires complete client topology');
        const patches = new Map<number, NodeRecord<T>>();
        const order: number[] = [];
        const stack = Array.from(sequenceEntries(this.roots), (entry) => entry.handle);
        while (stack.length) {
            const handle = stack.pop()!;
            order.push(handle);
            for (const child of sequenceEntries(this.records.get(handle)!.children))
                stack.push(child.handle);
        }
        const sort = (sequence: WeightedSequence | null): WeightedSequence | null => {
            const entries = Array.from(sequenceEntries(sequence));
            const sorted = [...entries].sort((a, b) => {
                const result = compare(
                    this.records.get(a.handle)!.node,
                    this.records.get(b.handle)!.node,
                );
                if (!Number.isFinite(result))
                    throw new Error('Sibling ordering must return a finite comparison');
                return result;
            });
            let changed = false;
            const values = sorted.map((entry, position) => {
                let record = patches.get(entry.handle) ?? this.records.get(entry.handle)!;
                if (record.node.siblingIndex !== position) {
                    record = Object.freeze({
                        ...record,
                        node: Object.freeze({ ...record.node, siblingIndex: position }),
                    });
                    patches.set(entry.handle, record);
                }
                changed ||=
                    entries[position].handle !== entry.handle ||
                    entry.weight !== record.weight ||
                    entry.extent !== record.extent;
                return {
                    position,
                    handle: entry.handle,
                    weight: record.weight,
                    extent: record.extent,
                    ...(record.pixelDelta === undefined ? {} : { pixelDelta: record.pixelDelta }),
                };
            });
            return changed ? buildSequence(values) : sequence;
        };
        for (let i = order.length - 1; i >= 0; i--) {
            const handle = order[i];
            const record = patches.get(handle) ?? this.records.get(handle)!;
            const children = sort(record.children);
            if (children !== record.children) {
                const next = { ...record, children };
                patches.set(
                    handle,
                    Object.freeze(Object.assign(next, this.metrics(next, patches))),
                );
            }
        }
        const roots = sort(this.roots);
        return patches.size || roots !== this.roots
            ? this.createCandidate(
                  patches,
                  roots,
                  {
                      nodesVisited: order.length,
                      recordsPatched: patches.size,
                      sequenceNodesCopied: order.length,
                      fullMapCopies: 0,
                  },
                  this.rootCount,
                  new Set(),
                  true,
              )
            : null;
    }

    prepareExpansionPolicy(
        resolve: (node: Readonly<InternalNode<T>>) => boolean,
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        const patches = new Map<number, NodeRecord<T>>();
        const work = { copied: 0 };
        let roots = this.roots;
        const order: number[] = [];
        const stack = Array.from(sequenceEntries(roots), (entry) => entry.handle);
        // The accepted inventory is the snapshot: later discoveries retain their supplied policy.
        while (stack.length) {
            const handle = stack.pop()!;
            order.push(handle);
            for (const child of sequenceEntries(this.records.get(handle)!.children))
                stack.push(child.handle);
        }
        // Prepare descendants first so each sibling weight is patched once, even in deep trees.
        for (let index = order.length - 1; index >= 0; index--) {
            const handle = order[index];
            const accepted = this.records.get(handle)!;
            if (!isBranch(accepted.node)) continue;
            const expanded = resolve(accepted.node);
            if (typeof expanded !== 'boolean')
                throw new Error('Hierarchy expanded state must be boolean');
            let children = accepted.children;
            for (const child of sequenceEntries(accepted.children)) {
                const changedChild = patches.get(child.handle);
                if (
                    changedChild &&
                    (changedChild.weight !== child.weight ||
                        changedChild.extent !== child.extent ||
                        changedChild.pixelDelta !== child.pixelDelta)
                )
                    children = setSequence(
                        children,
                        {
                            position: child.position,
                            handle: child.handle,
                            weight: changedChild.weight,
                            extent: changedChild.extent,
                            ...(changedChild.pixelDelta === undefined
                                ? undefined
                                : { pixelDelta: changedChild.pixelDelta }),
                        },
                        work,
                    );
            }
            if (accepted.expanded === expanded && children === accepted.children) continue;
            const preparedRecord = {
                ...accepted,
                expanded,
                children,
            };
            const changed = Object.freeze(
                Object.assign(preparedRecord, this.metrics(preparedRecord, patches)),
            );
            patches.set(handle, changed);
        }
        for (const root of sequenceEntries(this.roots)) {
            const changed = patches.get(root.handle);
            if (
                changed &&
                (changed.weight !== root.weight ||
                    changed.extent !== root.extent ||
                    changed.pixelDelta !== root.pixelDelta)
            )
                roots = setSequence(
                    roots,
                    {
                        position: root.position,
                        handle: root.handle,
                        weight: changed.weight,
                        extent: changed.extent,
                        ...(changed.pixelDelta === undefined
                            ? undefined
                            : { pixelDelta: changed.pixelDelta }),
                    },
                    work,
                );
        }
        return patches.size
            ? this.createCandidate(
                  patches,
                  roots,
                  {
                      nodesVisited: order.length,
                      recordsPatched: patches.size,
                      sequenceNodesCopied: work.copied,
                      fullMapCopies: 0,
                  },
                  this.rootCount,
                  new Set(),
                  this.policyChangesRanks(patches),
              )
            : null;
    }

    private policyChangesRanks(patches: ReadonlyMap<number, NodeRecord<T>>): boolean {
        const stack = Array.from(sequenceEntries(this.roots), (entry) => ({
            handle: entry.handle,
            before: true,
            after: true,
        }));
        // Compare local weights in one iterative walk, not reverse ranks per node.
        while (stack.length) {
            const item = stack.pop()!;
            const before = this.records.get(item.handle)!;
            const after = patches.get(item.handle) ?? before;
            if (before.weight !== after.weight) return true;
            const oldChildrenVisible = item.before && before.expanded;
            const newChildrenVisible = item.after && after.expanded;
            if (oldChildrenVisible || newChildrenVisible)
                for (const child of sequenceEntries(before.children))
                    stack.push({
                        handle: child.handle,
                        before: oldChildrenVisible,
                        after: newChildrenVisible,
                    });
        }
        return false;
    }

    preparePruneCollapsed(handle: number): Readonly<PreparedHierarchyIndexChange<T>> | null {
        return this.preparePruneCollapsedBranches([handle]);
    }

    preparePruneCollapsedBranches(
        handles: readonly number[],
    ): Readonly<PreparedHierarchyIndexChange<T>> | null {
        this.assertActive();
        const removed = new Set<number>();
        const patches = new Map<number, NodeRecord<T>>();
        this.stageCollapsedPruning(handles, patches, removed);
        if (!removed.size) return null;
        return this.createCandidate(
            patches,
            this.roots,
            {
                nodesVisited: removed.size + patches.size,
                recordsPatched: removed.size + patches.size,
                sequenceNodesCopied: 0,
                fullMapCopies: 0,
            },
            this.rootCount,
            removed,
        );
    }

    private stageCollapsedPruning(
        handles: readonly number[],
        patches: Map<number, NodeRecord<T>>,
        removed: Set<number>,
    ): void {
        for (const handle of handles) {
            if (removed.has(handle)) continue;
            const record = patches.get(handle) ?? this.records.get(handle);
            if (!record || !isBranch(record.node) || record.expanded)
                throw new Error('Metadata pruning requires a collapsed hierarchy branch');
            const stack = Array.from(sequenceEntries(record.children), (entry) => entry.handle);
            while (stack.length) {
                const childHandle = stack.pop()!;
                if (removed.has(childHandle)) continue;
                const child = patches.get(childHandle) ?? this.records.get(childHandle)!;
                if (child.expanded)
                    throw new Error('Cannot reclaim retained expanded descendant metadata');
                removed.add(childHandle);
                patches.delete(childHandle);
                for (const entry of sequenceEntries(child.children)) stack.push(entry.handle);
                if (child.totalHandle !== undefined) stack.push(child.totalHandle);
            }
            patches.set(handle, Object.freeze({ ...record, children: null }));
        }
    }

    assertCanCommit(change: Readonly<PreparedHierarchyIndexChange<T>>): void {
        this.assertActive();
        const candidate = this.candidates.get(change);
        if (!candidate) throw new Error('Invalid, foreign or consumed hierarchy index candidate');
        if (candidate.baseVersion !== this.version)
            throw new Error('Prepared hierarchy index candidate is stale');
        this.assertBudget(candidate.metadataCount);
    }

    commitPrepared(change: Readonly<PreparedHierarchyIndexChange<T>>): void {
        this.assertCanCommit(change);
        const candidate = this.candidates.get(change)!;
        this.candidates.delete(change);
        for (const handle of candidate.removed) this.records.delete(handle);
        for (const [handle, record] of candidate.records) this.records.set(handle, record);
        this.roots = candidate.roots;
        this.rootCount = candidate.rootCount;
        this.metadataCount = candidate.metadataCount;
        this.version++;
        this.pixelGeometry = undefined;
        // The replaced inventory can no longer come back; it must not keep evicted payloads.
        if (this.replacedHeights) this.replacedHeights = undefined;
        if (candidate.pixelRecords !== undefined) {
            this.pixelRecords = candidate.pixelRecords;
            this.pixelSnapshot = change.projection.rowGeometrySnapshot;
        }
        if (candidate.ranksChanged) this.rankVersion++;
    }

    /**
     * Gives unloaded rows, and rows without a height of their own, a new estimate; rows with
     * their own height keep it, whatever its value. Loaded nodes and payloads stay. Prepared
     * candidates become stale.
     * Returning to the replaced estimate before anything else is published restores the replaced
     * inventory as it was.
     */
    setRowHeightEstimate(estimate: number): void {
        this.assertActive();
        const bounds = this.rowHeights;
        if (!bounds || estimate === bounds.estimate) return;
        if (
            !Number.isFinite(estimate) ||
            estimate < bounds.minHeight ||
            estimate > bounds.maxHeight
        )
            throw new Error('Hierarchy row height estimate is outside configured bounds');
        const replaced = this.replacedHeights;
        const current: ReplacedHeights<T> = {
            rowHeights: bounds,
            records: new Map(this.records),
            roots: this.roots,
            pixelRecords: this.pixelRecords,
            pixelSnapshot: this.pixelSnapshot,
            version: this.version + 1,
        };
        if (replaced?.rowHeights.estimate === estimate && replaced.version === this.version) {
            this.records.clear();
            for (const [handle, record] of replaced.records) this.records.set(handle, record);
            this.roots = replaced.roots;
            this.rowHeights = replaced.rowHeights;
            if (this.pixelRecords !== undefined) {
                this.pixelRecords = replaced.pixelRecords;
                this.pixelSnapshot = replaced.pixelSnapshot;
            }
        } else this.rebaseHeights(Object.freeze({ ...bounds, estimate }));
        this.replacedHeights = current;
        this.candidates = new WeakMap();
        this.pixelGeometry = undefined;
        this.version++;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.records.clear();
        this.roots = null;
        this.rootCount = 0;
        this.rootTotalHandle = undefined;
        this.metadataCount = 0;
        this.candidates = new WeakMap();
        this.pixelGeometry = undefined;
        if (this.replacedHeights) this.replacedHeights = undefined;
        if (this.pixelRecords !== undefined) {
            this.pixelRecords = undefined;
            this.pixelSnapshot = undefined;
        }
        this.version++;
    }

    private createCandidate(
        records: ReadonlyMap<number, NodeRecord<T>>,
        roots: WeightedSequence | null,
        work: Readonly<HierarchyIndexWork>,
        rootCount = this.rootCount,
        removed: ReadonlySet<number> = new Set(),
        ranksChanged = false,
    ): Readonly<PreparedHierarchyIndexChange<T>> {
        let metadataCount =
            this.metadataCount +
            sequenceSparseRuns(roots, rootCount) -
            sequenceSparseRuns(this.roots, this.rootCount);
        for (const [handle, record] of records) {
            const previous = this.records.get(handle);
            metadataCount +=
                (previous ? 0 : 1) +
                sequenceSparseRuns(record.children, record.childCount) -
                (previous ? sequenceSparseRuns(previous.children, previous.childCount) : 0);
        }
        for (const handle of removed) {
            const previous = this.records.get(handle)!;
            metadataCount -= 1 + sequenceSparseRuns(previous.children, previous.childCount);
        }
        this.assertBudget(metadataCount);
        const baseVersion = this.version;
        let pixelRecords = this.pixelRecords;
        const pixelWork = { copied: 0 };
        if (pixelRecords !== undefined) {
            for (const handle of removed)
                pixelRecords = removeSequence(pixelRecords, handle, pixelWork);
            for (const [handle, record] of records) {
                const previous = getSequenceEntry(pixelRecords, handle)?.geometryRecord;
                if (
                    previous &&
                    previous.rowHeight === record.rowHeight &&
                    previous.children === record.children &&
                    previous.childCount === record.childCount &&
                    previous.totalHandle === record.totalHandle &&
                    previous.node.siblingIndex === record.node.siblingIndex
                )
                    continue;
                pixelRecords = setSequence(
                    pixelRecords,
                    {
                        position: handle,
                        handle,
                        weight: 1,
                        geometryRecord: snapshotPixelRecord(record),
                    },
                    pixelWork,
                );
            }
        }
        const assertCurrent = (): void => {
            this.assertActive();
            if (this.version !== baseVersion)
                throw new Error('Hierarchy candidate projection is stale');
        };
        const projection = Object.freeze({
            ...(pixelRecords === undefined
                ? undefined
                : {
                      rowGeometrySnapshot: createHierarchyPixelSnapshot(
                          roots,
                          rootCount,
                          this.rootTotalHandle,
                          this.rowHeights!,
                          baseVersion + 1,
                          pixelRecords,
                      ),
                  }),
            ...(this.rowHeights
                ? {
                      rowGeometry: this.createRowGeometry(
                          roots,
                          rootCount,
                          records,
                          assertCurrent,
                          baseVersion + 1,
                      ),
                  }
                : undefined),
            getVersion: (): number => {
                assertCurrent();
                return baseVersion + 1;
            },
            isExpanded: (handle: number): boolean => {
                assertCurrent();
                if (removed.has(handle)) return false;
                return (records.get(handle) ?? this.records.get(handle))?.expanded ?? false;
            },
            isFullWidth: (handle: number): boolean => {
                assertCurrent();
                return (
                    !removed.has(handle) &&
                    ((records.get(handle) ?? this.records.get(handle))?.fullWidth ?? false)
                );
            },
            getRowHeight: (handle: number): number | undefined => {
                assertCurrent();
                return removed.has(handle)
                    ? undefined
                    : (records.get(handle) ?? this.records.get(handle))?.rowHeight;
            },
            getChildCount: (handle: number): number | undefined => {
                assertCurrent();
                if (removed.has(handle)) return undefined;
                return (records.get(handle) ?? this.records.get(handle))?.childCount;
            },
            getVisibleCount: (): number => {
                assertCurrent();
                return this.rootVisibleCount(roots, rootCount);
            },
            getVisibleExtent: (): HierarchyExtent => {
                assertCurrent();
                return sequenceExtent(roots, rootCount);
            },
            getAt: (
                rank: number,
            ): Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined => {
                assertCurrent();
                return this.readAt(rank, roots, records, rootCount);
            },
            getRank: (handle: number): number | undefined => {
                assertCurrent();
                return removed.has(handle)
                    ? undefined
                    : this.readRank(handle, roots, records, rootCount);
            },
            getVisibleTotals: (): IterableIterator<Readonly<HierarchyVisibleTotal<T>>> =>
                this.readVisibleTotals(roots, records, rootCount, assertCurrent),
        });
        const change = Object.freeze({
            previousVersion: baseVersion,
            visibleCount: this.rootVisibleCount(roots, rootCount),
            work: Object.freeze(
                pixelRecords === undefined
                    ? work
                    : { ...work, pixelRecordNodesCopied: pixelWork.copied },
            ),
            projection,
            metadataCount,
            ...(removed.size ? { removedHandles: Object.freeze([...removed]) } : {}),
        });
        this.candidates.set(change, {
            records,
            roots,
            baseVersion,
            rootCount,
            metadataCount,
            removed,
            ranksChanged,
            ...(pixelRecords === undefined ? undefined : { pixelRecords }),
        });
        return change;
    }

    private *readVisibleTotals(
        roots: WeightedSequence | null,
        patches: ReadonlyMap<number, NodeRecord<T>> | undefined,
        rootCount: number,
        assertCurrent: () => void,
    ): IterableIterator<Readonly<HierarchyVisibleTotal<T>>> {
        type Work =
            | { kind: 'sequence'; sequence: WeightedSequence | null; base: number }
            | { kind: 'node'; handle: number; rank: number }
            | { kind: 'total'; handle: number; rank: number };
        const stack: Work[] = [];
        if (this.rootTotalHandle !== undefined)
            stack.push({
                kind: 'total',
                handle: this.rootTotalHandle,
                rank: sequenceWeight(roots, rootCount),
            });
        else {
            // Client builders append their grand total as the final normal root.
            let last = roots;
            while (last?.right) last = last.right;
            const record = last
                ? (patches?.get(last.handle) ?? this.records.get(last.handle))
                : undefined;
            if (record?.node.kind === 'aggregate' && record.node.totalKind === 'grandTotal')
                stack.push({
                    kind: 'total',
                    handle: record.node.handle,
                    rank: sequenceWeight(roots, rootCount) - 1,
                });
        }
        stack.push({ kind: 'sequence', sequence: roots, base: 0 });
        while (stack.length) {
            assertCurrent();
            const work = stack.pop()!;
            if (work.kind === 'sequence') {
                const node = work.sequence;
                // Weight-one runs contain only leaves, holes or collapsed branches.
                if (!node || node.delta === 0) continue;
                const before = node.left?.delta ?? 0;
                stack.push({
                    kind: 'sequence',
                    sequence: node.right,
                    base: work.base + before + node.weight - 1,
                });
                if (node.weight > 1)
                    stack.push({
                        kind: 'node',
                        handle: node.handle,
                        rank: work.base + before + node.position,
                    });
                stack.push({ kind: 'sequence', sequence: node.left, base: work.base });
                continue;
            }
            const record = patches?.get(work.handle) ?? this.records.get(work.handle);
            if (!record) throw new Error('Missing hierarchy total owner');
            if (work.kind === 'total') {
                if (record.node.kind !== 'aggregate')
                    throw new Error('Invalid hierarchy total record');
                yield Object.freeze({ node: record.node, rank: work.rank });
            } else if (record.expanded) {
                if (record.totalHandle !== undefined)
                    stack.push({
                        kind: 'total',
                        handle: record.totalHandle,
                        rank: work.rank + 1 + sequenceWeight(record.children, record.childCount),
                    });
                stack.push({ kind: 'sequence', sequence: record.children, base: work.rank + 1 });
            }
        }
        assertCurrent();
    }

    private readAt(
        rank: number,
        roots: WeightedSequence | null,
        patches?: ReadonlyMap<number, NodeRecord<T>>,
        rootCount = this.rootCount,
    ): Readonly<InternalNode<T>> | Readonly<SparseLocation> | undefined {
        if (this.rootTotalHandle !== undefined && rank === sequenceWeight(roots, rootCount))
            return (patches?.get(this.rootTotalHandle) ?? this.records.get(this.rootTotalHandle))
                ?.node;
        let location = sequenceAt(roots, rank, rootCount);
        let parentHandle: number | null = null;
        while (location) {
            if ('position' in location)
                return Object.freeze({
                    kind: 'sparse',
                    parentHandle,
                    siblingIndex: location.position,
                    availability: 'idle',
                });
            const record = patches?.get(location.handle) ?? this.records.get(location.handle);
            if (!record) throw new Error('Missing hierarchy rank record');
            if (location.offset === 0) return record.node;
            const offset = location.offset - 1;
            const count = sequenceWeight(record.children, record.childCount);
            if (offset === count && record.totalHandle !== undefined)
                return (patches?.get(record.totalHandle) ?? this.records.get(record.totalHandle))!
                    .node;
            location = sequenceAt(record.children, offset, record.childCount);
            parentHandle = record.node.handle;
        }
        return undefined;
    }

    private readRank(
        handle: number,
        roots: WeightedSequence | null,
        patches?: ReadonlyMap<number, NodeRecord<T>>,
        rootCount = this.rootCount,
    ): number | undefined {
        if (this.rootTotalHandle !== undefined && handle === this.rootTotalHandle)
            return sequenceWeight(roots, rootCount);
        const initial = patches?.get(handle) ?? this.records.get(handle);
        if (!initial) return undefined;
        let record: NodeRecord<T> = initial;
        let rank = 0;
        while (record.node.parentHandle !== null) {
            const parent: NodeRecord<T> =
                patches?.get(record.node.parentHandle) ??
                this.records.get(record.node.parentHandle)!;
            if (!parent.expanded) return undefined;
            rank +=
                1 +
                (parent.totalHandle === record.node.handle
                    ? sequenceWeight(parent.children, parent.childCount)
                    : sequencePrefix(parent.children, record.node.siblingIndex));
            record = parent;
        }
        return rank + sequencePrefix(roots, record.node.siblingIndex);
    }

    private readHeight(value: number | undefined, fallback?: number): number | undefined {
        const bounds = this.rowHeights;
        if (!bounds) {
            if (value !== undefined) throw new Error('Hierarchy row heights are not configured');
            return undefined;
        }
        const height = value === undefined ? (fallback ?? bounds.estimate) : value;
        if (!Number.isFinite(height) || height < bounds.minHeight || height > bounds.maxHeight)
            throw new Error('Hierarchy row height is outside configured bounds');
        return height;
    }

    private metrics(
        record: Pick<
            NodeRecord<T>,
            'expanded' | 'children' | 'childCount' | 'totalHandle' | 'childCountKind' | 'rowHeight'
        >,
        patches?: ReadonlyMap<number, NodeRecord<T>>,
    ): { readonly weight: number; readonly extent: HierarchyExtent; readonly pixelDelta?: number } {
        const result = visibleMetrics(
            record.expanded,
            record.children,
            record.childCount,
            record.totalHandle,
            record.childCountKind,
        );
        const bounds = this.rowHeights;
        if (!bounds) return result;
        const total =
            record.totalHandle === undefined
                ? undefined
                : (patches?.get(record.totalHandle) ?? this.records.get(record.totalHandle));
        const pixelDelta =
            record.rowHeight! -
            bounds.estimate +
            (record.expanded
                ? (record.children?.pixelDeltaSum ?? 0) +
                  (total ? total.rowHeight! - bounds.estimate : 0)
                : 0);
        const pixels = result.weight * bounds.estimate + pixelDelta;
        if (!Number.isFinite(pixels) || pixels < 0 || pixels > Number.MAX_SAFE_INTEGER)
            throw new RangeError('Hierarchy pixel height exceeds safe numeric precision');
        return { ...result, pixelDelta };
    }

    private pixelHeight(
        roots: WeightedSequence | null,
        rootCount: number,
        patches?: ReadonlyMap<number, NodeRecord<T>>,
    ): number {
        const total =
            this.rootTotalHandle === undefined
                ? undefined
                : (patches?.get(this.rootTotalHandle) ?? this.records.get(this.rootTotalHandle));
        const pixels =
            sequencePixels(roots, rootCount, this.rowHeights!.estimate) + (total?.rowHeight ?? 0);
        if (!Number.isFinite(pixels) || pixels > Number.MAX_SAFE_INTEGER)
            throw new RangeError('Hierarchy pixel height exceeds safe numeric precision');
        return pixels;
    }

    private createRowGeometry(
        roots: WeightedSequence | null,
        rootCount: number,
        patches: ReadonlyMap<number, NodeRecord<T>> | undefined,
        assertCurrent: () => void,
        revision: number,
    ): RowGeometry {
        return createHierarchyRowGeometry(
            roots,
            rootCount,
            this.rootTotalHandle,
            this.rowHeights!,
            revision,
            (handle) => (patches?.get(handle) ?? this.records.get(handle))!,
            assertCurrent,
        );
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot mutate a destroyed hierarchy index');
    }

    private rootVisibleCount(roots: WeightedSequence | null, count: number): number {
        const total = sequenceWeight(roots, count) + (this.rootTotalHandle === undefined ? 0 : 1);
        if (!Number.isSafeInteger(total))
            throw new RangeError('Hierarchy visible weight exceeds safe integer capacity');
        return total;
    }

    private assertBudget(count: number): void {
        if (this.metadataLimit !== Infinity)
            validateHierarchyMetadataBudget(
                { structuralAndSparse: count, internedPathSegments: 0, structuralPathSegments: 0 },
                this.metadataLimit,
            );
    }
}

function withoutOwnHeight<T extends object>(record: NodeRecord<T>): NodeRecord<T> {
    if (!record.ownHeight) return record;
    const { ownHeight, ...rest } = record;
    void ownHeight;
    return rest;
}

function snapshotPixelRecord(
    record: Readonly<HierarchyPixelRecord>,
): Readonly<HierarchyPixelRecord> {
    return Object.freeze({
        node: Object.freeze({ siblingIndex: record.node.siblingIndex }),
        rowHeight: record.rowHeight,
        children: record.children,
        childCount: record.childCount,
        totalHandle: record.totalHandle,
    });
}

function isBranch<T extends object>(node: Readonly<InternalNode<T>>): boolean {
    return node.kind === 'group' || node.kind === 'tree';
}

function assertExtent(kind: string): void {
    if (kind !== 'estimated' && kind !== 'known' && kind !== 'final')
        throw new Error('Invalid hierarchy child count extent');
}

function snapshotIndexNode<T extends object>(
    node: Readonly<InternalNode<T>>,
): Readonly<InternalNode<T>> {
    if (!node || typeof node !== 'object' || Array.isArray(node))
        throw new Error('Invalid hierarchy index node');
    if (
        !Number.isSafeInteger(node.handle) ||
        node.handle < 1 ||
        (node.parentHandle !== null &&
            (!Number.isSafeInteger(node.parentHandle) || node.parentHandle < 1))
    )
        throw new Error('Invalid hierarchy node/parent handle');
    assertCount(node.siblingIndex);
    if (typeof node.segment !== 'string') throw new Error('Invalid hierarchy node segment');
    if (node.level !== undefined && (!Number.isSafeInteger(node.level) || node.level < 1))
        throw new Error('Invalid hierarchy node level');
    const base = {
        handle: node.handle,
        parentHandle: node.parentHandle,
        siblingIndex: node.siblingIndex,
        segment: node.segment,
        ...(node.level === undefined ? {} : { level: node.level }),
    };
    const real = node.kind === 'leaf' || (node.kind === 'tree' && node.hasData === true);
    if (real) {
        assertCount(node.sourceIndex);
        if (
            typeof node.rowId !== 'string' ||
            !node.rowId.trim() ||
            (node.data !== undefined && (typeof node.data !== 'object' || node.data === null))
        )
            throw new Error('Invalid hierarchy data reference');
        const data = {
            rowId: node.rowId,
            sourceIndex: node.sourceIndex,
            ...(node.data === undefined ? {} : { data: node.data }),
        };
        return node.kind === 'leaf'
            ? Object.freeze({ ...base, kind: 'leaf', ...data })
            : Object.freeze({ ...base, kind: 'tree', hasData: true, ...data });
    }
    if (
        ['data', 'sourceIndex', 'rowId'].some((key) =>
            Object.prototype.hasOwnProperty.call(node, key),
        )
    )
        throw new Error('Synthetic hierarchy nodes cannot carry source data');
    if (node.kind === 'group' && typeof node.label === 'string')
        return Object.freeze({ ...base, kind: 'group', label: node.label });
    if (node.kind === 'tree' && node.hasData === false)
        return Object.freeze({ ...base, kind: 'tree', hasData: false });
    if (
        node.kind === 'aggregate' &&
        (node.totalKind === 'grandTotal' || node.totalKind === 'groupTotal')
    )
        return Object.freeze({ ...base, kind: 'aggregate', totalKind: node.totalKind });
    throw new Error('Invalid hierarchy index node kind');
}
function assertCount(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new Error('Hierarchy counts/positions must be non-negative safe integers');
}
function visibleMetrics(
    expanded: boolean,
    children: WeightedSequence | null,
    count: number,
    totalHandle: number | undefined,
    childCountKind: HierarchyExtent,
): { readonly weight: number; readonly extent: HierarchyExtent } {
    const weight =
        1 + (expanded ? sequenceWeight(children, count) + (totalHandle === undefined ? 0 : 1) : 0);
    if (!Number.isSafeInteger(weight))
        throw new RangeError('Hierarchy visible weight exceeds safe integer capacity');
    return {
        weight,
        extent: expanded ? combineExtent(childCountKind, sequenceExtent(children, count)) : 'final',
    };
}
