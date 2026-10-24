import type { Meta, StoryObj } from '@storybook/html-vite';
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    ColumnDef,
    GridApi,
    GridOptions,
} from '../src';
import { createStoryGrid } from './lifecycle';

const meta: Meta = { title: 'Grid/Showcase' };
export default meta;
type Story = StoryObj;
const departments = ['Engineering', 'Marketing', 'Sales', 'HR', 'Finance'] as const;
const statuses = ['In progress', 'In review', 'Complete', 'Planned', 'Blocked'] as const;
const owners = ['Maya Chen', 'Alex Rivera', 'Sam Patel', 'Leah Brooks', 'Owen Park'];
const portfolioRowCount = 240;
type Department = (typeof departments)[number];
type Status = (typeof statuses)[number];
interface Project {
    id: string;
    project: string;
    department: Department;
    owner: string;
    status: Status;
    progress: number;
    budget: number;
    due: Date;
}
const tones: Record<string, string> = {
    Engineering: 'green',
    Marketing: 'blue',
    Sales: 'amber',
    HR: 'rose',
    Finance: 'purple',
    'In progress': 'blue',
    'In review': 'purple',
    Complete: 'green',
    Planned: 'neutral',
    Blocked: 'rose',
};
const money = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
});
const date = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
});

function projectRows(): Project[] {
    const seed: [string, Department, string, Status, number, number, string][] = [
        ['Customer portal', 'Engineering', owners[0], 'In progress', 68, 125000.25, '2026-11-12'],
        ['Autumn campaign', 'Marketing', owners[1], 'In review', 92, 48000, '2026-10-28'],
        ['Partner onboarding', 'Sales', owners[2], 'In progress', 45, 32000, '2026-11-06'],
        ['People handbook', 'HR', owners[3], 'Complete', 100, 18000, '2026-10-21'],
        ['Annual forecast', 'Finance', owners[4], 'In progress', 73, 64000, '2026-11-18'],
        ['Platform migration', 'Engineering', owners[0], 'Blocked', 34, 210000, '2026-12-04'],
        ['Brand refresh', 'Marketing', owners[1], 'In progress', 56, 86000, '2026-11-24'],
        ['Learning programme', 'HR', owners[3], 'Planned', 12, 24000, '2026-12-08'],
        ['Expense automation', 'Finance', owners[4], 'In review', 88, 42000, '2026-11-03'],
        ['Enterprise expansion', 'Sales', owners[2], 'Planned', 8, 75000, '2026-12-15'],
        ['Design system', 'Engineering', owners[1], 'Complete', 100, 56000, '2026-10-24'],
        ['API observability', 'Engineering', owners[0], 'In progress', 61, 38000, '2026-11-30'],
    ];
    const regions = ['EMEA', 'APAC', 'LATAM', 'North America'];
    return Array.from({ length: portfolioRowCount }, (_, index): Project => {
        const [project, department, owner, status, progress, budget, due] =
            seed[index % seed.length];
        const cohort = Math.floor(index / seed.length);
        const nextStatus = cohort === 0 ? status : statuses[(index + cohort) % statuses.length];
        const dueDate = new Date(`${due}T00:00:00Z`);
        dueDate.setUTCDate(dueDate.getUTCDate() + cohort * 7);
        return {
            id: `PRJ-${String(index + 1).padStart(3, '0')}`,
            project:
                cohort === 0
                    ? project
                    : `${project} / ${regions[(cohort - 1) % regions.length]} ${Math.ceil(cohort / regions.length)}`,
            department,
            owner: owners[(owners.indexOf(owner) + cohort) % owners.length],
            status: nextStatus,
            progress:
                cohort === 0
                    ? progress
                    : nextStatus === 'Complete'
                      ? 100
                      : nextStatus === 'Planned'
                        ? (index + cohort) % 20
                        : (progress + cohort * 9) % 95,
            budget:
                cohort === 0
                    ? budget
                    : Math.round((budget * (0.8 + (cohort % 6) * 0.1) + cohort * 750) * 100) / 100,
            due: dueDate,
        };
    });
}

