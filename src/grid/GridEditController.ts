import { DEFAULT_GRID_TEXT, type GridText } from '../locale/GridText.ts';
import { localizeReason } from '../locale/reasons.ts';
import type {
    CellAddress,
    CellMutationResult,
    EditSession,
    EditSessionChangedEvent,
    GridApi,
} from '../types.ts';
import type { NormalizedColumn } from '../model/ColumnModel.ts';
import { GridValueError } from '../model/ValueService.ts';
import type { GridCommandPipeline, PreparedGridEditor } from './GridCommandPipeline.ts';
import type { GridEventService } from './GridEventService.ts';
import { createCellEditor, type ManagedCellEditor } from './CellEditors.ts';

interface Options<T extends object> {
    /** The grid's texts; built-in refusal reasons are shown in its language. */
    readonly text?: GridText;
    readonly root: HTMLElement;
    readonly api: GridApi<T>;
    readonly commands: GridCommandPipeline<T>;
    readonly events: GridEventService;
    readonly getColumn: (id: string) => Readonly<NormalizedColumn<T>> | undefined;
    readonly getBoundCell: (session: Readonly<EditSession>) => HTMLElement | null;
    readonly getSpanInsets?: (
        session: Readonly<EditSession>,
    ) => Readonly<{ left: number; right: number; top?: number; bottom?: number }> | undefined;
    readonly focusRoot: () => void;
    readonly nextCell: (
        session: Readonly<EditSession>,
        direction: -1 | 1,
    ) => Readonly<CellAddress> | null;
    readonly startEditing: (cell: Readonly<CellAddress>) => boolean;
}
interface Entry {
    readonly session: Readonly<EditSession>;
    readonly editor: ManagedCellEditor;
    wrapper: HTMLElement | null;
    cell: HTMLElement | null;
    errorNode: HTMLElement | null;
    message: string | null;
    target: HTMLElement | null;
    originalDescription: string | null;
    originalInvalid: string | null;
    addedLabel: boolean;
}
let sequence = 0;

/** One optional UI owner: callbacks/resources here, logical state in the command pipeline. */
export class GridEditController<T extends object> {
    private options: Options<T> | null;
    private entry: Entry | null = null;
    private retired: Entry[] = [];
    private tabRetired: { entry: Entry; committed: boolean }[] = [];
    private nativeTab = false;
    private departing = false;
    private suppressBlur = false;
    private readonly prefix = `next-grid-editor-${++sequence}`;

    constructor(options: Options<T>) {
        this.options = options;
        options.events.addEventListener('editSessionChanged', this.onSession);
        options.root.addEventListener('dblclick', this.onDoubleClick);
        options.root.addEventListener('focusout', this.onFocusOut);
        options.root.ownerDocument.addEventListener('pointerdown', this.onPointerDown, true);
    }

    prepare(
        candidate: Readonly<Omit<EditSession, 'token' | 'validationMessage'>>,
        data: T,
        column: Readonly<NormalizedColumn<T>>,
    ): PreparedGridEditor {
        const options = this.options!;
        const commands = options.commands;
        const editor = createCellEditor(
            column,
            Object.freeze({
                data,
                colId: candidate.colId,
                rowId: candidate.rowId,
                sourceIndex: candidate.sourceIndex,
                dataEpoch: candidate.dataEpoch,
                origin: 'edit',
                value: candidate.initialValue,
                document: options.root.ownerDocument,
                api: options.api,
            }),
            { run: <R>(work: () => R): R => commands.runValueProcessing(work) },
            options.text,
        );
        return {
            dispose: (): void => editor.destroy(),
            accept: (session): void => {
                if (this.entry) this.retired.push(this.entry);
                this.entry = {
                    session,
                    editor,
                    wrapper: null,
                    cell: null,
                    errorNode: null,
                    message: null,
                    target: null,
                    originalDescription: null,
                    originalInvalid: null,
                    addedLabel: false,
                };
            },
        };
    }

    beforeBind(willBind: (session: Readonly<EditSession>) => boolean): void {
        this.flushTabRetired();
        const entry = this.entry;
        if (entry?.wrapper && !willBind(entry.session))
            this.options!.commands.cancelEditing('recycle', 'ui');
    }

