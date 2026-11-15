import type { PivotConfig, PivotRequestState } from '../types';
import type { RemotePivotGeneration } from '../model/RemoteRowModel';

type Pending = Extract<PivotRequestState, { status: 'pending' }>;
const idle: PivotRequestState = Object.freeze({ status: 'idle' });

/** Tracks pending intent and retries. GridCommandPipeline owns accepted publication. */
export class GridRemotePivotController<I, T extends object = object> {
    private state: Readonly<PivotRequestState> = idle;
    private operation: Readonly<{
        intent: I;
        create: (retryGeneration?: number) => Readonly<RemotePivotGeneration<T>>;
        generation: Readonly<RemotePivotGeneration<T>> | null;
    }> | null = null;
    private readonly changed: () => void;

    constructor(changed: () => void) {
        this.changed = changed;
    }

    getRequestState(): Readonly<PivotRequestState> {
        return this.state;
    }
    getIntent(): I | undefined {
        return this.operation?.intent;
    }

    start(
        operation: Pending['operation'],
        requested: Readonly<PivotConfig> | false,
        intent: I,
        create: (retryGeneration?: number) => Readonly<RemotePivotGeneration<T>>,
        retryGeneration?: number,
    ): void {
        this.cancel();
        const generation = create(retryGeneration);
        this.operation = { intent, create, generation };
        this.state = Object.freeze({
            status: 'pending',
            operation,
            requested,
            generation: generation.generation,
        });
        this.changed();
        try {
            generation.start();
        } catch (cause) {
            this.reject({ code: 'requestFailed', message: errorMessage(cause) });
        }
    }

    getReady(): Readonly<{ intent: I; generation: Readonly<RemotePivotGeneration<T>> }> | null {
        const active = this.operation;
        if (!active?.generation) return null;
        const failure = active.generation.getFailure();
        if (failure) {
            this.reject(failure);
            return null;
        }
        return active.generation.isReady()
            ? { intent: active.intent, generation: active.generation }
            : null;
    }

    accept(generation: Readonly<RemotePivotGeneration<T>>): void {
        if (this.operation?.generation !== generation) throw new Error('Stale server pivot intent');
        this.operation = null;
        this.state = idle;
        this.changed();
    }

    reject(failure: Readonly<{ code: string; message: string }>): void {
        if (this.state.status !== 'pending' || !this.operation) return;
        const active = this.operation;
        this.operation = { ...active, generation: null };
        this.state = Object.freeze({
            ...this.state,
            status: 'error',
            code: failure.code,
            message: failure.message.slice(0, 512),
        });
        active.generation?.dispose();
        this.changed();
    }

    retry(): boolean {
        if (
            !this.operation ||
            this.state.status !== 'error' ||
            this.state.code === 'revisionConflict' ||
            this.state.code === 'invalidResult'
        )
            return false;
        const { operation, requested, generation } = this.state;
        const { intent, create } = this.operation;
        this.start(operation, requested, intent, create, generation);
        return true;
    }

    cancel(): void {
        if (!this.operation) return;
        const active = this.operation;
        this.operation = null;
        this.state = idle;
        active.generation?.dispose();
        this.changed();
    }
}

function errorMessage(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause);
}