function badge(params: Readonly<CellRendererParams<Project>>): CellRendererInstance<Project> {
    const element = params.document.createElement('span');
    element.className = 'next-grid-showcase-badge';
    const paint = (next: Readonly<CellRendererParams<Project>>): void => {
        element.textContent = next.formattedValue;
        element.dataset.tone = tones[String(next.value)] ?? 'neutral';
    };
    paint(params);
    return {
        element,
        update: (next): boolean => {
            paint(next);
            return true;
        },
        destroy: (): void => element.remove(),
    };
}

function projectLabel(
    params: Readonly<CellRendererParams<Project>>,
): CellRendererInstance<Project> {
    const element = params.document.createElement('div');
    element.className = 'next-grid-showcase-project';
    const name = params.document.createElement('strong');
    const code = params.document.createElement('span');
    element.append(name, code);
    const paint = (next: Readonly<CellRendererParams<Project>>): void => {
        name.textContent = next.formattedValue;
        code.textContent = next.rowId;
    };
    paint(params);
    return {
        element,
        update: (next): boolean => {
            paint(next);
            return true;
        },
        destroy: (): void => element.remove(),
    };
}

function ownerLabel(params: Readonly<CellRendererParams<Project>>): CellRendererInstance<Project> {
    const element = params.document.createElement('div');
    element.className = 'next-grid-showcase-owner';
    const avatar = params.document.createElement('span');
    avatar.className = 'next-grid-showcase-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const name = params.document.createElement('span');
    element.append(avatar, name);
    const paint = (next: Readonly<CellRendererParams<Project>>): void => {
        name.textContent = next.formattedValue;
        avatar.textContent = next.formattedValue
            .split(' ')
            .map((part) => part[0])
            .slice(0, 2)
            .join('');
    };
    paint(params);
    return {
        element,
        update: (next): boolean => {
            paint(next);
            return true;
        },
        destroy: (): void => element.remove(),
    };
}

function progressBar(params: Readonly<CellRendererParams<Project>>): CellRendererInstance<Project> {
    const element = params.document.createElement('div');
    element.className = 'next-grid-showcase-progress';
    element.setAttribute('role', 'progressbar');
    element.setAttribute('aria-valuemin', '0');
    element.setAttribute('aria-valuemax', '100');
    const track = params.document.createElement('span');
    track.className = 'next-grid-showcase-track';
    const fill = params.document.createElement('span');
    fill.className = 'next-grid-showcase-fill';
    track.appendChild(fill);
    const label = params.document.createElement('span');
    element.append(track, label);
    const paint = (next: Readonly<CellRendererParams<Project>>): void => {
        const value = Number(next.value);
        element.setAttribute('aria-valuenow', String(value));
        element.setAttribute('aria-label', `${next.data.project} completion`);
        element.dataset.tone =
            value === 100 ? 'green' : next.data.status === 'Blocked' ? 'rose' : 'blue';
        fill.style.width = `${value}%`;
        label.textContent = next.formattedValue;
    };
    paint(params);
    return {
        element,
        update: (next): boolean => {
            paint(next);
            return true;
        },
        destroy: (): void => element.remove(),
    };
}

function choiceEditor(
    values: readonly string[],
): (params: Readonly<CellEditorParams<Project>>) => CellEditorInstance {
    return (params): CellEditorInstance => {
        const select = params.document.createElement('select');
        for (const value of values) {
            const option = params.document.createElement('option');
            option.value = value;
            option.textContent = value;
            select.appendChild(option);
        }
        select.value = String(params.value);
        return {
            element: select,
            getValue: (): string => select.value,
            destroy: (): void => select.remove(),
        };
    };
}

