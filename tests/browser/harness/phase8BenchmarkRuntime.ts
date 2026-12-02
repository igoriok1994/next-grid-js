import { Grid } from '../../../src/grid/FullGrid';
import { GridRenderPipeline } from '../../../src/grid/GridRenderPipeline';
import { GridFrameCoordinator } from '../../../src/grid/GridFrameCoordinator';
import { RowPool } from '../../../src/rendering/RowPool';
import { TimingLedger } from '../../fixtures/phase8Timing';

type Phase = Parameters<TimingLedger['run']>[0];

/** Used only on the isolated benchmark page, before any Grid is constructed. */
export function installPhase8Runtime(now: () => number = () => performance.now()): Phase8Runtime {
    const timing = new TimingLedger(now);
    let depth = 0;
    let generation = 0;
    let nextTicket = 0;
    const pending = new Map<number, string>();
    const allocationCalls = new WeakMap<object, number>();
    const rafTickets = new Map<number, number>();
    const timers = new Map<number, number>();
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const nativeCancelRaf = window.cancelAnimationFrame.bind(window);
    const nativeSetTimeout = (window as Window).setTimeout.bind(window);
    const nativeClearTimeout = (window as Window).clearTimeout.bind(window);
    const nativeMicrotask = window.queueMicrotask.bind(window);
    const nativeThen = Promise.prototype.then;
    const NativeObserver = window.ResizeObserver;
    const NativeMutationObserver = window.MutationObserver;

    function run<T>(phase: Phase, work: () => T): T {
        generation++;
        depth++;
        try {
            return timing.run(phase, work);
        } finally {
            depth--;
        }
    }

    function ticket(kind: string): number {
        const id = nextTicket++;
        pending.set(id, kind);
        return id;
    }

    window.requestAnimationFrame = (callback): number => {
        if (!depth) return nativeRaf(callback);
        const owned = ticket('frame');
        const id = nativeRaf((time) => {
            pending.delete(owned);
            rafTickets.delete(id);
            run('continuation', () => callback(time));
        });
        rafTickets.set(id, owned);
        return id;
    };
    window.cancelAnimationFrame = (id): void => {
        const owned = rafTickets.get(id);
        if (owned !== undefined) pending.delete(owned);
        rafTickets.delete(id);
        nativeCancelRaf(id);
    };
    Reflect.set(
        window,
        'setTimeout',
        (handler: TimerHandler, timeout?: number, ...args: unknown[]): number => {
            if (!depth || typeof handler !== 'function')
                return nativeSetTimeout(handler, timeout, ...args);
            const owned = ticket(`timer:${timeout ?? 0}`);
            const id = nativeSetTimeout(() => {
                pending.delete(owned);
                timers.delete(id);
                run('continuation', () => Reflect.apply(handler, window, args));
            }, timeout);
            timers.set(id, owned);
            return id;
        },
    );
    Reflect.set(window, 'clearTimeout', (id?: number): void => {
        if (id !== undefined) {
            const owned = timers.get(id);
            if (owned !== undefined) pending.delete(owned);
            timers.delete(id);
        }
        nativeClearTimeout(id);
    });
    window.queueMicrotask = (callback): void => {
        if (!depth) return nativeMicrotask(callback);
        const owned = ticket('microtask');
        nativeMicrotask(() => {
            pending.delete(owned);
            run('continuation', callback);
        });
    };
    Promise.prototype.then = function <T, A = T, B = never>(
        this: Promise<T>,
        resolved?: ((value: T) => A | PromiseLike<A>) | null,
        rejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
    ): Promise<A | B> {
        if (!depth) return Reflect.apply(nativeThen, this, [resolved, rejected]) as Promise<A | B>;
        const owned = ticket('promise');
        return Reflect.apply(nativeThen, this, [
            (value: T): T | A | PromiseLike<A> => {
                pending.delete(owned);
                return run('continuation', () => (resolved ? resolved(value) : value));
            },
            (error: unknown): B | PromiseLike<B> => {
                pending.delete(owned);
                return run('continuation', () => {
                    if (rejected) return rejected(error);
                    throw error;
                });
            },
        ]) as Promise<A | B>;
    };
    window.ResizeObserver = class extends NativeObserver {
        constructor(callback: ResizeObserverCallback) {
            const owned = depth > 0;
            super((entries, observer) => {
                if (owned) run('continuation', () => callback(entries, observer));
                else callback(entries, observer);
            });
        }
    };
    window.MutationObserver = class extends NativeMutationObserver {
        constructor(callback: MutationCallback) {
            const owned = depth > 0;
            super((records, observer) => {
                if (owned) run('continuation', () => callback(records, observer));
                else callback(records, observer);
            });
        }
    };

    function wrap(prototype: object, name: string, phase: Phase): void {
        const method: unknown = Reflect.get(prototype, name);
        if (typeof method !== 'function') throw new Error(`Benchmark hook not found: ${name}`);
        Reflect.set(prototype, name, function (this: object, ...args: unknown[]): unknown {
            return run(phase, () => Reflect.apply(method, this, args));
        });
    }
    wrap(Grid.prototype, 'onScroll', 'continuation');
    // Frame work outside the pipeline (viewport capture, selection advance) is still render time.
    wrap(GridFrameCoordinator.prototype, 'renderFrame', 'render');
    wrap(GridRenderPipeline.prototype, 'render', 'render');
    for (const name of ['createRowSlot', 'addCellSlots', 'createContentHost']) {
        const method: unknown = Reflect.get(RowPool.prototype, name);
        if (typeof method !== 'function') throw new Error(`Benchmark hook not found: ${name}`);
        Reflect.set(RowPool.prototype, name, function (this: object, ...args: unknown[]): unknown {
            const slot = args[0] as { contentHost?: HTMLElement };
            const previous = name === 'createContentHost' ? slot.contentHost : undefined;
            const result: unknown = Reflect.apply(method, this, args);
            const allocated =
                name === 'addCellSlots'
                    ? Number(args[1])
                    : name === 'createContentHost'
                      ? slot.contentHost !== previous
                          ? 1
                          : 0
                      : 1;
            if (allocated) allocationCalls.set(this, (allocationCalls.get(this) ?? 0) + allocated);
            return result;
        });
    }

    return {
        timing,
        run,
        allocationCalls: (pool) => allocationCalls.get(pool) ?? 0,
        frame: () => new Promise((resolve) => nativeRaf(resolve)),
        // A promise left unsettled by a previous case must not block later settle() calls.
        reset: (): void => {
            pending.clear();
            rafTickets.clear();
            timers.clear();
        },
        settle: async (ready): Promise<void> => {
            const expires = performance.now() + 5000;
            let previous = generation;
            let stable = 0;
            while (performance.now() < expires) {
                await new Promise<void>((resolve, reject) => {
                    const timeout = nativeSetTimeout(
                        () => reject(new Error('No animation frame')),
                        1000,
                    );
                    nativeRaf(() => {
                        nativeClearTimeout(timeout);
                        resolve();
                    });
                });
                if (ready() && !pending.size && previous === generation) {
                    if (++stable === 2) return;
                } else stable = 0;
                previous = generation;
            }
            throw new Error(
                `Phase 8 operation did not settle (owned jobs: ${[...pending.values()].join(', ')})`,
            );
        },
    };
}

interface Phase8Runtime {
    readonly timing: TimingLedger;
    run<T>(phase: Phase, work: () => T): T;
    frame(): Promise<number>;
    reset(): void;
    allocationCalls(pool: object): number;
    settle(ready: () => boolean): Promise<void>;
}
