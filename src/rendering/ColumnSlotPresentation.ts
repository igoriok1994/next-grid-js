import type { NormalizedColumn } from '../model/ColumnModel';
import { normalizeColumnClassTokens } from '../model/ColumnPresentation.ts';
import { GridValueError } from '../model/ValueService.ts';

interface ColumnClassSlot {
    readonly element: HTMLElement;
    columnClasses?: readonly string[];
}

export function writeColumnAlignment<T extends object>(
    element: HTMLElement,
    column: Readonly<NormalizedColumn<T>>,
): void {
    element.classList.toggle('grid-align-center', column.align === 'center');
    element.classList.toggle('grid-align-end', column.align === 'end');
    element.classList.toggle('grid-tabular-numeric', column.cellDataType === 'number');
}

/** Tracks only classes this slot added. Classes already on the element have another owner. */
export function writeColumnClasses(slot: ColumnClassSlot, tokens?: readonly string[]): void {
    const previous = slot.columnClasses;
    if (previous) {
        for (const token of previous) {
            if (!tokens?.includes(token)) slot.element.classList.remove(token);
        }
    }
    if (!tokens?.length) {
        if (previous) slot.columnClasses = undefined;
        return;
    }

    const added = [];
    for (const token of tokens) {
        if (previous?.includes(token)) added.push(token);
        else if (!slot.element.classList.contains(token)) {
            slot.element.classList.add(token);
            added.push(token);
        }
    }
    slot.columnClasses = added.length ? added : undefined;
}

export function writeCellClassCallback<T extends object>(
    slot: ColumnClassSlot,
    column: Readonly<NormalizedColumn<T>>,
    data: T,
    value: unknown,
    formattedValue: string,
    sourceIndex?: number,
): void {
    const callback = column.cellClass;
    if (typeof callback !== 'function') return;
    try {
        const tokens = callback({ data, value, formattedValue, colId: column.colId });
        writeColumnClasses(slot, normalizeColumnClassTokens(tokens));
    } catch (error) {
        throw new GridValueError(
            'cellClass',
            column.colId,
            sourceIndex === undefined ? [] : [sourceIndex],
            error instanceof Error ? error.message : String(error),
            error,
        );
    }
}
