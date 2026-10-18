import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    ColumnDef,
    FilterModel,
    GridApi,
    ValueChangeParams,
} from '../../src';
import { createStoryGrid } from '../lifecycle';

export type Tone = 'green' | 'blue' | 'amber' | 'rose' | 'purple' | 'neutral';
type Renderer<T extends object> = (
    params: Readonly<CellRendererParams<T>>,
) => CellRendererInstance<T>;
type Editor<T extends object> = (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
export const people = ['Maya Chen', 'Alex Rivera', 'Sam Patel', 'Leah Brooks', 'Owen Park'];
export const departments = ['Engineering', 'Marketing', 'Sales', 'HR', 'Finance'];
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const wholeDollars = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
});
const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
});
export function money(value: unknown, whole = false): string {
    return (whole ? wholeDollars : dollars).format(Number(value));
}
export function percentage(value: unknown): string {
    return `${percent.format(Number(value))}%`;
}
export function dateText(value: unknown): string {
    return value instanceof Date ? dates.format(value) : '';
}
export function day(offset = 0): Date {
    return new Date(Date.UTC(2026, 9, 24 + offset));
}
export function id(prefix: string, index: number): string {
    return `${prefix}-${String(index + 1).padStart(3, '0')}`;
}
export function palette(value: unknown): Tone {
    const key = String(value);
    const map: Record<string, Tone> = {
        Paid: 'green',
        Delivered: 'green',
        Closed: 'green',
        Complete: 'green',
        Healthy: 'green',
        Engineering: 'green',
        Pending: 'amber',
        Processing: 'amber',
        High: 'amber',
        Staging: 'amber',
        Sales: 'amber',
        Refunded: 'purple',
        'In review': 'purple',
        Finance: 'purple',
        Failed: 'rose',
        Critical: 'rose',
        Blocked: 'rose',
        HR: 'rose',
        Overdue: 'rose',
        Open: 'blue',
        Shipped: 'blue',
        Normal: 'blue',
        Marketing: 'blue',
        Production: 'blue',
        'Rolling out': 'blue',
    };
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : 'neutral';
}

