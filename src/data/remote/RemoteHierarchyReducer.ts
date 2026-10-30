import type {
    HierarchyIndex,
    HierarchyIndexEntry,
    InternalNode,
} from '../hierarchy/HierarchyIndex';
import type { HierarchyPathInterner, HierarchyPath } from '../hierarchy/HierarchyKey';
import type { HierarchyStateModel } from '../hierarchy/HierarchyStateModel';
import type { RemoteAggregateSnapshot, RemoteHierarchyNode } from './RemoteHierarchyTypes';
import type { RemoteFlatRowsResult, RemoteRowCount, RemoteRowsRequest } from './RemoteTypes';
import { encodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import { mergeRemoteAggregateSnapshot } from './RemoteHierarchyValidation.ts';

export interface RemoteHierarchyAncestor {
    readonly handle: number;
    readonly parent: Readonly<RemoteHierarchyAncestor> | null;
}
export interface SourceLocation {
    readonly handle: number;
    readonly parent: number | null;
    readonly position: number;
    readonly id: string;
}

export interface RemoteHierarchyReductionContext<T extends object> {
    readonly index: HierarchyIndex<T>;
    readonly nextHandle: number;
    readonly nextSlot: number;
    readonly generation: number;
    readonly freeSlots: readonly number[];
    readonly ancestry: ReadonlyMap<number, Readonly<RemoteHierarchyAncestor>>;
    readonly keys: ReadonlyMap<number | null, ReadonlyMap<string, number>>;
    readonly paths: Pick<HierarchyPathInterner, 'find'>;
    readonly covered: ReadonlyMap<number, number>;
    readonly query: Pick<RemoteRowsRequest, 'groupTotals' | 'rowGroupCols'>;
    readonly totals: ReadonlyMap<number, number>;
    readonly aggregates: ReadonlyMap<number | null, Readonly<RemoteAggregateSnapshot>>;
    readonly ids: ReadonlyMap<string, number>;
    readonly locations: ReadonlyMap<number, Readonly<SourceLocation>>;
    readonly stateOwner: Pick<HierarchyStateModel, 'isExpanded'>;
    readonly getRowId: (data: T, slot: number) => string | undefined;
    readonly isCurrent: () => boolean;
    readonly reportCollision: (
        id: string,
        previous: number | undefined,
        slot: number,
        position: number,
    ) => void;
}

export interface PreparedRemoteHierarchyMetadata<T extends object> {
    readonly handleSerial: number;
    readonly slotSerial: number;
    readonly freeUsed: number;
    readonly entries: readonly Readonly<HierarchyIndexEntry<T>>[];
    readonly totals: readonly Extract<InternalNode<T>, { kind: 'aggregate' }>[];
    readonly locations: ReadonlyMap<number, Readonly<SourceLocation>>;
    readonly ids: ReadonlyMap<string, number>;
    readonly childAggregates: ReadonlyMap<number, Readonly<RemoteAggregateSnapshot>>;
    readonly newTotals: ReadonlyMap<number, number>;
    readonly keys: ReadonlyMap<string, number>;
    readonly coverage: ReadonlyMap<number, HierarchyPath>;
    readonly ancestry: ReadonlyMap<number, Readonly<RemoteHierarchyAncestor>>;
}

/** Prepared metadata only: no index commit, request/cache ownership, transport or notification. */
export function prepareRemoteHierarchyMetadata<T extends object>(
    context: Readonly<RemoteHierarchyReductionContext<T>>,
    parent: Readonly<{ handle: number | null; path: readonly string[] }>,
    result: Readonly<RemoteFlatRowsResult<RemoteHierarchyNode<T>>>,
    count: Readonly<RemoteRowCount>,
): Readonly<PreparedRemoteHierarchyMetadata<T>> | null {
    const index = context.index;
    let handleSerial = context.nextHandle;
    let slotSerial = context.nextSlot;
    let freeUsed = 0;
    const entries: HierarchyIndexEntry<T>[] = [];
    const totals: Extract<InternalNode<T>, { kind: 'aggregate' }>[] = [];
    const locations = new Map<number, SourceLocation>();
    const ids = new Map<string, number>();
    const childAggregates = new Map<number, Readonly<RemoteAggregateSnapshot>>();
    const newTotals = new Map<number, number>();
    const keys = new Map<string, number>();
    const coverage = new Map<number, HierarchyPath>();
    const ancestry = new Map<number, Readonly<RemoteHierarchyAncestor>>();
    for (let offset = 0; offset < result.rows.length; offset++) {
        const position = result.startRow + offset;
        if (position >= count.count) break;
        const descriptor = result.rows[offset];
        const accepted = index.getChildAt(parent.handle, position);
        const handle = accepted?.handle ?? handleSerial++;
        const base = {
            handle,
            parentHandle: parent.handle,
            siblingIndex: position,
            level: parent.path.length + 1,
        };
        if (descriptor.kind === 'group') {
            if (!context.ancestry.has(handle)) {
                const link = parent.handle === null ? null : context.ancestry.get(parent.handle);
                if (link === undefined) throw new Error('Missing accepted group ancestry metadata');
                ancestry.set(handle, Object.freeze({ handle, parent: link }));
            }
            if (accepted && (accepted.kind !== 'group' || accepted.segment !== descriptor.key))
                throw new Error('Remote sibling key changed within one generation');
            const prior = context.keys.get(parent.handle)?.get(descriptor.key);
            if ((prior !== undefined && prior !== handle) || keys.has(descriptor.key))
                throw new Error('Duplicate remote hierarchy sibling key across blocks');
            keys.set(descriptor.key, handle);
            const branchPath = [...parent.path, descriptor.key];
            const path = context.paths.find(branchPath);
            if (path && !context.covered.has(path.id)) coverage.set(handle, path);
            const totalHandle = context.query.groupTotals
                ? (context.totals.get(handle) ?? handleSerial++)
                : undefined;
            if (totalHandle !== undefined && !context.totals.has(handle)) {
                totals.push({
                    handle: totalHandle,
                    parentHandle: handle,
                    siblingIndex: 0,
                    segment: '',
                    kind: 'aggregate',
                    totalKind: 'groupTotal',
                    level: base.level + 1,
                });
                newTotals.set(handle, totalHandle);
            }
            if (descriptor.childAggregate) {
                const previous = context.aggregates.get(handle);
                childAggregates.set(
                    handle,
                    previous
                        ? mergeRemoteAggregateSnapshot(previous, descriptor.childAggregate)
                        : descriptor.childAggregate,
                );
            }
            entries.push({
                node: {
                    ...base,
                    kind: 'group',
                    segment: descriptor.key,
                    label: descriptor.label,
                },
                childCount: descriptor.childCount.count,
                childCountKind: descriptor.childCount.kind,
                expanded: context.stateOwner.isExpanded({
                    mode: 'group',
                    columns: context.query.rowGroupCols,
                    path: branchPath,
                    kind: 'branch',
                }),
                ...(totalHandle === undefined ? {} : { totalHandle }),
            });
        } else {
            if (accepted && accepted.kind !== 'leaf')
                throw new Error('Remote sibling kind changed within one generation');
            const slot =
                accepted?.kind === 'leaf'
                    ? accepted.sourceIndex
                    : freeUsed < context.freeSlots.length
                      ? context.freeSlots[context.freeSlots.length - 1 - freeUsed++]
                      : slotSerial++;
            const id =
                context.getRowId?.(descriptor.data, slot) ??
                `remote:${context.generation}:${parent.handle ?? 'root'}:${position}`;
            if (!context.isCurrent()) return null;
            if (typeof id !== 'string' || !id.trim())
                throw new Error('Remote hierarchy leaf ID must be nonblank');
            if (
                (accepted?.kind === 'leaf' && accepted.rowId !== id) ||
                (context.ids.has(id) &&
                    context.locations.get(context.ids.get(id)!)?.handle !== handle) ||
                ids.has(id)
            ) {
                context.reportCollision(id, ids.get(id) ?? context.ids.get(id), slot, position);
                throw new Error(
                    `Duplicate or changed remote hierarchy leaf ID "${id.slice(0, 512)}"`,
                );
            }
            ids.set(id, slot);
            locations.set(slot, { handle, parent: parent.handle, position, id });
            entries.push({
                node: {
                    ...base,
                    kind: 'leaf',
                    segment: encodeHierarchyKey(id),
                    sourceIndex: slot,
                    rowId: id,
                },
            });
        }
    }

    return {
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
    };
}
