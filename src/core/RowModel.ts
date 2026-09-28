import type { RowNode, RowSource } from '../types';

type RowIdGetter<T> = (row: T, sourceIndex: number) => string;

const MAX_CLIENT_ROW_COUNT = 0xffff_ffff;

export interface RenderableRowModel<T> {
    getDisplayedRowCount(): number;
    getSourceIndex(displayIndex: number): number | undefined;
    getRow(displayIndex: number): T | undefined;
    getDataVersion(): number;
    getMappingVersion(): number;
}

export class ClientSideRowModel<T> implements RenderableRowModel<T> {
    private dataVersion = 0;
    private mappingVersion = 0;
    private acceptedProcessingVersion = 0;
    private displayMapping: Uint32Array | null = null;
    private readonly rows: readonly T[];
    private readonly rowIdGetter?: RowIdGetter<T>;

    constructor(
        rows: readonly T[],
        rowIdGetter?: RowIdGetter<T>,
    ) {
        if (rows.length > MAX_CLIENT_ROW_COUNT) {
            throw new Error(
                `Client row count ${rows.length} exceeds Uint32Array mapping capacity`,
            );
        }
        this.rows = rows;
        this.rowIdGetter = rowIdGetter;
    }

    getSourceRowCount(): number {
        return this.rows.length;
    }

    getDisplayedRowCount(): number {
        return this.displayMapping?.length ?? this.rows.length;
    }

    getSourceRow(sourceIndex: number): T | undefined {
        return isIndexInRange(sourceIndex, this.rows.length)
            ? this.rows[sourceIndex]
            : undefined;
    }

    getRow(displayIndex: number): T | undefined {
        const sourceIndex = this.getSourceIndex(displayIndex);
        return sourceIndex === undefined ? undefined : this.getSourceRow(sourceIndex);
    }

    getRowNode(displayIndex: number): RowNode<T> | undefined {
        const sourceIndex = this.getSourceIndex(displayIndex);
        if (sourceIndex === undefined) return undefined;
        const data = this.getSourceRow(sourceIndex);
        if (data === undefined) return undefined;

        return {
            id: this.rowIdGetter?.(data, sourceIndex) ?? String(sourceIndex),
            data,
            displayIndex,
            sourceIndex,
        };
    }

    getDataVersion(): number {
        return this.dataVersion;
    }

    getMappingVersion(): number {
        return this.mappingVersion;
    }

    getAcceptedProcessingVersion(): number {
        return this.acceptedProcessingVersion;
    }

    isIdentityMapping(): boolean {
        return this.displayMapping === null;
    }

    commitDisplayMapping(
        mapping: Uint32Array | null,
        processingVersion: number,
    ): boolean {
        this.assertProcessingVersion(processingVersion);
        if (processingVersion < this.acceptedProcessingVersion) return false;

        const nextMapping = this.normalizeMapping(mapping);
        const mappingChanged = !mappingsEqual(this.displayMapping, nextMapping);
        if (
            processingVersion === this.acceptedProcessingVersion &&
            mappingChanged
        ) {
            throw new Error(
                `Processing version ${processingVersion} was already accepted with a different mapping`,
            );
        }

        this.acceptedProcessingVersion = processingVersion;
        if (!mappingChanged) return false;

        this.displayMapping = nextMapping;
        this.mappingVersion++;
        return true;
    }

    invalidate(): void {
        this.dataVersion++;
    }

    getSourceIndex(displayIndex: number): number | undefined {
        if (
            !Number.isInteger(displayIndex) ||
            displayIndex < 0 ||
            displayIndex >= this.getDisplayedRowCount()
        ) {
            return undefined;
        }
        return this.displayMapping?.[displayIndex] ?? displayIndex;
    }

    private normalizeMapping(mapping: Uint32Array | null): Uint32Array | null {
        if (mapping === null) return null;

        const seen = new Set<number>();
        let identity = mapping.length === this.rows.length;
        for (let displayIndex = 0; displayIndex < mapping.length; displayIndex++) {
            const sourceIndex = mapping[displayIndex];
            if (sourceIndex >= this.rows.length) {
                throw new Error(
                    `Display mapping source index ${sourceIndex} at display index ${displayIndex} is out of range for ${this.rows.length} rows`,
                );
            }
            if (seen.has(sourceIndex)) {
                throw new Error(`Display mapping contains duplicate source index ${sourceIndex}`);
            }
            seen.add(sourceIndex);
            if (sourceIndex !== displayIndex) identity = false;
        }

        return identity ? null : new Uint32Array(mapping);
    }

    private assertProcessingVersion(version: number): void {
        if (!Number.isSafeInteger(version) || version < 0) {
            throw new Error('Processing version must be a non-negative safe integer');
        }
    }
}

export class DirectRowModel<T> implements RenderableRowModel<T> {
    private dataVersion = 0;
    private readonly source: RowSource<T>;
    private readonly rowIdGetter?: RowIdGetter<T>;

    constructor(
        source: RowSource<T>,
        rowIdGetter?: RowIdGetter<T>,
    ) {
        this.source = source;
        this.rowIdGetter = rowIdGetter;
        assertValidRowCount(source);
    }

    getSourceRowCount(): number {
        return assertValidRowCount(this.source);
    }

    getDisplayedRowCount(): number {
        return this.getSourceRowCount();
    }

    getRow(displayIndex: number): T | undefined {
        if (this.getSourceIndex(displayIndex) === undefined) return undefined;
        return this.source.getRow(displayIndex);
    }

    getSourceIndex(displayIndex: number): number | undefined {
        return isIndexInRange(displayIndex, this.getSourceRowCount())
            ? displayIndex
            : undefined;
    }

    getRowNode(displayIndex: number): RowNode<T> | undefined {
        const data = this.getRow(displayIndex);
        if (data === undefined) return undefined;

        return {
            id:
                this.rowIdGetter?.(data, displayIndex) ??
                this.source.getRowId?.(data, displayIndex) ??
                String(displayIndex),
            data,
            displayIndex,
            sourceIndex: displayIndex,
        };
    }

    getDataVersion(): number {
        return this.dataVersion;
    }

    getMappingVersion(): number {
        return 0;
    }

    getAcceptedProcessingVersion(): number {
        return 0;
    }

    invalidate(): void {
        this.dataVersion++;
    }
}

function assertValidRowCount<T>(source: RowSource<T>): number {
    const count = source.getRowCount();
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('Row source count must be a non-negative safe integer');
    }
    return count;
}

function isIndexInRange(index: number, count: number): boolean {
    return Number.isInteger(index) && index >= 0 && index < count;
}

function mappingsEqual(left: Uint32Array | null, right: Uint32Array | null): boolean {
    if (left === right) return true;
    if (left === null || right === null || left.length !== right.length) return false;
    return left.every((sourceIndex, displayIndex) => sourceIndex === right[displayIndex]);
}