function resource<T extends object>(
    element: HTMLElement,
    paint: (params: Readonly<CellRendererParams<T>>) => void,
    initial: Readonly<CellRendererParams<T>>,
): CellRendererInstance<T> {
    paint(initial);
    return {
        element,
        update: (next): boolean => {
            paint(next);
            return true;
        },
        destroy: (): void => element.remove(),
    };
}
export function badge<T extends object>(
    tone: (params: Readonly<CellRendererParams<T>>) => Tone = (p): Tone => palette(p.value),
): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const element = params.document.createElement('span');
        element.className = 'next-grid-showcase-badge';
        return resource(
            element,
            (next): void => {
                element.textContent = next.formattedValue;
                element.dataset.tone = tone(next);
            },
            params,
        );
    };
}
export function label<T extends object>(
    detail: (params: Readonly<CellRendererParams<T>>) => string = (p): string => p.rowId,
): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const element = params.document.createElement('div');
        element.className = 'next-grid-showcase-project';
        const name = params.document.createElement('strong');
        const sub = params.document.createElement('span');
        element.append(name, sub);
        return resource(
            element,
            (next): void => {
                name.textContent = next.formattedValue;
                name.title = next.formattedValue;
                sub.textContent = detail(next);
            },
            params,
        );
    };
}
export function person<T extends object>(withId = false): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const element = params.document.createElement('div');
        element.className = 'next-grid-showcase-owner';
        const initials = params.document.createElement('span');
        initials.className = 'next-grid-showcase-avatar';
        initials.setAttribute('aria-hidden', 'true');
        const name = params.document.createElement(withId ? 'strong' : 'span');
        const detail = params.document.createElement('span');
        const label = params.document.createElement('div');
        label.className = 'next-grid-showcase-project';
        if (withId) label.append(name, detail);
        element.append(initials, withId ? label : name);
        return resource(
            element,
            (next): void => {
                name.textContent = next.formattedValue;
                name.title = next.formattedValue;
                if (withId) detail.textContent = next.rowId;
                initials.textContent = next.formattedValue
                    .split(' ')
                    .map((part) => part[0])
                    .slice(0, 2)
                    .join('');
            },
            params,
        );
    };
}
export function bar<T extends object>(
    tone: (params: Readonly<CellRendererParams<T>>) => Tone,
    meter = false,
): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const element = params.document.createElement('div');
        element.className = 'next-grid-showcase-progress';
        element.setAttribute('role', meter ? 'meter' : 'progressbar');
        element.setAttribute('aria-valuemin', '0');
        const track = params.document.createElement('span');
        track.className = 'next-grid-showcase-track';
        const fill = params.document.createElement('span');
        fill.className = 'next-grid-showcase-fill';
        track.append(fill);
        const text = params.document.createElement('span');
        element.append(track, text);
        return resource(
            element,
            (next): void => {
                const value = Number(next.value);
                element.setAttribute('aria-valuenow', String(value));
                element.setAttribute('aria-valuemax', String(meter ? Math.max(100, value) : 100));
                element.setAttribute('aria-label', `${next.rowId} ${next.colId}`);
                element.setAttribute(
                    'aria-valuetext',
                    `${next.formattedValue}${meter ? ' capacity' : ''}`,
                );
                fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
                text.textContent = next.formattedValue;
                element.dataset.tone = tone(next);
            },
            params,
        );
    };
}
export function choices<T extends object>(values: readonly string[]): Editor<T> {
    return (params): CellEditorInstance => {
        const select = params.document.createElement('select');
        for (const value of values) {
            const option = params.document.createElement('option');
            option.value = value;
            option.textContent = value;
            select.append(option);
        }
        select.value = String(params.value);
        return {
            element: select,
            getValue: (): string => select.value,
            destroy: (): void => select.remove(),
        };
    };
}
export function choiceValidation<T extends object>(
    values: readonly string[],
): (params: Readonly<ValueChangeParams<T>>) => string | null {
    return ({ newValue }): string | null =>
        typeof newValue === 'string' && values.includes(newValue) ? null : 'Choose a listed value';
}
export function numeric<T extends object>(
    name: string,
    minimum = 0,
    maximum = Number.MAX_SAFE_INTEGER,
    integer = false,
): (params: Readonly<ValueChangeParams<T>>) => string | null {
    return ({ newValue }): string | null =>
        typeof newValue === 'number' &&
        Number.isFinite(newValue) &&
        newValue >= minimum &&
        newValue <= maximum &&
        (!integer || Number.isInteger(newValue))
            ? null
            : `${name} must be ${minimum === 0 ? 'nonnegative' : `at least ${minimum}`} and at most ${maximum}${integer ? ' (whole number)' : ''}`;
}
export function numberEditor<T extends object>(name: string, prefix = ''): Editor<T> {
    return (params): CellEditorInstance => {
        const element = params.document.createElement('div');
        element.className = 'next-grid-showcase-money-editor';
        if (prefix) {
            const symbol = params.document.createElement('span');
            symbol.textContent = prefix;
            symbol.setAttribute('aria-hidden', 'true');
            element.append(symbol);
        }
        const input = params.document.createElement('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.value = String(params.value);
        input.setAttribute('aria-label', name);
        element.append(input);
        return {
            element,
            getValue: (): string => input.value,
            destroy: (): void => element.remove(),
        };
    };
}
export function dateEditor<T extends object>(): Editor<T> {
    return (params): CellEditorInstance => {
        const input = params.document.createElement('input');
        input.type = 'date';
        input.value = params.value instanceof Date ? params.value.toISOString().slice(0, 10) : '';
        return {
            element: input,
            getValue: (): string => input.value,
            destroy: (): void => input.remove(),
        };
    };
}
export function rangeEditor<T extends object>(name: string): Editor<T> {
    return (params): CellEditorInstance => {
        const element = params.document.createElement('div');
        element.className = 'next-grid-showcase-range-editor';
        const input = params.document.createElement('input');
        input.type = 'range';
        input.min = '0';
        input.max = '100';
        input.step = '1';
        input.value = String(params.value);
        input.setAttribute('aria-label', name);
        const output = params.document.createElement('output');
        const paint = (): void => {
            output.value = `${input.value}%`;
            input.setAttribute('aria-valuetext', output.value);
        };
        paint();
        input.addEventListener('input', paint);
        element.append(input, output);
        return {
            element,
            getValue: (): number => Number(input.value),
            destroy: (): void => {
                input.removeEventListener('input', paint);
                element.remove();
            },
        };
    };
}
export function closeTicket<T extends object>(notify: (message: string) => void): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const { api, rowId, dataEpoch } = params;
        const button = params.document.createElement('button');
        button.type = 'button';
        button.className = 'next-grid-showcase-row-action';
        button.setAttribute('aria-label', `Close ${rowId}`);
        button.title = `Close ${rowId}`;
        const paint = (next: Readonly<CellRendererParams<T>>): void => {
            button.disabled = next.value === 'Closed';
            button.textContent = button.disabled ? 'Closed' : 'Close';
        };
        const click = (): void => {
            try {
                const result = api.applyCellChanges(
                    [{ cell: { row: { rowId }, colId: 'status' }, newValue: 'Closed' }],
                    { dataEpoch },
                );
                notify('message' in result ? result.message : `${rowId}: ${result.status}`);
            } catch (error) {
                notify(error instanceof Error ? error.message : String(error));
            }
        };
        paint(params);
        button.addEventListener('click', click);
        return {
            element: button,
            update: (next): boolean => {
                paint(next);
                return true;
            },
            destroy: (): void => {
                button.removeEventListener('click', click);
                button.remove();
            },
        };
    };
}
export function flag<T extends object>(notify: (message: string) => void): Renderer<T> {
    return (params): CellRendererInstance<T> => {
        const { api, rowId, colId, dataEpoch } = params;
        const element = params.document.createElement('label');
        element.className = 'next-grid-showcase-switch';
        const input = params.document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('aria-label', `Enable flag ${rowId}`);
        input.title = `Enable flag ${rowId}`;
        const track = params.document.createElement('span');
        track.setAttribute('aria-hidden', 'true');
        element.append(input, track);
        let current = params.value === true;
        input.checked = current;
        const change = (): void => {
            try {
                const result = api.applyCellChanges(
                    [{ cell: { row: { rowId }, colId }, newValue: input.checked }],
                    { dataEpoch },
                );
                if (result.status !== 'applied' && result.status !== 'unchanged')
                    input.checked = current;
                notify('message' in result ? result.message : `${rowId}: ${result.status}`);
            } catch (error) {
                input.checked = current;
                notify(error instanceof Error ? error.message : String(error));
            }
        };
        input.addEventListener('change', change);
        return {
            element,
            update: (next): boolean => {
                current = next.value === true;
                input.checked = current;
                return true;
            },
            destroy: (): void => {
                input.removeEventListener('change', change);
                element.remove();
            },
        };
    };
}

