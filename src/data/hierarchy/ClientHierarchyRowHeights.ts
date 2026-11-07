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
    previous?: ClientHierarchy<T>,
    filteredFullWidthSources?: Set<number>,
): Readonly<PreparedHierarchyIndexChange<T>> | null {
    const options = inventory.input.rowHeights;
    if (!options?.getHeight && !options?.getFullWidth) return base ?? null;
    const old = previous?.getBuildContext();
    const preserve =
        !handles &&
        old?.index === inventory.index &&
        old.input.rowModel === inventory.input.rowModel &&
        old.sourceVersion === inventory.sourceVersion &&
        old.sourceEpoch === inventory.sourceEpoch &&
        old.input.rowHeights?.getFullWidth === options.getFullWidth &&
        old.input.rowHeights?.estimate === options.estimate &&
        old.input.rowHeights?.fullWidthHeight === options.fullWidthHeight &&
        old.input.rowHeights?.minHeight === options.minHeight &&
        old.input.rowHeights?.maxHeight === options.maxHeight;
    const updates: { handle: number; height: number; fullWidth?: boolean }[] = [];
    const ranks = handles ?? pageRanks(inventory.projection.windowLength);
    for (const index of ranks) {
        const node = handles
            ? hierarchy.getHeightNode(index)
            : hierarchy.getDisplayedRowNode(index);
        if (!node) {
            if (handles)
                validateFilteredHeight(hierarchy, inventory, index, filteredFullWidthSources);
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
        const fullWidth =
            params.kind === 'data' && options.getFullWidth
                ? invoke(inventory.input, () => options.getFullWidth!(params))
                : false;
        if (typeof fullWidth !== 'boolean') throw new Error('getFullWidth must return a boolean');
        const rank = inventory.projection.windowStart + index;
        const handle = handles ? index : inventory.view.getAt(rank)!.handle!;
        const value = fullWidth
            ? preserve && inventory.index.isFullWidth(handle)
                ? inventory.index.getRowHeight(handle)
                : options.fullWidthHeight
            : invoke(inventory.input, () => options.getHeight?.(params));
        updates.push({
            handle,
            height: value === undefined ? options.estimate : value,
            ...(options.getFullWidth ? { fullWidth } : undefined),
        });
    }
    return inventory.index.prepareRowHeights(updates, base ?? undefined);
}

/** Filtered source data has no display slot to patch, but explicit invalidation must still validate it. */
function validateFilteredHeight<T extends object>(
    hierarchy: ClientHierarchy<T>,
    inventory: Inventory<T>,
    handle: number,
    fullWidthSources?: Set<number>,
): void {
    const leaf = inventory.leaves.get(handle);
    const sourceIndex = leaf?.sourceIndex ?? inventory.groups.get(handle)?.sourceIndex;
    if (sourceIndex === undefined) return;
    const data = leaf?.data ?? inventory.input.rowModel.getSourceRow(sourceIndex);
    const key = hierarchy.getNodeKey(handle);
    if (data === undefined || key === undefined) return;
    const options = inventory.input.rowHeights!;
    const params = Object.freeze({
        kind: 'data',
        address: Object.freeze({ kind: 'node', key }),
        data,
        sourceIndex,
        dataVersion: inventory.sourceVersion,
    } as const);
    const fullWidth = options.getFullWidth
        ? invoke(inventory.input, () => options.getFullWidth!(params))
        : false;
    if (typeof fullWidth !== 'boolean') throw new Error('getFullWidth must return a boolean');
    const value = fullWidth
        ? options.fullWidthHeight
        : invoke(inventory.input, () => options.getHeight?.(params));
    const height = value ?? options.estimate;
    if (!Number.isFinite(height) || height < options.minHeight || height > options.maxHeight)
        throw new Error('Hierarchy row height is outside configured bounds');
    if (fullWidth) fullWidthSources?.add(sourceIndex);
}

function* pageRanks(count: number): IterableIterator<number> {
    for (let index = 0; index < count; index++) yield index;
}
