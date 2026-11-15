import type { BaseColumnDef, FocusOptions, RowAddress, ScrollAlignment } from '../../types';
import type { PivotAggregateContext } from '../../types/pivot';

export type HierarchyKeyValue = string | number | boolean | Date | null | undefined;
export type AggregateValue = string | number | boolean | null;
export type AggregationScope = 'filtered' | 'all';
export type ExpansionDepth = number | 'all';
export type HierarchyDataIdentity =
    | { readonly kind: 'stable'; readonly rowId: string }
    | { readonly kind: 'source'; readonly sourceIndex: number; readonly dataEpoch: string };

interface GroupNodeKeyBase {
    readonly mode: 'group';
    readonly columns: readonly string[];
    readonly path: readonly string[];
}

export type HierarchyNodeKey =
    | (GroupNodeKeyBase & {
          readonly kind: 'data';
          readonly dataIdentity: Readonly<HierarchyDataIdentity>;
      })
    | (GroupNodeKeyBase & {
          readonly kind: 'branch' | 'groupTotal' | 'grandTotal';
          readonly dataIdentity?: never;
      })
    | {
          readonly mode: 'tree';
          readonly columns: readonly [];
          readonly path: readonly string[];
          readonly kind: 'branch' | 'groupTotal' | 'grandTotal';
          readonly dataIdentity?: never;
      };

export type HierarchyBranchKey =
    | (Extract<HierarchyNodeKey, { mode: 'group' }> & {
          readonly kind: 'branch';
      })
    | (Extract<HierarchyNodeKey, { mode: 'tree' }> & { readonly kind: 'branch' });

export interface DisplayNodeAddress {
    readonly kind: 'node';
    readonly key: Readonly<HierarchyNodeKey>;
}

export interface DisplayCellAddress {
    readonly row: Readonly<DisplayNodeAddress | RowAddress>;
    readonly colId: string;
}

interface DisplayNodeBase {
    readonly nodeId: string;
    readonly key: Readonly<HierarchyNodeKey>;
    readonly displayIndex: number;
    readonly level: number;
    readonly parent: Readonly<DisplayNodeAddress> | null;
    readonly availability: 'idle' | 'loading' | 'loaded' | 'error';
    readonly revision: number;
}

interface DisplayBranch {
    readonly expanded: boolean;
    readonly childCount: Readonly<{ kind: 'estimated' | 'known' | 'final'; count: number }>;
}

interface DisplayData<T extends object> {
    readonly hasData: true;
    readonly data: T;
    readonly rowId: string;
    readonly sourceIndex: number;
}

export type DisplayNode<T extends object> =
    | (DisplayNodeBase & DisplayData<T> & { readonly kind: 'leaf' })
    | (DisplayNodeBase & DisplayData<T> & DisplayBranch & { readonly kind: 'tree' })
    | (DisplayNodeBase & DisplayBranch & { readonly kind: 'tree'; readonly hasData: false })
    | (DisplayNodeBase & DisplayBranch & { readonly kind: 'group'; readonly label: string })
    | (DisplayNodeBase & {
          readonly kind: 'aggregate';
          readonly totalKind: 'groupTotal' | 'grandTotal';
          readonly values: Readonly<Record<string, AggregateValue>>;
      });

export type AutoGroupColumnOptions<T extends object> = Readonly<
    Pick<
        BaseColumnDef<T>,
        'name' | 'width' | 'minWidth' | 'maxWidth' | 'flex' | 'pinned' | 'isMovable' | 'isResizable'
    >
>;

export interface HierarchyKeyParams<T extends object> {
    readonly data: T;
    readonly colId: string;
    readonly sourceIndex: number;
    readonly value: unknown;
}

export interface RowGroupingOptions<T extends object> {
    readonly columns: readonly string[];
    readonly keyGetter?: (params: Readonly<HierarchyKeyParams<T>>) => HierarchyKeyValue;
    readonly autoColumn?: AutoGroupColumnOptions<T>;
}

export type TreeDataOptions<T extends object> =
    | {
          readonly getDataPath: (row: T) => readonly string[];
          readonly getChildren?: never;
          readonly getTreeKey?: never;
          readonly autoColumn?: AutoGroupColumnOptions<T>;
      }
    | {
          readonly getDataPath?: never;
          readonly getChildren: (row: T) => readonly T[] | undefined;
          readonly getTreeKey?: (row: T) => string;
          readonly autoColumn?: AutoGroupColumnOptions<T>;
      };

