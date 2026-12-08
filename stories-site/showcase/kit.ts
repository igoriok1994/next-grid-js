// Shared pieces of the showcases: cell renderers, editors, validators and a toolbar. They are
// plain DOM and CSS (showcase.css); copy what you need into your application.
import type {
    CellEditorInstance,
    CellEditorParams,
    CellRendererInstance,
    CellRendererParams,
    Grid,
    ValueChangeParams,
} from 'next-grid-js';
import { button, select, status, textInput } from '../ui';
import './showcase.css';

export type Tone = 'green' | 'blue' | 'amber' | 'rose' | 'purple' | 'neutral';
type Params<T extends object> = Readonly<CellRendererParams<T>>;
type Renderer<T extends object> = (params: Params<T>) => CellRendererInstance<T>;
type Editor<T extends object> = (params: Readonly<CellEditorParams<T>>) => CellEditorInstance;
type Validator<T extends object> = (params: Readonly<ValueChangeParams<T>>) => string | null;

export const people = ['Maya Chen', 'Alex Rivera', 'Sam Patel', 'Leah Brooks', 'Owen Park'];
export const departments = ['Engineering', 'Marketing', 'Sales', 'HR', 'Finance'];

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const wholeDollars = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
});
const dates = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export const money = (value: unknown, whole = false): string =>
    (whole ? wholeDollars : dollars).format(Number(value));
export const percentage = (value: unknown): string => `${Math.round(Number(value) * 10) / 10}%`;
export const dateText = (value: unknown): string =>
    value instanceof Date ? dates.format(value) : '';
/** A date in October 2026 plus `offset` days, in UTC so every time zone shows the same day. */
export const day = (offset = 0): Date => new Date(Date.UTC(2026, 9, 24 + offset));
export const rowId = (prefix: string, index: number): string =>
    `${prefix}-${String(index + 1).padStart(3, '0')}`;

const tones: Record<string, Tone> = {
    Paid: 'green',
    Delivered: 'green',
    Closed: 'green',
    Complete: 'green',
    Engineering: 'green',
    Pending: 'amber',
    Processing: 'amber',
    High: 'amber',
    Staging: 'amber',
    Sales: 'amber',
    Refunded: 'purple',
    'In review': 'purple',
    Finance: 'purple',
    Critical: 'rose',
    Blocked: 'rose',
    HR: 'rose',
    Open: 'blue',
    Shipped: 'blue',
    Normal: 'blue',
    Marketing: 'blue',
    Production: 'blue',
    'In progress': 'blue',
    'Rolling out': 'blue',
};
export const toneOf = (value: unknown): Tone => tones[String(value)] ?? 'neutral';

// Every renderer below builds its element once and repaints it in `update`: rows are recycled
// while scrolling, and returning true keeps the element.
function repaint<T extends object>(
    element: HTMLElement,
    paint: (params: Params<T>) => void,
    params: Params<T>,
): CellRendererInstance<T> {
    paint(params);
    return {
        element,
        update: (next) => {
            paint(next);
            return true;
        },
        destroy: () => element.remove(),
    };
}

/** A colored label; the tone comes from the value unless `tone` says otherwise. */
export function badge<T extends object>(
    tone: (params: Params<T>) => Tone = (p) => toneOf(p.value),
): Renderer<T> {
    return (params) => {
        const element = params.document.createElement('span');
        element.className = 'showcase-badge';
        return repaint(
            element,
            (next) => {
                element.textContent = next.formattedValue;
                element.dataset.tone = tone(next);
            },
            params,
        );
    };
}

/** The value in bold with a second line under it, the row id by default. */
export function label<T extends object>(
    detail: (params: Params<T>) => string = (p) => p.rowId,
): Renderer<T> {
    return (params) => {
        const element = params.document.createElement('div');
        element.className = 'showcase-label';
        const name = params.document.createElement('strong');
        const sub = params.document.createElement('span');
        element.append(name, sub);
        return repaint(
            element,
            (next) => {
                name.textContent = next.formattedValue;
                sub.textContent = detail(next);
            },
            params,
        );
    };
}

/** A name with its initials in front. */
export function person<T extends object>(): Renderer<T> {
    return (params) => {
        const element = params.document.createElement('div');
        element.className = 'showcase-person';
        const initials = params.document.createElement('span');
        initials.setAttribute('aria-hidden', 'true');
        const name = params.document.createElement('span');
        element.append(initials, name);
        return repaint(
            element,
            (next) => {
                name.textContent = next.formattedValue;
                initials.textContent = next.formattedValue
                    .split(' ')
                    .map((part) => part[0])
                    .join('')
                    .slice(0, 2);
            },
            params,
        );
    };
}

/** A progress bar from 0 to 100 with the formatted value beside it. */
export function bar<T extends object>(tone: (params: Params<T>) => Tone): Renderer<T> {
    return (params) => {
        const element = params.document.createElement('div');
        element.className = 'showcase-bar';
        element.setAttribute('role', 'progressbar');
        element.setAttribute('aria-valuemin', '0');
        element.setAttribute('aria-valuemax', '100');
        const track = params.document.createElement('span');
        const fill = params.document.createElement('span');
        track.append(fill);
        const text = params.document.createElement('span');
        element.append(track, text);
        return repaint(
            element,
            (next) => {
                const value = Number(next.value);
                element.setAttribute('aria-valuenow', String(Math.min(100, value)));
                element.setAttribute('aria-valuetext', next.formattedValue);
                element.setAttribute('aria-label', `${next.rowId} ${next.colId}`);
                element.dataset.tone = tone(next);
                fill.style.width = `${Math.max(0, Math.min(100, value))}%`;
                text.textContent = next.formattedValue;
            },
            params,
        );
    };
}

