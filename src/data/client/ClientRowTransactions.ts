import type { RowDataTransaction, RowDataUpdate } from '../../types.ts';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';

export interface AddedRow<T extends object> {
    readonly data: T;
    readonly sourceIndex: number;
}
export interface UpdatedRow<T extends object> extends AddedRow<T>, RowDataUpdate<T> {
    readonly previousData: T;
    readonly previousSourceIndex: number;
}
export interface RemovedRow<T extends object> extends AddedRow<T> {
    readonly rowId: string;
}
export interface ClientRowTransactionCandidate<T extends object> {
    readonly kind: 'changed' | 'unchanged';
    readonly rowModel: ClientSideRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly structural: boolean;
    readonly added: readonly Readonly<AddedRow<T>>[];
    readonly updated: readonly Readonly<UpdatedRow<T>>[];
    readonly removed: readonly Readonly<RemovedRow<T>>[];
}

const FIELDS = new Set(['add', 'update', 'remove', 'addIndex']);
const UPDATE_FIELDS = new Set(['rowId', 'data']);

/** Source/identity candidate only. The command owner still prepares projection and presentation. */
export function prepareClientRowTransaction<T extends object>(
    rows: ClientSideRowModel<T>,
    identity: RowIdentityModel<T>,
    transaction: Readonly<RowDataTransaction<T>>,
): Readonly<ClientRowTransactionCandidate<T>> {
    return prepareClientRowTransactions(rows, identity, [transaction]);
}

export function prepareClientRowTransactions<T extends object>(
    rows: ClientSideRowModel<T>,
    identity: RowIdentityModel<T>,
    transactions: readonly Readonly<RowDataTransaction<T>>[],
    positionedInsertions: readonly Readonly<AddedRow<T>>[] = [],
): Readonly<ClientRowTransactionCandidate<T>> {
    if (!(rows instanceof ClientSideRowModel))
        throw new TypeError('Row transactions require an owned client row model');
    if (!identity.ownsRowModel(rows))
        throw new Error('Row transaction identity does not own the accepted row model');
    if (!Array.isArray(transactions)) throw new TypeError('Row transaction batch must be an array');
    // Snapshot the whole batch before identity callbacks can inspect consumer input.
    const commands = Array.from(transactions, (transaction: Readonly<RowDataTransaction<T>>) =>
        snapshotRowTransaction<T>(transaction),
    );
    let previousInsertion = -1;
    const insertions = Array.from(positionedInsertions, (item) => {
        const { data, sourceIndex } = item;
        assertRow(data);
        if (!Number.isSafeInteger(sourceIndex) || sourceIndex <= previousInsertion)
            throw new RangeError('History insertions must have unique ascending final positions');
        previousInsertion = sourceIndex;
        return Object.freeze({ data, sourceIndex });
    });
    const sourceCount = rows.getSourceRowCount();
    const updates = new Map<number, Readonly<RowDataUpdate<T>>>();
    const targetedUpdates = new Set<number>();
    const removals = new Map<number, Readonly<RemovedRow<T>>>();
    const additions: T[] = [];
    // Only positioned insertion needs an order vector. Ordinary update/remove/append keeps
    // the single-command source-copy fast path and never builds intermediate row models.
    let order: number[] | undefined;
    for (const command of commands) {
        const addresses = new Set<number>();
        const resolve = (rowId: string): number => {
            const index = identity.getSourceIndexById(rowId);
            if (index === undefined || index >= sourceCount)
                throw new Error(`Unknown row ID "${rowId}"`);
            if (addresses.has(index)) throw new Error(`Repeated or conflicting row ID "${rowId}"`);
            addresses.add(index);
            return index;
        };
        for (const item of command.update ?? []) {
            const index = resolve(item.rowId);
            if (removals.has(index)) throw new Error(`Conflicting row ID "${item.rowId}"`);
            targetedUpdates.add(index);
            if (rows.getSourceRow(index) === item.data) updates.delete(index);
            else updates.set(index, item);
        }
        for (const rowId of command.remove ?? []) {
            const sourceIndex = resolve(rowId);
            if (targetedUpdates.has(sourceIndex)) throw new Error(`Conflicting row ID "${rowId}"`);
            if (!removals.has(sourceIndex)) {
                const data = rows.getSourceRow(sourceIndex);
                assertRow(data);
                removals.set(sourceIndex, Object.freeze({ rowId, data, sourceIndex }));
            }
        }
        const survivorCount = sourceCount - removals.size + additions.length;
        const addIndex = command.addIndex === undefined ? survivorCount : command.addIndex;
        if (!Number.isSafeInteger(addIndex) || addIndex < 0 || addIndex > survivorCount)
            throw new RangeError(
                'Row transaction addIndex must be within the surviving source rows',
            );
        const add = command.add ?? [];
        if (survivorCount + add.length > 0xffff_ffff)
            throw new RangeError('Row transaction exceeds Uint32Array mapping capacity');
        let position: number | undefined;
        if (add.length && addIndex < survivorCount) {
            order ??= Array.from({ length: sourceCount + additions.length }, (_, index) => index);
            position = 0;
            let rank = 0;
            while (position < order.length && rank < addIndex) {
                if (!removals.has(order[position])) rank++;
                position++;
            }
        }
        const tokens: number[] = [];
        for (const data of add) {
            tokens.push(sourceCount + additions.length);
            additions.push(data);
        }
        if (order && tokens.length) {
            if (position === undefined) for (const token of tokens) order.push(token);
            else order = order.slice(0, position).concat(tokens, order.slice(position));
        }
    }
    const nextCount = sourceCount - removals.size + additions.length + insertions.length;
    if (nextCount > 0xffff_ffff)
        throw new RangeError('Row transaction exceeds Uint32Array mapping capacity');
    if (insertions.length) {
        if (additions.length || order)
            throw new Error('History positioned insertions cannot mix with ordinary additions');
        for (const item of insertions) {
            if (item.sourceIndex >= nextCount)
                throw new RangeError('History insertion position is outside the final source');
            additions.push(item.data);
        }
    }
    const structural = additions.length > 0 || removals.size > 0;
    if (!structural && updates.size === 0)
        return Object.freeze({
            kind: 'unchanged',
            rowModel: rows,
            identity,
            structural: false,
            added: Object.freeze([]),
            updated: Object.freeze([]),
            removed: Object.freeze([]),
        });

    const nextRows = new Array<T>(nextCount);
    const added = new Array<Readonly<AddedRow<T>>>(additions.length);
    const changed = new Map<number, Readonly<UpdatedRow<T>>>();
    let destination = 0;
    const append = (sourceIndex: number): void => {
        if (sourceIndex >= sourceCount) {
            const index = sourceIndex - sourceCount;
            const data = additions[index];
            added[index] = Object.freeze({ data, sourceIndex: destination });
            nextRows[destination++] = data;
            return;
        }
        if (removals.has(sourceIndex)) return;
        const previousData = rows.getSourceRow(sourceIndex);
        assertRow(previousData);
        const update = updates.get(sourceIndex);
        nextRows[destination] = update?.data ?? previousData;
        if (update)
            changed.set(
                sourceIndex,
                Object.freeze({
                    ...update,
                    previousData,
                    previousSourceIndex: sourceIndex,
                    sourceIndex: destination,
                }),
            );
        destination++;
    };
    if (insertions.length) {
        // Merge sorted final positions once; repeated single-row splices are quadratic on undo.
        let source = 0;
        let insertion = 0;
        while (destination < nextCount) {
            if (insertions[insertion]?.sourceIndex === destination)
                append(sourceCount + insertion++);
            else {
                while (removals.has(source)) source++;
                append(source++);
            }
        }
    } else if (order) for (const token of order) append(token);
    else for (let index = 0; index < sourceCount + additions.length; index++) append(index);
    // Error identity must distinguish successive immutable data revisions.
    const rowModel = new ClientSideRowModel(
        Object.freeze(nextRows),
        undefined,
        rows.getDataVersion() + 1,
    );
    const updated = Object.freeze(
        Array.from(targetedUpdates).flatMap((index) => {
            const record = changed.get(index);
            return record ? [record] : [];
        }),
    );
    const nextIdentity = identity.prepareClientTransaction(rowModel, structural, updated);
    return Object.freeze({
        kind: 'changed',
        rowModel,
        identity: nextIdentity,
        structural,
        added: Object.freeze(added),
        updated,
        removed: Object.freeze(Array.from(removals.values())),
    });
}

