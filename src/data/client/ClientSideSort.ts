import type { SortModel } from '../../types';
import type { ColumnModel } from '../../model/ColumnModel';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { ValueService } from '../../model/ValueService';

interface PreparedSortRow<T extends object> {
    readonly sourceIndex: number;
    readonly data: T | undefined;
    readonly values: readonly unknown[];
}

export function createClientSortMapping<T extends object>(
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

export function sortClientMapping<T extends object>(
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

    const preparedRows: PreparedSortRow<T>[] = Array.from(mapping, (sourceIndex) => {
        const data = rowModel.getSourceRow(sourceIndex);
        return {
            sourceIndex,
            data,
            values: data === undefined
                ? []
                : sortColumns.map(({ column }) =>
                    valueService.prepareSortValue(column, data, sourceIndex)),
        };
    });

    preparedRows.sort((left, right) => {
        const sourceIndexA = left.sourceIndex;
        const sourceIndexB = right.sourceIndex;
        const dataA = left.data;
        const dataB = right.data;
        if (dataA === undefined || dataB === undefined) {
            if (dataA === dataB) return sourceIndexA - sourceIndexB;
            return dataA === undefined ? 1 : -1;
        }

        for (let sortIndex = 0; sortIndex < sortColumns.length; sortIndex++) {
            const { column, direction } = sortColumns[sortIndex];
            const comparison = valueService.comparePreparedSortValues(
                column,
                left.values[sortIndex],
                right.values[sortIndex],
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
    for (let index = 0; index < preparedRows.length; index++) {
        mapping[index] = preparedRows[index].sourceIndex;
    }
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
