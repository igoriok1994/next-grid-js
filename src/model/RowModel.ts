import type { RowNode, RowSource } from '../types';

type RowIdGetter<T extends object> = (row: T, sourceIndex: number) => string;

const MAX_CLIENT_ROW_COUNT = 0xffff_ffff;

export interface RenderableRowModel<T extends object> {
    getSourceRowCount(): number;
    getDisplayedRowCount(): number;
    getTotalRowCount(): number;
    getSourceIndex(displayIndex: number): number | undefined;
    getRow(displayIndex: number): T | undefined;
    getDataVersion(): number;
    getMappingVersion(): number;
    getRowStatus?(displayIndex: number): 'idle' | 'loading' | 'loaded' | 'error';
}

/** Non-client strategies expose only available source rows, never eager materialization. */
export interface SourceRowModel<T extends object> extends RenderableRowModel<T> {
    getSourceRow(sourceIndex: number): T | undefined;
    getDisplayIndex(sourceIndex: number): number | undefined;
    getRowNode(displayIndex: number): RowNode<T> | undefined;
    setIdentityGetter(getter: RowIdGetter<T> | undefined): void;
    hasRowIdProvider(): boolean;
    getProvidedRowId(row: T, sourceIndex: number): string | undefined;
    hasRowIdLookup(): boolean;
    getSourceIndexById(id: string): number | undefined;
    getAcceptedRowId?(sourceIndex: number): string | undefined;
    /** Changes when previously issued source coordinates may name another row. */
    getSourceIdentityRevision?(): number;
    getAcceptedProcessingVersion(): number;
    invalidate(): void;
}

export type OwnedRowModel<T extends object> = ClientSideRowModel<T> | SourceRowModel<T>;

export interface ClientDisplayView {
    readonly mapping: Uint32Array | null;
    readonly totalRowCount: number;
    readonly windowStart: number;
    readonly windowLength: number;
}

type DisplayMappingOwnership = 'borrowed' | 'owned';

export class ClientSideRowModel<T extends object> implements RenderableRowModel<T> {
    private dataVersion = 0;
    private mappingVersion = 0;
    private acceptedProcessingVersion = 0;
    private displayMapping: Uint32Array | null = null;
    private reverseDisplayMapping: Uint32Array | null = null;
    private preparedReverseMappings?: WeakMap<Uint32Array, Uint32Array>;
    private totalRowCount: number;
    private windowStart = 0;
    private windowLength: number;
    private readonly mappingValidationBits: Uint8Array;
    private readonly rows: readonly T[];
    private rowIdGetter?: RowIdGetter<T>;

    constructor(rows: readonly T[], rowIdGetter?: RowIdGetter<T>, initialDataVersion = 0) {
        if (rows.length > MAX_CLIENT_ROW_COUNT) {
            throw new Error(`Client row count ${rows.length} exceeds Uint32Array mapping capacity`);
        }
        if (!Number.isSafeInteger(initialDataVersion) || initialDataVersion < 0)
            throw new Error('Client data version must be a nonnegative safe integer');
        this.dataVersion = initialDataVersion;
        this.rows = rows;
        this.rowIdGetter = rowIdGetter;
        this.mappingValidationBits = new Uint8Array(Math.ceil(rows.length / 8));
        this.totalRowCount = rows.length;
        this.windowLength = rows.length;
    }

    getSourceRowCount(): number {
        return this.rows.length;
    }

    getDisplayedRowCount(): number {
        return this.windowLength;
    }

    getTotalRowCount(): number {
        return this.totalRowCount;
    }

