import type { CellEditParams, EditSession } from '../types.ts';
import type { NormalizedColumn } from './ColumnModel.ts';
import { GridValueError, type ValueService } from './ValueService.ts';

/** Transient logical state only; native editors and recycled nodes belong to the UI controller. */
export class EditModel {
    private serial = 0;
    private session: Readonly<EditSession> | null = null;

    getSnapshot(): Readonly<EditSession> | null {
        return this.session;
    }

    start(candidate: Omit<EditSession, 'token' | 'validationMessage'>): Readonly<EditSession> {
        this.session = Object.freeze({
            ...candidate,
            token: ++this.serial,
            validationMessage: null,
        });
        return this.session;
    }

    invalidate(message: string): void {
        if (this.session)
            this.session = Object.freeze({ ...this.session, validationMessage: message });
    }

    stop(): Readonly<EditSession> | null {
        const previous = this.session;
        this.session = null;
        return previous;
    }
}

export function inspectEditableValue<T extends object>(
    column: Readonly<NormalizedColumn<T>>,
    context: Readonly<CellEditParams<T>>,
    values: ValueService<T>,
    request: boolean,
): Readonly<{ value: unknown }> | null {
    if (
        column.kind === 'selection' ||
        (!request && column.key === undefined && !column.valueSetter)
    )
        return null;
    const invoke = <R>(operation: 'isEditable' | 'valueGetter', work: () => R): R => {
        try {
            const value = work();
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
                throw new TypeError('Editing callbacks must be synchronous');
            }
            return value;
        } catch (cause) {
            if (cause instanceof GridValueError) throw cause;
            throw new GridValueError(
                operation,
                column.colId,
                [context.sourceIndex],
                cause instanceof Error ? cause.message : String(cause),
                cause,
            );
        }
    };
    const editable = invoke('isEditable', () =>
        typeof column.isEditable === 'function' ? column.isEditable(context) : column.isEditable,
    );
    if (typeof editable !== 'boolean')
        throw new GridValueError(
            'isEditable',
            column.colId,
            [context.sourceIndex],
            'must return a boolean',
        );
    if (!editable) return null;
    return Object.freeze({
        value: invoke('valueGetter', () =>
            values.getValue(column, context.data, context.sourceIndex),
        ),
    });
}
