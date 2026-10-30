import { ClientSideRowModel, DirectRowModel } from './RowModel.ts';
import type { OwnedRowModel } from './RowModel.ts';
import type { SelectionState } from '../types.ts';

export type NormalizedRowIdentity<T extends object> =
    | {
          readonly kind: 'getter';
          readonly getRowId: (row: T, index: number) => string;
          readonly sourceProvided: boolean;
      }
    | { readonly kind: 'key'; readonly keys: readonly string[] }
    | { readonly kind: 'generated'; readonly strategy: 'uuid' | 'index' };

type OwnedRows<T extends object> = OwnedRowModel<T>;

interface ClientIdentityUpdate<T extends object> {
    readonly sourceIndex: number;
    readonly previousSourceIndex: number;
    readonly previousData: T;
    readonly data: T;
}

export class RowIdentityError extends Error {
    readonly operation = 'rowIdentity' as const;
    readonly colId = undefined;
    readonly cause: unknown;
    readonly sourceIndices: readonly number[];

    constructor(message: string, indices: readonly number[], cause?: unknown) {
        super(message);
        this.name = 'RowIdentityError';
        this.sourceIndices = Object.freeze([...indices]);
        this.cause = cause;
    }
}

export interface RowIdentityOptions {
    readonly required?: boolean;
    readonly createUUID?: () => string;
    readonly createEpoch?: () => string;
    readonly directCacheLimit?: number;
    readonly dataRevision?: number;
    /** Internal prepared identity: seal after its source participant commits. */
    readonly deferSourceRevision?: boolean;
}

/** Identity belongs to a data epoch, not to pooled rows or the displayed page. */
export class RowIdentityModel<T extends object> {
    private rows: OwnedRows<T> | null;
    private config: Readonly<NormalizedRowIdentity<T>> | null;
    private readonly epoch: string;
    private sourceRevision: number | undefined;
    private sourceRevisionSealed: boolean;
    private createUUID: (() => string) | null;
    private readonly limit: number;
    private readonly revision: number;
    private readonly byIndex = new Map<number, string>();
    private byId = new Map<string, number>();
    private clientIds: readonly string[] | null = null;
    private readonly conflicts = new Map<string, readonly number[]>();
    private readonly retained = new Set<number>();
    private clientPrepared = false;
    private clientSourceVersion: number | null = null;

