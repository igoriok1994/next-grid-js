import type {
    DisplayNode,
    DisplayNodeAddress,
    HierarchyNodeKey,
} from '../data/hierarchy/HierarchyTypes';
import type { GridApi } from './options';
import type { PivotResultCellAddress, PivotResultNode, PivotResultRowAddress } from './pivot';
import type { RowAddress, SourceRowAddress } from './rows';

export type DisplayNodeOrRowAddress = DisplayNodeAddress | RowAddress;
export type RowHeightAddress = DisplayNodeOrRowAddress | SourceRowAddress;

/** Tree fillers still require a loaded-real-node check during preparation. */
export type RealRowAddress =
    | SourceRowAddress
    | {
          readonly kind: 'node';
          readonly key: Readonly<
              | Extract<HierarchyNodeKey, { kind: 'data' }>
              | (Extract<HierarchyNodeKey, { mode: 'tree' }> & { readonly kind: 'branch' })
          >;
      };

export type PinnedRowRegion = 'top' | 'bottom';

export interface PinnedRow<T extends object> {
    readonly id: string;
    readonly data: T;
}

export interface RegionRowAddress {
    readonly kind: 'pinned';
    readonly region: PinnedRowRegion;
    readonly id: string;
}

export interface PinnedTotalsOptions {
    readonly group?: PinnedRowRegion;
    readonly grand?: PinnedRowRegion;
    readonly placement: 'copy' | 'move';
}

export interface RegionTotalAddress {
    readonly kind: 'pinnedTotal';
    readonly region: PinnedRowRegion;
    readonly owner:
        | Readonly<
              DisplayNodeAddress & {
                  readonly key: HierarchyNodeKey & { readonly kind: 'groupTotal' | 'grandTotal' };
              }
          >
        | Readonly<
              PivotResultRowAddress & {
                  readonly key: PivotResultRowAddress['key'] & {
                      readonly totalKind: 'groupTotal' | 'grandTotal';
                  };
              }
          >;
}

export interface PinnedRowsMetadata {
    readonly top: readonly Readonly<RegionRowAddress | RegionTotalAddress>[];
    readonly bottom: readonly Readonly<RegionRowAddress | RegionTotalAddress>[];
    readonly pinnedTotals: false | Readonly<PinnedTotalsOptions>;
    readonly revision: number;
}

/** Display-only addresses do not widen source mutation/selection operands. */
export type DisplayRowAddress =
    | DisplayNodeOrRowAddress
    | SourceRowAddress
    | RegionRowAddress
    | RegionTotalAddress
    | PivotResultRowAddress;

export type LayoutCellAddress =
    | {
          readonly row: Readonly<Exclude<DisplayRowAddress, PivotResultRowAddress>>;
          readonly colId: string;
      }
    | PivotResultCellAddress;

export type RowLayoutSlot =
    | {
          readonly kind: 'row';
          readonly address: Readonly<
              DisplayNodeOrRowAddress | SourceRowAddress | PivotResultRowAddress
          >;
      }
    | { readonly kind: 'detail'; readonly parent: Readonly<RealRowAddress> };

export interface FullWidthFocusPosition {
    readonly kind: 'fullWidth';
    readonly row: Readonly<RealRowAddress>;
    readonly preferredColId: string | null;
}

export interface RegionFocusPosition {
    readonly kind: 'region';
    readonly row: Readonly<RegionRowAddress | RegionTotalAddress>;
    readonly colId: string;
}

export interface RowHeightBounds {
    readonly minHeight?: number;
    readonly maxHeight?: number;
}

export interface DataRowHeightParams<T extends object> {
    readonly kind: 'data';
    readonly data: T;
    readonly sourceIndex: number;
    readonly dataVersion: number;
}

export interface RealRowParams<T extends object> extends DataRowHeightParams<T> {
    readonly address: Readonly<RowHeightAddress>;
}

