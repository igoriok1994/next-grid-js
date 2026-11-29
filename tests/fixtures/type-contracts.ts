import type { Grid } from '../../src/grid/Grid.ts';
import type { ValueService } from '../../src/model/ValueService.ts';
import { encodeHierarchyKey, decodeHierarchyKey } from '../../src/index.ts';
import type {
    ColumnDef,
    BaseColumnDef,
    GridApi,
    GridOptions,
    RowNode,
    RowSource,
    ColumnMenuItem,
    ColumnMenuItemDef,
    ColumnMenuOptions,
    DisplayNode,
    HierarchyNodeKey,
    HierarchyOptions,
    SelectionStateV1,
    SelectionStateV2,
    GridStateV3Patch,
} from '../../src/types.ts';

export const canonicalServerGroupKey: string = encodeHierarchyKey('North');
export const decodedServerGroupKey: ReturnType<typeof decodeHierarchyKey> =
    decodeHierarchyKey(canonicalServerGroupKey);

export function verifyLegacySelectionTypes(current: SelectionStateV2): void {
    // @ts-expect-error Legacy snapshots must not accept hierarchy-capable version 2.
    const old: SelectionStateV1 = current;
    // @ts-expect-error Grid state v3 retains the original selection contract.
    const patch: GridStateV3Patch = { version: 3, selection: current };
    const legacy: SelectionStateV1 = {
        version: 1,
        rowIdentity: { kind: 'stable' },
        rowIds: [],
        ranges: [
            {
                rangeId: 'bad',
                colIds: ['id'],
                // @ts-expect-error The legacy cohort is not widened through a current alias.
                rows: { kind: 'hierarchy', schemaKey: 'group' },
                anchor: { kind: 'id', rowId: 'a', colId: 'id' },
                focus: { kind: 'id', rowId: 'a', colId: 'id' },
            },
        ],
    };
    void old;
    void patch;
    void legacy;
}

export function verifySyntheticNodeContract(
    node: Extract<DisplayNode<PlainRow>, { kind: 'group' }>,
): void {
    // @ts-expect-error Synthetic nodes cannot impersonate source data.
    const data: PlainRow = node.data;
    // @ts-expect-error Synthetic nodes cannot claim a source index.
    const index: number = node.sourceIndex;
    void data;
    void index;
}

// @ts-expect-error A grouped leaf must distinguish its own data identity from the group path.
export const ambiguousLeafKey: HierarchyNodeKey = {
    mode: 'group',
    kind: 'data',
    columns: ['id'],
    path: ['["number",1]'],
};
// @ts-expect-error A tree path never carries a grouping schema.
export const groupedTreeKey: HierarchyNodeKey = {
    mode: 'tree',
    kind: 'branch',
    columns: ['id'],
    path: ['["string","a"]'],
};
export const ambiguousTreeOptions: HierarchyOptions<PlainRow> = {
    // @ts-expect-error Tree input selects one adapter, not conflicting parentage sources.
    treeData: { getDataPath: () => ['a'], getChildren: () => [] },
};

interface PlainRow {
    id: number;
    label: string;
}

export type PlainRowPublicContracts = {
    column: ColumnDef<PlainRow>;
    options: GridOptions<PlainRow>;
    api: GridApi<PlainRow>;
    node: RowNode<PlainRow>;
    source: RowSource<PlainRow>;
};

export type PlainRowInternalContracts = {
    grid: Grid<PlainRow>;
    values: ValueService<PlainRow>;
};

export const computedColumn: ColumnDef<PlainRow> = {
    colId: 'derived',
    valueGetter: ({ data }) => data.id * 2,
};
export const dataColumn: ColumnDef<PlainRow> = { key: 'id' };
// @ts-expect-error Computed columns require an explicit ID.
export const missingComputedId: ColumnDef<PlainRow> = { valueGetter: () => 1 };
// @ts-expect-error Computed columns require a getter.
export const missingComputedGetter: ColumnDef<PlainRow> = { colId: 'derived' };
// @ts-expect-error Data keys must belong to the row type.
export const unknownRowKey: ColumnDef<PlainRow> = { key: 'missing' };
// @ts-expect-error Shared defaults cannot supply column identity.
export const keyedDefaults: BaseColumnDef<PlainRow> = { key: 'id' };
// @ts-expect-error Shared defaults cannot supply a value getter.
export const getterDefaults: BaseColumnDef<PlainRow> = { valueGetter: () => 1 };

export const customMenu: ColumnMenuOptions<PlainRow> = {
    getItems: ({ colId, column }): readonly ColumnMenuItem<PlainRow>[] => {
        // @ts-expect-error Menu context exposes read-only authored state.
        column.width = 40;
        return [{ name: 'Hide', action: ({ api }) => api.setColumnVisibility(colId, false) }];
    },
};
export const htmlMenuItem: ColumnMenuItem<PlainRow> = {
    name: 'Bad',
    action: () => undefined,
    // @ts-expect-error Custom menus cannot inject HTML.
    html: '<b>Bad</b>',
};
// @ts-expect-error Custom menu items require an action.
export const noMenuAction: ColumnMenuItem<PlainRow> = { name: 'Bad' };
export const completeMenu: ColumnMenuOptions<PlainRow> = {
    getMenuItems: ({ params, defaultItems }): readonly ColumnMenuItemDef<PlainRow>[] => [
        { kind: 'custom', name: 'Info', action: ({ colId }) => void colId },
        { kind: 'separator' },
        ...defaultItems.filter((item) => item.id !== 'reset'),
        { kind: 'builtin', id: 'hide', name: `Hide ${params.name}` },
    ],
};
// @ts-expect-error Built-in references use the stable column menu ids.
export const unknownBuiltin: ColumnMenuItemDef<PlainRow> = { kind: 'builtin', id: 'copy' };
// @ts-expect-error Complete-list items name their kind.
export const kindlessItem: ColumnMenuItemDef<PlainRow> = { name: 'Bad', action: () => undefined };
