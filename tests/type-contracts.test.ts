import type { Grid } from '../src/grid/Grid.ts';
import type { ValueService } from '../src/model/ValueService.ts';
import type {
    ColumnDef,
    BaseColumnDef,
    GridApi,
    GridOptions,
    RowNode,
    RowSource,
    ColumnMenuItem,
    ColumnMenuOptions,
} from '../src/types.ts';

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
