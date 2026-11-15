import type { ClientPivotInput } from '../../src/data/pivot/PivotTypes';
import { ColumnModel } from '../../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../../src/model/RowModel.ts';
import { ValueService } from '../../src/model/ValueService.ts';

export interface PivotRow {
    readonly key: unknown;
    readonly sub?: unknown;
    readonly group?: unknown;
    readonly amount?: unknown;
    readonly note?: string;
}

export const unevenPivotRows: readonly PivotRow[] = [
    { group: 'A', sub: 'x', key: 'x', amount: 1, note: 'yes match' },
    { group: 'A', sub: 'y', key: 'y', amount: 3, note: 'yes hidden' },
    { group: 'B', sub: 'x', key: 'x', amount: 9, note: 'no match' },
    { group: 'B', sub: 'x', key: 'y', amount: Infinity, note: 'no' },
    { group: 'B', sub: 'x', key: 'y', amount: 'text', note: 'no' },
];

export function brutePivotAggregate(rows: readonly PivotRow[], name: string): number | null {
    const numeric = rows.flatMap(({ amount }) =>
        typeof amount === 'number' && Number.isFinite(amount) ? [amount] : [],
    );
    const sum = numeric.reduce((total, value) => total + value, 0);
    switch (name) {
        case 'sum':
            return sum;
        case 'count':
            return rows.length;
        case 'min':
            return numeric.length ? Math.min(...numeric) : null;
        case 'max':
            return numeric.length ? Math.max(...numeric) : null;
        case 'avg':
            return numeric.length ? sum / numeric.length : null;
        default:
            throw new Error(`Unknown oracle aggregate ${name}`);
    }
}

export function pivotInput(
    rows: readonly PivotRow[],
    patch: Partial<ClientPivotInput<PivotRow>> = {},
): ClientPivotInput<PivotRow> {
    const rowModel = patch.rowModel ?? new ClientSideRowModel(rows);
    return {
        rowMode: 'client',
        treeData: false,
        rowModel,
        columnModel: new ColumnModel<PivotRow>([
            { key: 'key', isFilterable: true },
            { key: 'sub' },
            { key: 'group', isFilterable: true },
            { key: 'amount', isFilterable: true },
            { key: 'note', isFilterable: true },
        ]),
        valueService: new ValueService(),
        options: {
            pivotColumns: ['key'],
            rowGroupColumns: [],
            measures: [{ measureId: 'sum', colId: 'amount', aggFunc: 'sum' }],
        },
        processing: { filters: {}, quickFilter: '' },
        base: {
            owner: {},
            dataEpoch: 'source',
            sourceRevision: rowModel.getDataVersion(),
            contextRevision: 0,
        },
        runCallback: <R>(work: () => R): R => work(),
        assertCurrent(): void {},
        ...patch,
    };
}
