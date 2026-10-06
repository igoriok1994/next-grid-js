import { createClientDataView, type ClientDataResult } from '../data/client/ClientDataPipeline.ts';
import {
    DEFAULT_PAGE_SIZE,
    createPaginationProjection,
} from '../data/client/ClientSidePagination.ts';
import { ColumnModel } from '../model/ColumnModel.ts';
import {
    ClientSideRowModel,
    DirectRowModel,
    type RenderableRowModel,
} from '../model/RowModel.ts';
import { GridValueError, ValueService } from '../model/ValueService.ts';
import type {
    GridErrorEvent,
    GridEventMap,
    GridEventSource,
    GridEventType,
    GridState,
    GridStatePatch,
    RowSource,
} from '../types.ts';
import { GridEventService } from './GridEventService.ts';
import { GridStateModel, type GridStateChange } from './GridStateModel.ts';

type OwnedRowModel<T extends object> = ClientSideRowModel<T> | DirectRowModel<T>;

export interface GridCommandPipelineHooks<T extends object> {
    readonly assertActive?: () => void;
    readonly onRowModelChanged?: (rowModel: OwnedRowModel<T>) => void;
    readonly resetScrollTop: () => void;
    readonly updatePresentation: (state: Readonly<GridState>) => void;
    readonly scheduleRender: () => void;
}

export interface GridCommandPipelineOptions<T extends object> {
    readonly rowModel: OwnedRowModel<T>;
    readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    readonly stateModel: GridStateModel;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly eventService: GridEventService;
    readonly hooks: GridCommandPipelineHooks<T>;
}

export interface GridCommandVersions {
    readonly transactionVersion: number;
    readonly modelVersion: number;
    readonly processingVersion: number;
}

export class GridCommandPipeline<T extends object> {
    private rowModel: OwnedRowModel<T>;
    private readonly rowIdGetter?: (row: T, sourceIndex: number) => string;
    private readonly stateModel: GridStateModel;
    private readonly columnModel: ColumnModel<T>;
    private readonly valueService: ValueService<T>;
    private readonly eventService: GridEventService;
    private readonly hooks: GridCommandPipelineHooks<T>;
    private transactionVersion = 0;
    private modelVersion = 0;
    private processingVersion = 0;
    private valueProcessing = false;
    private eventDispatchDepth = 0;
    private destroyed = false;

    constructor(options: GridCommandPipelineOptions<T>) {
        this.rowModel = options.rowModel;
        this.rowIdGetter = options.rowIdGetter;
        this.stateModel = options.stateModel;
        this.columnModel = options.columnModel;
        this.valueService = options.valueService;
        this.eventService = options.eventService;
        this.hooks = options.hooks;
    }

    initialize(): Readonly<GridState> {
        let state = this.stateModel.getSnapshot();
        if (!(this.rowModel instanceof ClientSideRowModel)) return state;

        const result = this.createClientView(this.rowModel, state, 'stateRestore');
        if (!paginationStatesEqual(state.pagination, result.pagination)) {
            const change = this.stateModel.preparePatch({
                version: 1,
                pagination: result.pagination,
            });
            if (change) {
                this.stateModel.commitPrepared(change);
                state = change.state;
            }
        }
        this.rowModel.commitDisplayView(
            result.view,
            ++this.processingVersion,
            'owned',
        );
        return state;
    }

    getRowModel(): RenderableRowModel<T> {
        return this.rowModel;
    }

    getVersions(): Readonly<GridCommandVersions> {
        return Object.freeze({
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            processingVersion: this.processingVersion,
        });
    }

    setRowData(rowData: readonly T[]): void {
        this.assertCanMutate();
        const nextRowModel = new ClientSideRowModel(rowData, this.rowIdGetter);
        const state = this.stateModel.getSnapshot();
        const result = this.createClientView(nextRowModel, state, 'api');
        const stateChange = paginationStatesEqual(state.pagination, result.pagination)
            ? null
            : this.stateModel.preparePatch({
                version: 1,
                pagination: result.pagination,
            });
        nextRowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        this.replaceRowModel(nextRowModel);
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        this.finishMutation('api', stateChange?.state ?? state, stateChange);
    }

