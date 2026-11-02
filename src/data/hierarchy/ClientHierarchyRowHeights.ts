import type { ClientHierarchy } from './ClientHierarchy';
import { invoke, type Inventory } from './ClientHierarchyBuildContext.ts';
import type { PreparedHierarchyIndexChange } from './HierarchyIndex';
import type { HeightParams } from '../../types/layout';

/** Unknown user callbacks are a conservative prepared-page pass, never a binding callback. */
export function prepareClientHierarchyRowHeights<T extends object>(
    hierarchy: ClientHierarchy<T>,
    inventory: Inventory<T>,
    base?: Readonly<PreparedHierarchyIndexChange<T>> | null,
    handles?: ReadonlySet<number>,
): Readonly<PreparedHierarchyIndexChange<T>> | null {
    const options = inventory.input.rowHeights;
    if (!options?.getHeight) return base ?? null;
    const updates: { handle: number; height: number }[] = [];
    const ranks = handles ?? pageRanks(inventory.projection.windowLength);
    for (const index of ranks) {
        const node = handles
            ? hierarchy.getHeightNode(index)
            : hierarchy.getDisplayedRowNode(index);
        if (!node) {
            if (handles) validateFilteredHeight(hierarchy, inventory, index);
            continue;
        }
        const address = Object.freeze({ kind: 'node' as const, key: node.key });
        const params: Readonly<HeightParams<T>> =
            node.kind === 'leaf' || (node.kind === 'tree' && node.hasData)
                ? Object.freeze({
                      kind: 'data',
                      address,
                      data: node.data,
                      sourceIndex: node.sourceIndex,
                      dataVersion: inventory.sourceVersion,
                  })
                : Object.freeze({ kind: 'synthetic', address, node });
        const value = invoke(inventory.input, () => options.getHeight!(params));
        const rank = inventory.projection.windowStart + index;
        const handle = handles ? index : inventory.view.getAt(rank)!.handle!;
        updates.push({ handle, height: value === undefined ? options.estimate : value });
    }
    return inventory.index.prepareRowHeights(updates, base ?? undefined);
}

/** Filtered source data has no display slot to patch, but explicit invalidation must still validate it. */
function validateFilteredHeight<T extends object>(
    hierarchy: ClientHierarchy<T>,
    inventory: Inventory<T>,
    handle: number,
): void {
    const leaf = inventory.leaves.get(handle);
    const sourceIndex = leaf?.sourceIndex ?? inventory.groups.get(handle)?.sourceIndex;
    if (sourceIndex === undefined) return;
    const data = leaf?.data ?? inventory.input.rowModel.getSourceRow(sourceIndex);
    const key = hierarchy.getNodeKey(handle);
    if (data === undefined || key === undefined) return;
    const options = inventory.input.rowHeights!;
    const value = invoke(inventory.input, () =>
        options.getHeight!(
            Object.freeze({
                kind: 'data',
                address: Object.freeze({ kind: 'node', key }),
                data,
                sourceIndex,
                dataVersion: inventory.sourceVersion,
            }),
        ),
    );
    const height = value ?? options.estimate;
    if (!Number.isFinite(height) || height < options.minHeight || height > options.maxHeight)
        throw new Error('Hierarchy row height is outside configured bounds');
}

function* pageRanks(count: number): IterableIterator<number> {
    for (let index = 0; index < count; index++) yield index;
}
