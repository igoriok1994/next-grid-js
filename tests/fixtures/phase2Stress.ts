import type { ColumnDef } from '../../src/types.ts';

export interface Phase2StressRow {
    index: number;
    group: string;
    score: number;
}

export function createPhase2StressRows(count = 100_000): Phase2StressRow[] {
    return Array.from({ length: count }, (_, index) => ({
        index,
        group: index % 2 === 0 ? 'keep' : 'skip',
        score: index % 100,
    }));
}

export function createPhase2StressColumns(): ColumnDef<Phase2StressRow>[] {
    return Array.from({ length: 1_000 }, (_, index) => ({
        key: index === 1 ? 'group' : index === 2 ? 'score' : 'index',
        colId: `column-${index}`,
        name: `Column ${index}`,
        width: 80 + (index % 5) * 20,
        cellDataType: index === 1 ? 'text' : 'number',
        isSortable: index !== 1,
        isFilterable: index === 1 || index === 2,
    }));
}
