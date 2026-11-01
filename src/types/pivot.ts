import type { AggregateValue, AggregationScope } from '../data/hierarchy/HierarchyTypes';
import type { RemoteRowCount } from '../data/remote/RemoteTypes';
import type { ColumnState } from './columns';

export interface PivotMeasure {
    readonly measureId: string;
    readonly colId: string;
    readonly aggFunc: string;
}

export interface PivotOptions {
    readonly pivotColumns: readonly string[];
    readonly rowGroupColumns: readonly string[];
    readonly measures: readonly Readonly<PivotMeasure>[];
    readonly aggregationScope?: AggregationScope;
    readonly rowTotals?: boolean;
    readonly columnTotals?: boolean;
}

/** Normalized authored configuration, excluding runtime limits and callbacks. */
export interface PivotConfig extends PivotOptions {
    readonly aggregationScope: AggregationScope;
    readonly rowTotals: boolean;
    readonly columnTotals: boolean;
}

export interface PivotSchemaIdentity {
    readonly schemaKey: string;
    readonly schemaRevision: string;
}

export type PivotState =
    | { readonly enabled: false }
    | (PivotConfig & { readonly enabled: true; readonly schema: Readonly<PivotSchemaIdentity> });

export interface PivotResultRowKey {
    readonly dataEpoch: string;
    /** Semantic grouping/measure schema; discovering a pivot key does not change it. */
    readonly schemaKey: string;
    /** Canonical encodeHierarchyKey() segments, never display labels. */
    readonly groupPath: readonly string[];
    readonly totalKind: 'none' | 'groupTotal' | 'grandTotal';
}

export interface PivotResultRowAddress {
    readonly kind: 'pivotResult';
    readonly key: Readonly<PivotResultRowKey>;
}

export interface PivotResultColumnKey {
    readonly schemaKey: string;
    readonly pivotPath: readonly string[];
    readonly measureId: string;
    readonly totalKind: 'none' | 'rowTotal';
}

export interface PivotResultColumnAddress {
    readonly kind: 'pivotColumn';
    readonly schemaKey: string;
    readonly colId: string;
}

export interface PivotResultCellAddress {
    readonly row: Readonly<PivotResultRowAddress>;
    readonly column: Readonly<PivotResultColumnAddress>;
}

export interface PivotResultFocusPosition {
    readonly kind: 'pivotResult';
    readonly cell: Readonly<PivotResultCellAddress>;
}

export interface PivotResultColumn {
    readonly colId: string;
    readonly key: Readonly<PivotResultColumnKey>;
    readonly name: string;
}

/** Result nodes intentionally have neither application data nor a source index. */
export interface PivotResultNode {
    readonly kind: 'pivotResult';
    readonly address: Readonly<PivotResultRowAddress>;
    readonly nodeId: string;
    readonly displayIndex: number;
    readonly level: number;
    readonly parent: Readonly<PivotResultRowAddress> | null;
    readonly availability: 'idle' | 'loading' | 'loaded' | 'error';
    readonly revision: number;
    readonly expanded: boolean;
    readonly childCount: Readonly<RemoteRowCount>;
    /** An absent remote value is unavailable, not an empty aggregate. */
    readonly values: Readonly<Record<string, AggregateValue>>;
}

export interface PivotDormantColumnState {
    readonly schemaKey: string;
    readonly columns: Readonly<ColumnState>;
}

/** Standalone until the server-pivot acceptance owner is installed in WP8. */
export interface RemotePivotQuery {
    readonly pivot: Readonly<PivotConfig>;
    readonly pivotSchemaRevision?: string;
}

export interface RemotePivotResult extends PivotSchemaIdentity {
    readonly kind: 'pivot';
    readonly startRow: number;
    readonly rowCount: Readonly<RemoteRowCount>;
    readonly groupPath: readonly string[];
    readonly schema: readonly Readonly<PivotResultColumn>[];
    readonly nodes: readonly Readonly<PivotResultNode>[];
    readonly aggregateRevision: string;
    readonly rows?: never;
    readonly parentAggregate?: never;
}
