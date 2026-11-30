import type { CellRangeState, CellValueChange, FocusPosition } from '../../types.ts';
import type { HierarchyNodeKey } from '../hierarchy/HierarchyTypes';
import type { ProjectedSpan, SpanProjection } from '../../model/SpanIndex';
import { realRowAddressKey } from '../../model/RealRowAddress.ts';

export interface ClipboardTargetContext {
    readonly spans?: Readonly<SpanProjection>;
    readonly columns: readonly string[];
    readonly rowCount: number;
    readonly dataEpoch: string;
    readonly ranges: readonly Readonly<CellRangeState>[];
    readonly focus: Readonly<FocusPosition>;
    /** Whole display rows, every column. When set, `ranges` and `focus` are not read. */
    readonly rows?: readonly number[];
    readonly getSourceIndex: (displayIndex: number) => number | undefined;
    readonly getDisplayIndexById: (id: string) => number | undefined;
    readonly assertCellRows?: (first: number, last: number) => void;
    readonly hierarchy?: Readonly<{
        schemaKey: string;
        getDisplayIndex: (key: Readonly<HierarchyNodeKey>) => number | undefined;
        isSynthetic: (displayIndex: number) => boolean;
    }>;
}
export interface ClipboardCell {
    readonly displayIndex: number;
    readonly sourceIndex: number | undefined;
    readonly colId: string;
    readonly row: number;
    readonly column: number;
}
export interface ClipboardTargets {
    readonly rows: readonly number[];
    readonly columns: readonly string[];
    readonly cells: readonly Readonly<ClipboardCell>[];
}

function assertLimit(maxCells: number): void {
    if (!Number.isSafeInteger(maxCells) || maxCells < 1 || maxCells > 10_000)
        throw new RangeError('Invalid clipboard cell limit');
}

/** Logical addresses only: no raw rows, DOM, value callbacks or retained owner closures. */
export function prepareClipboardTargets(
    context: ClipboardTargetContext,
    maxCells: number,
    expandSpans = false,
): Readonly<ClipboardTargets> | null {
    assertLimit(maxCells);
    if (!context.columns.length || !context.rowCount) return null;
    if (context.ranges.length > 64) throw new RangeError('Clipboard range limit exceeded');
    const available = new Set(context.columns);
    const members = new Map<number, Set<string>>();
    const selectedColumns = new Set<string>();
    const expanded =
        expandSpans && context.spans?.revision ? new Set<Readonly<ProjectedSpan>>() : undefined;
    let count = 0;
    const add = (
        displayIndex: number | undefined,
        columns: readonly string[],
        expand = expandSpans,
    ): void => {
        if (
            displayIndex === undefined ||
            !Number.isSafeInteger(displayIndex) ||
            displayIndex < 0 ||
            displayIndex >= context.rowCount
        )
            return;
        context.assertCellRows?.(displayIndex, displayIndex);
        let row = members.get(displayIndex);
        if (!row) {
            row = new Set();
            members.set(displayIndex, row);
        }
        const addColumn = (colId: string): void => {
            if (!row!.has(colId)) {
                if (++count > maxCells) throw new RangeError('Clipboard cell limit exceeded');
                row!.add(colId);
                selectedColumns.add(colId);
            }
        };
        for (const colId of columns) {
            const span = expand ? context.spans?.getSpanForCell(displayIndex, colId) : undefined;
            if (span) {
                if (!expanded!.has(span)) {
                    expanded!.add(span);
                    for (let rank = span.displayIndex; rank <= span.lastDisplayIndex; rank++)
                        add(rank, span.colIds, false);
                }
            } else addColumn(colId);
        }
    };
    if (context.rows) {
        if (context.rows.length > maxCells / context.columns.length)
            throw new RangeError('Clipboard cell limit exceeded');
        for (const displayIndex of context.rows) add(displayIndex, context.columns);
    } else if (!context.ranges.length) {
        const focus = context.focus;
        if (focus?.kind !== 'cell' || !available.has(focus.colId)) return null;
        add(focus.node ? context.hierarchy?.getDisplayIndex(focus.node.key) : focus.displayIndex, [
            focus.colId,
        ]);
    } else
        for (const range of context.ranges) {
            const columns = range.colIds.filter((id) => available.has(id));
            if (!columns.length) continue;
            if (range.rows.kind === 'ids') {
                for (const id of range.rows.rowIds) add(context.getDisplayIndexById(id), columns);
            } else if (range.rows.kind === 'sourceIntervals') {
                if (range.rows.dataEpoch !== context.dataEpoch) continue;
                for (const interval of range.rows.intervals) {
                    const first = Math.max(0, interval.first);
                    const last = Math.min(context.rowCount - 1, interval.last);
                    if (last - first + 1 > maxCells / columns.length)
                        throw new RangeError('Clipboard cell limit exceeded');
                    for (let index = first; index <= last; index++) add(index, columns);
                }
            } else {
                const hierarchy = context.hierarchy;
                if (!hierarchy || hierarchy.schemaKey !== range.rows.schemaKey)
                    throw new Error('Clipboard hierarchy schema mismatch');
                if (range.anchor.kind !== 'node' || range.focus.kind !== 'node')
                    throw new Error('Clipboard hierarchy requires structural endpoints');
                const a = hierarchy.getDisplayIndex(range.anchor.node.key);
                const b = hierarchy.getDisplayIndex(range.focus.node.key);
                if (a === undefined || b === undefined) continue;
                const first = Math.min(a, b);
                const last = Math.max(a, b);
                if (last - first + 1 > maxCells / columns.length)
                    throw new RangeError('Clipboard cell limit exceeded');
                for (let index = first; index <= last; index++) add(index, columns);
            }
        }
    if (!count) return null;
    const rows = Array.from(members.keys()).sort((left, right) => left - right);
    const columns = context.columns.filter((id) => selectedColumns.has(id));
    if (rows.length > maxCells / columns.length)
        throw new RangeError('Clipboard matrix area limit exceeded');
    const cells: Readonly<ClipboardCell>[] = [];
    rows.forEach((displayIndex, row) => {
        const sourceIndex = context.getSourceIndex(displayIndex);
        if (sourceIndex === undefined && !context.hierarchy?.isSynthetic(displayIndex))
            throw new Error('Clipboard row unavailable');
        columns.forEach((colId, column) => {
            if (members.get(displayIndex)!.has(colId))
                cells.push(Object.freeze({ displayIndex, sourceIndex, colId, row, column }));
        });
    });
    return Object.freeze({
        rows: Object.freeze(rows),
        columns: Object.freeze(columns),
        cells: Object.freeze(cells),
    });
}

