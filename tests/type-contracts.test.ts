import type { Grid } from '../src/grid/Grid.ts';
import type { ValueService } from '../src/model/ValueService.ts';
import type {
    ColumnDef,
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