interface ShowcaseOptions<T extends { id: string }> {
    title: string;
    noun: string;
    rows: () => T[];
    columns: (notify: (message: string) => void) => readonly ColumnDef<T>[];
    filter: { key: keyof T & string; label: string; values: readonly string[] };
    snapshot?: string;
}
export function renderShowcase<T extends { id: string }>(options: ShowcaseOptions<T>): HTMLElement {
    const shell = document.createElement('div');
    shell.className = 'next-grid-story next-grid-showcase-story next-grid-business-showcase';
    const toolbar = document.createElement('div');
    toolbar.className = 'next-grid-story-toolbar';
    const title = document.createElement('h2');
    title.textContent = options.title;
    const host = document.createElement('div');
    host.className = 'next-grid-story-host';
    const message = document.createElement('div');
    message.className = 'next-grid-showcase-message';
    message.setAttribute('role', 'status');
    const count = document.createElement('span');
    count.className = 'next-grid-story-status';
    const notify = (text: string): void => {
        message.textContent = text;
    };
    const initialRows = options.rows();
    let rowCount = initialRows.length;
    let api: GridApi<T> | null = null;
    const undo = document.createElement('button');
    const redo = document.createElement('button');
    const sync = (): void => {
        if (!api) return;
        count.textContent = `${rowCount} ${options.noun}`;
        undo.disabled = !api.canUndo();
        redo.disabled = !api.canRedo();
    };
    const run = (action: () => unknown): void => {
        notify('');
        try {
            action();
            sync();
        } catch (error) {
            notify(error instanceof Error ? error.message : String(error));
        }
    };
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = `Search ${options.noun}`;
    search.setAttribute('aria-label', search.placeholder);
    search.addEventListener('input', (): void => run(() => api?.setQuickFilter(search.value)));
    const filter = document.createElement('select');
    filter.setAttribute('aria-label', `${options.filter.label} filter`);
    for (const value of ['', ...options.filter.values]) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value || `All ${options.filter.label.toLowerCase()}`;
        filter.append(option);
    }
    filter.addEventListener('change', (): void =>
        run(() => {
            const model: FilterModel = filter.value
                ? {
                      [options.filter.key]: {
                          type: 'text',
                          operator: 'equals',
                          value: filter.value,
                      },
                  }
                : {};
            api?.setFilterModel(model);
        }),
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
        button.className = 'next-grid-editing-icon';
        button.textContent = symbol;
        button.title = name;
        button.setAttribute('aria-label', name);
        button.addEventListener('click', (): void => run(action));
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset';
    reset.addEventListener('click', (): void =>
        run(() => {
            api?.setRowData(options.rows());
            api?.setQuickFilter('');
            api?.setFilterModel({});
            search.value = '';
            filter.value = '';
        }),
    );
    toolbar.append(title, search, filter, undo, redo, reset, count);
    if (options.snapshot) {
        const time = document.createElement('span');
        time.className = 'next-grid-showcase-snapshot';
        time.textContent = options.snapshot;
        toolbar.append(time);
    }
    shell.append(toolbar, host, message);
    api = createStoryGrid({
        container: host,
        columnDefs: options.columns(notify),
        rowData: initialRows,
        getRowId: (row): string => row.id,
        ariaLabel: options.title,
        rowHeight: 48,
        defaultColDef: { isSortable: true, isResizable: true, isFilterable: true },
        cellSelection: { mode: 'range' },
        history: {},
        onModelUpdated: (event): void => {
            rowCount = event.rowCount;
            sync();
        },
        onError: (event): void => notify(event.message),
    });
    api.addEventListener('historyChanged', sync);
    sync();
    return shell;
}
