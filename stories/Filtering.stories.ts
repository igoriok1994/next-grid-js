import type { Meta, StoryObj } from '@storybook/html-vite';
import { Grid } from '../src';
import type {
    ColumnDef,
    FilterModel,
    FilterPredicateParams,
    GridApi,
    GridStatePatch,
    SortModel,
} from '../src';

interface FilterStoryRow extends Record<string, unknown> {
    id: number;
    name: string;
    department: string;
    score: number | null;
    active: boolean;
    createdAt: Date;
}

interface StoryShell {
    readonly root: HTMLElement;
    readonly toolbar: HTMLElement;
    readonly gridHost: HTMLElement;
    readonly status: HTMLOutputElement;
}

const meta: Meta = {
    title: 'Grid/Filtering',
};
export default meta;

type Story = StoryObj;

const DEPARTMENTS = ['Engineering', 'Design', 'Finance', 'Support'] as const;
const ROWS = createRows(80);
const COLUMNS: readonly ColumnDef<FilterStoryRow>[] = [
    {
        key: 'id',
        name: 'ID',
        width: 90,
        cellDataType: 'number',
        isSortable: true,
        isFilterable: true,
    },
    {
        key: 'name',
        name: 'Name',
        width: 210,
        cellDataType: 'text',
        isSortable: true,
        isFilterable: true,
    },
    {
        key: 'department',
        name: 'Department',
        width: 170,
        cellDataType: 'text',
        isSortable: true,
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
    {
        key: 'active',
        name: 'Active',
        width: 120,
        cellDataType: 'boolean',
        isSortable: true,
        isFilterable: true,
    },
    {
        key: 'createdAt',
        name: 'Created',
        width: 170,
        cellDataType: 'date',
        isSortable: true,
        isFilterable: true,
    },
];

export const ApiPipeline: Story = {
    name: 'API Pipeline',
    render: () => {
        const shell = createStoryShell();
        const quickFilter = createTextInput('Search', 'member');
        const department = createSelect('Department', [
            ['all', 'All'],
            ...DEPARTMENTS.map((value) => [value, value] as const),
        ]);
        const minimumScore = createNumberInput('Min score', 40, 0, 100);
        const sort = createSelect('Sort', [
            ['none', 'Source order'],
            ['score-desc', 'Score descending'],
            ['name-asc', 'Name ascending'],
        ]);
        shell.toolbar.append(
            quickFilter.label,
            department.label,
            minimumScore.label,
            sort.label,
        );

        const grid = createGrid(shell, COLUMNS);
        shell.toolbar.append(
            createButton('Apply', () => {
                const filters: Record<string, FilterModel[string]> = {
                    score: {
                        type: 'number',
                        operator: 'greaterThanOrEqual',
                        value: minimumScore.input.valueAsNumber,
                    },
                };
                if (department.select.value !== 'all') {
                    filters.department = {
                        type: 'text',
                        operator: 'equals',
                        value: department.select.value,
                    };
                }
                grid.applyState({
                    version: 1,
                    filters,
                    quickFilter: quickFilter.input.value,
                    sort: getSelectedSort(sort.select.value),
                });
            }, true),
            createButton('Clear', () => clearClientState(grid)),
            shell.status,
        );
        return shell.root;
    },
};

export const FilterModels: Story = {
    name: 'Filter Models',
    render: () => {
        const shell = createStoryShell();
        const model = createSelect('Model', [
            ['text', 'Text contains'],
            ['number', 'Number range'],
            ['boolean', 'Boolean equals'],
            ['date', 'Date range'],
            ['compound', 'Compound text'],
        ]);
        shell.toolbar.append(model.label);
        const grid = createGrid(shell, COLUMNS);
        shell.toolbar.append(
            createButton('Apply', () => grid.setFilterModel(getExampleFilter(model.select.value)), true),
            createButton('Clear', () => grid.setFilterModel({})),
            shell.status,
        );
        return shell.root;
    },
};

export const CustomPredicate: Story = {
    name: 'Custom Predicate',
    render: () => {
        const shell = createStoryShell();
        let threshold = 65;
        const thresholdControl = createRangeInput('Threshold', threshold, 0, 100);
        const customColumns = COLUMNS.map((column) =>
            column.key === 'score'
                ? {
                    ...column,
                    filterPredicate: ({ value }: FilterPredicateParams<FilterStoryRow>): boolean =>
                        typeof value === 'number' && value >= threshold,
                }
                : column,
        );
        shell.toolbar.append(thresholdControl.label);
        const grid = createGrid(shell, customColumns, {
            version: 1,
            filters: {
                score: { type: 'number', operator: 'greaterThanOrEqual', value: 0 },
            },
            sort: [{ colId: 'score', direction: 'desc' }],
        });
        thresholdControl.input.addEventListener('input', () => {
            threshold = thresholdControl.input.valueAsNumber;
            thresholdControl.output.value = String(threshold);
        });
        shell.toolbar.append(
            createButton('Refresh', () => grid.refreshRows(), true),
            shell.status,
        );
        return shell.root;
    },
};

export const NoMatches: Story = {
    name: 'No Matches',
    render: () => {
        const shell = createStoryShell();
        const noMatchFilter: FilterModel = {
            score: { type: 'number', operator: 'greaterThan', value: 100 },
        };
        const grid = createGrid(shell, COLUMNS, {
            version: 1,
            filters: noMatchFilter,
        });
        shell.toolbar.append(
            createButton('No matches', () => grid.setFilterModel(noMatchFilter), true),
            createButton('Clear', () => grid.setFilterModel({})),
            shell.status,
        );
        return shell.root;
    },
};

export const InitialState: Story = {
    name: 'Initial State',
    render: () => {
        const shell = createStoryShell();
        const initialState: GridStatePatch = {
            version: 1,
            filters: {
                department: { type: 'text', operator: 'equals', value: 'Design' },
            },
            quickFilter: 'true',
            sort: [{ colId: 'score', direction: 'desc' }],
        };
        const grid = createGrid(shell, COLUMNS, initialState);
        shell.toolbar.append(
            createButton('Restore', () => grid.applyState(initialState), true),
            createButton('Clear', () => clearClientState(grid)),
            shell.status,
        );
        return shell.root;
    },
};

function createRows(count: number): FilterStoryRow[] {
    return Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        name: `Member ${String(index + 1).padStart(2, '0')}`,
        department: DEPARTMENTS[index % DEPARTMENTS.length],
        score: index % 13 === 0 ? null : (index * 17) % 101,
        active: index % 3 !== 0,
        createdAt: new Date(Date.UTC(2026, 0, 1 + (index % 60))),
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
    status.value = `${ROWS.length} rows`;
    root.append(toolbar, gridHost);
    return { root, toolbar, gridHost, status };
}

function createGrid(
    shell: StoryShell,
    columnDefs: readonly ColumnDef<FilterStoryRow>[],
    initialState?: Readonly<GridStatePatch>,
): GridApi<FilterStoryRow> {
    const grid = new Grid<FilterStoryRow>({
        container: shell.gridHost,
        columnDefs,
        rowData: ROWS,
        initialState,
        onModelUpdated: (event): void => {
            shell.status.value = `${event.rowCount} rows`;
        },
    });
    grid.refreshRows();
    return grid;
}

function createTextInput(labelText: string, value: string): {
    readonly label: HTMLLabelElement;
    readonly input: HTMLInputElement;
} {
    const label = createControlLabel(labelText);
    const input = document.createElement('input');
    input.type = 'search';
    input.value = value;
    label.append(input);
    return { label, input };
}

function createNumberInput(
    labelText: string,
    value: number,
    min: number,
    max: number,
): {
    readonly label: HTMLLabelElement;
    readonly input: HTMLInputElement;
} {
    const label = createControlLabel(labelText);
    const input = document.createElement('input');
    input.type = 'number';
    input.value = String(value);
    input.min = String(min);
    input.max = String(max);
    label.append(input);
    return { label, input };
}

function createRangeInput(
    labelText: string,
    value: number,
    min: number,
    max: number,
): {
    readonly label: HTMLLabelElement;
    readonly input: HTMLInputElement;
    readonly output: HTMLOutputElement;
} {
    const label = createControlLabel(labelText);
    const input = document.createElement('input');
    input.type = 'range';
    input.value = String(value);
    input.min = String(min);
    input.max = String(max);
    const output = document.createElement('output');
    output.value = String(value);
    label.append(input, output);
    return { label, input, output };
}

function createSelect(
    labelText: string,
    options: readonly (readonly [value: string, label: string])[],
): {
    readonly label: HTMLLabelElement;
    readonly select: HTMLSelectElement;
} {
    const label = createControlLabel(labelText);
    const select = document.createElement('select');
    for (const [value, optionLabel] of options) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = optionLabel;
        select.append(option);
    }
    label.append(select);
    return { label, select };
}