/** A select editor with fixed choices; it opens its list when the edit starts. */
export function choices<T extends object>(values: readonly string[]): Editor<T> {
    return (params) => {
        const element = params.document.createElement('select');
        element.append(...values.map((value) => new Option(value, value)));
        element.value = String(params.value);
        return {
            element,
            getValue: () => element.value,
            // Open the list at once, so one click starts the edit and shows the choices.
            focus: () => {
                element.focus({ preventScroll: true });
                try {
                    element.showPicker();
                } catch {
                    // Without a user gesture, as when the API starts the edit, the browser refuses.
                }
            },
            destroy: () => element.remove(),
        };
    };
}

/**
 * A text editor for numbers. It returns the text; the column's `cellDataType: 'number'` parses
 * it, and the validator rejects what is not a number in range.
 */
export function numberEditor<T extends object>(name: string, prefix = ''): Editor<T> {
    return (params) => {
        const element = params.document.createElement('div');
        element.className = 'showcase-editor';
        if (prefix) element.append(prefix);
        const input = params.document.createElement('input');
        input.inputMode = 'decimal';
        input.value = String(params.value);
        input.setAttribute('aria-label', name);
        element.append(input);
        return { element, getValue: () => input.value, destroy: () => element.remove() };
    };
}

/** A native date picker; `cellDataType: 'date'` parses its `YYYY-MM-DD` value. */
export function dateEditor<T extends object>(): Editor<T> {
    return (params) => {
        const element = params.document.createElement('input');
        element.type = 'date';
        element.value = params.value instanceof Date ? params.value.toISOString().slice(0, 10) : '';
        return { element, getValue: () => element.value, destroy: () => element.remove() };
    };
}

/** A slider from 0 to 100. */
export function rangeEditor<T extends object>(name: string): Editor<T> {
    return (params) => {
        const element = params.document.createElement('div');
        element.className = 'showcase-editor';
        const input = params.document.createElement('input');
        input.type = 'range';
        input.value = String(params.value);
        input.setAttribute('aria-label', name);
        const output = params.document.createElement('output');
        const paint = (): void => {
            output.value = `${input.value}%`;
        };
        paint();
        input.addEventListener('input', paint);
        element.append(input, output);
        return { element, getValue: () => Number(input.value), destroy: () => element.remove() };
    };
}

export function oneOf<T extends object>(values: readonly string[]): Validator<T> {
    return ({ newValue }) =>
        typeof newValue === 'string' && values.includes(newValue) ? null : 'Choose a listed value';
}

export function between<T extends object>(
    name: string,
    min: number,
    max: number,
    integer = false,
): Validator<T> {
    return ({ newValue }) =>
        typeof newValue === 'number' &&
        newValue >= min &&
        newValue <= max &&
        (!integer || Number.isInteger(newValue))
            ? null
            : `${name} must be ${integer ? 'a whole number ' : ''}from ${min} to ${max}`;
}

export interface ToolbarOptions<T> {
    readonly title: string;
    /** What the rows are, for the search placeholder and the row count. */
    readonly noun: string;
    /** A column filtered by the select, and its values. */
    readonly filter: {
        readonly key: keyof T & string;
        readonly label: string;
        readonly values: readonly string[];
    };
    readonly rows: () => T[];
}

/**
 * Search, a column filter, undo, redo, reset and a row count. The grid needs `history: {}`
 * for undo and redo. Returns `notify`, which shows a message in the status line.
 */
export function showcaseToolbar<T extends object>(
    toolbar: HTMLElement,
    grid: Grid<T>,
    options: ToolbarOptions<T>,
): (message: string) => void {
    const title = document.createElement('h2');
    title.textContent = options.title;
    const count = status();
    const message = status();
    // `modelUpdated` reports later counts; the first one is the data's length.
    let rowCount = options.rows().length;
    const undo = button('Undo', () => grid.undo());
    const redo = button('Redo', () => grid.redo());
    const sync = (): void => {
        count.textContent = `${rowCount} ${options.noun}`;
        undo.disabled = !grid.canUndo();
        redo.disabled = !grid.canRedo();
    };
    const search = textInput(`Search ${options.noun}`, (text) => grid.setQuickFilter(text));
    const all = `Any ${options.filter.label.toLowerCase()}`;
    const filter = select(
        `${options.filter.label} filter`,
        [all, ...options.filter.values],
        (value) =>
            grid.setFilterModel(
                value === all
                    ? {}
                    : { [options.filter.key]: { type: 'text', operator: 'equals', value } },
            ),
    );
    const reset = button('Reset', () => {
        grid.setRowData(options.rows());
        grid.setQuickFilter('');
        grid.setFilterModel({});
        search.value = '';
        filter.value = all;
        message.textContent = '';
    });
    toolbar.append(title, search, filter, undo, redo, reset, count, message);
    grid.addEventListener('modelUpdated', (event) => {
        rowCount = event.rowCount;
        sync();
    });
    grid.addEventListener('historyChanged', sync);
    grid.addEventListener('error', (event) => {
        message.textContent = event.message;
    });
    sync();
    return (text) => {
        message.textContent = text;
    };
}
