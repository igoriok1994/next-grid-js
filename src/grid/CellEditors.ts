import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import type { CellEditorInstance, CellEditorParams, GridErrorOperation } from '../types.ts';
import type { NormalizedColumn } from '../model/ColumnModel.ts';
import { GridValueError } from '../model/ValueService.ts';

type EditorOperation = Extract<GridErrorOperation, `editor${string}`>;
interface Context {
    readonly colId: string;
    readonly sourceIndex: number;
}
/** Elements an editor's focus goes to first; the adapters' `focusFirst` uses the same order. */
const FOCUSABLE =
    'input, select, textarea, button, [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
/** Then elements only a script can focus, such as a listbox root. */
const SCRIPT_FOCUSABLE = '[tabindex="-1"]';
const activeInstances = new WeakSet<CellEditorInstance>();
const activeElements = new WeakSet<HTMLElement>();
export interface EditorGuard {
    run<R>(callback: () => R): R;
}

function invoke<R>(context: Context, operation: EditorOperation, callback: () => R): R {
    try {
        const value = callback();
        if (
            value !== null &&
            (typeof value === 'object' || typeof value === 'function') &&
            typeof Reflect.get(value, 'then') === 'function'
        ) {
            try {
                Promise.prototype.then.call(value, undefined, (): undefined => undefined);
            } catch {
                /* not a native Promise */
            }
            throw new TypeError('Editor callbacks must be synchronous');
        }
        return value;
    } catch (cause) {
        throw new GridValueError(
            operation,
            context.colId,
            [context.sourceIndex],
            cause instanceof Error ? cause.message : String(cause),
            cause,
        );
    }
}

/** Owns callback resources, never the logical session or a pooled cell. */
export class ManagedCellEditor {
    private instance: CellEditorInstance | null;
    private guard: EditorGuard | null;
    private root: HTMLElement | null;
    constructor(
        instance: CellEditorInstance,
        element: HTMLElement,
        private readonly context: Context,
        guard: EditorGuard,
    ) {
        this.instance = instance;
        this.root = element;
        this.guard = guard;
        activeInstances.add(instance);
        activeElements.add(element);
    }
    get element(): HTMLElement {
        if (!this.root) throw new Error('Editor has been destroyed');
        return this.root;
    }
    /** Focus candidates in order; `focus` skips those that do not take focus (hidden, disabled). */
    private get focusCandidates(): HTMLElement[] {
        const element = this.element;
        if (element.matches(FOCUSABLE)) return [element];
        return [FOCUSABLE, SCRIPT_FOCUSABLE].flatMap((selector) => [
            ...element.querySelectorAll<HTMLElement>(selector),
        ]);
    }
    mount(): void {
        this.call('editorMount', () => this.instance!.mount?.());
    }
    start(): void {
        this.call('editorStart', () => this.instance!.start?.());
    }
    /** Focuses the first candidate that takes focus, else the editor element itself. */
    focus(): void {
        this.call('editorFocus', () => {
            if (this.instance!.focus) {
                this.instance!.focus();
                return;
            }
            const element = this.element;
            for (const target of this.focusCandidates) {
                target.focus({ preventScroll: true });
                if (target.ownerDocument.activeElement === target) return;
            }
            if (element.tabIndex < 0) element.tabIndex = -1;
            element.focus({ preventScroll: true });
        });
    }
    getValue(): unknown {
        return this.call('editorGetValue', () => this.instance!.getValue());
    }
    validate(value: unknown): string | null {
        const message: unknown = this.call('editorValidate', () =>
            this.instance!.validate ? this.instance!.validate(value) : null,
        );
        if (message !== null && (typeof message !== 'string' || !message.trim()))
            throw new GridValueError(
                'editorValidate',
                this.context.colId,
                [this.context.sourceIndex],
                'Editor validate must return null or a nonblank message',
            );
        return message as string | null;
    }
    notify(committed: boolean): void {
        this.call(committed ? 'editorCommit' : 'editorCancel', () =>
            committed ? this.instance!.commit?.() : this.instance!.cancel?.(),
        );
    }
    destroy(): void {
        const instance = this.instance;
        if (!instance) return;
        this.instance = null;
        try {
            this.call('editorDestroy', () => instance.destroy());
        } finally {
            activeInstances.delete(instance);
            if (this.root) activeElements.delete(this.root);
            this.guard = null;
            this.root = null;
        }
    }
    private call<R>(operation: EditorOperation, callback: () => R): R {
        if (!this.guard) throw new Error('Editor has been destroyed');
        return this.guard.run(() => invoke(this.context, operation, callback));
    }
}

