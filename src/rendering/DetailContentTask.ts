import type { MountedRowContent } from '../types/layout';

export type DetailTaskResult<T extends object> =
    | { readonly kind: 'ready'; readonly content: MountedRowContent<T> }
    | { readonly kind: 'error'; readonly error: unknown };

export interface DetailContentOwnership {
    readonly instances: WeakSet<object>;
    readonly roots: WeakSet<object>;
}

/** One async mount generation. Resolution queues work; only the frame consumes it. */
export class DetailContentTask<T extends object> {
    private abort: AbortController | null = new AbortController();
    private retired = false;
    private consumed = false;
    private settled = false;
    private content: MountedRowContent<T> | null = null;
    private dispose: (() => void) | null = null;
    private failure: unknown;
    private failed = false;
    private requestFrame: (() => void) | null;
    private cleanupFailures = 0;
    private readonly ownership: DetailContentOwnership;

    constructor(
        factory: (signal: AbortSignal) => MountedRowContent<T> | Promise<MountedRowContent<T>>,
        requestFrame: () => void,
        ownership: DetailContentOwnership = { instances: new WeakSet(), roots: new WeakSet() },
    ) {
        this.requestFrame = requestFrame;
        this.ownership = ownership;
        try {
            Promise.resolve(factory(this.abort!.signal)).then(
                (content) => this.accept(content),
                (error) => this.reject(error),
            );
        } catch (error) {
            this.reject(error);
        }
    }

    private accept(content: MountedRowContent<T>): void {
        let dispose: (() => void) | undefined;
        try {
            if (!content || typeof content !== 'object')
                throw new Error('Detail renderer must return owned content');
            if (this.ownership.instances.has(content))
                throw new Error('Detail renderer must return a fresh owned instance');
            this.ownership.instances.add(content);
            dispose = content.destroy;
            if (typeof dispose !== 'function') throw new Error('Detail content requires destroy');
            this.content = content;
            this.dispose = dispose;
            const root: unknown = content.element;
            if (!root || typeof root !== 'object' || this.ownership.roots.has(root))
                throw new Error('Detail content must own a unique root');
            this.ownership.roots.add(root);
        } catch (error) {
            if (this.retired && this.content && this.dispose) {
                try {
                    this.dispose.call(this.content);
                } catch {
                    this.cleanupFailures++;
                }
                this.content = null;
                this.dispose = null;
            }
            this.reject(error);
            return;
        }
        if (this.retired) {
            try {
                dispose.call(content);
            } catch {
                this.cleanupFailures++;
            }
            this.content = null;
            this.dispose = null;
            return;
        }
        this.content = content;
        this.dispose = dispose;
        this.settled = true;
        this.notify();
    }

    private reject(error: unknown): void {
        if (this.retired) return;
        this.failed = true;
        this.failure = error;
        this.settled = true;
        this.notify();
    }

    private notify(): void {
        try {
            this.requestFrame?.();
        } catch (error) {
            this.failed = true;
            this.failure = error;
        }
    }

    consume(): DetailTaskResult<T> | null {
        if (this.retired || this.consumed || !this.settled) return null;
        this.consumed = true;
        return this.failed
            ? { kind: 'error', error: this.failure }
            : { kind: 'ready', content: this.content! };
    }

    getCleanupFailureCount(): number {
        return this.cleanupFailures;
    }

    destroy(): void {
        if (this.retired) return;
        this.retired = true;
        this.requestFrame = null;
        const content = this.content;
        const dispose = this.dispose;
        const abort = this.abort;
        this.abort = null;
        this.content = null;
        this.dispose = null;
        this.failure = undefined;
        try {
            abort?.abort();
        } finally {
            if (content && dispose) dispose.call(content);
        }
    }
}