export type HeightParams<T extends object> =
    | (DataRowHeightParams<T> & { readonly address: Readonly<RowHeightAddress> })
    | {
          readonly kind: 'pinned';
          readonly address: Readonly<RegionRowAddress>;
          readonly data: T;
          readonly dataVersion: number;
      }
    | ({ readonly kind: 'synthetic' } & (
          | {
                readonly address: Readonly<DisplayNodeAddress>;
                readonly node: Readonly<Exclude<DisplayNode<T>, { readonly hasData: true }>>;
                readonly region?: Readonly<RegionTotalAddress>;
            }
          | {
                readonly address: Readonly<PivotResultRowAddress>;
                readonly node: Readonly<PivotResultNode>;
                readonly region?: Readonly<RegionTotalAddress>;
            }
      ));

export type RowHeightCallback<T extends object> = (
    params: Readonly<HeightParams<T>>,
) => number | undefined;

export interface RowHeightOptions<T extends object> {
    readonly getHeight?: RowHeightCallback<T>;
}

export interface FullWidthParams<T extends object> extends DataRowHeightParams<T> {
    readonly displayIndex: number;
    readonly document: Document;
}

export interface MountedRowContent<T extends object, P = FullWidthParams<T>> {
    readonly element: HTMLElement;
    update?(params: Readonly<P>): void;
    destroy(): void;
}

export interface DetailState {
    readonly version: 1;
    readonly expanded: readonly Readonly<RealRowAddress>[];
}

export interface DetailRendererParams<T extends object> extends RowContentParams<T> {
    readonly signal: AbortSignal;
    readonly registerChild: (child: { destroy(): void }) => () => void;
}

export interface DetailOptions<T extends object> {
    /**
     * Must be cheap and side-effect free. For rows held in memory it may run for rows a few hundred
     * positions beyond the viewport, so that ordinary scrolling does not re-evaluate it every frame.
     */
    readonly isMaster: (params: Readonly<RealRowParams<T>>) => boolean;
    readonly renderer: DetailRenderer<T>;
    readonly estimatedHeight?: number;
    readonly measureHeight?: boolean;
}

/** Synchronous full-width mount context; measured detail remains a separate capability. */
export interface RowContentParams<T extends object> extends RealRowParams<T> {
    readonly displayIndex: number;
    readonly document: Document;
    readonly mountGeneration: number;
    readonly api: GridApi<T>;
}

export interface DetailContentParams<T extends object> extends RowContentParams<T> {
    readonly signal: AbortSignal;
    readonly registerChild: (child: { destroy(): void }) => () => void;
}

export type FullWidthRenderer<T extends object> = (
    params: Readonly<RowContentParams<T>>,
) => MountedRowContent<T, RowContentParams<T>>;

export type DetailRenderer<T extends object> = (
    params: Readonly<DetailContentParams<T>>,
) =>
    | MountedRowContent<T, DetailContentParams<T>>
    | Promise<MountedRowContent<T, DetailContentParams<T>>>;

export interface RealCellAddress {
    readonly row: Readonly<RealRowAddress>;
    readonly colId: string;
}

export interface CellSpan {
    readonly spanId: string;
    readonly anchor: Readonly<RealCellAddress>;
    readonly rows: readonly Readonly<RealRowAddress>[];
    readonly colIds: readonly string[];
}

export type CellSpanSuppressionReason =
    | 'rowMissing'
    | 'columnMissing'
    | 'rowOrder'
    | 'columnOrder'
    | 'partition'
    | 'page'
    | 'sibling'
    | 'detail'
    | 'fullWidth'
    | 'synthetic'
    | 'unloaded'
    | 'sourceEpoch'
    | 'checkbox';

export interface CellSpanState {
    readonly active: readonly string[];
    readonly suppressed: readonly Readonly<{
        spanId: string;
        reason: CellSpanSuppressionReason;
    }>[];
}
