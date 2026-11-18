import type { CellAddress, FillOptions, FillRange } from '../../types.ts';
import type { ClipboardTargetContext } from '../clipboard/ClipboardTargets.ts';

type Context = Pick<
    ClipboardTargetContext,
    'columns' | 'rowCount' | 'getDisplayIndexById' | 'getSourceIndex' | 'assertCellRows' | 'spans'
>;

export interface FillSelection {
    readonly start: Readonly<{ displayIndex: number; colId: string }>;
    readonly end: Readonly<{ displayIndex: number; colId: string }>;
}
interface Sample {
    readonly sourceIndex: number;
    readonly colId: string;
    readonly covered?: boolean;
}
export interface FillPlan {
    readonly source: readonly Readonly<Sample>[];
    readonly targets: readonly Readonly<{ cell: Readonly<CellAddress>; sample: number }>[];
}

export function normalizeFillOptions(
    input: false | FillOptions | undefined,
): false | Readonly<Required<FillOptions>> {
    if (input === false || input === undefined) return false;
    fields(input, ['maxCells', 'showHandle']);
    const cells = input.maxCells;
    const handle = input.showHandle;
    const maxCells = cells === undefined ? 10_000 : cells;
    const showHandle = handle === undefined ? true : handle;
    if (
        !Number.isSafeInteger(maxCells) ||
        maxCells < 1 ||
        maxCells > 10_000 ||
        typeof showHandle !== 'boolean'
    )
        throw new TypeError('Invalid fill options or limit');
    return Object.freeze({ maxCells, showHandle });
}

export function prepareFillPlan(
    source: Readonly<FillRange>,
    target: Readonly<FillRange>,
    context: Context,
    maxCells: number,
): Readonly<FillPlan> {
    if (!Number.isSafeInteger(maxCells) || maxCells < 1 || maxCells > 10_000)
        throw new RangeError('Invalid fill cell limit');
    fields(source, ['start', 'end']);
    fields(target, ['start', 'end']);
    // Capture all consumer addresses before an ID lookup can invoke consumer code.
    const addresses = [source.start, source.end, target.start, target.end].map(snapshotAddress);
    const endpoints = addresses.map((cell) => {
        const row =
            cell.row.rowId === undefined
                ? cell.row.displayIndex
                : context.getDisplayIndexById(cell.row.rowId);
        const column = context.columns.indexOf(cell.colId);
        if (row === undefined || row < 0 || row >= context.rowCount || column < 0)
            throw new RangeError('Fill endpoint is outside visible current-page bounds');
        return { row, column };
    });
    const rectangle = (
        first: number,
    ): { top: number; bottom: number; left: number; right: number } => ({
        top: Math.min(endpoints[first].row, endpoints[first + 1].row),
        bottom: Math.max(endpoints[first].row, endpoints[first + 1].row),
        left: Math.min(endpoints[first].column, endpoints[first + 1].column),
        right: Math.max(endpoints[first].column, endpoints[first + 1].column),
    });
    const s = rectangle(0);
    const t = rectangle(2);
    if (t.top > s.top || t.bottom < s.bottom || t.left > s.left || t.right < s.right)
        throw new RangeError('Fill target must contain its source rectangle');
    if (t.bottom - t.top + 1 > maxCells / (t.right - t.left + 1))
        throw new RangeError('Fill cell limit exceeded');
    if (context.spans?.revision) {
        for (const { top, bottom, left, right } of [s, t]) {
            const columns = new Set(context.columns.slice(left, right + 1));
            for (let row = top; row <= bottom; row++) {
                for (const colId of columns) {
                    const span = context.spans.getSpanForCell(row, colId);
                    if (
                        span &&
                        (span.displayIndex < top ||
                            span.lastDisplayIndex > bottom ||
                            !span.colIds.every((id) => columns.has(id)))
                    )
                        throw new Error(`Partial fill of cell span "${span.spanId}"`);
                }
            }
        }
    }
    context.assertCellRows?.(t.top, t.bottom);
    // Validate the whole target before reading sample values or invoking any setters.
    for (let row = t.top; row <= t.bottom; row++)
        if (context.getSourceIndex(row) === undefined)
            throw new Error('Fill target row is unavailable or synthetic');
    const samples: Readonly<Sample>[] = [];
    const targets: { cell: Readonly<CellAddress>; sample: number }[] = [];
    const height = s.bottom - s.top + 1;
    const width = s.right - s.left + 1;
    for (let row = s.top; row <= s.bottom; row++) {
        const sourceIndex = context.getSourceIndex(row);
        if (sourceIndex === undefined) throw new Error('Fill source row is unavailable');
        for (let col = s.left; col <= s.right; col++) {
            const colId = context.columns[col];
            const span = context.spans?.getSpanForCell(row, colId);
            samples.push(
                Object.freeze(
                    span && (span.anchor.colId !== colId || span.displayIndex !== row)
                        ? { sourceIndex, colId, covered: true }
                        : { sourceIndex, colId },
                ),
            );
        }
    }
    const modulo = (value: number, size: number): number => ((value % size) + size) % size;
    for (let row = t.top; row <= t.bottom; row++)
        for (let col = t.left; col <= t.right; col++) {
            if (row >= s.top && row <= s.bottom && col >= s.left && col <= s.right) continue;
            targets.push(
                Object.freeze({
                    cell: Object.freeze({
                        row: Object.freeze({ displayIndex: row }),
                        colId: context.columns[col],
                    }),
                    sample: modulo(row - s.top, height) * width + modulo(col - s.left, width),
                }),
            );
        }
    return Object.freeze({ source: Object.freeze(samples), targets: Object.freeze(targets) });
}

function fields(input: unknown, allowed: readonly string[]): asserts input is object {
    if (
        !input ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !allowed.includes(key))
    )
        throw new TypeError('Invalid fill record fields');
}

function snapshotAddress(input: Readonly<CellAddress>): Readonly<CellAddress> {
    fields(input, ['row', 'colId']);
    const row = input.row;
    const colId = input.colId;
    fields(row, ['rowId', 'displayIndex']);
    const rowId = row.rowId;
    const displayIndex = row.displayIndex;
    if (
        typeof colId !== 'string' ||
        !colId.trim() ||
        Reflect.ownKeys(row).length !== 1 ||
        (rowId === undefined) === (displayIndex === undefined) ||
        (rowId !== undefined && (typeof rowId !== 'string' || !rowId.trim())) ||
        (displayIndex !== undefined && (!Number.isSafeInteger(displayIndex) || displayIndex < 0))
    )
        throw new TypeError('Invalid fill cell address');
    return Object.freeze({
        colId,
        row: Object.freeze(rowId === undefined ? { displayIndex: displayIndex! } : { rowId }),
    });
}
