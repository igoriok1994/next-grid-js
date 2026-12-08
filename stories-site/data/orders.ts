import { pick, seededRandom } from './random';

export interface Order {
    id: string;
    customer: string;
    country: string;
    product: string;
    category: string;
    quantity: number;
    price: number;
    total: number;
    status: 'New' | 'Paid' | 'Shipped' | 'Delivered' | 'Cancelled';
    orderDate: Date;
    express: boolean;
}

const customers = [
    'Acme Corp',
    'Globex',
    'Initech',
    'Umbrella',
    'Hooli',
    'Stark Industries',
    'Wayne Enterprises',
    'Wonka Foods',
    'Cyberdyne',
    'Soylent',
    'Tyrell',
    'Vandelay Imports',
];
const countries = ['Germany', 'France', 'Lithuania', 'Poland', 'Spain', 'Italy', 'Sweden', 'USA'];
const catalog: ReadonlyArray<readonly [product: string, category: string, price: number]> = [
    ['Laptop', 'Computers', 1299],
    ['Monitor', 'Computers', 349],
    ['Keyboard', 'Accessories', 89],
    ['Mouse', 'Accessories', 39],
    ['Headset', 'Audio', 129],
    ['Speaker', 'Audio', 219],
    ['Phone', 'Mobile', 899],
    ['Tablet', 'Mobile', 649],
    ['Charger', 'Accessories', 29],
    ['Webcam', 'Accessories', 79],
];
const statuses: readonly Order['status'][] = ['New', 'Paid', 'Shipped', 'Delivered', 'Cancelled'];

/** Deterministic orders for the examples. */
export function createOrders(count = 200, seed = 7): Order[] {
    const random = seededRandom(seed);
    const start = Date.UTC(2026, 0, 1);
    return Array.from({ length: count }, (_, index) => {
        const [product, category, price] = pick(random, catalog);
        const quantity = 1 + Math.floor(random() * 20);
        return {
            id: `ORD-${String(1001 + index)}`,
            customer: pick(random, customers),
            country: pick(random, countries),
            product,
            category,
            quantity,
            price,
            total: quantity * price,
            status: pick(random, statuses),
            orderDate: new Date(start + Math.floor(random() * 330) * 86_400_000),
            express: random() < 0.3,
        };
    });
}

export const orders: readonly Order[] = createOrders();
