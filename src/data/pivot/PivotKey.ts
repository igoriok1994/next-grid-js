import type {
    HierarchyKeyValue,
    PivotConfig,
    PivotResultColumnKey,
    PivotResultRowKey,
} from '../../types';
import { decodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';

export function comparePivotSegments(a: string, b: string): number {
    if (a === b) return 0;
    const left = decodeHierarchyKey(a);
    const right = decodeHierarchyKey(b);
    const order = keyOrder(left) - keyOrder(right);
    if (order) return order;
    if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime();
    if (typeof left === 'number' && typeof right === 'number') return left < right ? -1 : 1;
    if (typeof left === 'string' && typeof right === 'string') return left < right ? -1 : 1;
    return left === false ? -1 : 1;
}

function keyOrder(value: HierarchyKeyValue): number {
    if (value == null) return 0;
    if (typeof value === 'boolean') return 1;
    if (typeof value === 'number') return 2;
    if (value instanceof Date) return 3;
    return 4;
}

export function getPivotSchemaKey(config: Readonly<PivotConfig>): string {
    return JSON.stringify([
        'pivot:1',
        config.rowGroupColumns,
        config.pivotColumns,
        config.measures.map(({ measureId, colId, aggFunc }) => [measureId, colId, aggFunc]),
    ]);
}

export function getPivotColumnId(key: Readonly<PivotResultColumnKey>): string {
    return JSON.stringify([
        'pivotColumn',
        key.schemaKey,
        key.pivotPath,
        key.measureId,
        key.totalKind,
    ]);
}

export function isGeneratedPivotColumnId(id: string): boolean {
    return id.startsWith('["pivotColumn",') || id.startsWith('["pivotGroup",');
}

export function assertPivotMeasureColumnId(
    id: string,
    config: Readonly<PivotConfig>,
    schemaKey = getPivotSchemaKey(config),
): void {
    let key: unknown;
    if (id.startsWith('["pivotColumn",')) {
        try {
            key = JSON.parse(id) as unknown;
        } catch {
            // The semantic check below reports the same error as other invalid IDs.
        }
    }
    if (
        !Array.isArray(key) ||
        key.length !== 5 ||
        key[1] !== schemaKey ||
        !Array.isArray(key[2]) ||
        !config.measures.some(({ measureId }) => measureId === key[3]) ||
        !(
            (key[4] === 'none' && key[2].length === config.pivotColumns.length) ||
            (key[4] === 'rowTotal' && config.rowTotals && key[2].length === 0)
        ) ||
        JSON.stringify(key) !== id
    )
        throw new TypeError('Server pivot requires a canonical result column ID');
    for (const segment of key[2]) decodeHierarchyKey(segment);
}

export function getPivotNodeId(key: Readonly<PivotResultRowKey>): string {
    return JSON.stringify([
        'pivotResult',
        key.dataEpoch,
        key.schemaKey,
        key.groupPath,
        key.totalKind,
    ]);
}

/** Zero-based display depth shared by client and server pivots (root group and grand total are 0). */
export function getPivotNodeLevel(key: Readonly<PivotResultRowKey>): number {
    return key.totalKind === 'groupTotal'
        ? key.groupPath.length
        : Math.max(0, key.groupPath.length - 1);
}
