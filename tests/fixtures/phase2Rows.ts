export type Phase2Group = 'alpha' | 'beta' | 'gamma' | 'delta';

export interface Phase2Row extends Record<string, unknown> {
    id: string;
    sourceIndex: number;
    duplicateKey: number;
    group: Phase2Group;
    label: string;
    score: number | null | undefined;
    active: boolean | null;
    createdAt: string;
    mixed: string | number | boolean | null;
}

const GROUPS: readonly Phase2Group[] = ['alpha', 'beta', 'gamma', 'delta'];

export function createPhase2Rows(count: number, idOffset = 0): Phase2Row[] {
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('Fixture row count must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(idOffset) || idOffset < 0) {
        throw new Error('Fixture ID offset must be a non-negative safe integer');
    }

    return Array.from({ length: count }, (_, sourceIndex) => {
        const stableIndex = sourceIndex + idOffset;
        const score =
            sourceIndex % 17 === 0
                ? null
                : sourceIndex % 19 === 0
                  ? undefined
                  : (sourceIndex * 37) % 1_000;
        const mixedSelector = sourceIndex % 4;
        const mixed =
            mixedSelector === 0
                ? `text-${sourceIndex % 23}`
                : mixedSelector === 1
                  ? sourceIndex % 101
                  : mixedSelector === 2
                    ? sourceIndex % 2 === 0
                    : null;

        return {
            id: `row-${String(stableIndex).padStart(8, '0')}`,
            sourceIndex,
            duplicateKey: sourceIndex % 31,
            group: GROUPS[sourceIndex % GROUPS.length],
            label: `Record ${String(sourceIndex % 997).padStart(3, '0')}`,
            score,
            active: sourceIndex % 13 === 0 ? null : sourceIndex % 2 === 0,
            createdAt: new Date(Date.UTC(2020, 0, 1 + (sourceIndex % 1_460))).toISOString(),
            mixed,
        };
    });
}