    afterBind(): void {
        const options = this.options;
        const entry = this.entry;
        if (!options || !entry) return;
        if (entry.wrapper) {
            this.updateSpanClip(entry);
            return;
        }
        const cell = options.getBoundCell(entry.session);
        if (!cell) {
            options.commands.cancelEditing('recycle', 'ui');
            return;
        }
        const doc = cell.ownerDocument;
        const wrapper = doc.createElement('div');
        wrapper.className = 'grid-editor';
        wrapper.dataset.editToken = String(entry.session.token);
        const errorNode = doc.createElement('span');
        errorNode.className = 'grid-editor-error';
        errorNode.id = `${this.prefix}-${entry.session.token}-error`;
        wrapper.append(entry.editor.element, errorNode);
        entry.wrapper = wrapper;
        entry.cell = cell;
        entry.errorNode = errorNode;
        cell.classList.add('grid-cell-editing');
        cell.appendChild(wrapper);
        this.updateSpanClip(entry);
        this.suppressBlur = true;
        try {
            entry.editor.mount();
            entry.editor.start();
            entry.editor.focus();
            const focus = doc.activeElement as HTMLElement | null;
            if (!focus || !wrapper.contains(focus))
                throw new GridValueError(
                    'editorFocus',
                    entry.session.colId,
                    [entry.session.sourceIndex],
                    'Editor focus must remain inside its element',
                );
            // Name, error link and multiline follow the control that took focus, not a hidden one.
            entry.target = focus;
            entry.originalDescription = focus.getAttribute('aria-describedby');
            entry.originalInvalid = focus.getAttribute('aria-invalid');
            if (!focus.hasAttribute('aria-label') && !focus.hasAttribute('aria-labelledby')) {
                focus.setAttribute(
                    'aria-label',
                    options.getColumn(entry.session.colId)?.name ?? entry.session.colId,
                );
                entry.addedLabel = true;
            }
            this.paintError(entry, options.commands.getEditSession()?.validationMessage ?? null);
        } catch (error) {
            options.commands.cancelEditing('error', 'ui');
            this.report([error]);
        } finally {
            this.suppressBlur = false;
        }
    }

    private updateSpanClip(entry: Entry): void {
        const insets = this.options?.getSpanInsets?.(entry.session);
        const style = entry.wrapper!.style;
        const left = insets ? `${insets.left}px` : '';
        const right = insets ? `${insets.right}px` : '';
        if (style.left !== left) style.left = left;
        if (style.right !== right) style.right = right;
        const top = insets?.top === undefined ? '' : `${insets.top}px`;
        const bottom = insets?.bottom === undefined ? '' : `${insets.bottom}px`;
        if (style.top !== top) style.top = top;
        if (style.bottom !== bottom) style.bottom = bottom;
    }

    handleActiveKey(event: KeyboardEvent): boolean {
        const entry = this.entry;
        if (!entry?.wrapper?.contains(event.target as Node)) return false;
        if (event.key === 'Escape') {
            this.options!.commands.cancelEditing('cancel', 'ui');
            return true;
        }
        if (event.key === 'Enter') {
            if (
                (event.target as Element).tagName === 'TEXTAREA' &&
                !event.ctrlKey &&
                !event.metaKey
            )
                return false;
            this.commit();
            return true;
        }
        if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return false;
        const session = entry.session;
        this.nativeTab = !event.shiftKey;
        try {
            const result = this.commitForDeparture();
            if (
                !result ||
                result.status === 'invalid' ||
                result.status === 'readonly' ||
                result.status === 'unavailable'
            ) {
                this.options!.commands.cancelEditing('cancel', 'ui');
                return false;
            }
            if (this.options!.commands.getEditSession()) return true;
            const next = this.options!.nextCell(session, event.shiftKey ? -1 : 1);
            if (!next) return false;
            this.flushTabRetired();
            this.options!.commands.setFocusedCell(next, {}, 'ui');
            return true;
        } finally {
            this.nativeTab = false;
        }
    }

