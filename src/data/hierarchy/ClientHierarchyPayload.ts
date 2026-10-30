import type { ClientHierarchyInput } from './ClientHierarchy';
import type { ClientRowTransactionCandidate } from '../client/ClientRowTransactions';
import type { PreparedHierarchyIndexChange } from './HierarchyIndex';
import { sameStrings, type Inventory, type LeafRecord } from './ClientHierarchyBuildContext.ts';
import { materializeHierarchyPath } from './HierarchyKey.ts';
import { readGroupingSegment } from './ClientGroupingBuilder.ts';
import { isBuiltInAggregate } from './AggregateBuiltIns.ts';
import { createPaginationProjection } from '../client/ClientSidePagination.ts';

export interface PreparedClientHierarchyPayload<T extends object> {
    readonly inventory: Inventory<T>;
    readonly index: Readonly<PreparedHierarchyIndexChange<T>>;
}

/** Narrow key-based update preparation; acceptance stays with ClientHierarchy. */
export function prepareClientHierarchyPayload<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    old: Inventory<T>,
    changes: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<PreparedClientHierarchyPayload<T>> | null {
    const keys = input.identity.getRowKeyFields();
    const previousKeys = old.input.identity.getRowKeyFields();
    if (
        !keys ||
        !previousKeys ||
        !sameStrings(keys, previousKeys) ||
        input.runtime.mode !== 'group' ||
        input.state.mode !== 'group' ||
        old.state.mode !== 'group' ||
        changes.kind !== 'changed' ||
        changes.structural ||
        changes.added.length ||
        changes.removed.length ||
        !changes.updated.length ||
        input.runtime !== old.input.runtime ||
        input.tree !== old.input.tree ||
        input.columnModel !== old.input.columnModel ||
        input.valueService !== old.input.valueService ||
        input.valueService.getValue !== old.keyReader ||
        input.runtime.rowGrouping.keyGetter !== undefined ||
        !(
            input.state === old.state ||
            (input.state === old.input.state && Object.isFrozen(input.state))
        ) ||
        old.input.rowModel.getDataVersion() !== old.sourceVersion ||
        input.rowModel.getDataVersion() !== old.sourceVersion + 1 ||
        input.rowModel.getSourceRowCount() !== old.input.rowModel.getSourceRowCount() ||
        input.identity.getDataEpoch() !== old.sourceEpoch ||
        old.eligibleSourceIndices !== null
    )
        return null;

    const query = input.processing;
    const previousQuery = old.input.processing;
    if (
        query.quickFilter ||
        previousQuery.quickFilter ||
        query.sort.length ||
        previousQuery.sort.length ||
        Object.keys(query.filters).length ||
        Object.keys(previousQuery.filters).length
    )
        return null;
    if (
        input.columnModel
            .getColumns()
            .some(
                (column) =>
                    column.kind === undefined &&
                    (column.key === undefined ||
                        column.valueGetter !== undefined ||
                        column.comparator !== undefined ||
                        column.filterPredicate !== undefined ||
                        column.quickFilterTextGetter !== undefined ||
                        column.valueParser !== undefined ||
                        column.valueValidator !== undefined ||
                        column.valueSetter !== undefined ||
                        column.valueEquals !== undefined ||
                        typeof column.isEditable === 'function'),
            )
    )
        return null;
    if (old.state.valueColumns.some((column) => !isBuiltInAggregate(column.aggFunc))) return null;
    for (const column of old.keyColumns)
        if (column.key !== input.columnModel.getColumnById(column.colId)?.key) return null;

    const leaves = new Map<number, LeafRecord<T>>();
    const payloads: { handle: number; data: T }[] = [];
    const affected = new Set<number>();
    for (const update of changes.updated) {
        const sourceIndex = update.sourceIndex;
        const handle = old.sourceLeaves[sourceIndex];
        const leaf = old.leaves.get(handle);
        if (
            sourceIndex !== update.previousSourceIndex ||
            !leaf ||
            leaf.data !== update.previousData ||
            old.input.rowModel.getSourceRow(sourceIndex) !== update.previousData ||
            input.rowModel.getSourceRow(sourceIndex) !== update.data ||
            input.identity.getRowId(sourceIndex, update.data) !== leaf.rowId
        )
            return null;
        const path = materializeHierarchyPath(old.groups.get(leaf.parent)!.path);
        if (path.length !== old.keyColumns.length) return null;
        for (let index = 0; index < path.length; index++)
            if (
                readGroupingSegment(input, old.keyColumns[index], update.data, sourceIndex) !==
                path[index]
            )
                return null;
        leaves.set(handle, Object.freeze({ ...leaf, data: update.data }));
        payloads.push({ handle, data: update.data });
        affected.add(handle);
    }
    const index = old.index.prepareClientPayloadUpdates(payloads);
    if (!index) return null;
    // Keep one aggregate cache/source owner and its existing dirty-ancestor algorithms.
    const aggregates = old.service.prepare(
        {
            rowModel: input.rowModel,
            columnModel: input.columnModel,
            valueService: input.valueService,
            topology: old.aggregateTopology,
            valueColumns: old.state.valueColumns,
            registry: input.runtime.aggregateFunctions,
            scope: old.state.aggregationScope,
            eligibleSourceIndices: old.eligibleSourceIndices,
            sourceEpoch: input.identity.getDataEpoch(),
            runCallback: input.runCallback,
        },
        old.aggregates,
        affected,
    );
    const nextLeaves = new Map(old.leaves);
    for (const [handle, leaf] of leaves) nextLeaves.set(handle, leaf);
    const projection = createPaginationProjection(index.visibleCount, input.processing.pagination);
    return {
        index,
        inventory: {
            ...old,
            input,
            leaves: nextLeaves,
            aggregates,
            view: index.projection,
            projection,
            counts: Object.freeze({ ...old.counts, pageNodes: projection.windowLength }),
            sourceVersion: input.rowModel.getDataVersion(),
        },
    };
}
