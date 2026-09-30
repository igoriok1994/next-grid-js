import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PaginationState } from '../src/types.ts';
import {
    DEFAULT_PAGE_SIZE,
    PAGE_SIZE_OPTIONS,
    createPaginationProjection,
} from '../src/core/ClientSidePagination.ts';

function pagination(
    enabled: boolean,
    page: number,
    pageSize: number,
): Readonly<PaginationState> {
    return { enabled, page, pageSize };
}

describe('client pagination projection', () => {
    test('keeps the complete row range when pagination is disabled', () => {
        const input = pagination(false, 7, 25);
        const projection = createPaginationProjection(53, input);

        assert.deepEqual(projection, {
            pagination: { enabled: false, page: 0, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 0,
            windowLength: 53,
        });
        assert.ok(Object.isFrozen(projection));
        assert.ok(Object.isFrozen(projection.pagination));
        assert.notEqual(projection.pagination, input);
    });

    test('projects exact and partial pages with zero-based indices', () => {
        assert.deepEqual(createPaginationProjection(100, pagination(true, 3, 25)), {
            pagination: { enabled: true, page: 3, pageSize: 25 },
            totalRowCount: 100,
            windowStart: 75,
            windowLength: 25,
        });
        assert.deepEqual(createPaginationProjection(53, pagination(true, 2, 25)), {
            pagination: { enabled: true, page: 2, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 50,
            windowLength: 3,
        });
    });

    test('clamps out-of-range and empty results deterministically', () => {
        assert.deepEqual(createPaginationProjection(53, pagination(true, 99, 25)), {
            pagination: { enabled: true, page: 2, pageSize: 25 },
            totalRowCount: 53,
            windowStart: 50,
            windowLength: 3,
        });
        assert.deepEqual(createPaginationProjection(0, pagination(true, 99, 25)), {
            pagination: { enabled: true, page: 0, pageSize: 25 },
            totalRowCount: 0,
            windowStart: 0,
            windowLength: 0,
        });
    });

    test('supports custom sizes and exports immutable presets', () => {
        assert.equal(DEFAULT_PAGE_SIZE, 100);
        assert.deepEqual(PAGE_SIZE_OPTIONS, [25, 50, 100, 250]);
        assert.ok(Object.isFrozen(PAGE_SIZE_OPTIONS));
        assert.deepEqual(createPaginationProjection(40, pagination(true, 1, 17)), {
            pagination: { enabled: true, page: 1, pageSize: 17 },
            totalRowCount: 40,
            windowStart: 17,
            windowLength: 17,
        });
    });

    test('rejects invalid total row counts', () => {
        for (const rowCount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
            assert.throws(
                () => createPaginationProjection(rowCount, pagination(true, 0, 25)),
                /total row count must be a non-negative safe integer/i,
            );
        }
    });
});
