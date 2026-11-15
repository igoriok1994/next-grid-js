import type { PinnedTotalsOptions, PinnedRowRegion, RegionTotalAddress } from '../../types/layout';
import type { DisplayNode } from './HierarchyTypes';
import type { PivotResultNode } from '../../types';
import type { HierarchyProjection, HierarchyVisibleTotal } from './HierarchyIndex';
import { snapshotHierarchyNodeKey } from './HierarchyKey.ts';
import {
    PinnedTotalsRanks,
    PinnedTotalsRowGeometry,
} from '../../rendering/PinnedTotalsRowGeometry.ts';

export type PinnedTotalNode<T extends object> = Extract<DisplayNode<T>, { kind: 'aggregate' }>;
export interface PinnedTotalRow<T extends object> {
    readonly kind: 'total';
    readonly address: Readonly<RegionTotalAddress>;
    readonly node: Readonly<PinnedTotalNode<T>>;
    readonly handle: number;
    readonly rank: number;
}
export interface PivotPinnedTotalRow {
    readonly kind: 'pivotTotal';
    readonly address: Readonly<RegionTotalAddress>;
    readonly node: Readonly<PivotResultNode>;
    readonly rank: number;
}
export interface PinnedTotalsInput<T extends object> {
    readonly source: Readonly<HierarchyProjection<T>>;
    readonly options: false | Readonly<PinnedTotalsOptions>;
    readonly suppliedCounts?: Readonly<Record<PinnedRowRegion, number>>;
    readonly readTotal: (entry: Readonly<HierarchyVisibleTotal<T>>) =>
        | Readonly<{
              node: Readonly<PinnedTotalNode<T>>;
              complete: boolean;
          }>
        | undefined;
}
export interface PinnedTotalsProjection<T extends object, Row = PinnedTotalRow<T>> {
    readonly top: readonly Readonly<Row>[];
    readonly bottom: readonly Readonly<Row>[];
    readonly excludedRanks: readonly number[];
}

const EMPTY_TOTALS = Object.freeze({
    top: Object.freeze([]),
    bottom: Object.freeze([]),
    excludedRanks: Object.freeze([]),
});

export function normalizePinnedTotals(value: unknown): false | Readonly<PinnedTotalsOptions> {
    if (value === false) return false;
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid pinned totals options');
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        throw new Error('Invalid pinned totals options');
    const fields = Object.getOwnPropertyDescriptors(value);
    for (const key of Reflect.ownKeys(fields))
        if (
            typeof key !== 'string' ||
            !['group', 'grand', 'placement'].includes(key) ||
            !('value' in fields[key]) ||
            !fields[key].enumerable
        )
            throw new Error('Invalid pinned totals options');
    const group: unknown = fields.group?.value,
        grand: unknown = fields.grand?.value,
        placement: unknown = fields.placement?.value;
    if (placement !== 'copy' && placement !== 'move')
        throw new Error('Invalid pinned totals placement');
    if (group !== undefined && group !== 'top' && group !== 'bottom')
        throw new Error('Invalid pinned totals region');
    if (grand !== undefined && grand !== 'top' && grand !== 'bottom')
        throw new Error('Invalid pinned totals region');
    return Object.freeze({
        placement,
        ...(group === undefined ? {} : { group }),
        ...(grand === undefined ? {} : { grand }),
    });
}

