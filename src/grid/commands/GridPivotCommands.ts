import type {
    ColumnState,
    LegacyGridState,
    PivotDormantColumnState,
    PivotExpansionState,
    PivotOptions,
    PivotState,
    SuspendedGridViewState,
} from '../../types';
import type {
    ColumnModel,
    PivotColumnDefinition,
    PreparedColumnTransaction,
} from '../../model/ColumnModel';
import type { ColumnLayoutContext } from '../../model/ColumnLayout';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import type { RemoteRowModel } from '../../model/RemoteRowModel';
import type { ValueService } from '../../model/ValueService';
import { prepareClientPivot } from '../../data/pivot/ClientPivot.ts';
import type { PreparedPivotView, PreparedRemotePivotView } from '../../data/pivot/PivotTypes';
import { PivotResultView } from '../../data/pivot/PivotResultView.ts';
import { normalizeClientPivot, getPivotColumnLimit } from '../../data/pivot/PivotNormalization.ts';
import {
    normalizePivotRuntime,
    assertPivotLayoutNamespace,
    type PivotRuntime,
} from '../GridPivotState.ts';
import { reconcilePivotColumns } from '../../model/PivotColumnState.ts';
import type { PinnedTotalsOptions } from '../../types/layout';

export interface PreparedPivotTransition<T extends object> {
    readonly nextView: PivotResultView | null;
    readonly nextState: Readonly<PivotState>;
    readonly suspended: Readonly<SuspendedGridViewState> | null;
    readonly dormantColumns: readonly Readonly<PivotDormantColumnState>[];
    readonly columns: PreparedColumnTransaction<T> | null;
    assertCanCommit(): void;
    accept(): void;
    dispose(): void;
}

export interface PivotTransitionInput<T extends object> {
    readonly options: false | Readonly<PivotOptions>;
    readonly rows: ClientSideRowModel<T> | RemoteRowModel<T>;
    readonly dataEpoch: string;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
    readonly processing: Readonly<LegacyGridState>;
    readonly captureSource: () => Readonly<SuspendedGridViewState>;
    readonly captureLayout: (rowCount: number) => Readonly<ColumnLayoutContext>;
    readonly rowHeight: number;
    readonly runCallback: <R>(work: () => R) => R;
    readonly assertCurrent: () => void;
    readonly expansion?: Readonly<PivotExpansionState>;
    readonly restoreColumns?: Readonly<ColumnState>;
    readonly rebuild?: boolean;
    readonly pinnedTotals?: false | Readonly<PinnedTotalsOptions>;
    readonly restorePivot?: Readonly<PivotState>;
    readonly suspended?: Readonly<SuspendedGridViewState> | null;
    readonly dormantColumns?: readonly Readonly<PivotDormantColumnState>[];
    readonly sourceColumns?: ReturnType<ColumnModel<T>['preparePivotSourceColumns']>;
    readonly remote?: Readonly<PreparedRemotePivotView>;
    readonly sourceRowCount?: number;
}