    constructor(
        rows: OwnedRows<T>,
        config: Readonly<NormalizedRowIdentity<T>> | null,
        options: RowIdentityOptions = {},
    ) {
        this.rows = rows;
        this.sourceRevision =
            rows instanceof ClientSideRowModel ? undefined : rows.getSourceIdentityRevision?.();
        this.sourceRevisionSealed = options.deferSourceRevision !== true;
        this.config = config;
        this.limit = options.directCacheLimit ?? 512;
        if (!Number.isSafeInteger(this.limit) || this.limit < 1)
            throw new Error('Row identity cache limit must be a positive safe integer');
        this.revision = options.dataRevision ?? rows.getDataVersion();
        this.createUUID = options.createUUID ?? ((): string => globalThis.crypto.randomUUID());
        this.epoch =
            options.createEpoch?.() ??
            Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), (value) =>
                value.toString(16).padStart(8, '0'),
            ).join('');
        assertId(this.epoch, []);
        if (config?.kind === 'getter' && config.sourceProvided) {
            if (!(rows instanceof DirectRowModel) || !rows.hasRowIdProvider()) {
                if (options.required)
                    throw new RowIdentityError('Row identity requires a source ID provider', []);
                this.config = null;
            } else {
                this.config = Object.freeze({
                    kind: 'getter',
                    sourceProvided: true,
                    getRowId: (row: T, index: number): string => rows.getProvidedRowId(row, index)!,
                });
            }
        } else if (config === null && rows instanceof DirectRowModel && rows.hasRowIdProvider()) {
            this.config = Object.freeze({
                kind: 'getter',
                sourceProvided: true,
                getRowId: (row: T, index: number): string => rows.getProvidedRowId(row, index)!,
            });
        }
        if (options.required && this.config === null)
            throw new RowIdentityError(
                'Grid selection requires an explicit row identity strategy',
                [],
            );
        if (
            rows instanceof DirectRowModel &&
            config?.kind === 'generated' &&
            config.strategy === 'uuid'
        )
            throw new RowIdentityError('Direct row identity does not support UUID generation', []);
    }

    getDataEpoch(): string {
        return this.epoch;
    }
    isSourceCurrent(): boolean {
        const rows = this.rows;
        return (
            rows !== null &&
            (rows instanceof ClientSideRowModel ||
                !this.sourceRevisionSealed ||
                rows.getSourceIdentityRevision?.() === this.sourceRevision)
        );
    }
    acceptSourceRevision(): void {
        const rows = this.rows;
        if (!rows) throw new Error('Cannot use a destroyed row identity model');
        if (this.sourceRevisionSealed) {
            if (!this.isSourceCurrent())
                throw new RowIdentityError('Row identity source epoch is stale', []);
            return;
        }
        if (!(rows instanceof ClientSideRowModel)) {
            const revision = rows.getSourceIdentityRevision?.();
            if (revision !== this.sourceRevision) this.invalidateSourceCache();
            this.sourceRevision = revision;
        }
        this.sourceRevisionSealed = true;
    }
    getSelectionIdentity(): SelectionState['rowIdentity'] {
        return this.isStable()
            ? Object.freeze({ kind: 'stable' })
            : Object.freeze({
                  kind: 'generated',
                  strategy: this.config?.kind === 'generated' ? this.config.strategy : 'index',
                  dataEpoch: this.epoch,
              });
    }
    isStable(): boolean {
        return this.config?.kind === 'key' || this.config?.kind === 'getter';
    }
    hasExplicitIdentity(): boolean {
        return this.config !== null;
    }
    getRowKeyFields(): readonly string[] | null {
        return this.config?.kind === 'key' ? this.config.keys : null;
    }
    getCacheSize(): number {
        return this.clientIds?.length ?? this.byIndex.size;
    }

    ownsRowModel(rows: OwnedRows<T>): boolean {
        return this.assertActive() === rows;
    }

    /** Prepare identity for owned immutable rows without publishing or changing accepted IDs. */
    prepareClientTransaction(
        rows: ClientSideRowModel<T>,
        structural: boolean,
        updates?: readonly Readonly<ClientIdentityUpdate<T>>[],
    ): RowIdentityModel<T> {
        const current = this.assertActive();
        if (!(current instanceof ClientSideRowModel) || !(rows instanceof ClientSideRowModel))
            throw new Error('Row transactions require client row models');
        if (!structural && rows.getSourceRowCount() !== current.getSourceRowCount())
            throw new Error('Non-structural row transactions must preserve source row count');
        const candidate = new RowIdentityModel(rows, this.config, {
            createUUID: this.createUUID!,
            createEpoch: this.isStable() || !structural ? (): string => this.epoch : undefined,
            dataRevision: this.revision + 1,
        });
        try {
            if (
                !structural &&
                updates !== undefined &&
                updates.length > 0 &&
                updates.length < current.getSourceRowCount() &&
                this.config?.kind === 'key' &&
                this.clientPrepared &&
                this.clientIds !== null &&
                this.clientSourceVersion === current.getDataVersion()
            ) {
                candidate.prepareClientKeyPatch(this, updates);
                return candidate;
            }
            if (
                !structural &&
                this.config?.kind === 'generated' &&
                this.config.strategy === 'uuid'
            ) {
                for (let index = 0; index < current.getSourceRowCount(); index++) {
                    const id = this.clientIds?.[index] ?? this.byIndex.get(index);
                    if (id !== undefined) candidate.byIndex.set(index, id);
                }
            }
            candidate.prepareClient();
            return candidate;
        } catch (error) {
            candidate.destroy();
            throw error;
        }
    }

    private prepareClientKeyPatch(
        previous: RowIdentityModel<T>,
        updates: readonly Readonly<ClientIdentityUpdate<T>>[],
    ): void {
        const rows = this.assertActive();
        const oldRows = previous.assertActive();
        const changed = new Map<number, T>();
        // The source participant supplies the complete immutable update inventory.
        for (const update of updates) {
            const index = update.sourceIndex;
            if (
                !Number.isSafeInteger(index) ||
                index < 0 ||
                index >= rows.getSourceRowCount() ||
                index !== update.previousSourceIndex ||
                changed.has(index)
            )
                throw new Error('Invalid non-structural identity patch');
            if (
                oldRows.getSourceRow(index) !== update.previousData ||
                rows.getSourceRow(index) !== update.data
            )
                throw new Error('Stale non-structural identity patch');
            changed.set(index, update.data);
        }
        const ids = [...previous.clientIds!];
        const reverse = new Map(previous.byId);
        // Remove the entire old cohort before checking new IDs, so key swaps are atomic.
        const indices = [...changed.keys()].sort((left, right) => left - right);
        for (const index of indices) reverse.delete(ids[index]);
        for (const index of indices) {
            const id = this.computeId(changed.get(index)!, index);
            const existing = reverse.get(id);
            if (existing !== undefined)
                this.rejectDuplicate(id, Math.min(existing, index), Math.max(existing, index));
            ids[index] = id;
            reverse.set(id, index);
        }
        this.clientIds = Object.freeze(ids);
        this.byId = reverse;
        this.clientPrepared = true;
        this.clientSourceVersion = rows.getDataVersion();
    }

    prepareClient(): void {
        const rows = this.assertActive();
        if (!(rows instanceof ClientSideRowModel) || this.clientPrepared) return;
        if (this.isIndexIdentity()) {
            this.clientPrepared = true;
            this.clientSourceVersion = rows.getDataVersion();
            return;
        }
        // Publish no partial reverse index when an operand/getter fails late.
        const ids: string[] = [];
        const reverse = new Map<string, number>();
        for (let index = 0; index < rows.getSourceRowCount(); index++) {
            const data = rows.getSourceRow(index);
            if (data === undefined)
                throw new RowIdentityError(
                    `Row identity data unavailable at source index ${index}`,
                    [index],
                );
            const id = this.byIndex.get(index) ?? this.computeId(data, index);
            const previous = reverse.get(id);
            if (previous !== undefined) this.rejectDuplicate(id, previous, index);
            ids.push(id);
            reverse.set(id, index);
        }
        this.byIndex.clear();
        this.clientIds = Object.freeze(ids);
        this.byId = reverse;
        this.clientPrepared = true;
        this.clientSourceVersion = rows.getDataVersion();
    }

    getRowId(sourceIndex: number, suppliedData?: T): string | undefined {
        const rows = this.assertActive();
        if (
            !Number.isSafeInteger(sourceIndex) ||
            sourceIndex < 0 ||
            sourceIndex >= rows.getSourceRowCount()
        )
            return undefined;
        if (this.isIndexIdentity()) {
            if (suppliedData === undefined && rows.getSourceRow(sourceIndex) === undefined)
                return undefined;
            return `generated:${this.epoch}:${sourceIndex}`;
        }
        const cached = this.clientIds?.[sourceIndex] ?? this.byIndex.get(sourceIndex);
        if (cached !== undefined) {
            this.assertNotConflicted(cached);
            return cached;
        }
        const data = suppliedData ?? rows.getSourceRow(sourceIndex);
        if (data === undefined) return undefined;
        const id = this.computeId(data, sourceIndex);
        this.assertNotConflicted(id);
        const previous = this.byId.get(id);
        if (previous !== undefined && previous !== sourceIndex)
            this.rejectDuplicate(id, previous, sourceIndex);
        this.byIndex.set(sourceIndex, id);
        this.byId.set(id, sourceIndex);
        this.evictDirectEntries();
        return id;
    }

    getSourceIndexById(id: string): number | undefined {
        const rows = this.assertActive();
        assertId(id, []);
        this.assertNotConflicted(id);
        if (this.isIndexIdentity()) {
            const prefix = `generated:${this.epoch}:`;
            if (!id.startsWith(prefix)) return undefined;
            const index = Number(id.slice(prefix.length));
            if (!Number.isSafeInteger(index) || String(index) !== id.slice(prefix.length))
                return undefined;
            return this.getRowId(index) === id ? index : undefined;
        }
        if (rows instanceof ClientSideRowModel) {
            this.prepareClient();
            return this.byId.get(id);
        }
        if (!rows.hasRowIdLookup()) throw new Error('Direct source does not support row ID lookup');
        let index: number | undefined;
        try {
            index = rows.getSourceIndexById(id);
        } catch (cause) {
            throw new RowIdentityError('Row identity lookup callback failed', [], cause);
        }
        if (index === undefined) return undefined;
        if (!Number.isSafeInteger(index) || index < 0 || index >= rows.getSourceRowCount())
            throw new RowIdentityError('Row identity lookup returned an invalid source index', []);
        const data = rows.getSourceRow(index);
        if (data === undefined) return undefined;
        const actual = this.getRowId(index, data);
        if (actual === undefined) return undefined;
        if (actual !== id)
            throw new RowIdentityError(`Row identity lookup mismatch at source index ${index}`, [
                index,
            ]);
        return index;
    }

    getDisplayIndexById(id: string): number | undefined {
        const index = this.getSourceIndexById(id);
        return index === undefined ? undefined : this.assertActive().getDisplayIndex(index);
    }

    retainSourceIndices(indices: Iterable<number>): void {
        if (this.assertActive() instanceof ClientSideRowModel) return;
        this.retained.clear();
        for (const index of indices) this.retained.add(index);
        this.evictDirectEntries();
    }

    invalidateSourceCache(): void {
        if (this.assertActive() instanceof ClientSideRowModel) return;
        this.byIndex.clear();
        this.byId.clear();
        this.conflicts.clear();
    }

    destroy(): void {
        this.rows = null;
        this.config = null;
        this.createUUID = null;
        this.clientIds = null;
        this.clientSourceVersion = null;
        this.byIndex.clear();
        this.byId.clear();
        this.conflicts.clear();
        this.retained.clear();
    }

    private assertActive(): OwnedRows<T> {
        if (!this.rows) throw new Error('Cannot use a destroyed row identity model');
        if (!this.isSourceCurrent())
            throw new RowIdentityError('Row identity source epoch is stale', []);
        return this.rows;
    }

    private isIndexIdentity(): boolean {
        return (
            this.config === null ||
            (this.config.kind === 'generated' && this.config.strategy === 'index')
        );
    }

    private computeId(data: T, index: number): string {
        try {
            let id: string;
            const rows = this.assertActive();
            if (!(rows instanceof ClientSideRowModel) && rows.getAcceptedRowId && this.isStable()) {
                const accepted = rows.getAcceptedRowId(index);
                assertId(accepted, [index]);
                id = accepted;
            } else if (this.config?.kind === 'getter') id = this.config.getRowId(data, index);
            else if (this.config?.kind === 'key') {
                id = getRowKeyId(data, this.config.keys);
            } else
                id = `generated:${this.epoch}:${this.config?.strategy === 'uuid' ? this.generateUUID() : index}`;
            assertId(id, [index]);
            return id;
        } catch (cause) {
            if (cause instanceof RowIdentityError) throw cause;
            throw new RowIdentityError(
                `Row identity callback failed at source index ${index}: ${cause instanceof Error ? cause.message : String(cause)}`,
                [index],
                cause,
            );
        }
    }

    private generateUUID(): string {
        try {
            if (!this.createUUID) throw new Error('Row identity generator is destroyed');
            const value = this.createUUID();
            assertId(value, []);
            return value;
        } catch (cause) {
            throw new RowIdentityError(
                'Row identity UUID generator failed or unavailable',
                [],
                cause,
            );
        }
    }

    private rejectDuplicate(id: string, first: number, second: number): never {
        const indices = this.conflicts.get(id) ?? Object.freeze([first, second]);
        if (!this.conflicts.has(id)) {
            this.conflicts.set(id, indices);
            if (this.conflicts.size > this.limit)
                this.conflicts.delete(this.conflicts.keys().next().value!);
            console.warn('NextGrid duplicate row identity', {
                strategy: this.config?.kind,
                dataEpoch: this.epoch,
                dataRevision: this.revision,
                rowId: id,
                sourceIndices: indices,
            });
        }
        throw new RowIdentityError(
            `Duplicate row ID "${id}" at source indices ${indices.join(', ')}`,
            indices,
        );
    }

    private assertNotConflicted(id: string): void {
        const indices = this.conflicts.get(id);
        if (indices)
            throw new RowIdentityError(
                `Duplicate row ID "${id}" at source indices ${indices.join(', ')}`,
                indices,
            );
    }

    private evictDirectEntries(): void {
        if (this.rows === null || this.rows instanceof ClientSideRowModel) return;
        for (const [index, id] of this.byIndex) {
            if (this.byIndex.size <= this.limit + this.retained.size) break;
            if (this.retained.has(index)) continue;
            this.byIndex.delete(index);
            this.byId.delete(id);
        }
    }
}

function assertId(value: unknown, indices: readonly number[]): asserts value is string {
    if (typeof value !== 'string' || value.trim().length === 0)
        throw new RowIdentityError('Row identity must be a non-empty string', indices);
}

export function getRowKeyId(data: object, keys: readonly string[]): string {
    const record = data as Record<string, unknown>;
    const parts = keys.map((key) => {
        if (!Object.prototype.hasOwnProperty.call(record, key))
            throw new Error(`rowKey field "${key}" is missing`);
        const value = record[key];
        if (
            typeof value !== 'string' &&
            typeof value !== 'boolean' &&
            !(typeof value === 'number' && Number.isFinite(value))
        )
            throw new Error(`rowKey field "${key}" requires a string, finite number or boolean`);
        return [typeof value, value];
    });
    return `key:${JSON.stringify(parts)}`;
}
