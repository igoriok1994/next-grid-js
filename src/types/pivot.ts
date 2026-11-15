import type {
    AggregateValue,
    AggregateFormatterParams,
    AggregationScope,
    HierarchyKeyParams,
} from '../data/hierarchy/HierarchyTypes';
import type { RemoteRowCount } from '../data/remote/RemoteTypes';
import type { ColumnState, ColumnPin } from './columns';

export interface PivotExpansionState {
    readonly defaultExpandedDepth: number | 'all';
    readonly overrides: readonly Readonly<{ groupPath: readonly string[]; expanded: boolean }>[];
}

export interface PivotValueFormatterParams extends AggregateFormatterParams {
    readonly pivot: Readonly<PivotAggregateContext>;
}

export interface PivotGroupColumnOptions {
    readonly name?: string;
    readonly width?: number;
    readonly minWidth?: number;
    readonly maxWidth?: number;
    readonly flex?: number | null;
    readonly pinned?: ColumnPin;
    readonly isMovable?: boolean;
    readonly isResizable?: boolean;
}

export interface PivotCounts {
    readonly sourceRows: number;
    readonly matchingRows: number;
    readonly visibleResultRows: number;
    readonly bodyRows: number;
    readonly pageRows: number;
    readonly resultColumns: number;
}

export interface ServerPivotCounts {
    readonly sourceRows: Readonly<RemoteRowCount> | null;
    readonly matchingRows: Readonly<RemoteRowCount> | null;
    readonly rootRows: Readonly<RemoteRowCount>;
    readonly visibleResultRows: number;
    readonly bodyRows: number;
    readonly pageRows: number;
    readonly resultColumns: number;
}

interface PivotRequest {
    readonly operation: 'setPivot' | 'refresh' | 'restore';
    readonly generation: number;
    readonly requested: Readonly<PivotConfig> | false;
}

export type PivotRequestState =
    | { readonly status: 'idle' }
    | (PivotRequest & { readonly status: 'pending' })
    | (PivotRequest & {
          readonly status: 'error';
          readonly code: string;
          readonly message: string;
      });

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
    readonly groupTotals?: boolean;
}

/** Normalized authored configuration, excluding runtime limits and callbacks. */
export interface PivotConfig extends PivotOptions {
    readonly aggregationScope: AggregationScope;
    readonly rowTotals: boolean;
    readonly columnTotals: boolean;
    readonly groupTotals: boolean;
}

export interface PivotSchemaIdentity {
    readonly schemaKey: string;
    readonly schemaRevision: string;
}

export type PivotState =
    | { readonly enabled: false }
    | (PivotConfig & {
          readonly enabled: true;
          readonly schema: Readonly<PivotSchemaIdentity>;
          readonly expansion: Readonly<PivotExpansionState>;
      });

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

export interface PivotKeyParams<T extends object> extends HierarchyKeyParams<T> {
    readonly axis: 'rowGroup' | 'pivot';
}

export interface PivotAggregateContext {
    readonly measureId: string;
    readonly groupPath: readonly string[];
    readonly pivotPath: readonly string[];
    readonly resultRowKind: PivotResultRowKey['totalKind'];
    readonly resultColumnKind: PivotResultColumnKey['totalKind'];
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

export interface RemotePivotQuery {
    readonly pivot: Readonly<PivotConfig>;
    readonly pivotSchemaRevision?: string;
}

export interface RemotePivotNode {
    readonly groupPath: readonly string[];
    readonly childCount: Readonly<RemoteRowCount>;
    readonly values: Readonly<Record<string, AggregateValue>>;
    readonly status: 'complete' | 'partial';
}

export interface RemotePivotTotal {
    readonly groupPath: readonly string[];
    readonly totalKind: 'groupTotal' | 'grandTotal';
    readonly values: Readonly<Record<string, AggregateValue>>;
    readonly status: 'complete' | 'partial';
}

export interface RemotePivotResult extends PivotSchemaIdentity {
    readonly kind: 'pivot';
    readonly startRow: number;
    readonly rowCount: Readonly<RemoteRowCount>;
    readonly groupPath: readonly string[];
    readonly schema?: readonly Readonly<PivotResultColumn>[];
    readonly nodes: readonly Readonly<RemotePivotNode>[];
    readonly totals?: readonly Readonly<RemotePivotTotal>[];
    readonly sourceRowCount?: Readonly<RemoteRowCount>;
    readonly matchingRowCount?: Readonly<RemoteRowCount>;
    readonly aggregateRevision: string;
    readonly rows?: never;
    readonly parentAggregate?: never;
}