function createControlLabel(text: string): HTMLLabelElement {
    const label = document.createElement('label');
    label.className = 'next-grid-story-control';
    const caption = document.createElement('span');
    caption.textContent = text;
    label.append(caption);
    return label;
}

function createButton(text: string, action: () => void, primary = false): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    if (primary) button.dataset.variant = 'primary';
    button.addEventListener('click', action);
    return button;
}

function getSelectedSort(value: string): SortModel {
    if (value === 'score-desc') return [{ colId: 'score', direction: 'desc' }];
    if (value === 'name-asc') return [{ colId: 'name', direction: 'asc' }];
    return [];
}

function getExampleFilter(value: string): FilterModel {
    switch (value) {
        case 'number':
            return {
                score: { type: 'number', operator: 'inRange', value: 30, valueTo: 70 },
            };
        case 'boolean':
            return {
                active: { type: 'boolean', operator: 'equals', value: true },
            };
        case 'date':
            return {
                createdAt: {
                    type: 'date',
                    operator: 'inRange',
                    value: '2026-01-10',
                    valueTo: '2026-01-20',
                },
            };
        case 'compound':
            return {
                department: {
                    type: 'compound',
                    operator: 'or',
                    conditions: [
                        { type: 'text', operator: 'startsWith', value: 'Eng' },
                        { type: 'text', operator: 'endsWith', value: 'port' },
                    ],
                },
            };
        default:
            return {
                name: { type: 'text', operator: 'contains', value: '1' },
            };
    }
}

function clearClientState(grid: GridApi<FilterStoryRow>): void {
    grid.applyState({
        version: 1,
        filters: {},
        quickFilter: '',
        sort: [],
    });
}