    setRowSource(rowSource: RowSource<T>): void {
        this.assertCanMutate();
        const nextRowModel = new DirectRowModel(rowSource, this.rowIdGetter);
        const stateChange = this.stateModel.preparePatch({
            version: 1,
            sort: [],
            filters: {},
            quickFilter: '',
            pagination: { enabled: false, page: 0, pageSize: DEFAULT_PAGE_SIZE },
        });
        this.replaceRowModel(nextRowModel);
        if (stateChange) this.stateModel.commitPrepared(stateChange);
        if (stateChange) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
        );
    }

    refreshRows(): void {
        this.assertCanMutate();
        let stateChange: GridStateChange | null = null;
        if (this.rowModel instanceof ClientSideRowModel) {
            const state = this.stateModel.getSnapshot();
            const result = this.createClientView(this.rowModel, state, 'api');
            if (!paginationStatesEqual(state.pagination, result.pagination)) {
                stateChange = this.stateModel.preparePatch({
                    version: 1,
                    pagination: result.pagination,
                });
            }
            this.rowModel.commitDisplayView(result.view, ++this.processingVersion, 'owned');
            if (stateChange) this.stateModel.commitPrepared(stateChange);
        }
        this.rowModel.invalidate();
        if (stateChange?.paginationChanged) this.hooks.resetScrollTop();
        this.finishMutation(
            'api',
            stateChange?.state ?? this.stateModel.getSnapshot(),
            stateChange,
        );
    }

    applyStatePatch(
        state: Readonly<GridStatePatch>,
        source: GridEventSource,
    ): void {
        this.assertCanMutate();
        const requestedChange = this.stateModel.preparePatch(state);
        if (!requestedChange) return;

        let change = requestedChange;
        if (this.rowModel instanceof ClientSideRowModel) {
            const paginationOnly =
                requestedChange.paginationChanged &&
                !requestedChange.sortChanged &&
                !requestedChange.filterChanged;
            if (paginationOnly) {
                const projection = createPaginationProjection(
                    this.rowModel.getTotalRowCount(),
                    requestedChange.state.pagination,
                );
                const normalizedChange = this.normalizePaginationChange(
                    requestedChange,
                    projection.pagination,
                );
                if (!normalizedChange) return;
                change = normalizedChange;
                this.rowModel.commitPaginationWindow(
                    projection.windowStart,
                    projection.windowLength,
                    ++this.processingVersion,
                );
            } else {
                const result = this.createClientView(
                    this.rowModel,
                    requestedChange.state,
                    source,
                );
                const normalizedChange = this.normalizePaginationChange(
                    requestedChange,
                    result.pagination,
                );
                if (!normalizedChange) return;
                change = normalizedChange;
                this.rowModel.commitDisplayView(
                    result.view,
                    ++this.processingVersion,
                    'owned',
                );
            }
        }

        this.stateModel.commitPrepared(change);
        if (change.sortChanged || change.filterChanged || change.paginationChanged) {
            this.hooks.resetScrollTop();
        }
        this.finishMutation(source, change.state, change);
    }

    runValueProcessing<R>(operation: () => R): R {
        if (this.valueProcessing) {
            throw new Error('Nested grid value processing is not supported');
        }
        this.valueProcessing = true;
        try {
            return operation();
        } finally {
            this.valueProcessing = false;
        }
    }

    emitValueError(error: GridValueError, source: GridEventSource = 'api'): void {
        this.emitValueErrors([error], source);
    }

    emitValueErrors(errors: readonly GridValueError[], source: GridEventSource = 'api'): void {
        if (errors.length === 0) return;
        // A failing listener must not suppress later, already-deduplicated cell errors.
        const state = this.stateModel.getSnapshot();
        const events: readonly GridErrorEvent[] = errors.map((error) => Object.freeze({
            type: 'error',
            source,
            state,
            transactionVersion: this.transactionVersion,
            modelVersion: this.modelVersion,
            message: error.message,
            operation: error.operation,
            colId: error.colId,
            sourceIndices: error.sourceIndices,
        }));
        try {
            this.emitEvents(events);
        } catch (listenerError) {
            throw new AggregateError(
                [...errors, listenerError],
                'Grid value processing and error listener delivery failed',
            );
        }
    }

    assertCanDestroy(): void {
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
    }

    destroy(): void {
        this.assertCanDestroy();
        if (this.destroyed) return;
        this.destroyed = true;
        // Release source rows, accepted mappings, and validation buffers even if Grid is retained.
        this.replaceRowModel(new ClientSideRowModel<T>([]));
    }

    private finishMutation(
        source: GridEventSource,
        state: Readonly<GridState>,
        change?: GridStateChange | null,
    ): void {
        this.hooks.updatePresentation(state);
        this.hooks.scheduleRender();
        this.emitMutation(source, change);
    }

    private replaceRowModel(rowModel: OwnedRowModel<T>): void {
        this.rowModel = rowModel;
        this.hooks.onRowModelChanged?.(rowModel);
    }

    private assertCanMutate(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed grid');
        this.hooks.assertActive?.();
        if (this.valueProcessing) {
            throw new Error('Cannot mutate grid during value processing');
        }
        if (this.eventDispatchDepth > 0) {
            throw new Error('Cannot mutate grid during event dispatch');
        }
    }

    private createClientView(
        rowModel: ClientSideRowModel<T>,
        state: Readonly<GridState>,
        source: GridEventSource,
    ): Readonly<ClientDataResult> {
        try {
            return this.runValueProcessing(() =>
                createClientDataView(
                    rowModel,
                    this.columnModel,
                    this.valueService,
                    state,
                ),
            );
        } catch (error) {
            if (error instanceof GridValueError) this.emitValueError(error, source);
            throw error;
        }
    }

    private normalizePaginationChange(
        requestedChange: GridStateChange,
        pagination: Readonly<GridState['pagination']>,
    ): GridStateChange | null {
        if (paginationStatesEqual(requestedChange.state.pagination, pagination)) {
            return requestedChange;
        }
        return this.stateModel.preparePatch({
            ...requestedChange.state,
            pagination,
        });
    }

    private emitMutation(source: GridEventSource, change?: GridStateChange | null): void {
        const transactionVersion = ++this.transactionVersion;
        const modelVersion = ++this.modelVersion;
        const state = change?.state ?? this.stateModel.getSnapshot();
        const base = { source, state, transactionVersion, modelVersion } as const;
        const events: GridEventMap[GridEventType][] = [];

        if (change?.sortChanged) {
            events.push(Object.freeze({ ...base, type: 'sortChanged', sort: state.sort }));
        }
        if (change?.filterChanged) {
            events.push(Object.freeze({
                ...base,
                type: 'filterChanged',
                filters: state.filters,
                quickFilter: state.quickFilter,
            }));
        }
        if (change?.paginationChanged) {
            events.push(Object.freeze({
                ...base,
                type: 'paginationChanged',
                pagination: state.pagination,
            }));
        }
        if (change) {
            events.push(Object.freeze({
                ...base,
                type: 'stateChanged',
                previousState: change.previousState,
            }));
        }
        events.push(Object.freeze({
            ...base,
            type: 'modelUpdated',
            rowCount: this.rowModel.getDisplayedRowCount(),
            totalRowCount: this.rowModel.getTotalRowCount(),
        }));
        this.emitEvents(events);
    }

    private emitEvents(events: readonly GridEventMap[GridEventType][]): void {
        this.eventDispatchDepth++;
        try {
            this.eventService.emitBatch(events);
        } finally {
            this.eventDispatchDepth--;
        }
    }
}

function paginationStatesEqual(
    left: Readonly<GridState['pagination']>,
    right: Readonly<GridState['pagination']>,
): boolean {
    return left.enabled === right.enabled &&
        left.page === right.page &&
        left.pageSize === right.pageSize;
}
