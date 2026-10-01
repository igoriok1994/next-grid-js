import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../src';
import type { ColumnDef, GridApi, GridStatePatch } from '../src';

interface PaginationRow extends Record<string, unknown> {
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
            createButton('Enable', () => grid.setPaginationState({
                ...grid.getPaginationState(),
                enabled: true,
            }), true),
            createButton('Disable', () => grid.setPaginationState({
                ...grid.getPaginationState(),
                enabled: false,
            })),
            createButton('Custom 17', () => grid.setPaginationState({
                enabled: true,
                page: 2,
                pageSize: 17,
            })),
            shell.status,
        );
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
            createButton('Design only', () => grid.setFilterModel({
                department: { type: 'text', operator: 'equals', value: 'Design' },
            }), true),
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
            createButton('Empty', () => {
                grid.setFilterModel({});
                grid.setRowData([]);
            }, true),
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
): GridApi<PaginationRow> {
    const updateStatus = (
        page: number,
        rowCount: number,
        totalRowCount: number,
    ): void => {
        shell.status.value =
            `Page ${page + 1} | ${rowCount} shown | ${totalRowCount} matched`;
    };
    const grid = new Grid<PaginationRow>({
        container: shell.gridHost,
        columnDefs: COLUMNS,
        rowData,
        initialState,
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

function createButton(
    text: string,
    action: () => void,
    primary = false,
): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (primary) button.dataset.variant = 'primary';
    button.addEventListener('click', action);
    return button;
}
