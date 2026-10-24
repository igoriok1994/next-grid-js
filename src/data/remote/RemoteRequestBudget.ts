interface RequestTicket {
    owner: RemoteRequestBudget | null;
    signal: AbortSignal | null;
    abort: (() => void) | null;
    start: (() => Promise<unknown>) | null;
    resolve: ((value: unknown) => void) | null;
    reject: ((cause: unknown) => void) | null;
    active: boolean;
}

function observe(ticket: RequestTicket, promise: Promise<unknown>): void {
    void promise.then(
        (value): void => {
            ticket.owner?.settle(ticket, true, value);
        },
        (cause: unknown): void => {
            ticket.owner?.settle(ticket, false, cause);
        },
    );
}
function abortListener(ticket: RequestTicket): () => void {
    return (): void => {
        ticket.owner?.settle(ticket, false, aborted());
    };
}
function aborted(): DOMException {
    return new DOMException('Remote request aborted', 'AbortError');
}

/** One hierarchy owner shares this budget across every non-owning child store. */
export class RemoteRequestBudget {
    private readonly concurrency: number;
    private capacity: number;
    private readonly pending = new Set<RequestTicket>();
    private readonly queue: RequestTicket[] = [];
    private active = 0;
    private destroyed = false;
    private draining = false;

    constructor(options: {
        readonly maxConcurrentRequests: number;
        readonly maxPendingRequests: number;
    }) {
        if (
            !Number.isSafeInteger(options.maxConcurrentRequests) ||
            options.maxConcurrentRequests < 1 ||
            options.maxConcurrentRequests > 32
        )
            throw new RangeError('Remote request concurrency must be from 1 to 32');
        assertCapacity(options.maxPendingRequests);
        this.concurrency = options.maxConcurrentRequests;
        this.capacity = options.maxPendingRequests;
    }

    run<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
        if (this.destroyed) return Promise.reject(new Error('Remote request budget is destroyed'));
        if (signal.aborted) return Promise.reject(aborted());
        if (this.pending.size >= this.capacity)
            return Promise.reject(new RangeError('Remote request budget capacity exhausted'));
        const promise = new Promise<unknown>((resolve, reject): void => {
            const ticket: RequestTicket = {
                owner: this,
                signal,
                start,
                resolve,
                reject,
                abort: null,
                active: false,
            };
            ticket.abort = abortListener(ticket);
            this.pending.add(ticket);
            this.queue.push(ticket);
            signal.addEventListener('abort', ticket.abort, { once: true });
            this.drain();
        });
        return promise as Promise<T>;
    }

    getSnapshot(): Readonly<{
        active: number;
        queued: number;
        maxConcurrentRequests: number;
        maxPendingRequests: number;
    }> {
        return Object.freeze({
            active: this.active,
            queued: this.queue.length,
            maxConcurrentRequests: this.concurrency,
            maxPendingRequests: this.capacity,
        });
    }

    /** Owner cancels retired demand before shrinking; visible blocks may increase this bound. */
    setCapacity(capacity: number): void {
        if (this.destroyed) throw new Error('Remote request budget is destroyed');
        assertCapacity(capacity);
        if (capacity < this.pending.size)
            throw new RangeError('Remote request capacity cannot discard pending demand');
        this.capacity = capacity;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        for (const ticket of this.pending) this.settle(ticket, false, aborted());
    }

    /** Detach first: ignored transport aborts retain only an inert ticket, not the owner. */
    settle(ticket: RequestTicket, success: boolean, value: unknown): void {
        if (ticket.owner !== this || !this.pending.delete(ticket)) return;
        const { resolve, reject } = ticket;
        if (ticket.active) this.active--;
        else {
            const index = this.queue.indexOf(ticket);
            if (index >= 0) this.queue.splice(index, 1);
        }
        if (ticket.signal && ticket.abort) ticket.signal.removeEventListener('abort', ticket.abort);
        ticket.owner = null;
        ticket.signal = null;
        ticket.abort = null;
        ticket.start = null;
        ticket.resolve = null;
        ticket.reject = null;
        ticket.active = false;
        if (success) resolve?.(value);
        else reject?.(value);
        this.drain();
    }

    private drain(): void {
        if (this.draining || this.destroyed) return;
        this.draining = true;
        try {
            while (this.active < this.concurrency && this.queue.length && !this.destroyed) {
                const ticket = this.queue.shift()!;
                const start = ticket.start!;
                ticket.start = null;
                ticket.active = true;
                this.active++;
                try {
                    observe(ticket, Promise.resolve(start()));
                } catch (cause) {
                    this.settle(ticket, false, cause);
                }
            }
        } finally {
            this.draining = false;
        }
    }
}

function assertCapacity(capacity: number): void {
    if (!Number.isSafeInteger(capacity) || capacity < 1)
        throw new RangeError('Remote request capacity must be a positive safe integer');
}
