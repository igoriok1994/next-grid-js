import type {
    AsyncRowTransactionCancelReason,
    AsyncRowTransactionResult,
    RowDataTransaction,
    RowTransactionResult,
} from '../types.ts';
import { snapshotRowTransaction } from '../data/client/ClientRowTransactions.ts';

interface Options<T extends object> {
    readonly getDataEpoch: () => string;
    readonly runValueProcessing: <R>(work: () => R) => R;
    readonly apply: (
        commands: readonly Readonly<RowDataTransaction<T>>[],
    ) => Readonly<RowTransactionResult>;
    readonly scheduleMicrotask: (work: () => void) => void;
}
interface Batch<T extends object> {
    readonly id: number;
    readonly epoch: string;
    commands: Readonly<RowDataTransaction<T>>[];
    records: number;
    readonly promise: Promise<Readonly<AsyncRowTransactionResult>>;
    readonly resolve: (result: Readonly<AsyncRowTransactionResult>) => void;
    readonly reject: (error: unknown) => void;
}
const MAX_COMMANDS = 1000;
const MAX_RECORDS = 100_000;

/** Queues data commands only; the command pipeline still owns preparation and commit. */
export class GridTransactionQueue<T extends object> {
    private options: Options<T> | null;
    private pending: Batch<T> | null = null;
    private serial = 0;
    private flushing = false;

    constructor(options: Options<T>) {
        this.options = options;
    }

    enqueue(
        transaction: Readonly<RowDataTransaction<T>>,
    ): Promise<Readonly<AsyncRowTransactionResult>> {
        try {
            const options = this.options;
            if (!options) throw new Error('Transaction queue has been destroyed');
            if (this.flushing) throw new Error('Cannot enqueue during transaction flush');
            const epoch = options.getDataEpoch();
            if (this.pending && this.pending.epoch !== epoch) this.cancel('dataEpochChanged');
            if ((this.pending?.commands.length ?? 0) >= MAX_COMMANDS)
                throw new RangeError('Async transaction command limit exceeded');
            const command = options.runValueProcessing(() =>
                snapshotRowTransaction(transaction, MAX_RECORDS - (this.pending?.records ?? 0)),
            );
            let batch = this.pending;
            let created = false;
            if (!batch) {
                if (!Number.isSafeInteger(this.serial + 1))
                    throw new RangeError('Async batch ID limit exceeded');
                let resolve!: Batch<T>['resolve'];
                let reject!: Batch<T>['reject'];
                const promise = new Promise<Readonly<AsyncRowTransactionResult>>(
                    (accept, decline) => {
                        resolve = accept;
                        reject = decline;
                    },
                );
                batch = {
                    id: ++this.serial,
                    epoch,
                    commands: [],
                    records: 0,
                    promise,
                    resolve,
                    reject,
                };
                this.pending = batch;
                created = true;
            }
            batch.commands.push(command);
            batch.records +=
                (command.add?.length ?? 0) +
                (command.update?.length ?? 0) +
                (command.remove?.length ?? 0);
            if (created) {
                try {
                    this.schedule(batch.id);
                } catch (error) {
                    this.pending = null;
                    batch.commands = [];
                    batch.reject(error);
                }
            }
            return batch.promise;
        } catch (error) {
            return Promise.reject(error);
        }
    }

    flush(): Promise<Readonly<AsyncRowTransactionResult> | null> {
        if (this.flushing)
            return Promise.reject(new Error('Cannot flush during transaction flush'));
        const batch = this.pending;
        if (!batch) return Promise.resolve(null);
        this.pending = null;
        const commands = Object.freeze(batch.commands);
        batch.commands = [];
        batch.records = 0;
        this.flushing = true;
        try {
            const options = this.options;
            if (!options || options.getDataEpoch() !== batch.epoch) {
                batch.resolve(
                    Object.freeze({
                        status: 'cancelled',
                        batchId: batch.id,
                        reason: options ? 'dataEpochChanged' : 'destroy',
                    }),
                );
            } else {
                const transaction = options.apply(commands);
                batch.resolve(
                    Object.freeze({ status: transaction.status, batchId: batch.id, transaction }),
                );
            }
        } catch (error) {
            batch.reject(error);
        } finally {
            this.flushing = false;
        }
        return batch.promise;
    }

    cancel(reason: AsyncRowTransactionCancelReason): void {
        const batch = this.pending;
        if (!batch) return;
        this.pending = null;
        batch.commands = [];
        batch.records = 0;
        batch.resolve(Object.freeze({ status: 'cancelled', batchId: batch.id, reason }));
    }

    destroy(): void {
        if (this.flushing) throw new Error('Cannot destroy during transaction flush');
        this.cancel('destroy');
        this.options = null;
    }

    private schedule(id: number): void {
        // Capture no batch/command/row references in the scheduled closure.
        this.options!.scheduleMicrotask(() => {
            if (this.pending?.id === id) void this.flush();
        });
    }
}