export function preparePasteChanges(
    targets: Readonly<ClipboardTargets>,
    matrix: readonly (readonly string[])[],
    context: ClipboardTargetContext,
    maxCells: number,
): readonly Readonly<CellValueChange>[] {
    assertLimit(maxCells);
    const height = matrix.length;
    const width = matrix[0]?.length ?? 0;
    if (!height || !width || matrix.some((row) => row.length !== width))
        throw new Error('Invalid clipboard matrix shape');
    if (height > maxCells / width) throw new RangeError('Clipboard cell limit exceeded');
    const change = (
        displayIndex: number,
        colId: string,
        newValue: string,
    ): Readonly<CellValueChange> => {
        return Object.freeze({
            cell: Object.freeze({ row: Object.freeze({ displayIndex }), colId }),
            newValue,
        });
    };
    const complete = (
        changes: readonly Readonly<CellValueChange>[],
    ): readonly Readonly<CellValueChange>[] => {
        const normalized = normalizeSpanWriteChanges(changes, context.spans);
        if (context.assertCellRows) {
            for (const item of normalized) {
                const index = item.cell.row.displayIndex!;
                context.assertCellRows(index, index);
            }
        }
        return Object.freeze(normalized);
    };
    if (height === 1 && width === 1)
        return complete(
            targets.cells.map((cell) => change(cell.displayIndex, cell.colId, matrix[0][0])),
        );
    if (targets.cells.length === 1) {
        const start = targets.cells[0];
        const column = context.columns.indexOf(start.colId);
        if (
            column < 0 ||
            column + width > context.columns.length ||
            start.displayIndex + height > context.rowCount
        )
            throw new RangeError('Clipboard paste exceeds current-page bounds');
        const changes: Readonly<CellValueChange>[] = [];
        for (let row = 0; row < height; row++)
            for (let col = 0; col < width; col++)
                changes.push(
                    change(
                        start.displayIndex + row,
                        context.columns[column + col],
                        matrix[row][col],
                    ),
                );
        return complete(changes);
    }
    if (height !== targets.rows.length || width !== targets.columns.length)
        throw new Error('Clipboard matrix shape does not match selection');
    return complete(
        targets.cells.map((cell) =>
            change(cell.displayIndex, cell.colId, matrix[cell.row][cell.column]),
        ),
    );
}

export function normalizeSpanWriteChanges(
    changes: readonly Readonly<CellValueChange>[],
    projection?: Readonly<SpanProjection>,
): readonly Readonly<CellValueChange>[] {
    if (!projection?.revision) return changes;
    const grouped = new Map<Readonly<ProjectedSpan>, Map<string, Readonly<CellValueChange>>>();
    const targets: Readonly<CellValueChange>[] = [];
    for (const change of changes) {
        const { row, colId } = change.cell;
        const span =
            row.displayIndex === undefined
                ? undefined
                : projection.getSpanForCell(row.displayIndex, colId);
        if (!span) {
            targets.push(change);
            continue;
        }
        let members = grouped.get(span);
        if (!members) {
            members = new Map();
            grouped.set(span, members);
        }
        const key = spanMemberKey(span, row.displayIndex!, colId);
        if (members.has(key)) throw new Error(`Duplicate write to cell span "${span.spanId}"`);
        members.set(key, change);
        if (colId === span.anchor.colId && row.displayIndex === span.displayIndex)
            targets.push(change);
    }
    for (const [span, members] of grouped) {
        const anchorKey = spanMemberKey(span, span.displayIndex, span.anchor.colId);
        const anchor = members.get(anchorKey);
        if (!anchor || members.size !== span.colIds.length * span.rows.length)
            throw new Error(`Partial write to cell span "${span.spanId}"`);
        for (const [id, item] of members) {
            if (id === anchorKey || item.newValue == null || item.newValue === '') continue;
            if (!Object.is(item.newValue, anchor.newValue))
                throw new Error(`Conflicting values for cell span "${span.spanId}"`);
        }
    }
    return Object.freeze(targets);
}

function spanMemberKey(span: Readonly<ProjectedSpan>, row: number, colId: string): string {
    return JSON.stringify([realRowAddressKey(span.rows[row - span.displayIndex]), colId]);
}
