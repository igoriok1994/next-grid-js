import type { CellSpan, CellSpanState } from '../types/layout';
import { realRowAddressKey, snapshotRealRowAddress } from './RealRowAddress.ts';
import type { FocusRowProjection } from './FocusModel';

const MAX_DECLARATIONS = 1000;
const MAX_ROWS = 100;
const MAX_COLUMNS = 100;
const MAX_RECTANGLE_AREA = 10_000;
const MAX_TOTAL_AREA = 100_000;
const EMPTY_DECLARATIONS: readonly Readonly<CellSpan>[] = Object.freeze([]);
export const EMPTY_CELL_SPAN_STATE: Readonly<CellSpanState> = Object.freeze({
    active: Object.freeze([]),
    suppressed: Object.freeze([]),
});

export type SpanPartition = 'start' | 'center' | 'end';

export interface ProjectedSpan extends CellSpan {
    readonly displayIndex: number;
    readonly lastDisplayIndex: number;
    readonly anchorRow?: Readonly<FocusRowProjection>;
    readonly partition: SpanPartition;
    readonly firstColumn: number;
    readonly lastColumn: number;
    readonly logicalStart: number;
    readonly logicalEnd: number;
}

export interface SpanProjection {
    readonly revision: number;
    readonly retainedRowCapacity: number;
    readonly spans: readonly Readonly<ProjectedSpan>[];
    getIntersectingRectangles(
        firstRow: number,
        lastRow: number,
        partition: SpanPartition,
        firstColumn: number,
        lastColumn: number,
    ): readonly Readonly<ProjectedSpan>[];
    getSpanForCell(displayIndex: number, colId: string): Readonly<ProjectedSpan> | undefined;
    getIntersectingSpans(
        displayIndex: number,
        partition: SpanPartition,
        firstColumn: number,
        lastColumn: number,
    ): readonly Readonly<ProjectedSpan>[];
}

const EMPTY_INTERVALS: readonly Readonly<ProjectedSpan>[] = Object.freeze([]);

export const EMPTY_SPAN_PROJECTION: Readonly<SpanProjection> = Object.freeze({
    revision: 0,
    retainedRowCapacity: 0,
    spans: EMPTY_INTERVALS,
    getSpanForCell: () => undefined,
    getIntersectingSpans: () => EMPTY_INTERVALS,
    getIntersectingRectangles: () => EMPTY_INTERVALS,
});

interface SpanColumnIndex {
    readonly partition: SpanPartition;
    readonly index: number;
}

export function createSpanProjection(
    revision: number,
    spans: readonly Readonly<ProjectedSpan>[],
): Readonly<SpanProjection> {
    if (spans.length === 0) return EMPTY_SPAN_PROJECTION;
    const partitions: Record<SpanPartition, Readonly<ProjectedSpan>[]> = {
        start: [],
        center: [],
        end: [],
    };
    const columns = new Map<string, SpanColumnIndex>();
    for (const span of spans) {
        partitions[span.partition].push(span);
        for (const [offset, colId] of span.colIds.entries()) {
            if (!columns.has(colId))
                columns.set(colId, { partition: span.partition, index: span.firstColumn + offset });
        }
    }
    const ends: Record<SpanPartition, number[]> = { start: [], center: [], end: [] };
    for (const partition of ['start', 'center', 'end'] as const) {
        const intervals = partitions[partition];
        intervals.sort((a, b) => a.displayIndex - b.displayIndex || a.firstColumn - b.firstColumn);
        let end = -1;
        for (const span of intervals)
            ends[partition].push((end = Math.max(end, span.lastDisplayIndex)));
        Object.freeze(intervals);
    }
    const projection: SpanProjection = {
        revision,
        retainedRowCapacity: new Set(
            spans.filter((span) => span.rows.length > 1).map((span) => span.displayIndex),
        ).size,
        spans: Object.freeze([...spans]),
        getSpanForCell(displayIndex, colId) {
            const column = columns.get(colId);
            if (!column) return undefined;
            const intervals = partitions[column.partition];
            const maxima = ends[column.partition];
            for (
                let i = firstRowIntersection(maxima, displayIndex);
                i < intervals.length && intervals[i].displayIndex <= displayIndex;
                i++
            ) {
                const span = intervals[i];
                if (
                    span.lastDisplayIndex >= displayIndex &&
                    span.firstColumn <= column.index &&
                    span.lastColumn >= column.index
                )
                    return span;
            }
            return undefined;
        },
        getIntersectingSpans(displayIndex, partition, firstColumn, lastColumn) {
            return this.getIntersectingRectangles(
                displayIndex,
                displayIndex,
                partition,
                firstColumn,
                lastColumn,
            );
        },
        getIntersectingRectangles(firstRow, lastRow, partition, firstColumn, lastColumn) {
            if (lastRow < firstRow || lastColumn < firstColumn) return EMPTY_INTERVALS;
            const intervals = partitions[partition];
            const maxima = ends[partition];
            const result: Readonly<ProjectedSpan>[] = [];
            for (
                let i = firstRowIntersection(maxima, firstRow);
                i < intervals.length && intervals[i].displayIndex <= lastRow;
                i++
            ) {
                const span = intervals[i];
                if (
                    span.lastDisplayIndex >= firstRow &&
                    span.firstColumn <= lastColumn &&
                    span.lastColumn >= firstColumn
                )
                    result.push(span);
            }
            return result.length ? Object.freeze(result) : EMPTY_INTERVALS;
        },
    };
    return Object.freeze(projection);
}