    handleStartKey(event: KeyboardEvent): boolean {
        const options = this.options;
        if (
            !options ||
            event.target !== options.root ||
            options.root.ownerDocument.activeElement !== options.root ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            (event.key !== 'Enter' && event.key !== 'F2')
        )
            return false;
        const focus = options.commands.getFocusPosition();
        if (focus?.kind !== 'cell') return false;
        return this.start({ row: { displayIndex: focus.displayIndex }, colId: focus.colId });
    }

    destroy(): void {
        const options = this.options;
        if (!options) return;
        options.events.removeEventListener('editSessionChanged', this.onSession);
        options.root.removeEventListener('dblclick', this.onDoubleClick);
        options.root.removeEventListener('focusout', this.onFocusOut);
        options.root.ownerDocument.removeEventListener('pointerdown', this.onPointerDown, true);
        const entries = [
            ...this.tabRetired,
            ...[...this.retired, ...(this.entry ? [this.entry] : [])].map((entry) => ({
                entry,
                committed: false,
            })),
        ];
        this.entry = null;
        this.retired = [];
        this.tabRetired = [];
        this.suppressBlur = true;
        try {
            this.report(entries.flatMap(({ entry, committed }) => this.cleanup(entry, committed)));
        } finally {
            this.options = null;
        }
    }

    private start(cell: Readonly<CellAddress>): boolean {
        try {
            return this.options!.startEditing(cell);
        } catch (error) {
            if (!(error instanceof GridValueError)) throw error;
            return true;
        }
    }

    private commit(): Readonly<CellMutationResult> | null {
        const options = this.options;
        const entry = this.entry;
        if (!options || !entry) return null;
        try {
            const value = entry.editor.getValue();
            const message = entry.editor.validate(value);
            if (message !== null) {
                options.commands.invalidateEditing(message);
                return Object.freeze({ status: 'invalid', index: 0, message });
            }
            return options.commands.commitEditing(value);
        } catch (error) {
            if (error instanceof GridValueError) {
                if (error.operation.startsWith('editor')) this.report([error]);
                return null;
            }
            throw error;
        }
    }

    private readonly onSession = (event: Readonly<EditSessionChangedEvent>): void => {
        const errors: unknown[] = [];
        const retired = this.retired;
        this.retired = [];
        for (const old of retired) errors.push(...this.cleanup(old, false));
        const entry = this.entry;
        if (entry && (!event.session || event.session.token !== entry.session.token)) {
            this.entry = null;
            if (this.nativeTab) {
                // Removing the key target now aborts native Tab traversal in Chromium/WebKit.
                // Retire on focusout, or before the existing frame next rebinds pooled cells.
                this.tabRetired.push({ entry, committed: event.reason === 'commit' });
                this.report(errors);
                return;
            }
            const restore =
                !this.departing &&
                !this.suppressBlur &&
                Boolean(
                    entry.wrapper?.contains(this.options?.root.ownerDocument.activeElement ?? null),
                );
            errors.push(...this.cleanup(entry, event.reason === 'commit'));
            if (restore && !event.session) this.options?.focusRoot();
        } else if (entry && event.session) this.paintError(entry, event.session.validationMessage);
        this.report(errors);
    };

    private paintError(entry: Entry, message: string | null): void {
        const target = entry.target;
        if (!entry.wrapper || !target || entry.message === message) return;
        entry.message = message;
        const shown =
            message === null
                ? ''
                : localizeReason(this.options?.text ?? DEFAULT_GRID_TEXT, message);
        entry.wrapper.classList.toggle('grid-editor-invalid', message !== null);
        entry.wrapper.title = shown;
        entry.errorNode!.textContent = shown;
        if (message) {
            target.setAttribute('aria-invalid', 'true');
            target.setAttribute(
                'aria-describedby',
                [entry.originalDescription, entry.errorNode!.id].filter(Boolean).join(' '),
            );
        } else {
            restoreAttribute(target, 'aria-invalid', entry.originalInvalid);
            restoreAttribute(target, 'aria-describedby', entry.originalDescription);
        }
    }