/** Prepared operands only. GridCommandPipeline remains the sole publication owner. */
export class GridPivotCommands<T extends object> {
    private view: PivotResultView | null = null;
    private state: Readonly<PivotState> = Object.freeze({ enabled: false });
    private suspended: Readonly<SuspendedGridViewState> | null = null;
    private dormant: readonly Readonly<PivotDormantColumnState>[] = Object.freeze([]);
    private runtime: Readonly<PivotRuntime<T>>;
    private version = 0;
    private destroyed = false;
    private readonly retired = new Set<PivotResultView>();
    private presented: PivotResultView | null = null;
    constructor(runtime: Readonly<PivotRuntime<T>> = normalizePivotRuntime<T>({})) {
        this.runtime = runtime;
    }
    getView(): PivotResultView | null {
        return this.view;
    }
    getState(): Readonly<PivotState> {
        return this.state;
    }
    getSuspended(): Readonly<SuspendedGridViewState> | null {
        return this.suspended;
    }
    /**
     * Replaces the suspended source columns, so `setColumnDefs` keeps their widths inside new
     * bounds; it restores the earlier state when the definition change fails.
     */
    replaceSuspended(suspended: Readonly<SuspendedGridViewState> | null): void {
        this.suspended = suspended;
    }
    getDormantColumns(): readonly Readonly<PivotDormantColumnState>[] {
        return this.dormant;
    }
    getRuntime(): Readonly<PivotRuntime<T>> {
        return this.runtime;
    }
    setColumnLimit(limit: number): boolean {
        const next = getPivotColumnLimit(limit);
        if (next === this.runtime.pivotColumnLimit) return false;
        if (this.view && next < this.view.kernel.schema.columns.length)
            throw new RangeError('Pivot column limit is below the accepted schema');
        this.runtime = Object.freeze({ ...this.runtime, pivotColumnLimit: next });
        this.version++;
        return true;
    }
    prepare(input: Readonly<PivotTransitionInput<T>>): Readonly<PreparedPivotTransition<T>> {
        if (this.destroyed) throw new Error('Pivot commands are destroyed');
        const version = this.version;
        const previous = this.view;
        let nextView: PivotResultView | null = null;
        let kernel: Readonly<PreparedPivotView | PreparedRemotePivotView> | undefined;
        let ownsKernel = false;
        let nextState: Readonly<PivotState> = Object.freeze({ enabled: false });
        let suspended = input.suspended === undefined ? this.suspended : input.suspended;
        let dormant = input.dormantColumns ?? this.dormant;
        let columns: PreparedColumnTransaction<T> | null = null;
        try {
            if (input.options !== false) {
                const config =
                    input.remote?.config ??
                    input.runCallback(() =>
                        normalizeClientPivot({
                            rowMode: 'client',
                            treeData: false,
                            options: input.options as Readonly<PivotOptions>,
                            columnModel: input.columns,
                            pivotColumnLimit: this.runtime.pivotColumnLimit,
                            aggregateFunctions: this.runtime.pivotAggregateFunctions,
                        }),
                    );
                const same =
                    previous && JSON.stringify(config) === JSON.stringify(previous.kernel.config);
                if (input.remote) kernel = input.remote;
                else if (same && !input.rebuild) kernel = previous.kernel;
                else {
                    if (!(input.rows instanceof ClientSideRowModel))
                        throw new Error('Remote pivot requires a prepared result projection');
                    kernel = prepareClientPivot({
                        rowMode: 'client',
                        treeData: false,
                        rowModel: input.rows,
                        columnModel: input.columns,
                        valueService: input.values,
                        options: config,
                        processing: input.processing,
                        pivotColumnLimit: this.runtime.pivotColumnLimit,
                        aggregateFunctions: this.runtime.pivotAggregateFunctions,
                        pivotKeyGetter: this.runtime.pivotKeyGetter,
                        base: {
                            owner: this,
                            dataEpoch: input.dataEpoch,
                            sourceRevision: input.rows.getDataVersion(),
                            contextRevision: version,
                        },
                        runCallback: input.runCallback,
                        assertCurrent: input.assertCurrent,
                    });
                    ownsKernel = true;
                }
                const sort = input.processing.sort.filter((item) =>
                    kernel!.schema.columns.some((column) => column.colId === item.colId),
                );
                const expansion = input.expansion ?? (same ? previous?.expansion : undefined);
                nextView =
                    previous &&
                    kernel === previous.kernel &&
                    JSON.stringify(expansion) === JSON.stringify(previous.expansion) &&
                    JSON.stringify(sort) === JSON.stringify(previous.sort)
                        ? previous.preparePage(input.processing.pagination, input.rowHeight)
                        : new PivotResultView(
                              kernel,
                              input.processing.pagination,
                              expansion,
                              sort,
                              input.rowHeight,
                          );
                nextView.setFormatter(this.runtime.pivotValueFormatter);
                nextView.setLabels(input.columns.valueLabels);
                nextView.preparePinnedTotals(input.pinnedTotals ?? false);
                nextState = Object.freeze({
                    ...kernel.config,
                    enabled: true,
                    schema: Object.freeze({
                        schemaKey: kernel.schema.schemaKey,
                        schemaRevision: kernel.schema.schemaRevision,
                    }),
                    expansion: nextView.expansion,
                });
                if (
                    input.restorePivot?.enabled &&
                    input.restorePivot.schema.schemaKey !== kernel.schema.schemaKey
                )
                    throw new Error('Pivot state belongs to a foreign semantic schema');
                if (input.suspended === null)
                    throw new Error('Enabled pivot restore requires suspended source state');
                suspended ??= input.captureSource();
                if (this.suspended && JSON.stringify(suspended) === JSON.stringify(this.suspended))
                    suspended = this.suspended;
                if (input.suspended)
                    input.columns.preparePivotColumns(
                        null,
                        { ...input.captureLayout(0), isMeasurable: false },
                        input.suspended.columns,
                        input.sourceColumns,
                    );
                const definitions: PivotColumnDefinition[] = kernel.schema.columns.map(
                    (column) => ({ kind: 'pivotResult', colId: column.colId, name: column.name }),
                );
                if (config.rowGroupColumns.length && definitions.length)
                    definitions.unshift({
                        kind: 'pivotGroup',
                        colId: JSON.stringify(['pivotGroup', kernel.schema.schemaKey]),
                        name: input.columns.valueLabels.groupColumn,
                        ...this.runtime.pivotGroupColumn,
                    });
                if (input.restoreColumns)
                    assertPivotLayoutNamespace(input.restoreColumns, nextState);
                const layout = reconcilePivotColumns(
                    kernel.schema.schemaKey,
                    definitions,
                    input.restoreColumns ??
                        (previous ? input.columns.getColumnState() : { version: 1, columns: [] }),
                    dormant,
                    previous?.kernel.schema.schemaKey,
                );
                dormant = layout.dormantColumns;
                columns = input.columns.preparePivotColumns(
                    definitions,
                    input.captureLayout(nextView.getCounts().pageRows),
                    layout.columns,
                    input.sourceColumns,
                );
            } else {
                columns = input.columns.preparePivotColumns(
                    null,
                    input.captureLayout(input.sourceRowCount ?? input.rows.getDisplayedRowCount()),
                    input.restoreColumns ?? suspended?.columns,
                    input.sourceColumns,
                );
                suspended = null;
            }
            let settled = false;
            const assertCanCommit = (): void => {
                if (settled || this.destroyed || this.version !== version || this.view !== previous)
                    throw new Error('Stale or consumed pivot transition');
                input.assertCurrent();
                if (ownsKernel) kernel!.assertCanCommit();
                input.remote?.assertCanCommit();
                if (columns) input.columns.assertCanCommit(columns);
            };
            return Object.freeze({
                nextView,
                nextState,
                suspended,
                dormantColumns: dormant,
                columns,
                assertCanCommit,
                accept: (): void => {
                    assertCanCommit();
                    settled = true;
                    if (previous) this.retired.add(previous);
                    this.view = nextView;
                    this.state = nextState;
                    this.suspended = suspended;
                    this.dormant = dormant;
                    this.version++;
                },
                dispose: (): void => {
                    if (settled) return;
                    settled = true;
                    nextView?.dispose();
                    if (ownsKernel) kernel?.dispose();
                },
            });
        } catch (error) {
            nextView?.dispose();
            if (ownsKernel) kernel?.dispose();
            throw error;
        }
    }
    retire(view: PivotResultView | null): void {
        if (view && view !== this.view) this.retired.add(view);
        for (const old of this.retired) {
            if (old === this.presented) continue;
            old.dispose();
            if (old.kernel !== this.view?.kernel && old.kernel !== this.presented?.kernel)
                old.kernel.dispose();
            this.retired.delete(old);
        }
    }
    completePresentation(): void {
        for (const view of this.retired) {
            view.dispose();
            if (view.kernel !== this.view?.kernel) view.kernel.dispose();
        }
        this.retired.clear();
        this.presented = this.view;
    }
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        const view = this.view;
        this.view = null;
        this.presented = null;
        this.retire(view);
        this.completePresentation();
        this.suspended = null;
        this.dormant = Object.freeze([]);
        this.runtime = normalizePivotRuntime<T>({});
    }
}