/** Factory preparation already runs inside the command owner's value guard. */
export function createCellEditor<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    params: Readonly<CellEditorParams<T>>,
    guard: EditorGuard,
    text: GridText = DEFAULT_GRID_TEXT,
): ManagedCellEditor {
    let instance: CellEditorInstance | undefined;
    let mayDispose = true;
    try {
        instance = invoke(params, 'editorFactory', () =>
            column.cellEditor
                ? column.cellEditor(params)
                : column.editor
                  ? adaptNative(column.editor(params.value, params.data), params.document)
                  : builtIn(params.value, column.cellDataType, params.document, text),
        );
        const element = invoke(params, 'editorFactory', () => {
            if (!instance || typeof instance !== 'object')
                throw new TypeError('Editor factory must return an instance');
            if (activeInstances.has(instance)) {
                mayDispose = false;
                throw new TypeError('Editor instance already belongs to an accepted editor');
            }
            const ElementClass = params.document.defaultView?.HTMLElement;
            const element = instance.element;
            if (activeElements.has(element)) {
                mayDispose = false;
                throw new TypeError('Editor element already belongs to an accepted editor');
            }
            if (
                !ElementClass ||
                !(element instanceof ElementClass) ||
                element.ownerDocument !== params.document ||
                element.isConnected ||
                element.parentNode
            )
                throw new TypeError('Editor element must be a detached same-document HTMLElement');
            for (const field of ['getValue', 'destroy'] as const)
                if (typeof instance[field] !== 'function')
                    throw new TypeError(`Editor ${field} is required`);
            for (const field of [
                'mount',
                'start',
                'focus',
                'validate',
                'commit',
                'cancel',
            ] as const)
                if (instance[field] !== undefined && typeof instance[field] !== 'function')
                    throw new TypeError(`Editor ${field} must be a function`);
            return element;
        });
        return new ManagedCellEditor(
            instance,
            element,
            { colId: params.colId, sourceIndex: params.sourceIndex },
            guard,
        );
    } catch (error) {
        if (mayDispose && instance && typeof instance.destroy === 'function') {
            try {
                invoke(params, 'editorDestroy', () => instance!.destroy());
            } catch (cleanup) {
                throw new GridValueError(
                    'editorFactory',
                    params.colId,
                    [params.sourceIndex],
                    'Editor preparation and cleanup failed',
                    new AggregateError([error, cleanup]),
                );
            }
        }
        throw error;
    }
}

function adaptNative(element: HTMLElement, document: Document): CellEditorInstance {
    const view = document.defaultView;
    if (
        !view ||
        !(
            element instanceof view.HTMLInputElement ||
            element instanceof view.HTMLTextAreaElement ||
            element instanceof view.HTMLSelectElement
        )
    )
        throw new TypeError('Legacy editor must return a native input, textarea or select');
    return {
        element,
        getValue: (): unknown =>
            element instanceof view.HTMLInputElement && element.type === 'checkbox'
                ? element.checked
                : element.value,
        destroy: (): void => {},
    };
}

function builtIn(
    value: unknown,
    type: NormalizedColumn<object>['cellDataType'],
    document: Document,
    text: GridText,
): CellEditorInstance {
    if (type === 'boolean' || (type === 'auto' && typeof value === 'boolean')) {
        const select = document.createElement('select');
        for (const [value, label] of [
            ['', ''],
            ['true', text.get('editorTrue')],
            ['false', text.get('editorFalse')],
        ]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            select.appendChild(option);
        }
        select.value = value === null || value === undefined ? '' : String(value);
        const initial = select.value;
        return {
            element: select,
            getValue: (): unknown => (select.value === initial ? value : select.value),
            destroy: (): void => {},
        };
    }
    const input = document.createElement('input');
    input.type = 'text';
    if (type === 'number' || typeof value === 'number') input.inputMode = 'decimal';
    input.value =
        value === null || value === undefined
            ? ''
            : value instanceof Date
              ? type === 'date'
                  ? value.toISOString().slice(0, 10)
                  : value.toISOString()
              : String(value);
    const initial = input.value;
    return {
        element: input,
        getValue: (): unknown => (input.value === initial ? value : input.value),
        destroy: (): void => {},
    };
}
