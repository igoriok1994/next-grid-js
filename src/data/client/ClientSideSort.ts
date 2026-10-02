import type { SortModel } from '../../types';
import type { ColumnModel } from '../../model/ColumnModel';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { ValueService } from '../../model/ValueService';

export function createClientSortMapping<T extends Record<string, unknown>>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    sortModel: SortModel,
): Uint32Array | null {
    if (sortModel.length === 0) return null;
    const rowCount = rowModel.getSourceRowCount();
    const mapping = new Uint32Array(rowCount);
    for (let sourceIndex = 0; sourceIndex < rowCount; sourceIndex++) {
        mapping[sourceIndex] = sourceIndex;
    }
    return sortClientMapping(mapping, rowModel, columnModel, valueService, sortModel);
}

export function sortClientMapping<T extends Record<string, unknown>>(
    mapping: Uint32Array,
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    sortModel: SortModel,
): Uint32Array {
    if (sortModel.length === 0) return mapping;

    const sortColumns = sortModel.map((item) => {
        const column = columnModel.getColumnById(item.colId);
        if (!column) throw new Error(`Unknown sort column "${item.colId}"`);
        if (!column.isSortable) {
            throw new Error(`Column "${item.colId}" is not sortable`);
        }
        return { column, direction: item.direction };
    });

    mapping.sort((sourceIndexA, sourceIndexB) => {
        const dataA = rowModel.getSourceRow(sourceIndexA);
        const dataB = rowModel.getSourceRow(sourceIndexB);
        if (dataA === undefined || dataB === undefined) {
            if (dataA === dataB) return sourceIndexA - sourceIndexB;
            return dataA === undefined ? 1 : -1;
        }

        for (const { column, direction } of sortColumns) {
            const comparison = valueService.compareRows(
                column,
                dataA,
                dataB,
                sourceIndexA,
                sourceIndexB,
                direction,
            );
            if (comparison !== 0) return comparison;
        }
        return sourceIndexA - sourceIndexB;
    });
    return mapping;
}

export function getNextSortModelForColumn(
    current: SortModel,
    colId: string,
    additive: boolean,
): SortModel {
    const currentIndex = current.findIndex((item) => item.colId === colId);
    const currentDirection = currentIndex >= 0
        ? current[currentIndex].direction
        : undefined;
    const nextDirection = currentDirection === undefined
        ? 'asc'
        : currentDirection === 'asc'
          ? 'desc'
          : undefined;

    if (!additive) {
        return nextDirection ? [{ colId, direction: nextDirection }] : [];
    }

    const next = current.filter((item) => item.colId !== colId);
    if (nextDirection) {
        next.splice(
            currentIndex < 0 ? next.length : currentIndex,
            0,
            { colId, direction: nextDirection },
        );
    }
    return next;
}