function progressEditor(params: Readonly<CellEditorParams<Project>>): CellEditorInstance {
    const element = params.document.createElement('div');
    element.className = 'next-grid-showcase-range-editor';
    const input = params.document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '1';
    input.value = String(params.value);
    input.setAttribute('aria-label', 'Completion');
    const output = params.document.createElement('output');
    const paint = (): void => {
        output.value = `${input.value}%`;
        input.setAttribute('aria-valuetext', output.value);
    };
    input.addEventListener('input', paint);
    paint();
    element.append(input, output);
    return {
        element,
        getValue: (): number => Number(input.value),
        destroy: (): void => {
            input.removeEventListener('input', paint);
            element.remove();
        },
    };
}

function budgetEditor(params: Readonly<CellEditorParams<Project>>): CellEditorInstance {
    const element = params.document.createElement('div');
    element.className = 'next-grid-showcase-money-editor';
    const currency = params.document.createElement('span');
    currency.textContent = '$';
    currency.setAttribute('aria-hidden', 'true');
    const input = params.document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.value = String(params.value);
    input.setAttribute('aria-label', 'Budget');
    element.append(currency, input);
    return { element, getValue: (): string => input.value, destroy: (): void => element.remove() };
}

function renderPortfolio(hierarchical = false): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story next-grid-portfolio-story next-grid-showcase-story';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const title = document.createElement('h2');
    title.textContent = 'Project portfolio';
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const summary = document.createElement('span');
    summary.className = 'next-grid-story-status';
    summary.setAttribute('role', 'status');
    let api: GridApi<Project> | null = null;
    let rowCount = portfolioRowCount;
    const undo = document.createElement('button');
    const redo = document.createElement('button');
    const sync = (): void => {
        if (!api) return;
        undo.disabled = !api.canUndo();
        redo.disabled = !api.canRedo();
        const counts = api.getHierarchyCounts();
        summary.textContent = counts
            ? `${counts.sourceRows} projects | ${counts.visibleNodes} nodes`
            : `${rowCount} projects`;
    };
    const run = (action: () => void): void => {
        try {
            action();
            sync();
        } catch (error) {
            summary.textContent = error instanceof Error ? error.message : String(error);
        }
    };
    const search = document.createElement('input');
    search.type = 'search';
    search.setAttribute('aria-label', 'Search projects');
    search.placeholder = 'Search projects';
    search.addEventListener('input', (): void => run(() => api?.setQuickFilter(search.value)));
    const filter = document.createElement('select');
    filter.setAttribute('aria-label', 'Department filter');
    for (const value of ['', ...departments]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value || 'All departments';
        filter.appendChild(option);
    }
    filter.addEventListener('change', (): void =>
        run(() =>
            api?.setFilterModel(
                filter.value
                    ? { department: { type: 'text', operator: 'equals', value: filter.value } }
                    : {},
            ),
        ),
    );
    for (const [button, name, symbol, action] of [
        [
            undo,
            'Undo',
            '\u21b6',
            (): void => {
                api?.undo();
            },
        ],
        [
            redo,
            'Redo',
            '\u21b7',
            (): void => {
                api?.redo();
            },
        ],
    ] as const) {
        button.type = 'button';
        button.textContent = symbol;
        button.className = 'next-grid-editing-icon';
        button.setAttribute('aria-label', name);
        button.title = name;
        button.addEventListener('click', (): void => run(action));
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset';
    reset.addEventListener('click', (): void =>
        run(() => {
            api?.setRowData(projectRows());
            api?.setQuickFilter('');
            api?.setFilterModel({});
            search.value = '';
            filter.value = '';
        }),
    );
    toolbar.append(title, search, filter, undo, redo, reset, summary);
    if (hierarchical) {
        for (const [name, action] of [
            [
                'Expand all',
                (): void => {
                    api?.expandAllGroups();
                },
            ],
            [
                'Collapse all',
                (): void => {
                    api?.collapseAllGroups();
                },
            ],
        ] as const) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = name;
            button.addEventListener('click', (): void => run(action));
            toolbar.append(button);
        }
    }
    shell.append(toolbar, host);
    const columns: ColumnDef<Project>[] = [
        {
            key: 'project',
            name: 'Project',
            width: 220,
            pinned: hierarchical ? null : 'start',
            cellRenderer: projectLabel,
        },
        {
            key: 'department',
            name: 'Department',
            width: 140,
            cellRenderer: badge,
            cellEditor: choiceEditor(departments),
        },
        {
            key: 'owner',
            name: 'Owner',
            width: 165,
            minWidth: 160,
            maxWidth: 300,
            flex: 1,
            cellRenderer: ownerLabel,
            cellEditor: choiceEditor(owners),
        },
        {
            key: 'status',
            name: 'Status',
            width: 145,
            cellRenderer: badge,
            cellEditor: choiceEditor(statuses),
        },
        {
            key: 'progress',
            name: 'Completion',
            width: 175,
            cellDataType: 'number',
            formatter: ({ value }): string => `${value}%`,
            cellRenderer: progressBar,
            cellEditor: progressEditor,
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'number' &&
                Number.isInteger(newValue) &&
                newValue >= 0 &&
                newValue <= 100
                    ? null
                    : 'Completion must be between 0 and 100',
        },
        {
            key: 'due',
            name: 'Due date',
            width: 145,
            cellDataType: 'date',
            formatter: ({ value }): string => (value instanceof Date ? date.format(value) : ''),
            cellEditor: (params): CellEditorInstance => {
                const input = params.document.createElement('input');
                input.type = 'date';
                input.value =
                    params.value instanceof Date ? params.value.toISOString().slice(0, 10) : '';
                return {
                    element: input,
                    getValue: (): string => input.value,
                    destroy: (): void => input.remove(),
                };
            },
        },
        {
            key: 'budget',
            name: 'Budget',
            width: 140,
            cellDataType: 'number',
            formatter: ({ value }): string => money.format(Number(value)),
            cellEditor: budgetEditor,
            valueValidator: ({ newValue }): string | null =>
                typeof newValue === 'number' && Number.isFinite(newValue) && newValue >= 0
                    ? null
                    : 'Budget must be a nonnegative number',
        },
    ];
    const options: GridOptions<Project> = {
        container: host,
        columnDefs: columns,
        rowData: projectRows(),
        getRowId: (row): string => row.id,
        ariaLabel: 'Project portfolio',
        rowHeight: 48,
        defaultColDef: {
            isEditable: true,
            isSortable: true,
            isResizable: true,
            isFilterable: true,
        },
        cellSelection: { mode: 'range' },
        history: {},
        clipboard: {},
        onModelUpdated: (event): void => {
            rowCount = event.rowCount;
            sync();
        },
        onError: (event): void => {
            summary.textContent = event.message;
        },
    };
    api = createStoryGrid<Project>(
        hierarchical
            ? {
                  ...options,
                  rowGrouping: {
                      columns: ['department', 'status'],
                      autoColumn: { name: 'Department / Status', width: 220, pinned: 'start' },
                  },
                  valueColumns: [
                      { colId: 'budget', aggFunc: 'sum' },
                      { colId: 'progress', aggFunc: 'avg' },
                  ],
                  groupTotals: true,
                  grandTotal: true,
                  defaultExpandedDepth: 'all',
                  aggregateFormatter: ({ colId, value }): string =>
                      value === null || value === undefined
                          ? ''
                          : colId === 'budget'
                            ? money.format(Number(value))
                            : `${Math.round(Number(value))}%`,
              }
            : options,
    );
    api.addEventListener('historyChanged', sync);
    sync();
    return shell;
}

export const ProjectPortfolio: Story = { render: (): HTMLElement => renderPortfolio() };
export const HierarchicalProjectPortfolio: Story = {
    name: 'Hierarchical Project Portfolio',
    render: (): HTMLElement => renderPortfolio(true),
};