function firstRowIntersection(maxima: readonly number[], row: number): number {
    let low = 0;
    let high = maxima.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (maxima[middle] < row) low = middle + 1;
        else high = middle;
    }
    return low;
}

export function snapshotCellSpans(
    input: readonly Readonly<CellSpan>[],
): readonly Readonly<CellSpan>[] {
    const entries = readArray(input, 0, MAX_DECLARATIONS, 'Cell spans (maximum 1,000)');
    if (entries.length === 0) return EMPTY_DECLARATIONS;

    let area = 0;
    const ids = new Set<string>();
    const declarations = entries.map((entry) => {
        const fields = readRecord(entry, ['spanId', 'anchor', 'rows', 'colIds']);
        const spanId = readId(fields.spanId, 'Span ID');
        if (ids.has(spanId)) throw new Error(`Duplicate span ID "${spanId}"`);
        ids.add(spanId);

        const rows = readArray(fields.rows, 1, MAX_ROWS, 'Span rows (maximum 100)').map(
            snapshotRealRowAddress,
        );
        const colIds = readArray(fields.colIds, 1, MAX_COLUMNS, 'Span columns (maximum 100)').map(
            (id) => readId(id, 'Span column ID'),
        );
        const rowKeys = rows.map(realRowAddressKey);
        if (new Set(rowKeys).size !== rows.length || new Set(colIds).size !== colIds.length)
            throw new Error(`Span "${spanId}" has duplicate members`);
        const rectangleArea = rows.length * colIds.length;
        if (rectangleArea > MAX_RECTANGLE_AREA)
            throw new Error(`Span "${spanId}" exceeds 10,000 cells`);
        area += rectangleArea;
        if (area > MAX_TOTAL_AREA) throw new Error('Cell spans exceed 100,000 declared cells');

        const anchor = readRecord(fields.anchor, ['row', 'colId']);
        if (
            anchor.colId !== colIds[0] ||
            realRowAddressKey(snapshotRealRowAddress(anchor.row)) !== rowKeys[0]
        ) {
            throw new Error(`Span "${spanId}" anchor must be its first member`);
        }
        return Object.freeze({
            spanId,
            anchor: Object.freeze({ row: rows[0], colId: colIds[0] }),
            rows: Object.freeze(rows),
            colIds: Object.freeze(colIds),
        });
    });
    declarations.sort((a, b) => (a.spanId < b.spanId ? -1 : a.spanId > b.spanId ? 1 : 0));
    return Object.freeze(declarations);
}

export function snapshotColumnSpans(
    input: readonly Readonly<CellSpan>[],
): readonly Readonly<CellSpan>[] {
    const spans = snapshotCellSpans(input);
    if (spans.some(({ rows }) => rows.length !== 1))
        throw new Error('WP9 cell spans must contain exactly one row');
    return spans;
}

function readId(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be nonblank`);
    return value;
}

function readArray(value: unknown, min: number, max: number, label: string): unknown[] {
    if (!Array.isArray(value) || value.length < min || value.length > max)
        throw new Error(`${label} must be an array with ${min}–${max} entries`);
    if (Reflect.ownKeys(value).length !== value.length + 1)
        throw new Error(`${label} must contain only dense array entries`);
    return Array.from({ length: value.length }, (_, index) => readField(value, String(index)));
}

function readRecord(value: unknown, keys: readonly string[]): Readonly<Record<string, unknown>> {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Cell span records must be plain objects');
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        throw new Error('Cell span records must be plain objects');
    if (Reflect.ownKeys(value).length !== keys.length)
        throw new Error('Cell span record has missing or unknown fields');
    return Object.fromEntries(keys.map((key) => [key, readField(value, key)]));
}

function readField(value: object, key: string): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor))
        throw new Error(`Cell span field "${key}" must be a plain own value`);
    return descriptor.value;
}
