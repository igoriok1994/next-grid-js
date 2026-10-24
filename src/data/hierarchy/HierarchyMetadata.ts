export const DEFAULT_HIERARCHY_METADATA_LIMIT = 10_000;

export class HierarchyMetadataBudgetError extends Error {
    readonly count: number;
    readonly limit: number;
    constructor(count: number, limit: number) {
        super(`Hierarchy metadata budget exceeded: ${count} > ${limit}`);
        this.name = 'HierarchyMetadataBudgetError';
        this.count = count;
        this.limit = limit;
    }
}

export interface HierarchyMetadataUsage {
    readonly structuralAndSparse: number;
    readonly internedPathSegments: number;
    readonly structuralPathSegments: number;
}

/** Prefixes already represented by structural records must not be charged twice. */
export function validateHierarchyMetadataBudget(
    usage: Readonly<HierarchyMetadataUsage>,
    limit = DEFAULT_HIERARCHY_METADATA_LIMIT,
): number {
    for (const value of [
        usage.structuralAndSparse,
        usage.internedPathSegments,
        usage.structuralPathSegments,
    ])
        if (!Number.isSafeInteger(value) || value < 0)
            throw new Error('Invalid hierarchy metadata accounting');
    if (usage.structuralPathSegments > usage.internedPathSegments)
        throw new Error('Structural path accounting exceeds the shared interner');
    if (!Number.isSafeInteger(limit) || limit < 1)
        throw new Error('Invalid hierarchy metadata budget');
    const count =
        usage.structuralAndSparse + usage.internedPathSegments - usage.structuralPathSegments;
    if (!Number.isSafeInteger(count) || count > limit)
        throw new HierarchyMetadataBudgetError(count, limit);
    return count;
}
