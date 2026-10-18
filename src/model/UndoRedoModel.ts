import type { HistoryOptions, HistoryState } from '../types.ts';

export type HistoryDirection = 'undo' | 'redo';

export interface HistoryCost {
    readonly rows: number;
    readonly cells: number;
}

interface HistoryRecord<E extends object> extends HistoryCost {
    readonly value: Readonly<E>;
}

export interface HistoryReplay<E extends object> {
    readonly direction: HistoryDirection;
    readonly version: number;
    readonly record: Readonly<HistoryRecord<E>>;
}

export function normalizeHistoryOptions(
    input: false | HistoryOptions | undefined,
): false | Readonly<Required<HistoryOptions>> {
    if (input === undefined || input === false) return false;
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some(
            (key) => !['maxEntries', 'maxRows', 'maxCells'].includes(String(key)),
        )
    )
        throw new TypeError('Invalid history options');
    const maxEntries = input.maxEntries;
    const maxRows = input.maxRows;
    const maxCells = input.maxCells;
    const options = {
        maxEntries: maxEntries === undefined ? 100 : maxEntries,
        maxRows: maxRows === undefined ? 10_000 : maxRows,
        maxCells: maxCells === undefined ? 10_000 : maxCells,
    };
    for (const key of ['maxEntries', 'maxRows', 'maxCells'] as const)
        if (
            !Number.isSafeInteger(options[key]) ||
            options[key] < 1 ||
            options[key] > (key === 'maxEntries' ? 1000 : 100_000)
        )
            throw new RangeError(`Invalid history ${key} limit`);
    return Object.freeze(options);
}

/** Bounded storage only. The command owner accepts a replay after preparing its data commit. */
export class UndoRedoModel<E extends object> {
    private readonly options: Readonly<Required<HistoryOptions>>;
    private records: Readonly<HistoryRecord<E>>[] = [];
    private position = 0;
    private rows = 0;
    private cells = 0;
    private version = 0;
    private destroyed = false;

    constructor(options: HistoryOptions = {}) {
        const normalized = normalizeHistoryOptions(options);
        if (!normalized) throw new TypeError('History storage requires enabled history options');
        this.options = normalized;
    }

    getState(): Readonly<HistoryState> {
        this.assertActive();
        return Object.freeze({
            enabled: true,
            undoCount: this.position,
            redoCount: this.records.length - this.position,
            retainedRows: this.rows,
            retainedCells: this.cells,
            version: this.version,
        });
    }

    push(value: Readonly<E>, cost: Readonly<HistoryCost>): boolean {
        this.assertActive();
        const rows = cost.rows;
        const cells = cost.cells;
        if (
            !Number.isSafeInteger(rows) ||
            rows < 0 ||
            !Number.isSafeInteger(cells) ||
            cells < 0 ||
            (rows === 0 && cells === 0)
        )
            throw new RangeError('Invalid history retention cost');
        if (rows > this.options.maxRows || cells > this.options.maxCells) {
            this.clear();
            return false;
        }
        for (let index = this.position; index < this.records.length; index++) {
            this.rows -= this.records[index].rows;
            this.cells -= this.records[index].cells;
        }
        this.records.length = this.position;
        this.records.push(Object.freeze({ value, rows, cells }));
        this.rows += rows;
        this.cells += cells;
        while (
            this.records.length > this.options.maxEntries ||
            this.rows > this.options.maxRows ||
            this.cells > this.options.maxCells
        ) {
            const removed = this.records.shift()!;
            this.rows -= removed.rows;
            this.cells -= removed.cells;
        }
        this.position = this.records.length;
        this.version++;
        return true;
    }

    prepare(direction: HistoryDirection): Readonly<HistoryReplay<E>> | null {
        this.assertActive();
        if (direction !== 'undo' && direction !== 'redo')
            throw new TypeError('Invalid history direction');
        const index = direction === 'undo' ? this.position - 1 : this.position;
        const record = this.records[index];
        return record ? Object.freeze({ direction, version: this.version, record }) : null;
    }

    accept(replay: Readonly<HistoryReplay<E>>): void {
        this.assertActive();
        const current = this.prepare(replay.direction);
        if (!current || current.record !== replay.record || current.version !== replay.version)
            throw new Error('Stale history replay');
        this.position += replay.direction === 'undo' ? -1 : 1;
        this.version++;
    }

    clear(): boolean {
        this.assertActive();
        if (!this.records.length) return false;
        this.records.length = 0;
        this.position = 0;
        this.rows = 0;
        this.cells = 0;
        this.version++;
        return true;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.clear();
        this.destroyed = true;
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('History storage is destroyed');
    }
}