export function snapshotRowTransaction<T extends object>(
    transaction: Readonly<RowDataTransaction<T>>,
    maxRecords = Infinity,
): Readonly<RowDataTransaction<T>> {
    if (maxRecords < 0 || (!Number.isSafeInteger(maxRecords) && maxRecords !== Infinity))
        throw new RangeError('Invalid row transaction record limit');
    assertRecord(transaction, 'Row transaction');
    assertFields(transaction, FIELDS, 'Row transaction');
    const add = snapshotList<T>(transaction.add, 'add', maxRecords);
    const update = snapshotList<RowDataUpdate<T>>(
        transaction.update,
        'update',
        maxRecords - add.length,
    ).map((item) => {
        assertRecord(item, 'Row update');
        assertFields(item, UPDATE_FIELDS, 'Row update');
        const rowId = item.rowId;
        const data = item.data;
        assertId(rowId);
        assertRow(data);
        return Object.freeze({ rowId, data });
    });
    const remove = snapshotList<string>(
        transaction.remove,
        'remove',
        maxRecords - add.length - update.length,
    );
    const addIndex = transaction.addIndex;
    if (addIndex !== undefined && (!Number.isSafeInteger(addIndex) || addIndex < 0))
        throw new RangeError('Row transaction addIndex must be within the surviving source rows');
    for (const row of add) assertRow(row);
    for (const id of remove) assertId(id);
    return Object.freeze({
        add: Object.freeze(add),
        update: Object.freeze(update),
        remove: Object.freeze(remove),
        addIndex,
    });
}

function snapshotList<T>(value: readonly T[] | undefined, name: string, limit: number): T[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new TypeError(`Row transaction ${name} must be an array`);
    const length = value.length;
    if (!Number.isSafeInteger(length) || length < 0 || length > limit)
        throw new RangeError('Row transaction record limit exceeded');
    const copy = new Array<T>(length);
    for (let index = 0; index < length; index++) copy[index] = value[index];
    return copy;
}
function assertRecord(value: unknown, name: string): asserts value is object {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError(`${name} must be an object`);
}
function assertFields(value: object, allowed: ReadonlySet<string>, name: string): void {
    for (const key of Reflect.ownKeys(value))
        if (typeof key !== 'string' || !allowed.has(key))
            throw new TypeError(`${name} has an unsupported field "${String(key)}"`);
}
function assertId(id: unknown): asserts id is string {
    if (typeof id !== 'string' || !id.trim())
        throw new TypeError('Row ID must be a nonblank string');
}
function assertRow<T extends object>(row: T | undefined): asserts row is T {
    if (row === null || (typeof row !== 'object' && typeof row !== 'function'))
        throw new TypeError('Row transaction data must be a row object');
}
