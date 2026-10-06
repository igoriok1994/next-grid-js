export interface StressRow {
    id: number;
    name: string;
    email: string;
    value: number;
    status: string;
}

export function generateRows(count: number): StressRow[] {
    return Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        name: `User ${i + 1}`,
        email: `user${i + 1}@example.com`,
        value: (i * 7919) % 10001,
        status: i % 3 === 0 ? 'active' : i % 3 === 1 ? 'inactive' : 'pending',
    }));
}
