import type { ClientHierarchyInput } from './ClientHierarchy';
import type { ClientRowTransactionCandidate } from '../client/ClientRowTransactions';
import { normalizeHierarchyState } from './HierarchyNormalization.ts';
import { createClientDataView } from '../client/ClientDataPipeline.ts';
import {
    findGroup,
    invoke,
    type Inventory,
    type GroupRecord,
    type HierarchyStructure,
} from './ClientHierarchyBuildContext.ts';

/** Consumes the already prepared path/nested inventory, without owning its source. */
export function buildClientTree<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    old: Inventory<T> | undefined,
    changes?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<HierarchyStructure<T>> {
    const tree = input.tree;
    if (
        !tree ||
        tree.rowModel !== input.rowModel ||
        input.runtime.mode !== 'tree' ||
        input.state.mode !== 'tree'
    )
        throw new Error('Tree hierarchy requires the prepared inventory of its owned source');
    const adapter = tree.options.treeData;
    if (
        adapter.getDataPath !== input.runtime.treeData.getDataPath ||
        adapter.getChildren !== input.runtime.treeData.getChildren ||
        adapter.getTreeKey !== input.runtime.treeData.getTreeKey
    )
        throw new Error('Tree hierarchy inventory belongs to a different runtime adapter');

    const oldTree = old?.state.mode === 'tree' ? old : undefined;
    let nextHandle = oldTree?.nextHandle ?? 1;
    const allocate = (): number => {
        if (!Number.isSafeInteger(nextHandle + 1))
            throw new RangeError('Hierarchy handle capacity exceeded');
        return nextHandle++;
    };
    const groups = new Map<number, GroupRecord>();
    groups.set(0, {
        handle: 0,
        parent: null,
        segment: '',
        label: '',
        keyValue: null,
        level: 0,
        firstSource: -1,
        path: tree.rootPath,
        children: new Map(),
        leaves: [],
        eligible: false,
    });
    const handles = new Map<number, number>();
    const sourceLeaves = new Array<number>(tree.sourceRows.length);
    for (const node of tree.nodes.values()) {
        const parentHandle = node.parentHandle === null ? 0 : handles.get(node.parentHandle);
        if (parentHandle === undefined)
            throw new Error('Tree inventory requires parent-first metadata');
        const parent = groups.get(parentHandle)!;
        const handle = oldTree?.groups.get(parentHandle)?.children.get(node.segment) ?? allocate();
        handles.set(node.handle, handle);
        parent.children.set(node.segment, handle);
        groups.set(handle, {
            handle,
            parent: parentHandle,
            segment: node.segment,
            label: node.label,
            keyValue: node.label,
            level: parent.level + 1,
            firstSource: node.sourceIndex ?? -1,
            sourceIndex: node.sourceIndex,
            path: node.path,
            children: new Map(),
            leaves: [],
            eligible: false,
        });
        if (node.sourceIndex !== undefined) sourceLeaves[node.sourceIndex] = handle;
    }
    const state = normalizeHierarchyState(input.state, {
        columns: input.columnModel,
        rowMode: 'client',
        identity: tree.options.identity ?? null,
        runtime: input.runtime,
        getBranchStatus: (key): 'present' | 'absent' =>
            findGroup(groups, key.path) === undefined ? 'absent' : 'present',
    });
    if (state.mode !== 'tree') throw new Error('Expected tree hierarchy state');
    const filtered = invoke(input, () =>
        createClientDataView(input.rowModel, input.columnModel, input.valueService, {
            ...input.processing,
            sort: [],
            pagination: { ...input.processing.pagination, enabled: false },
        }),
    );
    const eligible = filtered.view.mapping === null ? null : new Set(filtered.view.mapping);
    for (let sourceIndex = 0; sourceIndex < sourceLeaves.length; sourceIndex++) {
        if (eligible !== null && !eligible.has(sourceIndex)) continue;
        let group: GroupRecord | undefined = groups.get(sourceLeaves[sourceIndex]);
        while (group && !group.eligible) {
            group.eligible = true;
            group = group.parent === null ? undefined : groups.get(group.parent);
        }
    }
    const sortColumns = input.processing.sort.map((item) => {
        const column = input.columnModel.getColumnById(item.colId);
        if (!column || column.kind !== undefined || !column.isSortable)
            throw new Error(`Invalid tree sort column "${item.colId}"`);
        return { column, direction: item.direction };
    });
    const sortValues = new Map<
        number,
        { data: T; sourceIndex: number; values: readonly unknown[] }
    >();
    if (sortColumns.length)
        for (const group of groups.values())
            if (group.eligible && group.sourceIndex !== undefined) {
                const data = input.rowModel.getSourceRow(group.sourceIndex)!;
                const sourceIndex = group.sourceIndex;
                sortValues.set(group.handle, {
                    data,
                    sourceIndex,
                    values: sortColumns.map(({ column }) =>
                        invoke(input, () =>
                            input.valueService.prepareSortValue(column, data, sourceIndex),
                        ),
                    ),
                });
            }
    const visibleChildren = new Map<number, readonly number[]>();
    for (const group of groups.values()) {
        const children = [...group.children.values()].filter(
            (handle) => groups.get(handle)!.eligible,
        );
        if (sortColumns.length)
            children.sort((leftHandle, rightHandle) => {
                const left = sortValues.get(leftHandle);
                const right = sortValues.get(rightHandle);
                for (let index = 0; index < sortColumns.length; index++) {
                    const valueA = left?.values[index];
                    const valueB = right?.values[index];
                    const blankA = valueA === null || valueA === undefined;
                    const blankB = valueB === null || valueB === undefined;
                    if (blankA || blankB) {
                        if (blankA !== blankB) return blankA ? 1 : -1;
                        continue;
                    }
                    const { column, direction } = sortColumns[index];
                    const compared = invoke(input, () =>
                        input.valueService.comparePreparedSortValues(
                            column,
                            valueA,
                            valueB,
                            left!.data,
                            right!.data,
                            left!.sourceIndex,
                            right!.sourceIndex,
                            direction,
                        ),
                    );
                    if (compared) return compared;
                }
                return 0;
            });
        visibleChildren.set(group.handle, children);
    }
    const sourceRemap = new Map<number, number>();
    if (old) {
        const previousSources = new Map<T, number>();
        for (let index = 0; index < old.input.rowModel.getSourceRowCount(); index++)
            previousSources.set(old.input.rowModel.getSourceRow(index)!, index);
        const updated = new Map(
            changes?.updated.map((row) => [row.sourceIndex, row.previousSourceIndex]),
        );
        const added = new Set(changes?.added.map((row) => row.sourceIndex));
        tree.sourceRows.forEach((data, index) => {
            const before =
                updated.get(index) ?? (added.has(index) ? undefined : previousSources.get(data));
            if (before !== undefined) sourceRemap.set(index, before);
        });
    }

    return {
        input,
        state,
        groups,
        leaves: new Map(),
        sourceLeaves,
        visibleChildren,
        eligible,
        eligibleRows: filtered.view.totalRowCount,
        leafOrder: [],
        nextHandle,
        keyColumns: [],
        sourceRemap,
    };
}
