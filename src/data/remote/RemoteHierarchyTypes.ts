import type { AggregateValue, AggregationScope } from '../hierarchy/HierarchyTypes';
import type { RemoteNonPivotResult, RemoteRowCount } from './RemoteTypes';

/** Values are authoritative server snapshots, never folds over cached blocks. */
export interface RemoteAggregateSnapshot {
    readonly revision: string;
    readonly status: 'complete' | 'partial';
    readonly values: Readonly<Record<string, AggregateValue>>;
}

export type RemoteHierarchyNode<T extends object> =
    | {
          readonly kind: 'group';
          /** A canonical encodeHierarchyKey() segment, not a display label. */
          readonly key: string;
          readonly label: string;
          readonly childCount: Readonly<RemoteRowCount>;
          readonly childAggregate?: Readonly<RemoteAggregateSnapshot>;
      }
    | { readonly kind: 'leaf'; readonly data: T };

export interface RemoteHierarchyResult<T extends object> extends RemoteNonPivotResult {
    readonly startRow: number;
    readonly nodes: readonly Readonly<RemoteHierarchyNode<T>>[];
    readonly rows?: never;
    readonly rowCount?: Readonly<RemoteRowCount>;
    readonly parentAggregate?: Readonly<RemoteAggregateSnapshot>;
}

export interface RemoteHierarchyQuery {
    readonly aggregationScope?: AggregationScope;
    readonly groupTotals?: boolean;
    readonly grandTotal?: boolean;
}
