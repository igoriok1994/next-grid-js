import { DEFAULT_VALUE_LABELS, type GridValueLabels } from '../locale/valueLabels.ts';
import type {
    ColumnGroupDef,
    ColumnState,
    ColumnStateItem,
    PivotDormantColumnState,
} from '../types';
import type { PivotColumnDefinition } from './ColumnModel';
import type { PreparedPivotSchema } from '../data/pivot/PivotTypes';
import { decodeHierarchyKey } from '../data/hierarchy/HierarchyKey.ts';
import { normalizePivotDormantColumns } from '../grid/GridPivotState.ts';

export function reconcilePivotColumns(
    schemaKey: string,
    definitions: readonly Readonly<PivotColumnDefinition>[],
    active: Readonly<ColumnState>,
    dormant: readonly Readonly<PivotDormantColumnState>[],
    previousSchemaKey = schemaKey,
): Readonly<{
    columns: Readonly<ColumnState>;
    dormantColumns: readonly Readonly<PivotDormantColumnState>[];
}> {
    const entries = new Map(
        normalizePivotDormantColumns(dormant).map((entry) => [
            JSON.stringify([entry.schemaKey, entry.columns.columns[0].colId]),
            entry,
        ]),
    );
    const ids = new Set(definitions.map((column) => column.colId));
    const columns: Readonly<ColumnStateItem>[] = active.columns.filter((item) =>
        ids.has(item.colId),
    );
    for (const item of active.columns)
        if (!ids.has(item.colId)) {
            const key = JSON.stringify([previousSchemaKey, item.colId]);
            entries.delete(key);
            entries.set(
                key,
                Object.freeze({
                    schemaKey: previousSchemaKey,
                    columns: Object.freeze({ version: 1 as const, columns: Object.freeze([item]) }),
                }),
            );
        }
    for (const definition of definitions) {
        const key = JSON.stringify([schemaKey, definition.colId]);
        if (!columns.some((item) => item.colId === definition.colId))
            columns.push(
                entries.get(key)?.columns.columns[0] ??
                    Object.freeze({
                        colId: definition.colId,
                        width: definition.width ?? (definition.kind === 'pivotGroup' ? 220 : 150),
                        isVisible: true,
                        pinned: definition.pinned ?? null,
                        flex: definition.flex ?? null,
                    }),
            );
        entries.delete(key);
    }
    const firstMeasure = definitions.find((column) => column.kind === 'pivotResult');
    if (
        firstMeasure &&
        !columns.some(
            (item) =>
                item.isVisible &&
                definitions.some(
                    (column) => column.colId === item.colId && column.kind === 'pivotResult',
                ),
        )
    ) {
        const index = columns.findIndex((item) => item.colId === firstMeasure.colId);
        columns[index] = Object.freeze({ ...columns[index], isVisible: true });
    }
    while (entries.size > 512) entries.delete(entries.keys().next().value!);
    return Object.freeze({
        columns: Object.freeze({ version: 1 as const, columns: Object.freeze(columns) }),
        dormantColumns: Object.freeze([...entries.values()]),
    });
}

export function createPivotColumnGroups(
    schema: Readonly<PreparedPivotSchema>,
    labels: Readonly<GridValueLabels> = DEFAULT_VALUE_LABELS,
): readonly ColumnGroupDef[] {
    type MutableGroup = { groupId: string; name: string; children: (string | MutableGroup)[] };
    const roots: MutableGroup[] = [];
    const prefixes = new Map<string, MutableGroup>();
    for (const column of schema.columns) {
        const path = column.key.totalKind === 'rowTotal' ? ['totals'] : column.key.pivotPath;
        let children: (string | MutableGroup)[] = roots;
        for (let depth = 0; depth < path.length; depth++) {
            const groupId = JSON.stringify([
                'pivotHeader',
                schema.schemaKey,
                column.key.totalKind,
                path.slice(0, depth + 1),
            ]);
            let group = prefixes.get(groupId);
            if (!group) {
                const value =
                    column.key.totalKind === 'rowTotal'
                        ? labels.pivotTotalsGroup
                        : decodeHierarchyKey(path[depth]);
                group = {
                    groupId,
                    name:
                        value == null
                            ? labels.blank
                            : value instanceof Date
                              ? value.toISOString()
                              : String(value),
                    children: [],
                };
                prefixes.set(groupId, group);
                children.push(group);
            }
            children = group.children;
        }
        children.push(column.colId);
    }
    return roots;
}
