import type { DisplayNodeAddress } from '../data/hierarchy/HierarchyTypes';
import type { RowAddress } from './rows';
import type { FullWidthFocusPosition, RegionFocusPosition } from './layout';
import type {
    PivotResultCellAddress,
    PivotResultColumnAddress,
    PivotResultRowAddress,
    PivotResultFocusPosition,
} from './pivot';

export interface CellAddress {
    readonly row: RowAddress;
    readonly colId: string;
}

export type FocusPosition =
    | PivotResultFocusPosition
    | ({
          readonly kind: 'cell';
          readonly displayIndex: number;
          readonly colId: string;
      } & (
          | { readonly rowId: string | null; readonly node?: never }
          | { readonly node: Readonly<DisplayNodeAddress>; readonly rowId?: never }
      ))
    | { readonly kind: 'header'; readonly colId: string }
    | FullWidthFocusPosition
    | RegionFocusPosition
    | null;

export interface FocusOptions {
    readonly focusDom?: boolean;
    readonly ensureVisible?: boolean;
}

export type ScrollAlignment = 'nearest' | 'start' | 'center' | 'end';

export interface RowSelectionOptions {
    readonly mode: 'single' | 'multiple';
    readonly selectOnRowClick?: boolean;
    readonly showCheckbox?: boolean;
    readonly checkboxPlacement?: 'column' | 'selectionColumn';
    readonly checkboxColId?: string;
    readonly checkboxPinned?: 'start' | 'end';
    readonly retainHiddenSelection?: boolean;
}

export interface CellSelectionOptions {
    readonly mode: 'single' | 'range';
    readonly maxRanges?: number;
}

export type CellKeyV1 =
    | { readonly kind: 'id'; readonly rowId: string; readonly colId: string }
    | {
          readonly kind: 'sourceIndex';
          readonly sourceIndex: number;
          readonly dataEpoch: string;
          readonly colId: string;
      };

export interface RowIndexInterval {
    readonly first: number;
    readonly last: number;
}

export type CellKey =
    | CellKeyV1
    | {
          readonly kind: 'node';
          readonly node: Readonly<DisplayNodeAddress>;
          readonly colId: string;
      };

export type SelectionRowCohortV1 =
    | { readonly kind: 'ids'; readonly rowIds: readonly string[] }
    | {
          readonly kind: 'sourceIntervals';
          readonly dataEpoch: string;
          readonly intervals: readonly Readonly<RowIndexInterval>[];
      };

export type SelectionRowCohort =
    | SelectionRowCohortV1
    | { readonly kind: 'hierarchy'; readonly schemaKey: string };

export interface CellRangeStateV1 {
    readonly rangeId: string;
    readonly rows: Readonly<SelectionRowCohortV1>;
    readonly colIds: readonly string[];
    readonly anchor: Readonly<CellKeyV1>;
    readonly focus: Readonly<CellKeyV1>;
}

export interface CellRangeState extends Omit<CellRangeStateV1, 'rows' | 'anchor' | 'focus'> {
    readonly rows: Readonly<SelectionRowCohort>;
    readonly anchor: Readonly<CellKey>;
    readonly focus: Readonly<CellKey>;
}

export interface SelectionStateV1 {
    readonly version: 1;
    readonly rowIdentity:
        | { readonly kind: 'stable' }
        | {
              readonly kind: 'generated';
              readonly strategy: 'uuid' | 'index';
              readonly dataEpoch: string;
          };
    readonly rowIds: readonly string[];
    readonly ranges: readonly Readonly<CellRangeStateV1>[];
}

export interface SelectionStateV2 extends Omit<SelectionStateV1, 'version' | 'ranges'> {
    readonly version: 2;
    readonly ranges: readonly Readonly<CellRangeState>[];
}

export type SelectionState = SelectionStateV1 | SelectionStateV2;

/** Serialized result namespace; runtime activation requires the pivot interaction owner. */
export interface PivotCellRangeState {
    readonly rangeId: string;
    readonly rows: readonly Readonly<PivotResultRowAddress>[];
    readonly columns: readonly Readonly<PivotResultColumnAddress>[];
    readonly anchor: Readonly<PivotResultCellAddress>;
    readonly focus: Readonly<PivotResultCellAddress>;
}

export interface SelectionStateV3 {
    readonly version: 3;
    readonly ranges: readonly Readonly<PivotCellRangeState>[];
}
