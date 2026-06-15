export interface StressRow extends Record<string, unknown> {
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
        value: Math.round(Math.random() * 10000),
        status: i % 3 === 0 ? 'active' : i % 3 === 1 ? 'inactive' : 'pending',
    }));
}