export function preparePinnedTotals<T extends object>(
    input: Readonly<PinnedTotalsInput<T>>,
): Readonly<PinnedTotalsProjection<T>> {
    const options = normalizePinnedTotals(input.options);
    const counts = input.suppliedCounts ?? { top: 0, bottom: 0 };
    for (const count of [counts.top, counts.bottom])
        if (!Number.isSafeInteger(count) || count < 0 || count > 100)
            throw new Error('Pinned rows exceed100 per region');
    if (!options || (!options.group && !options.grand)) return EMPTY_TOTALS;
    const source = input.source,
        version = source.getVersion();
    const assertCurrent = (): void => {
        if (source.getVersion() !== version) throw new Error('Stale pinned totals source');
    };
    if (!source.getVisibleTotals) throw new Error('Hierarchy total enumeration is unavailable');
    const top: Readonly<PinnedTotalRow<T>>[] = [],
        bottom: Readonly<PinnedTotalRow<T>>[] = [],
        excluded: number[] = [];
    const seen = new Set<string>();
    let previousRank = -1;
    for (const entry of source.getVisibleTotals()) {
        assertCurrent();
        if (
            !Number.isSafeInteger(entry.rank) ||
            entry.rank <= previousRank ||
            entry.rank >= source.getVisibleCount() ||
            entry.node.kind !== 'aggregate'
        )
            throw new Error('Invalid pinned total enumeration');
        previousRank = entry.rank;
        const region = entry.node.totalKind === 'groupTotal' ? options.group : options.grand;
        if (!region) continue;
        const fact = input.readTotal(entry);
        assertCurrent();
        if (!fact || !fact.complete || fact.node.availability !== 'loaded') continue;
        const key = snapshotHierarchyNodeKey(fact.node.key);
        if (key.kind !== 'groupTotal' && key.kind !== 'grandTotal')
            throw new Error('Invalid pinned total owner kind');
        if (key.kind !== fact.node.totalKind || fact.node.totalKind !== entry.node.totalKind)
            throw new Error('Invalid pinned total owner');
        const ownerKey = JSON.stringify(key);
        if (seen.has(ownerKey)) throw new Error('Duplicate pinned total owner');
        seen.add(ownerKey);
        const destination = region === 'top' ? top : bottom;
        if (counts[region] + destination.length >= 100)
            throw new Error('Pinned rows exceed100 per region');
        for (const value of Object.values(fact.node.values))
            if (
                value !== null &&
                typeof value !== 'string' &&
                typeof value !== 'boolean' &&
                (typeof value !== 'number' || !Number.isFinite(value))
            )
                throw new Error('Invalid pinned aggregate value');
        const totalKey = Object.freeze({ ...key, kind: fact.node.totalKind });
        const address = Object.freeze({
            kind: 'pinnedTotal' as const,
            region,
            owner: Object.freeze({ kind: 'node' as const, key: totalKey }),
        });
        const node = Object.freeze({
            ...fact.node,
            key: totalKey,
            values: Object.isFrozen(fact.node.values)
                ? fact.node.values
                : Object.freeze({ ...fact.node.values }),
        });
        destination.push(
            Object.freeze({
                kind: 'total',
                address,
                node,
                handle: entry.node.handle,
                rank: entry.rank,
            }),
        );
        if (options.placement === 'move') excluded.push(entry.rank);
    }
    assertCurrent();
    return Object.freeze({
        top: Object.freeze(top),
        bottom: Object.freeze(bottom),
        excludedRanks: Object.freeze(excluded),
    });
}

export function excludePinnedTotals<T extends object>(
    source: Readonly<HierarchyProjection<T>>,
    excluded: readonly number[],
): Readonly<HierarchyProjection<T>> {
    if (!excluded.length) return source;
    const ranks = new PinnedTotalsRanks(source.getVisibleCount(), excluded);
    for (const rank of ranks.excluded)
        if (source.getAt(rank)?.kind !== 'aggregate')
            throw new Error('Only hierarchy totals may move to pinned regions');
    const version = source.getVersion();
    const assertCurrent = (): void => {
        if (source.getVersion() !== version) throw new Error('Stale pinned total body projection');
    };
    return Object.freeze({
        ...(source.rowGeometry
            ? { rowGeometry: new PinnedTotalsRowGeometry(source.rowGeometry, ranks) }
            : {}),
        ...(source.rowGeometrySnapshot
            ? {
                  rowGeometrySnapshot: new PinnedTotalsRowGeometry(
                      source.rowGeometrySnapshot,
                      ranks,
                  ),
              }
            : {}),
        getVersion: (): number => {
            assertCurrent();
            return version;
        },
        isExpanded: (handle: number): boolean => {
            assertCurrent();
            return source.isExpanded(handle);
        },
        isFullWidth: (handle: number): boolean => {
            assertCurrent();
            return source.isFullWidth(handle);
        },
        getRowHeight: (handle: number): number | undefined => {
            assertCurrent();
            return source.getRowHeight(handle);
        },
        getChildCount: (handle: number): number | undefined => {
            assertCurrent();
            return source.getChildCount(handle);
        },
        getVisibleCount: (): number => {
            assertCurrent();
            return ranks.count;
        },
        getVisibleExtent: (): ReturnType<HierarchyProjection<T>['getVisibleExtent']> => {
            assertCurrent();
            return source.getVisibleExtent();
        },
        getAt: (rank: number): ReturnType<HierarchyProjection<T>['getAt']> => {
            assertCurrent();
            return Number.isSafeInteger(rank) && rank >= 0 && rank < ranks.count
                ? source.getAt(ranks.toSource(rank))
                : undefined;
        },
        getRank: (handle: number): number | undefined => {
            assertCurrent();
            const rank = source.getRank(handle);
            return rank === undefined ? undefined : ranks.fromSource(rank);
        },
        getVisibleTotals: function* (): IterableIterator<Readonly<HierarchyVisibleTotal<T>>> {
            assertCurrent();
            for (const entry of source.getVisibleTotals?.() ?? []) {
                assertCurrent();
                const rank = ranks.fromSource(entry.rank);
                if (rank !== undefined) yield Object.freeze({ node: entry.node, rank });
            }
        },
    });
}
