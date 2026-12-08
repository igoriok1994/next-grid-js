import type { FilterModel, SortModel } from 'next-grid-js';
import { createOrders, type Order } from './orders';

/**
 * A pretend backend for the remote examples: it sorts, filters and pages 10,000 orders in
 * memory and answers after a delay. A real application calls its API here instead.
 */
export interface OrderQuery {
    readonly startRow: number;
    readonly endRow: number;
    readonly sort: SortModel;
    readonly filters?: FilterModel;
    readonly quickFilter?: string;
    readonly signal?: AbortSignal;
}

export interface OrderPage {
    readonly rows: Order[];
    readonly total: number;
}

const allOrders = createOrders(10_000, 3);

export const orderServer = {
    latencyMs: 400,
    /** Makes the next request fail once, to show error handling and retry. */
    failNext: false,

    async fetchOrders(query: OrderQuery): Promise<OrderPage> {
        await delay(this.latencyMs, query.signal);
        if (this.failNext) {
            this.failNext = false;
            throw new Error('The server is unavailable (simulated)');
        }
        const matching = sortOrders(
            applyQuickFilter(allOrders, query.quickFilter ?? ''),
            query.sort,
        );
        return { rows: matching.slice(query.startRow, query.endRow), total: matching.length };
    },

    /** Orders that match the given field values, for grouped requests. */
    async fetchMatching(
        match: Partial<Record<keyof Order, unknown>>,
        sort: SortModel,
        signal?: AbortSignal,
    ): Promise<Order[]> {
        await delay(this.latencyMs, signal);
        const rows = allOrders.filter((order) =>
            Object.entries(match).every(([key, value]) => order[key as keyof Order] === value),
        );
        return sortOrders(rows, sort);
    },
};

export interface OrderGroup {
    readonly value: string;
    /** Rows in the group. */
    readonly count: number;
    /** Direct children: distinct `childField` values, or the rows at the last level. */
    readonly children: number;
    readonly total: number;
}

/** One level of groups under `match`: the distinct values of `field`, with counts and sums. */
export async function fetchOrderGroups(
    match: Partial<Record<keyof Order, unknown>>,
    field: keyof Order,
    childField: keyof Order | undefined,
    signal?: AbortSignal,
): Promise<OrderGroup[]> {
    const rows = await orderServer.fetchMatching(match, [], signal);
    const groups = new Map<string, { count: number; total: number; children: Set<unknown> }>();
    for (const order of rows) {
        const key = String(order[field]);
        const group = groups.get(key) ?? { count: 0, total: 0, children: new Set() };
        group.count++;
        group.total += order.total;
        if (childField) group.children.add(order[childField]);
        groups.set(key, group);
    }
    return [...groups]
        .map(([value, group]) => ({
            value,
            count: group.count,
            children: childField ? group.children.size : group.count,
            total: group.total,
        }))
        .sort((a, b) => a.value.localeCompare(b.value));
}

function applyQuickFilter(rows: readonly Order[], text: string): Order[] {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [...rows];
    return rows.filter((order) => {
        const haystack =
            `${order.id} ${order.customer} ${order.country} ${order.product} ${order.status}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
    });
}

function sortOrders(rows: Order[], sort: SortModel): Order[] {
    if (!sort.length) return rows;
    return [...rows].sort((a, b) => {
        for (const { colId, direction } of sort) {
            const left = a[colId as keyof Order];
            const right = b[colId as keyof Order];
            const order = left < right ? -1 : left > right ? 1 : 0;
            if (order) return direction === 'asc' ? order : -order;
        }
        return 0;
    });
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
        });
    });
}
