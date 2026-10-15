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
    if (!(rows instanceof ClientSideRowModel))
        throw new TypeError('Row transactions require an owned client row model');
    if (!identity.ownsRowModel(rows))
        throw new Error('Row transaction identity does not own the accepted row model');
    assertRecord(transaction, 'Row transaction');
    assertFields(transaction, FIELDS, 'Row transaction');
    // Finish reading input collections before any user identity callback can run.
    const add = snapshotList<T>(transaction.add, 'add');
    const update = snapshotList<RowDataUpdate<T>>(transaction.update, 'update').map((item) => {
        assertRecord(item, 'Row update');
        assertFields(item, UPDATE_FIELDS, 'Row update');
        const rowId = item.rowId;
        const data = item.data;
        assertId(rowId);
        assertRow(data);
        return Object.freeze({ rowId, data });
    });
    const remove = snapshotList<string>(transaction.remove, 'remove');
    const requestedIndex = transaction.addIndex;
    for (const row of add) assertRow(row);
    for (const id of remove) assertId(id);

    const sourceCount = rows.getSourceRowCount();
    const updates = new Map<number, Readonly<RowDataUpdate<T>>>();
    const removals = new Set<number>();
    const addresses = new Set<string>();
    const removed: Readonly<RemovedRow<T>>[] = [];
    const resolve = (rowId: string): number => {
        if (addresses.has(rowId)) throw new Error(`Repeated or conflicting row ID "${rowId}"`);
        addresses.add(rowId);
        const index = identity.getSourceIndexById(rowId);
        if (index === undefined || index >= sourceCount)
            throw new Error(`Unknown row ID "${rowId}"`);
        return index;
    };
    for (const item of update) {
        const index = resolve(item.rowId);
        if (rows.getSourceRow(index) !== item.data) updates.set(index, item);
    }
    for (const rowId of remove) {
        const sourceIndex = resolve(rowId);
        const data = rows.getSourceRow(sourceIndex);
        assertRow(data);
        removals.add(sourceIndex);
        removed.push(Object.freeze({ rowId, data, sourceIndex }));
    }
    const survivorCount = sourceCount - removals.size;
    const addIndex = requestedIndex === undefined ? survivorCount : requestedIndex;
    if (!Number.isSafeInteger(addIndex) || addIndex < 0 || addIndex > survivorCount)
        throw new RangeError('Row transaction addIndex must be within the surviving source rows');
    const nextCount = survivorCount + add.length;
    if (nextCount > 0xffff_ffff)
        throw new RangeError('Row transaction exceeds Uint32Array mapping capacity');
    const structural = add.length > 0 || removals.size > 0;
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
    const added: Readonly<AddedRow<T>>[] = [];
    const changed = new Map<string, Readonly<UpdatedRow<T>>>();
    let destination = 0;
    let inserted = false;
    const insert = (): void => {
        if (inserted || destination !== addIndex) return;
        inserted = true;
        for (const data of add) {
            added.push(Object.freeze({ data, sourceIndex: destination }));
            nextRows[destination++] = data;
        }
    };
    for (let sourceIndex = 0; sourceIndex < sourceCount; sourceIndex++) {
        if (removals.has(sourceIndex)) continue;
        insert();
        const previousData = rows.getSourceRow(sourceIndex);
        assertRow(previousData);
        const update = updates.get(sourceIndex);
        nextRows[destination] = update?.data ?? previousData;
        if (update)
            changed.set(
                update.rowId,
                Object.freeze({
                    ...update,
                    previousData,
                    previousSourceIndex: sourceIndex,
                    sourceIndex: destination,
                }),
            );
        destination++;
    }
    insert();
    // Error identity must distinguish successive immutable data revisions.
    const rowModel = new ClientSideRowModel(
        Object.freeze(nextRows),
        undefined,
        rows.getDataVersion() + 1,
    );
    const nextIdentity = identity.prepareClientTransaction(rowModel, structural);
    return Object.freeze({
        kind: 'changed',
        rowModel,
        identity: nextIdentity,
        structural,
        added: Object.freeze(added),
        updated: Object.freeze(
            update.flatMap((item) => {
                const record = changed.get(item.rowId);
                return record ? [record] : [];
            }),
        ),
        removed: Object.freeze(removed),
    });
}

function snapshotList<T>(value: readonly T[] | undefined, name: string): T[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new TypeError(`Row transaction ${name} must be an array`);
    return Array.from(value);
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
