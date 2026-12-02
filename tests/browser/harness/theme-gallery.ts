// A fixed set of visual states in both themes and directions, for comparing the look before and
// after style changes (Phase 9 WP5). Public package entries only.
import 'next-grid-js/styles.css';
import { Grid } from 'next-grid-js';

type Row = { id: string; team: string; name: string; amount: number; broken: number };

const rows: Row[] = Array.from({ length: 60 }, (_, index) => ({
    id: `r${index}`,
    team: ['North', 'South', 'East'][index % 3],
    name: `Member ${index}`,
    amount: (index * 37) % 101,
    broken: index,
}));

function flat(container: HTMLElement, direction: 'ltr' | 'rtl'): Grid<Row> {
    const grid = new Grid<Row>({
        container,
        direction,
        rowData: rows,
        getRowId: (row): string => row.id,
        rowSelection: { mode: 'multiple', showCheckbox: true },
        cellSelection: { mode: 'range' },
        columnDefs: [
            { colId: 'team', key: 'team', name: 'Team', pinned: 'start', width: 90 },
            { colId: 'name', key: 'name', name: 'Name', isSortable: true, isEditable: true },
            {
                colId: 'amount',
                key: 'amount',
                name: 'Amount',
                cellDataType: 'number',
                isSortable: true,
            },
            {
                colId: 'broken',
                name: 'Check',
                valueGetter: ({ data }): number => {
                    if (data.broken === 2) throw new Error('Broken value');
                    return data.broken;
                },
            },
        ],
        columnGroups: [{ groupId: 'member', name: 'Member', children: ['name', 'amount'] }],
        initialState: {
            version: 1,
            sort: [{ colId: 'amount', direction: 'desc' }],
            pagination: { enabled: true, page: 0, pageSize: 25 },
        },
    });
    grid.setRowSelected({ displayIndex: 1 }, true);
    grid.setCellRange(
        { row: { displayIndex: 3 }, colId: 'name' },
        { row: { displayIndex: 5 }, colId: 'amount' },
    );
    grid.setFocusedCell({ row: { displayIndex: 4 }, colId: 'amount' }, { focusDom: false });
    return grid;
}

function grouped(container: HTMLElement, direction: 'ltr' | 'rtl'): Grid<Row> {
    return new Grid<Row>({
        container,
        direction,
        rowData: rows.slice(0, 9),
        getRowId: (row: Row): string => row.id,
        columnDefs: [
            { colId: 'team', key: 'team', name: 'Team' },
            { colId: 'name', key: 'name', name: 'Name' },
            { colId: 'amount', key: 'amount', name: 'Amount', cellDataType: 'number' },
        ],
        rowGrouping: { columns: ['team'] },
        valueColumns: [{ colId: 'amount', aggFunc: 'sum' }],
        defaultExpandedDepth: 'all',
        groupTotals: true,
        grandTotal: true,
    } as never);
}

for (const panel of document.querySelectorAll<HTMLElement>('[data-panel]')) {
    const direction = panel.dataset.direction as 'ltr' | 'rtl';
    flat(panel.querySelector<HTMLElement>('.flat')!, direction);
    grouped(panel.querySelector<HTMLElement>('.grouped')!, direction);
}
(window as unknown as { galleryReady: boolean }).galleryReady = true;
