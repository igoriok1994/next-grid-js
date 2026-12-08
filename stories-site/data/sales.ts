import { pick, seededRandom } from './random';

export interface Sale {
    id: string;
    region: string;
    country: string;
    product: string;
    quarter: string;
    units: number;
    revenue: number;
}

const markets: ReadonlyArray<readonly [region: string, countries: readonly string[]]> = [
    ['Europe', ['Germany', 'France', 'Lithuania', 'Spain']],
    ['Americas', ['USA', 'Canada', 'Brazil']],
    ['Asia Pacific', ['Japan', 'Australia', 'Singapore']],
];
const products: ReadonlyArray<readonly [name: string, price: number]> = [
    ['Laptop', 1299],
    ['Monitor', 349],
    ['Phone', 899],
    ['Headset', 129],
];
const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Deterministic sales lines for grouping and pivot examples. */
export function createSales(count = 600, seed = 11): Sale[] {
    const random = seededRandom(seed);
    return Array.from({ length: count }, (_, index) => {
        const [region, countries] = pick(random, markets);
        const [product, price] = pick(random, products);
        const units = 1 + Math.floor(random() * 40);
        return {
            id: `S${index + 1}`,
            region,
            country: pick(random, countries),
            product,
            quarter: pick(random, quarters),
            units,
            revenue: units * price,
        };
    });
}
