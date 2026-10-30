import type { ClientHierarchyInput } from './ClientHierarchy';
import type { ClientRowTransactionCandidate } from '../client/ClientRowTransactions';
import type { NormalizedColumn } from '../../model/ColumnModel';
import type { HierarchyKeyValue } from './HierarchyTypes';
import { normalizeHierarchyState } from './HierarchyNormalization.ts';
import { encodeHierarchyKey, decodeHierarchyKey } from './HierarchyKey.ts';
import { createClientDataView } from '../client/ClientDataPipeline.ts';
import {
    findGroup,
    invoke,
    sameStrings,
    type Inventory,
    type GroupRecord,
    type LeafRecord,
    type HierarchyStructure,
} from './ClientHierarchyBuildContext.ts';

/** Prepares grouping metadata only; the coordinator owns index/aggregate acceptance. */
export function buildClientGrouping<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    old: Inventory<T> | undefined,
    sourceVersion: number,
    changes?: Readonly<ClientRowTransactionCandidate<T>>,
): Readonly<HierarchyStructure<T>> {
    if (input.runtime.mode !== 'group' || input.state.mode !== 'group')
        throw new Error('Expected grouped hierarchy state');
    const columns = resolveGroupingColumns(input);
    const schemaMatches =
        old !== undefined &&
        old.state.mode === 'group' &&
        sameStrings(input.state.columns, old.state.columns);
    const sourceEpoch = input.identity.getDataEpoch();
    const keyCacheReusable =
        schemaMatches &&
        old.sourceEpoch === sourceEpoch &&
        input.valueService === old.input.valueService &&
        old.keyReader === input.valueService.getValue &&
        old.input.runtime.mode === 'group' &&
        old.input.runtime.rowGrouping.keyGetter === input.runtime.rowGrouping.keyGetter &&
        columns.every(
            (column, index) =>
                column.key === old.keyColumns[index].key &&
                column.valueGetter === old.keyColumns[index].valueGetter,
        ) &&
        ((input.rowModel === old.input.rowModel && sourceVersion === old.sourceVersion) ||
            (changes !== undefined && old.input.rowModel.getDataVersion() === old.sourceVersion));
    let nextHandle = schemaMatches ? old.nextHandle : 1;
    const allocate = (): number => {
        if (!Number.isSafeInteger(nextHandle + 1))
            throw new RangeError('Hierarchy handle capacity exceeded');
        return nextHandle++;
    };
    const root: GroupRecord = {
        handle: 0,
        parent: null,
        segment: '',
        level: 0,
        firstSource: -1,
        keyValue: undefined,
        label: '',
        path: schemaMatches
            ? old.groups.get(0)!.path
            : Object.freeze({ id: 0, parent: null, segment: '', depth: 0 }),
        children: new Map(),
        leaves: [],
        eligible: false,
    };
    const groups = new Map<number, GroupRecord>([[0, root]]);
    const leaves = new Map<number, LeafRecord<T>>();
    const sourceLeaves: number[] = [];
    const oldLeaves = new Map<number, Map<string, number>>();
    if (schemaMatches)
        for (const leaf of old.leaves.values()) {
            const siblings = oldLeaves.get(leaf.parent) ?? new Map<string, number>();
            siblings.set(leaf.rowId, leaf.handle);
            oldLeaves.set(leaf.parent, siblings);
        }
    const count = input.rowModel.getSourceRowCount();
    const sourceRemap = new Map<number, number>();
    const changedSources = new Map(
        changes?.updated.map((row) => [row.sourceIndex, row.previousSourceIndex]),
    );
    const addedSources = new Set(changes?.added.map((row) => row.sourceIndex));
    const ensureGroup = (
        parent: GroupRecord,
        segment: string,
        sourceIndex: number,
    ): GroupRecord => {
        let handle = parent.children.get(segment);
        if (handle === undefined) {
            handle = schemaMatches
                ? old.groups.get(parent.handle)?.children.get(segment)
                : undefined;
            handle ??= allocate();
            parent.children.set(segment, handle);
            const keyValue = decodeHierarchyKey(segment);
            const path = schemaMatches ? old.groups.get(handle)?.path : undefined;
            groups.set(handle, {
                handle,
                parent: parent.handle,
                segment,
                level: parent.level + 1,
                firstSource: sourceIndex,
                keyValue,
                label: groupLabel(keyValue),
                path:
                    path?.parent === parent.path
                        ? path
                        : Object.freeze({
                              id: handle,
                              parent: parent.path,
                              segment,
                              depth: parent.level + 1,
                          }),
                children: new Map(),
                leaves: [],
                eligible: false,
            });
        }
        return groups.get(handle)!;
    };
    for (let sourceIndex = 0; sourceIndex < count; sourceIndex++) {
        const data = input.rowModel.getSourceRow(sourceIndex)!;
        const rowId = invoke(input, () => input.identity.getRowId(sourceIndex, data));
        if (rowId === undefined) throw new Error('Missing hierarchy source row identity');
        const previousSource =
            old === undefined
                ? undefined
                : (changedSources.get(sourceIndex) ??
                  (addedSources.has(sourceIndex)
                      ? undefined
                      : old.stableIdentity
                        ? invoke(input, () => old.input.identity.getSourceIndexById(rowId))
                        : old.sourceEpoch === sourceEpoch
                          ? sourceIndex
                          : undefined));
        if (previousSource !== undefined) sourceRemap.set(sourceIndex, previousSource);
        let parent = root;
        const cachedLeaf =
            keyCacheReusable &&
            previousSource !== undefined &&
            (previousSource === sourceIndex || input.runtime.rowGrouping.keyGetter === undefined)
                ? old.leaves.get(old.sourceLeaves[previousSource])
                : undefined;
        if (cachedLeaf?.data === data) {
            // Reuse interned parent links instead of storing a full key path per source row.
            const missing: GroupRecord[] = [];
            let cached = old!.groups.get(cachedLeaf.parent)!;
            while (!groups.has(cached.handle)) {
                missing.push(cached);
                cached = old!.groups.get(cached.parent!)!;
            }
            parent = groups.get(cached.handle)!;
            for (let index = missing.length - 1; index >= 0; index--)
                parent = ensureGroup(parent, missing[index].segment, sourceIndex);
        } else
            for (const column of columns) {
                const segment = readGroupingSegment(input, column, data, sourceIndex);
                parent = ensureGroup(parent, segment, sourceIndex);
            }
        const handle = oldLeaves.get(parent.handle)?.get(rowId) ?? allocate();
        if (leaves.has(handle)) throw new Error('Duplicate hierarchy leaf identity');
        leaves.set(handle, { handle, parent: parent.handle, sourceIndex, rowId, data });
        parent.leaves.push(handle);
        sourceLeaves[sourceIndex] = handle;
    }
    const state = normalizeHierarchyState(input.state, {
        columns: input.columnModel,
        rowMode: 'client',
        identity: null,
        runtime: input.runtime,
        getBranchStatus: (key): 'present' | 'absent' =>
            findGroup(groups, key.path) === undefined ? 'absent' : 'present',
    });
    if (state.mode === 'flat') throw new Error('Expected active client hierarchy state');
    const grouped = new Set(state.columns);
    for (const item of input.processing.sort) {
        const column = input.columnModel.getColumnById(item.colId);
        if (!column || column.kind !== undefined || !column.isSortable)
            throw new Error(`Invalid hierarchy sort column "${item.colId}"`);
    }
    const result = invoke(input, () =>
        createClientDataView(input.rowModel, input.columnModel, input.valueService, {
            ...input.processing,
            sort: input.processing.sort.filter((item) => !grouped.has(item.colId)),
            pagination: { ...input.processing.pagination, enabled: false },
        }),
    );
    const eligible = result.view.mapping === null ? null : new Set<number>(result.view.mapping);
    const leafOrder: number[] =
        result.view.mapping === null
            ? sourceLeaves
            : Array.from(result.view.mapping, (sourceIndex) => sourceLeaves[sourceIndex]);
    const visibleChildren = new Map<number, number[]>();
    for (const handle of leafOrder) {
        const leaf = leaves.get(handle)!;
        const siblings = visibleChildren.get(leaf.parent) ?? [];
        siblings.push(handle);
        visibleChildren.set(leaf.parent, siblings);
        let group: GroupRecord | undefined = groups.get(leaf.parent);
        while (group && !group.eligible) {
            group.eligible = true;
            group = group.parent === null ? undefined : groups.get(group.parent);
        }
    }
    for (const group of groups.values()) {
        const children = Array.from(group.children.values());
        const sort = input.processing.sort.find(
            (item) => item.colId === state.columns[group.level],
        );
        if (sort && children.length > 1) {
            const column = Object.freeze({
                ...columns[group.level],
                cellDataType: 'auto' as const,
            });
            const prepared = children.map((handle) => {
                const group = groups.get(handle)!;
                return { group, data: input.rowModel.getSourceRow(group.firstSource)! };
            });
            prepared.sort(
                (left, right) =>
                    invoke(input, () =>
                        input.valueService.comparePreparedSortValues(
                            column,
                            left.group.keyValue,
                            right.group.keyValue,
                            left.data,
                            right.data,
                            left.group.firstSource,
                            right.group.firstSource,
                            sort.direction,
                        ),
                    ) || left.group.firstSource - right.group.firstSource,
            );
            for (let position = 0; position < prepared.length; position++)
                children[position] = prepared[position].group.handle;
        }
        const visible = children.filter((handle) => groups.get(handle)!.eligible);
        visibleChildren.set(group.handle, [
            ...visible,
            ...(visibleChildren.get(group.handle) ?? []),
        ]);
    }
    return {
        input,
        state,
        groups,
        leaves,
        sourceLeaves,
        visibleChildren,
        eligible,
        eligibleRows: result.view.totalRowCount,
        leafOrder,
        nextHandle,
        keyColumns: columns,
        sourceRemap,
    };
}
export function readGroupingSegment<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
    column: Readonly<NormalizedColumn<T>>,
    data: T,
    sourceIndex: number,
): string {
    try {
        return invoke(input, () => {
            const value = input.valueService.getValue(column, data, sourceIndex);
            const key =
                input.runtime.mode === 'group' && input.runtime.rowGrouping.keyGetter
                    ? input.runtime.rowGrouping.keyGetter({
                          data,
                          colId: column.colId,
                          sourceIndex,
                          value,
                      })
                    : value;
            return encodeHierarchyKey(key as Parameters<typeof encodeHierarchyKey>[0]);
        });
    } catch (error) {
        throw new Error(
            `Column "${column.colId}" grouping key at source row ${sourceIndex} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

function resolveGroupingColumns<T extends object>(
    input: Readonly<ClientHierarchyInput<T>>,
): readonly Readonly<NormalizedColumn<T>>[] {
    if (
        !input.state.columns.length ||
        new Set(input.state.columns).size !== input.state.columns.length
    )
        throw new Error('Hierarchy requires unique grouping columns');
    if (
        input.runtime.mode !== 'group' ||
        !sameStrings(input.state.columns, input.runtime.rowGrouping.columns)
    )
        throw new Error('Hierarchy runtime grouping schema does not match state');
    return input.state.columns.map((id) => {
        const column = input.columnModel.getColumnById(id);
        if (!column || column.kind !== undefined)
            throw new Error(`Unknown hierarchy data column "${id}"`);
        return column;
    });
}
function groupLabel(value: HierarchyKeyValue): string {
    return value === null || value === undefined
        ? ''
        : value instanceof Date
          ? value.toISOString()
          : String(value);
}
