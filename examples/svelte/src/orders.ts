export interface Order {
    id: string;
    customer: string;
    status: string;
    total: number;
}

export const STATUSES = ['Paid', 'Pending', 'Refunded'];

export const orders = (seed: number): Order[] =>
    Array.from({ length: 200 }, (_, index) => ({
        id: `o${index + 1}`,
        customer: `Customer ${((index * 7 + seed) % 40) + 1}`,
        status: STATUSES[(index + seed) % 3]!,
        total: ((index * 37 + seed * 11) % 900) + 100,
    }));
