import type {
    GridEventListener,
    GridEventMap,
    GridEventType,
} from '../types';

type GridEvent = GridEventMap[GridEventType];
type UntypedGridEventListener = (event: GridEvent) => void;

export class GridEventService {
    private readonly listeners = new Map<GridEventType, Set<UntypedGridEventListener>>();
    private destroyed = false;

    addEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void {
        let listeners = this.listeners.get(type);
        if (!listeners) {
            listeners = new Set();
            this.listeners.set(type, listeners);
        }
        listeners.add(listener as unknown as UntypedGridEventListener);
    }

    removeEventListener<K extends GridEventType>(
        type: K,
        listener: GridEventListener<K>,
    ): void {
        const listeners = this.listeners.get(type);
        if (!listeners) return;
        listeners.delete(listener as unknown as UntypedGridEventListener);
        if (listeners.size === 0) this.listeners.delete(type);
    }

    emitBatch(events: readonly GridEvent[]): void {
        if (this.destroyed) return;
        const errors: unknown[] = [];
        for (const event of events) {
            const listeners = this.listeners.get(event.type);
            if (!listeners) continue;
            for (const listener of [...listeners]) {
                if (this.destroyed) break;
                try {
                    listener(event);
                } catch (error) {
                    errors.push(error);
                }
            }
            if (this.destroyed) break;
        }
        if (errors.length > 0) {
            throw new AggregateError(errors, 'One or more grid event listeners failed');
        }
    }

    destroy(): void {
        this.destroyed = true;
        this.listeners.clear();
    }
}