export interface ValueAggregation {
    readonly colId: string;
    readonly aggFunc: string;
}

export interface AggregateContext {
    readonly node: Readonly<HierarchyBranchKey> | null;
    readonly colId: string;
    readonly scope: AggregationScope;
    readonly pivot?: Readonly<PivotAggregateContext>;
}

export interface AggregateParams extends AggregateContext {
    readonly values: Iterable<unknown>;
}

export type AggregateAccumulatorState = Readonly<Record<string, AggregateValue>>;

export interface AggregateAccumulator {
    readonly create: (context: Readonly<AggregateContext>) => AggregateAccumulatorState;
    readonly add: (
        state: AggregateAccumulatorState,
        value: unknown,
        context: Readonly<AggregateContext>,
    ) => AggregateAccumulatorState;
    /** Opt-in inverse for an arbitrary prior contribution; omit for an ordered fold. */
    readonly remove?: (
        state: AggregateAccumulatorState,
        value: unknown,
        context: Readonly<AggregateContext>,
    ) => AggregateAccumulatorState;
    readonly finish: (
        state: AggregateAccumulatorState,
        context: Readonly<AggregateContext>,
    ) => AggregateValue;
}

export interface AggregateDefinition {
    readonly compute: (params: Readonly<AggregateParams>) => AggregateValue;
    readonly accumulator?: Readonly<AggregateAccumulator>;
}

export interface AggregateFormatterParams extends AggregateContext {
    readonly value: AggregateValue;
}

interface HierarchyOptionsBase {
    readonly valueColumns?: readonly Readonly<ValueAggregation>[];
    readonly aggregateFunctions?: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    readonly aggregationScope?: AggregationScope;
    readonly groupTotals?: boolean;
    readonly grandTotal?: boolean;
    readonly defaultExpandedDepth?: ExpansionDepth;
    readonly aggregateFormatter?: (params: Readonly<AggregateFormatterParams>) => string;
}

export type HierarchyOptions<T extends object> = HierarchyOptionsBase &
    (
        | { readonly rowGrouping: Readonly<RowGroupingOptions<T>>; readonly treeData?: never }
        | { readonly rowGrouping?: never; readonly treeData: Readonly<TreeDataOptions<T>> }
    );

export interface ExpansionOverride {
    readonly key: Readonly<HierarchyBranchKey>;
    readonly expanded: boolean;
}

export interface HierarchyExpansionState {
    readonly defaultExpandedDepth: ExpansionDepth;
    readonly overrides: readonly Readonly<ExpansionOverride>[];
}

export type HierarchyState =
    | { readonly mode: 'flat' }
    | {
          readonly mode: 'group' | 'tree';
          readonly columns: readonly string[];
          readonly valueColumns: readonly Readonly<ValueAggregation>[];
          readonly aggregationScope: AggregationScope;
          readonly groupTotals: boolean;
          readonly grandTotal: boolean;
          readonly expansion: Readonly<HierarchyExpansionState>;
      };

export interface HierarchyCounts {
    readonly sourceRows: number | null;
    readonly eligibleRows: number | null;
    readonly loadedDataRows: number;
    readonly visibleNodes: number;
    readonly pageNodes: number;
    readonly displayExtent: 'estimated' | 'known' | 'final';
}

export interface HierarchyApi<T extends object> {
    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined;
    getGroupingState(): Readonly<HierarchyState>;
    getHierarchyCounts(): Readonly<HierarchyCounts> | null;
    setRowGrouping(options: Readonly<RowGroupingOptions<T>> | false): void;
    setHierarchyOptions(options: Readonly<HierarchyOptions<T>> | false): void;
    setGroupExpanded(address: Readonly<DisplayNodeAddress>, expanded: boolean): boolean;
    expandAllGroups(): boolean;
    collapseAllGroups(): boolean;
    setHierarchyMetadataLimit(limit: number): boolean;
    setFocusedDisplayCell(
        cell: Readonly<DisplayCellAddress> | null,
        options?: Readonly<FocusOptions>,
    ): boolean;
    ensureDisplayNodeVisible(
        address: Readonly<DisplayNodeAddress>,
        alignment?: ScrollAlignment,
    ): boolean;
}