    getSourceRow(sourceIndex: number): T | undefined {
        return isIndexInRange(sourceIndex, this.rows.length) ? this.rows[sourceIndex] : undefined;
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

    setIdentityGetter(getter: RowIdGetter<T> | undefined): void {
        this.rowIdGetter = getter;
    }

    getDisplayIndex(sourceIndex: number): number | undefined {
        return this.getDisplayIndexInWindow(sourceIndex, this.windowStart, this.windowLength);
    }

    /** Query a prepared page against the accepted mapping without allocating a new mapping. */
    getDisplayIndexInWindow(
        sourceIndex: number,
        windowStart: number,
        windowLength: number,
    ): number | undefined {
        if (windowLength === 0 || !isIndexInRange(sourceIndex, this.rows.length)) return undefined;
        let rank = sourceIndex;
        if (this.displayMapping !== null) {
            if (this.reverseDisplayMapping === null) {
                this.reverseDisplayMapping = this.reverseMapping(this.displayMapping);
            }
            rank = this.reverseDisplayMapping[sourceIndex];
        }
        return rank < windowStart || rank >= windowStart + windowLength
            ? undefined
            : rank - windowStart;
    }

    /** Index the command-owned display mapping without reading source rows. */
    getRankInPreparedView(
        sourceIndex: number,
        view: Readonly<ClientDisplayView>,
    ): number | undefined {
        if (!isIndexInRange(sourceIndex, this.rows.length)) return undefined;
        if (!view.mapping) return sourceIndex;
        this.preparedReverseMappings ??= new WeakMap();
        let reverse = this.preparedReverseMappings.get(view.mapping);
        if (!reverse) {
            reverse = this.reverseMapping(view.mapping);
            this.preparedReverseMappings.set(view.mapping, reverse);
        }
        const rank = reverse[sourceIndex];
        return rank === 0xffff_ffff ? undefined : rank;
    }

    private reverseMapping(mapping: Uint32Array): Uint32Array {
        const reverse = new Uint32Array(this.rows.length);
        reverse.fill(0xffff_ffff);
        for (let index = 0; index < mapping.length; index++) reverse[mapping[index]] = index;
        return reverse;
    }

    getProcessedSourceIndex(rank: number): number | undefined {
        if (!isIndexInRange(rank, this.totalRowCount)) return undefined;
        return this.displayMapping?.[rank] ?? rank;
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

    commitDisplayView(
        view: Readonly<ClientDisplayView>,
        processingVersion: number,
        ownership: DisplayMappingOwnership = 'borrowed',
    ): boolean {
        this.assertProcessingVersion(processingVersion);
        this.assertMappingOwnership(ownership);
        if (processingVersion < this.acceptedProcessingVersion) return false;

        const nextMapping = this.normalizeMapping(view.mapping, ownership);
        const expectedTotalRowCount = nextMapping?.length ?? this.rows.length;
        if (!Number.isSafeInteger(view.totalRowCount) || view.totalRowCount < 0) {
            throw new Error('Display view total row count must be a non-negative safe integer');
        }
        if (view.totalRowCount !== expectedTotalRowCount) {
            const basis =
                nextMapping === null
                    ? `source row count ${this.rows.length}`
                    : `mapping length ${nextMapping.length}`;
            throw new Error(
                `Display view total row count ${view.totalRowCount} does not match ${basis}`,
            );
        }
        this.assertDisplayWindow(view.windowStart, view.windowLength, view.totalRowCount);

        const viewChanged =
            !mappingsEqual(this.displayMapping, nextMapping) ||
            this.totalRowCount !== view.totalRowCount ||
            this.windowStart !== view.windowStart ||
            this.windowLength !== view.windowLength;
        if (processingVersion === this.acceptedProcessingVersion && viewChanged) {
            throw new Error(
                `Processing version ${processingVersion} was already accepted with a different display view`,
            );
        }

        this.acceptedProcessingVersion = processingVersion;
        if (!viewChanged) return false;

        if (!mappingsEqual(this.displayMapping, nextMapping))
            this.reverseDisplayMapping = nextMapping
                ? (this.preparedReverseMappings?.get(nextMapping) ?? null)
                : null;
        this.displayMapping = nextMapping;
        this.totalRowCount = view.totalRowCount;
        this.windowStart = view.windowStart;
        this.windowLength = view.windowLength;
        this.mappingVersion++;
        return true;
    }

    commitPaginationWindow(
        windowStart: number,
        windowLength: number,
        processingVersion: number,
    ): boolean {
        this.assertProcessingVersion(processingVersion);
        if (processingVersion < this.acceptedProcessingVersion) return false;
        this.assertDisplayWindow(windowStart, windowLength, this.totalRowCount);

        const viewChanged = this.windowStart !== windowStart || this.windowLength !== windowLength;
        if (processingVersion === this.acceptedProcessingVersion && viewChanged) {
            throw new Error(
                `Processing version ${processingVersion} was already accepted with a different display view`,
            );
        }

        this.acceptedProcessingVersion = processingVersion;
        if (!viewChanged) return false;
        this.windowStart = windowStart;
        this.windowLength = windowLength;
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
        const baseDisplayIndex = this.windowStart + displayIndex;
        return this.displayMapping?.[baseDisplayIndex] ?? baseDisplayIndex;
    }

    private normalizeMapping(
        mapping: Uint32Array | null,
        ownership: DisplayMappingOwnership,
    ): Uint32Array | null {
        if (mapping === null) return null;

        this.mappingValidationBits.fill(0);
        let identity = mapping.length === this.rows.length;
        for (let displayIndex = 0; displayIndex < mapping.length; displayIndex++) {
            const sourceIndex = mapping[displayIndex];
            if (sourceIndex >= this.rows.length) {
                throw new Error(
                    `Display mapping source index ${sourceIndex} at display index ${displayIndex} is out of range for ${this.rows.length} rows`,
                );
            }
            const byteIndex = sourceIndex >>> 3;
            const bitMask = 1 << (sourceIndex & 7);
            if ((this.mappingValidationBits[byteIndex] & bitMask) !== 0) {
                throw new Error(`Display mapping contains duplicate source index ${sourceIndex}`);
            }
            this.mappingValidationBits[byteIndex] |= bitMask;
            if (sourceIndex !== displayIndex) identity = false;
        }

        if (identity) return null;
        return ownership === 'owned' ? mapping : new Uint32Array(mapping);
    }

    private assertProcessingVersion(version: number): void {
        if (!Number.isSafeInteger(version) || version < 0) {
            throw new Error('Processing version must be a non-negative safe integer');
        }
    }

    private assertDisplayWindow(
        windowStart: number,
        windowLength: number,
        totalRowCount: number,
    ): void {
        if (
            !Number.isSafeInteger(windowStart) ||
            !Number.isSafeInteger(windowLength) ||
            windowStart < 0 ||
            windowLength < 0 ||
            windowStart > totalRowCount ||
            windowLength > totalRowCount - windowStart
        ) {
            throw new Error(
                `Display view window ${windowStart}:${windowLength} is out of range for ${totalRowCount} rows`,
            );
        }
    }

    private assertMappingOwnership(ownership: DisplayMappingOwnership): void {
        if (ownership !== 'borrowed' && ownership !== 'owned') {
            throw new Error(`Unknown display mapping ownership: ${String(ownership)}`);
        }
    }
}

export class DirectRowModel<T extends object> implements SourceRowModel<T> {
    private dataVersion = 0;
    private readonly source: RowSource<T>;
    private rowIdGetter?: RowIdGetter<T>;

    constructor(source: RowSource<T>, rowIdGetter?: RowIdGetter<T>) {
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

    getTotalRowCount(): number {
        return this.getSourceRowCount();
    }

    getRow(displayIndex: number): T | undefined {
        const sourceIndex = this.getSourceIndex(displayIndex);
        return sourceIndex === undefined ? undefined : this.readResolvedRow(sourceIndex);
    }

    /** Uses an index already validated by getSourceIndex in the same synchronous bind. */
    readResolvedRow(sourceIndex: number): T | undefined {
        return this.source.getRow(sourceIndex);
    }

    getSourceRow(sourceIndex: number): T | undefined {
        return this.getRow(sourceIndex);
    }

    getDisplayIndex(sourceIndex: number): number | undefined {
        return this.getSourceIndex(sourceIndex);
    }

    setIdentityGetter(getter: RowIdGetter<T> | undefined): void {
        this.rowIdGetter = getter;
    }

    hasRowIdProvider(): boolean {
        return typeof this.source.getRowId === 'function';
    }

    getProvidedRowId(row: T, sourceIndex: number): string | undefined {
        return this.source.getRowId?.(row, sourceIndex);
    }

    hasRowIdLookup(): boolean {
        return typeof this.source.getRowIndexById === 'function';
    }

    getSourceIndexById(id: string): number | undefined {
        return this.source.getRowIndexById?.(id);
    }

    getSourceIndex(displayIndex: number): number | undefined {
        return isIndexInRange(displayIndex, this.getSourceRowCount()) ? displayIndex : undefined;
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

function assertValidRowCount<T extends object>(source: RowSource<T>): number {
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
