import type { GridState } from '../../types';
import type { ColumnModel } from '../../model/ColumnModel';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { ValueService } from '../../model/ValueService';
import type {
    KernelCellDataType,
    PreparedClientData,
    PreparedKernelColumn,
    PreparedKernelValue,
} from './ClientProcessingKernel.ts';

type ClientProcessingState = Pick<GridState, 'filters' | 'quickFilter' | 'sort'>;

export function isKernelEligible<T extends object>(
    columnModel: ColumnModel<T>,
    state: Readonly<ClientProcessingState>,
): boolean {
    const filterIds = new Set(Object.keys(state.filters));
    const sortIds = new Set(state.sort.map((item) => item.colId));
    const hasQuickFilter = state.quickFilter.length > 0;

    for (const column of columnModel.getColumns()) {
        const usedByFilter = filterIds.has(column.colId);
        const usedBySort = sortIds.has(column.colId);
        const usedByQuickFilter = hasQuickFilter && column.isFilterable;
        if (!usedByFilter && !usedBySort && !usedByQuickFilter) continue;
        if (column.cellDataType === 'auto' || column.valueGetter) return false;
        if (usedByFilter && column.filterPredicate) return false;
        if (usedBySort && column.comparator) return false;
        if (usedByQuickFilter && (column.formatter || column.quickFilterTextGetter)) {
            return false;
        }
    }
    return true;
}

export function prepareClientData<T extends object>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<ClientProcessingState>,
): Readonly<PreparedClientData> {
    if (!isKernelEligible(columnModel, state)) {
        throw new Error('Client data is not eligible for kernel processing');
    }

    const filterIds = new Set(Object.keys(state.filters));
    const sortIds = new Set(state.sort.map((item) => item.colId));
    const hasQuickFilter = state.quickFilter.length > 0;
    const columns = columnModel
        .getColumns()
        .filter(
            (column) =>
                filterIds.has(column.colId) ||
                sortIds.has(column.colId) ||
                (hasQuickFilter && column.isFilterable),
        );
    const rowCount = rowModel.getSourceRowCount();
    const rowPresent = new Uint8Array(rowCount);
    const preparedColumns: PreparedKernelColumn[] = [];
    let ownedBytes = rowPresent.byteLength;

    for (const column of columns) {
        const values = new Array<PreparedKernelValue>(rowCount);
        const quickFilter = hasQuickFilter && column.isFilterable;

        for (let sourceIndex = 0; sourceIndex < rowCount; sourceIndex++) {
            const data = rowModel.getSourceRow(sourceIndex);
            if (data === undefined) {
                values[sourceIndex] = undefined;
                continue;
            }
            rowPresent[sourceIndex] = 1;
            const value = valueService.getValue(column, data, sourceIndex);
            values[sourceIndex] = value as PreparedKernelValue;
            ownedBytes += estimateValueBytes(value);
        }

        preparedColumns.push(
            Object.freeze({
                colId: column.colId,
                cellDataType: column.cellDataType as KernelCellDataType,
                values: Object.freeze(values),
                quickFilter,
            }),
        );
    }

    return Object.freeze({
        rowCount,
        rowPresent,
        columns: Object.freeze(preparedColumns),
        ownedBytes,
    });
}

function estimateValueBytes(value: unknown): number {
    if (typeof value === 'string') return value.length * 2;
    if (typeof value === 'number' || value instanceof Date) return 8;
    return 1;
}
