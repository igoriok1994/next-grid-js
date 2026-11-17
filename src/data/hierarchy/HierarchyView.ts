import type { InternalNode, SparseLocation } from './HierarchyIndex';
import type { HierarchyCounts } from './HierarchyTypes';
import type {
    HierarchyState,
    HierarchyNodeKey,
    HierarchyBranchKey,
    DisplayNode,
} from './HierarchyTypes';
import type { HierarchyProjection } from './HierarchyIndex';
import type { PaginationState } from '../../types';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { OwnedRowModel } from '../../model/RowModel';
import type { PinnedTotalsProjection, PinnedTotalRow } from './PinnedTotalsProjection';

export interface HierarchyRow<T extends object> {
    readonly node: Readonly<InternalNode<T>> | Readonly<SparseLocation>;
    readonly level: number;
    readonly expanded: boolean | null;
    readonly childCount: number;
    readonly expandable: boolean;
    readonly availability: 'idle' | 'loading' | 'loaded' | 'error';
}

/** Read-only projection shared by the existing renderer and measurement path. */
export interface HierarchyView<T extends object> {
    getCounts(): Readonly<HierarchyCounts>;
    getDisplayRow(index: number): Readonly<HierarchyRow<T>> | undefined;
    getSourceIndex(index: number): number | undefined;
    getSourceRow(sourceIndex: number): T | undefined;
    getAutoColumnId(): string;
    getHierarchyCellValue(index: number, colId: string, raw: boolean): unknown;
}

/** Structural reads used by shared focus, selection and command reconciliation. */
export interface HierarchyAddressView<T extends object> extends HierarchyView<T> {
    getState(): Readonly<Exclude<HierarchyState, { mode: 'flat' }>>;
    getIndex(): Readonly<HierarchyProjection<T>>;
    getUnprojectedIndex?(): Readonly<HierarchyProjection<T>>;
    getPinnedTotals?(): Readonly<PinnedTotalsProjection<T>> | undefined;
    getPinnedTotalCellValue?(
        row: Readonly<PinnedTotalRow<T>>,
        colId: string,
        raw: boolean,
    ): unknown;
    getPagination(): Readonly<PaginationState>;
    getIdentity(): RowIdentityModel<T>;
    getSourceModel(): OwnedRowModel<T>;
    getSourceDisplayIndex(sourceIndex: number): number | undefined;
    getSourceIndexById?(rowId: string): number | undefined;
    getSourceNodeKey(sourceIndex: number): Readonly<HierarchyNodeKey> | undefined;
    getDisplayNodeKey(index: number): Readonly<HierarchyNodeKey> | undefined;
    getNodeKey(handle: number): Readonly<HierarchyNodeKey> | undefined;
    getNodeDisplayIndex(key: Readonly<HierarchyNodeKey>): number | undefined;
    getNearestVisibleAncestorIndex(key: Readonly<HierarchyNodeKey>): number | undefined;
    hasNode(key: Readonly<HierarchyNodeKey>): boolean;
    getDisplayedRowNode(index: number): Readonly<DisplayNode<T>> | undefined;
    getBranchHandle(key: Readonly<HierarchyBranchKey>): number | undefined;
    isSourceEligible(sourceIndex: number): boolean;
    getEligibleSourceIndices(): IterableIterator<number>;
}
