import type { RowNode, RowSource } from '../types';

type RowIdGetter<T> = (row: T, index: number) => string;

export class ArrayRowSource<T> implements RowSource<T> {
    private readonly rows: readonly T[];
    private readonly rowIdGetter?: RowIdGetter<T>;

    constructor(
        rows: readonly T[],
        rowIdGetter?: RowIdGetter<T>,
    ) {
        this.rows = rows;
        this.rowIdGetter = rowIdGetter;
    }

    getRowCount(): number {
        return this.rows.length;
    }

    getRow(index: number): T | undefined {
        return Number.isInteger(index) && index >= 0 ? this.rows[index] : undefined;
    }

    getRowId(row: T, index: number): string {
        return this.rowIdGetter?.(row, index) ?? String(index);
    }
}

export class RowModel<T> {
    private dataVersion = 0;
    private source: RowSource<T>;
    private readonly rowIdGetter?: RowIdGetter<T>;

    constructor(
        source: RowSource<T>,
        rowIdGetter?: RowIdGetter<T>,
    ) {
        this.source = source;
        this.rowIdGetter = rowIdGetter;
        this.assertValidRowCount();
    }

    getRowCount(): number {
        return this.assertValidRowCount();
    }

    getRow(index: number): T | undefined {
        if (!Number.isInteger(index) || index < 0 || index >= this.getRowCount()) {
            return undefined;
        }
        return this.source.getRow(index);
    }

    getRowNode(index: number): RowNode<T> | undefined {
        const data = this.getRow(index);
        if (data === undefined) return undefined;

        return {
            id: this.rowIdGetter?.(data, index) ?? this.source.getRowId?.(data, index) ?? String(index),
            data,
            index,
        };
    }

    getDataVersion(): number {
        return this.dataVersion;
    }

    replaceSource(source: RowSource<T>): void {
        this.assertValidRowCount(source);
        this.source = source;
        this.dataVersion++;
    }

    invalidate(): void {
        this.dataVersion++;
    }

    private assertValidRowCount(source: RowSource<T> = this.source): number {
        const count = source.getRowCount();
        if (!Number.isSafeInteger(count) || count < 0) {
            throw new Error('Row source count must be a non-negative safe integer');
        }
        return count;
    }
}
