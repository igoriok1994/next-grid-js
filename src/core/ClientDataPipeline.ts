import type { GridState, PaginationState } from '../types';
import type { ColumnModel } from './ColumnModel';
import { createClientFilterMapping } from './ClientSideFilter.ts';
import {
    DEFAULT_PAGE_SIZE,
    createPaginationProjection,
} from './ClientSidePagination.ts';
import { sortClientMapping } from './ClientSideSort.ts';
import type { ClientDisplayView, ClientSideRowModel } from './RowModel';
import type { ValueService } from './ValueService';

type ClientDataState = Pick<
    GridState,
    'filters' | 'quickFilter' | 'sort' | 'pagination'
>;

export interface ClientDataResult {
    readonly view: Readonly<ClientDisplayView>;
    readonly pagination: Readonly<PaginationState>;
}

export function createClientDataView<T extends Record<string, unknown>>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<ClientDataState>,
): Readonly<ClientDataResult> {
    const mapping = createBaseMapping(rowModel, columnModel, valueService, state);
    const totalRowCount = mapping?.length ?? rowModel.getSourceRowCount();
    const projection = createPaginationProjection(totalRowCount, state.pagination);
    const view: Readonly<ClientDisplayView> = Object.freeze({
        mapping,
        totalRowCount,
        windowStart: projection.windowStart,
        windowLength: projection.windowLength,
    });

    return Object.freeze({
        view,
        pagination: projection.pagination,
    });
}

export function createClientDataMapping<T extends Record<string, unknown>>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<Pick<ClientDataState, 'filters' | 'quickFilter' | 'sort'>>,
): Uint32Array | null {
    return createClientDataView(rowModel, columnModel, valueService, {
        ...state,
        pagination: {
            enabled: false,
            page: 0,
            pageSize: DEFAULT_PAGE_SIZE,
        },
    }).view.mapping;
}

function createBaseMapping<T extends Record<string, unknown>>(
    rowModel: ClientSideRowModel<T>,
    columnModel: ColumnModel<T>,
    valueService: ValueService<T>,
    state: Readonly<Pick<ClientDataState, 'filters' | 'quickFilter' | 'sort'>>,
): Uint32Array | null {
    let mapping = createClientFilterMapping(
        rowModel,
        columnModel,
        valueService,
        state.filters,
        state.quickFilter,
    );
    if (state.sort.length === 0) return mapping;

    if (mapping === null) {
        mapping = createIdentityMapping(rowModel.getSourceRowCount());
    }
    return sortClientMapping(
        mapping,
        rowModel,
        columnModel,
        valueService,
        state.sort,
    );
}

function createIdentityMapping(rowCount: number): Uint32Array {
    const mapping = new Uint32Array(rowCount);
    for (let sourceIndex = 0; sourceIndex < rowCount; sourceIndex++) {
        mapping[sourceIndex] = sourceIndex;
    }
    return mapping;
}
