import type { Meta, StoryObj } from '@storybook/html-vite';
import { createStoryGrid } from './lifecycle';
import type { ColumnDef, GridApi, GridOptions, GridStatePatch } from '../src';

interface PaginationRow {
    id: number;
    name: string;
    department: string;
    score: number;
}

interface StoryShell {
    readonly root: HTMLElement;
    readonly toolbar: HTMLElement;
    readonly gridHost: HTMLElement;
    readonly status: HTMLOutputElement;
}

const meta: Meta = {
    title: 'Grid/Pagination',
};
export default meta;

type Story = StoryObj;

const DEPARTMENTS = ['Engineering', 'Design', 'Finance', 'Support'] as const;
const ROWS = createRows(137);
const COLUMNS: readonly ColumnDef<PaginationRow>[] = [
    { key: 'id', name: 'ID', width: 90, cellDataType: 'number', isSortable: true },
    { key: 'name', name: 'Name', width: 220, cellDataType: 'text', isSortable: true },
    {
        key: 'department',
        name: 'Department',
        width: 180,
        cellDataType: 'text',
        isFilterable: true,
    },
    {
        key: 'score',
        name: 'Score',
        width: 130,
        cellDataType: 'number',
        isSortable: true,
        isFilterable: true,
    },
];

export const FooterNavigation: Story = {
    name: 'Footer Navigation',
    render: () => {
        const shell = createStoryShell();
        const grid = createGrid(shell, ROWS, {
            version: 1,
            pagination: { enabled: true, page: 0, pageSize: 25 },
        });
        shell.toolbar.append(
            createButton(
                'Enable',
                () =>
                    grid.setPaginationState({
                        ...grid.getPaginationState(),
                        enabled: true,
                    }),
                true,
            ),
            createButton('Disable', () =>
                grid.setPaginationState({
                    ...grid.getPaginationState(),
                    enabled: false,
                }),
            ),
            createButton('Custom 17', () =>
                grid.setPaginationState({
                    enabled: true,
                    page: 2,
                    pageSize: 17,
                }),
            ),
            shell.status,
        );
        return shell.root;
    },
};

export const FooterExport: Story = {
    name: 'Footer Export',
    render: () => {
        const shell = createStoryShell();
        // The footer exports every filtered row in sort order, not only the current page.
        const grid = createGrid(
            shell,
            ROWS,
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 25 } },
            { dataExport: { fileName: 'members' } },
        );
        shell.toolbar.append(
            createButton('Count CSV rows (API)', () => {
                void grid.exportData({ format: 'csv' }).then((result) => {
                    shell.status.value = `${result.rowCount} rows in ${result.fileName}`;
                });
            }),
            shell.status,
        );
        return shell.root;
    },
};

export const FooterExcelExport: Story = {
    name: 'Footer Excel Export',
    render: () => {
        const shell = createStoryShell();
        // One format shows one button; the file name function adds the scope and the date.
        createGrid(
            shell,
            ROWS,
            { version: 1, pagination: { enabled: true, page: 0, pageSize: 25 } },
            {
                dataExport: {
                    formats: 'xlsx',
                    fileName: ({ rows, date }): string =>
                        `members-${rows}-${date.toISOString().slice(0, 10)}`,
                },
            },
        );
        shell.toolbar.append(shell.status);
        return shell.root;
    },
};

export const LatePageClamp: Story = {
    name: 'Late Page Clamp',
    render: () => {
        const shell = createStoryShell();
        const grid = createGrid(shell, ROWS, {
            version: 1,
            pagination: { enabled: true, page: 4, pageSize: 25 },
            sort: [{ colId: 'score', direction: 'desc' }],
        });
        shell.toolbar.append(
            createButton(
                'Design only',
                () =>
                    grid.setFilterModel({
                        department: { type: 'text', operator: 'equals', value: 'Design' },
                    }),
                true,
            ),
            createButton('Clear filter', () => grid.setFilterModel({})),
            shell.status,
        );
        return shell.root;
    },
};

export const EmptyAndNoMatch: Story = {
    name: 'Empty And No Match',
    render: () => {
        const shell = createStoryShell();
        const grid = createGrid(shell, [], {
            version: 1,
            pagination: { enabled: true, page: 0, pageSize: 25 },
        });
        shell.toolbar.append(
            createButton(
                'Empty',
                () => {
                    grid.setFilterModel({});
                    grid.setRowData([]);
                },
                true,
            ),
            createButton('No matches', () => {
                grid.setRowData(ROWS);
                grid.setFilterModel({
                    score: { type: 'number', operator: 'greaterThan', value: 100 },
                });
            }),
            createButton('Show rows', () => {
                grid.setRowData(ROWS);
                grid.setFilterModel({});
            }),
            shell.status,
        );
        return shell.root;
    },
};

function createRows(count: number): readonly PaginationRow[] {
    return Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        name: `Member ${String(index + 1).padStart(3, '0')}`,
        department: DEPARTMENTS[index % DEPARTMENTS.length],
        score: (index * 17) % 101,
    }));
}

function createStoryShell(): StoryShell {
    const root = document.createElement('section');
    root.className = 'next-grid-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const gridHost = document.createElement('div');
    gridHost.className = 'next-grid-story-host';
    const status = document.createElement('output');
    status.className = 'next-grid-story-status';
    root.append(toolbar, gridHost);
    return { root, toolbar, gridHost, status };
}

function createGrid(
    shell: StoryShell,
    rowData: readonly PaginationRow[],
    initialState: Readonly<GridStatePatch>,
    extra: Partial<Pick<GridOptions<PaginationRow>, 'dataExport'>> = {},
): GridApi<PaginationRow> {
    const updateStatus = (page: number, rowCount: number, totalRowCount: number): void => {
        shell.status.value = `Page ${page + 1} | ${rowCount} shown | ${totalRowCount} matched`;
    };
    const grid = createStoryGrid<PaginationRow>({
        container: shell.gridHost,
        columnDefs: COLUMNS,
        rowData,
        initialState,
        ...extra,
        onModelUpdated: (event): void => {
            updateStatus(event.state.pagination.page, event.rowCount, event.totalRowCount);
        },
    });
    const state = grid.getState();
    updateStatus(
        state.pagination.page,
        Math.min(state.pagination.pageSize, rowData.length),
        rowData.length,
    );
    return grid;
}

function createButton(text: string, action: () => void, primary = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (primary) button.dataset.variant = 'primary';
    button.addEventListener('click', action);
    return button;
}
