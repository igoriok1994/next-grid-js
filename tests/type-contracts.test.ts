import type { Grid } from '../src/grid/Grid.ts';
import type { ValueService } from '../src/model/ValueService.ts';
import type {
    ColumnDef,
    BaseColumnDef,
    GridApi,
    GridOptions,
    RowNode,
    RowSource,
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