    private flushTabRetired(): void {
        if (this.tabRetired.length === 0) return;
        const entries = this.tabRetired;
        this.tabRetired = [];
        this.report(entries.flatMap(({ entry, committed }) => this.cleanup(entry, committed)));
    }

    private cleanup(entry: Entry, committed: boolean): unknown[] {
        const errors: unknown[] = [];
        const element = entry.editor.element;
        const previousSuppression = this.suppressBlur;
        this.suppressBlur = true;
        try {
            if (entry.target) {
                restoreAttribute(entry.target, 'aria-describedby', entry.originalDescription);
                restoreAttribute(entry.target, 'aria-invalid', entry.originalInvalid);
                if (entry.addedLabel) entry.target.removeAttribute('aria-label');
            }
            try {
                entry.editor.notify(committed);
            } catch (error) {
                errors.push(error);
            }
            try {
                entry.editor.destroy();
            } catch (error) {
                errors.push(error);
            }
        } finally {
            element.remove();
            entry.wrapper?.remove();
            entry.cell?.classList.remove('grid-cell-editing');
            entry.wrapper = null;
            entry.cell = null;
            entry.errorNode = null;
            entry.target = null;
            this.suppressBlur = previousSuppression;
        }
        return errors;
    }

    private report(errors: readonly unknown[]): void {
        const values = errors.filter(
            (error): error is GridValueError => error instanceof GridValueError,
        );
        if (values.length) this.options?.commands.emitValueErrors(values, 'ui');
        const unexpected = errors.filter((error) => !(error instanceof GridValueError));
        if (unexpected.length) throw new AggregateError(unexpected, 'Editor lifecycle failed');
    }

    private depart(): void {
        if (!this.entry || this.suppressBlur) return;
        this.departing = true;
        try {
            this.commitForDeparture();
            if (this.options?.commands.getEditSession())
                this.options.commands.cancelEditing('cancel', 'ui');
        } finally {
            this.departing = false;
        }
    }

    private commitForDeparture(): Readonly<CellMutationResult> | null {
        try {
            return this.commit();
        } catch (error) {
            // Identity and observer failures must not strand an editor after native focus leaves.
            try {
                if (this.options?.commands.getEditSession())
                    this.options.commands.cancelEditing('cancel', 'ui');
            } catch (cleanup) {
                throw new AggregateError([error, cleanup], 'Editor departure and cleanup failed');
            }
            throw error;
        }
    }

    private readonly onFocusOut = (event: FocusEvent): void => {
        if (
            this.tabRetired.some(
                ({ entry }) =>
                    entry.wrapper?.contains(event.target as Node) &&
                    !entry.wrapper.contains(event.relatedTarget as Node | null),
            )
        )
            this.flushTabRetired();
        if (this.suppressBlur || !this.entry?.wrapper?.contains(event.target as Node)) return;
        if (!this.entry.wrapper.contains(event.relatedTarget as Node | null)) this.depart();
    };

    private readonly onPointerDown = (event: PointerEvent): void => {
        if (this.entry?.wrapper && !this.entry.wrapper.contains(event.target as Node))
            this.depart();
    };

    private readonly onDoubleClick = (event: MouseEvent): void => {
        const options = this.options;
        const ElementClass = options?.root.ownerDocument.defaultView?.Element;
        if (
            !options ||
            event.defaultPrevented ||
            event.button !== 0 ||
            !ElementClass ||
            !(event.target instanceof ElementClass) ||
            event.target.closest('input, textarea, select, button, a, [contenteditable="true"]')
        )
            return;
        const cell = event.target.closest<HTMLElement>('.grid-cell');
        const row = cell?.closest<HTMLElement>('.grid-row');
        const colId = cell?.dataset.columnId;
        const displayIndex = Number(row?.dataset.rowIndex);
        if (
            colId &&
            Number.isSafeInteger(displayIndex) &&
            displayIndex >= 0 &&
            cell?.closest('[role="grid"], [role="treegrid"]') === options.root
        )
            if (this.start({ row: { displayIndex }, colId })) event.preventDefault();
    };
}

function restoreAttribute(element: HTMLElement, name: string, value: string | null): void {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
}
