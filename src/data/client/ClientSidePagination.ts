import type { PaginationState } from '../../types';

export const DEFAULT_PAGE_SIZE = 100;
export const PAGE_SIZE_OPTIONS: readonly number[] = Object.freeze([25, 50, 100, 250]);

export interface PaginationProjection {
    readonly pagination: Readonly<PaginationState>;
    readonly totalRowCount: number;
    readonly windowStart: number;
    readonly windowLength: number;
}

export function createPaginationProjection(
    totalRowCount: number,
    pagination: Readonly<PaginationState>,
): Readonly<PaginationProjection> {
    if (!Number.isSafeInteger(totalRowCount) || totalRowCount < 0) {
        throw new Error('Pagination total row count must be a non-negative safe integer');
    }

    if (!pagination.enabled) {
        return freezeProjection(
            { ...pagination, page: 0 },
            totalRowCount,
            0,
            totalRowCount,
        );
    }

    const pageCount = Math.max(1, Math.ceil(totalRowCount / pagination.pageSize));
    const page = Math.min(pagination.page, pageCount - 1);
    const windowStart = page * pagination.pageSize;
    const windowLength = Math.min(pagination.pageSize, totalRowCount - windowStart);
    return freezeProjection(
        { ...pagination, page },
        totalRowCount,
        windowStart,
        windowLength,
    );
}

function freezeProjection(
    pagination: PaginationState,
    totalRowCount: number,
    windowStart: number,
    windowLength: number,
): Readonly<PaginationProjection> {
    return Object.freeze({
        pagination: Object.freeze(pagination),
        totalRowCount,
        windowStart,
        windowLength,
    });
}
