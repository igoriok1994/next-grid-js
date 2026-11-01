import type { HierarchyState } from '../data/hierarchy/HierarchyTypes';
import type { ColumnState } from './columns';
import type { SelectionState, SelectionStateV1 } from './interaction';
import type { SelectionStateV3 } from './interaction';
import type {
    DetailState,
    FullWidthFocusPosition,
    PinnedTotalsOptions,
    RegionFocusPosition,
} from './layout';
import type { PivotDormantColumnState, PivotResultFocusPosition, PivotState } from './pivot';
import type { SourceRowAddress } from './rows';
import type { DisplayNodeAddress } from '../data/hierarchy/HierarchyTypes';

export type SortDirection = 'asc' | 'desc';

export interface SortModelItem {
    readonly colId: string;
    readonly direction: SortDirection;
}

export type SortModel = readonly Readonly<SortModelItem>[];

export type TextFilterOperator =
    | 'contains'
    | 'notContains'
    | 'equals'
    | 'notEqual'
    | 'startsWith'
    | 'endsWith'
    | 'blank'
    | 'notBlank';

export type ComparableFilterOperator =
    | 'equals'
    | 'notEqual'
    | 'lessThan'
    | 'lessThanOrEqual'
    | 'greaterThan'
    | 'greaterThanOrEqual'
    | 'inRange'
    | 'blank'
    | 'notBlank';

export interface TextColumnFilterModel {
    readonly type: 'text';
    readonly operator: TextFilterOperator;
    readonly value?: string;
}

export interface NumberColumnFilterModel {
    readonly type: 'number';
    readonly operator: ComparableFilterOperator;
    readonly value?: number;
    readonly valueTo?: number;
}

export interface DateColumnFilterModel {
    readonly type: 'date' | 'dateTime';
    readonly operator: ComparableFilterOperator;
    readonly value?: string;
    readonly valueTo?: string;
}

export interface BooleanColumnFilterModel {
    readonly type: 'boolean';
    readonly operator: 'equals' | 'blank' | 'notBlank';
    readonly value?: boolean;
}

export type SimpleColumnFilterModel =
    | TextColumnFilterModel
    | NumberColumnFilterModel
    | DateColumnFilterModel
    | BooleanColumnFilterModel;

export interface CompoundColumnFilterModel {
    readonly type: 'compound';
    readonly operator: 'and' | 'or';
    readonly conditions: readonly Readonly<SimpleColumnFilterModel>[];
}

export type ColumnFilterModel = SimpleColumnFilterModel | CompoundColumnFilterModel;

export type FilterModel = Readonly<Record<string, Readonly<ColumnFilterModel>>>;

export interface PaginationState {
    readonly enabled: boolean;
    readonly page: number;
    readonly pageSize: number;
}

export interface LegacyGridState {
    readonly version: 1;
    readonly sort: SortModel;
    readonly filters: FilterModel;
    readonly quickFilter: string;
    readonly pagination: Readonly<PaginationState>;
}

export interface LegacyGridStatePatch {
    readonly version: 1;
    readonly sort?: SortModel;
    readonly filters?: FilterModel;
    readonly quickFilter?: string;
    readonly pagination?: Readonly<PaginationState>;
}

export interface GridStateV2 extends Omit<LegacyGridState, 'version'> {
    readonly version: 2;
    readonly columns: Readonly<ColumnState>;
}

export interface GridStateV2Patch extends Omit<LegacyGridStatePatch, 'version'> {
    readonly version: 2;
    readonly columns?: Readonly<ColumnState>;
}

export interface GridStateV3 extends Omit<GridStateV2, 'version'> {
    readonly version: 3;
    readonly selection: Readonly<SelectionStateV1>;
}

export interface GridStateV3Patch extends Omit<GridStateV2Patch, 'version'> {
    readonly version: 3;
    readonly selection?: Readonly<SelectionStateV1>;
}

export interface GridStateV4 extends Omit<GridStateV2, 'version'> {
    readonly version: 4;
    readonly hierarchy: Readonly<HierarchyState>;
    readonly selection: Readonly<SelectionState>;
}

export interface GridStateV4Patch extends Omit<GridStateV2Patch, 'version'> {
    readonly version: 4;
    readonly hierarchy?: Readonly<HierarchyState>;
    readonly selection?: Readonly<SelectionState>;
}

export type GridStateFocus =
    | FullWidthFocusPosition
    | RegionFocusPosition
    | PivotResultFocusPosition
    | null;

export type SourceViewFocusPosition =
    | { readonly kind: 'header'; readonly colId: string }
    | {
          readonly kind: 'cell';
          readonly row: Readonly<SourceRowAddress | DisplayNodeAddress>;
          readonly colId: string;
      }
    | FullWidthFocusPosition
    | null;

export interface SuspendedGridViewState {
    readonly columns: Readonly<ColumnState>;
    readonly selection: Readonly<SelectionState>;
    readonly sort: SortModel;
    readonly focus: Readonly<SourceViewFocusPosition>;
}

export interface GridState extends Omit<GridStateV4, 'version' | 'selection'> {
    readonly version: 5;
    readonly selection: Readonly<SelectionState | SelectionStateV3>;
    readonly pivot: Readonly<PivotState>;
    readonly details: Readonly<DetailState>;
    readonly pinnedTotals: false | Readonly<PinnedTotalsOptions>;
    readonly focus: Readonly<GridStateFocus>;
    readonly dormantColumns: readonly Readonly<PivotDormantColumnState>[];
    readonly suspended: Readonly<SuspendedGridViewState> | null;
}

export interface CurrentGridStatePatch extends Partial<Omit<GridState, 'version'>> {
    readonly version: 5;
}

export type GridStatePatch =
    | CurrentGridStatePatch
    | GridStateV4Patch
    | GridStateV3Patch
    | GridStateV2Patch
    | LegacyGridStatePatch;
