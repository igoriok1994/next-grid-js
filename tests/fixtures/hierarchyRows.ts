import type { HierarchyIndexEntry } from '../../src/data/hierarchy/HierarchyIndex.ts';
import { encodeHierarchyKey } from '../../src/data/hierarchy/HierarchyKey.ts';

export interface HierarchyFixtureRow {
    readonly id: string;
}

export function createHierarchyRankInventory(
    count: number,
    chain = false,
): readonly HierarchyIndexEntry<HierarchyFixtureRow>[] {
    return Array.from({ length: count }, (_, index) => ({
        node: {
            handle: index + 1,
            parentHandle: chain && index > 0 ? index : null,
            siblingIndex: chain ? 0 : index,
            segment: encodeHierarchyKey(String(index + 1)),
            kind: 'group' as const,
            label: String(index + 1),
        },
        expanded: chain,
        childCount: chain && index < count - 1 ? 1 : 0,
    }));
}
