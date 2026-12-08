import type { CommandTransactions } from './CommandTransactions';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { CellSpanCommands } from './CellSpanCommands';
import type { HierarchyCommands } from './HierarchyCommands';
import type { PivotCommands } from './PivotCommands';
import type { RowMutationCommands } from './RowMutationCommands';
import type { ViewportCommands } from './ViewportCommands';
import type { SelectionCommands } from './SelectionCommands';
import type { NavigationCommands } from './NavigationCommands';
import type { GridCommandPipeline, PreparedGridEditor } from '../GridCommandPipeline';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import { GridValueError } from '../../model/ValueService.ts';
import {
    prepareCellChanges,
    snapshotCellMutationOptions,
} from '../../model/CellMutationService.ts';
import { EditModel, inspectEditableValue } from '../../model/EditModel.ts';
import { RowIdentityError } from '../../model/RowIdentityModel.ts';
import { type FocusChange } from '../../model/FocusModel.ts';
import { type SelectionChange } from '../../model/SelectionModel.ts';
import type {
    GridEventSource,
    GridState,
    RowAddress,
    CellAddress,
    FocusPosition,
    CellValueChange,
    CellMutationOptions,
    CellMutationResult,
    EditSession,
    EditSessionChangedEvent,
    EditSessionChangeReason,
} from '../../types.ts';
import { type HistoryDirection } from '../../model/UndoRedoModel.ts';
import type { HistoryState, HistoryResult } from '../../types.ts';
import type { FillRange } from '../../types.ts';
import { type FillSelection } from '../../data/client/CellFill.ts';
import {
    prepareHistoryMutation,
    prepareOwnedCellMutation,
    prepareFillMutation,
    prepareFillSelection,
} from '../GridRowMutations.ts';
import { assertRowAddress } from './GridCommandSupport.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by EditCommands; the pipeline remains their owner. */
export interface EditCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly acceptInteractionSource: SelectionCommands<T>['acceptInteractionSource'];
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly cellSelection: Pipeline<T>['cellSelection'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commitReconciledFocus: NavigationCommands<T>['commitReconciledFocus'];
    readonly commitRowTransaction: RowMutationCommands<T>['commitRowTransaction'];
    committingEditToken: Pipeline<T>['committingEditToken'];
    readonly createInteractionEvents: CommandTransactions<T>['createInteractionEvents'];
    editModel: Pipeline<T>['editModel'];
    readonly emitDataCommandError: Pipeline<T>['emitDataCommandError'];
    readonly emitEvents: CommandTransactions<T>['emitEvents'];
    readonly emitValueError: Pipeline<T>['emitValueError'];
    readonly emitValueErrors: Pipeline<T>['emitValueErrors'];
    readonly fillOptions: Pipeline<T>['fillOptions'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getClipboardContext: Pipeline<T>['getClipboardContext'];
    readonly getFocusPosition: NavigationCommands<T>['getFocusPosition'];
    readonly getHierarchyView: HierarchyCommands<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotView: PivotCommands<T>['getPivotView'];
    readonly getSelectionState: SelectionCommands<T>['getSelectionState'];
    readonly getSpanProjection: CellSpanCommands<T>['getSpanProjection'];
    readonly getState: Pipeline<T>['getState'];
    readonly getVersions: Pipeline<T>['getVersions'];
    readonly hierarchy: Pipeline<T>['hierarchy'];
    readonly historyModel: Pipeline<T>['historyModel'];
    readonly historyOptions: Pipeline<T>['historyOptions'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly modelVersion: Pipeline<T>['modelVersion'];
    readonly prepareInteractionSource: SelectionCommands<T>['prepareInteractionSource'];
    readonly requestVisibility: ViewportCommands<T>['requestVisibility'];
    readonly resolveRowAddress: Pipeline<T>['resolveRowAddress'];
    readonly retainSelectedIdentities: SelectionCommands<T>['retainSelectedIdentities'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly stampFocusProjection: NavigationCommands<T>['stampFocusProjection'];
    transactionVersion: Pipeline<T>['transactionVersion'];
    readonly treeInventory: Pipeline<T>['treeInventory'];
    readonly valueService: Pipeline<T>['valueService'];
    readonly withIdentityErrors: Pipeline<T>['withIdentityErrors'];
}

/** Edit session, cell value changes, fill and undo/redo entry points. Model writes, history and acknowledgement stay on the shared pipeline transaction path. */
export class EditCommands<T extends object> {
    private readonly host: EditCommandsHost<T>;
    fillSelectionCache: {
        readonly stamp: string;
        value: Readonly<FillSelection> | null;
    } | null = null;
    private editRequestSerial = 0;

    constructor(host: EditCommandsHost<T>) {
        this.host = host;
    }

    getEditSession(): Readonly<EditSession> | null {
        return this.host.editModel?.getSnapshot() ?? null;
    }

    isEditedFocus(focus: Readonly<FocusPosition>): boolean {
        const edit = this.getEditSession();
        return Boolean(
            edit &&
            focus?.kind === 'cell' &&
            !focus.node &&
            focus.colId === edit.colId &&
            focus.displayIndex === edit.displayIndex &&
            (!this.host.getIdentityModel().hasExplicitIdentity() || focus.rowId === edit.rowId),
        );
    }

    startEditing(
        cell: Readonly<CellAddress>,
        source: GridEventSource = 'api',
        focus = false,
    ): boolean {
        if (this.host.getPivotView()) return false;
        this.host.assertCanMutate();
        if (
            !cell ||
            typeof cell !== 'object' ||
            Array.isArray(cell) ||
            Reflect.ownKeys(cell).some((key) => key !== 'row' && key !== 'colId')
        )
            throw new TypeError('Edit address requires row and colId');
        const requested = cell.colId;
        assertRowAddress(cell.row);
        const address: Readonly<RowAddress> =
            cell.row.rowId !== undefined
                ? { rowId: cell.row.rowId }
                : { displayIndex: cell.row.displayIndex! };
        const requestedColumn = this.host.columnModel.getColumnById(requested);
        if (!requestedColumn) throw new Error(`Unknown column "${requested}"`);
        if (!requestedColumn.isVisible || requestedColumn.kind !== undefined) return false;
        let displayIndex = this.host.resolveRowAddress(address, true);
        if (displayIndex === undefined) return false;
        const span = this.host.getSpanProjection().getSpanForCell(displayIndex, requested);
        const colId = span?.anchor.colId ?? requested;
        displayIndex = span?.displayIndex ?? displayIndex;
        const column =
            colId === requested ? requestedColumn : this.host.columnModel.getColumnById(colId)!;
        if (
            this.host.hooks.getFullWidthAddress &&
            this.host.runValueProcessing(() => this.host.hooks.getFullWidthAddress!(displayIndex))
        )
            return false;
        if (this.host.hooks.assertCellRows)
            this.host.runValueProcessing(() =>
                this.host.hooks.assertCellRows!(displayIndex, displayIndex),
            );
        const pending = this.host.prepareInteractionSource(source);
        const hierarchy = pending?.hierarchy ?? this.host.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        let candidate: Omit<EditSession, 'token' | 'validationMessage'> | null;
        let editor: PreparedGridEditor | undefined;
        let focusChange: Readonly<FocusChange> | null = null;
        try {
            candidate = this.host.runValueProcessing(() => {
                const sourceIndex = hierarchy
                    ? hierarchy.getSourceIndex(displayIndex)
                    : this.host.rowModel.getSourceIndex(displayIndex);
                const data =
                    sourceIndex === undefined
                        ? undefined
                        : this.host.rowModel.getSourceRow(sourceIndex);
                if (sourceIndex === undefined || data === undefined) return null;
                const rowId = identity.getRowId(sourceIndex, data);
                if (rowId === undefined) return null;
                const dataEpoch = identity.getDataEpoch();
                const value = inspectEditableValue(
                    column,
                    Object.freeze({ data, colId, sourceIndex, rowId, dataEpoch, origin: 'edit' }),
                    this.host.valueService,
                    !(this.host.rowModel instanceof ClientSideRowModel),
                );
                const prepared =
                    value === null
                        ? null
                        : {
                              rowId,
                              colId,
                              sourceIndex,
                              displayIndex,
                              dataEpoch,
                              modelVersion: this.host.modelVersion,
                              initialValue: value.value,
                          };
                if (prepared) {
                    const preparedEditor = this.host.hooks.prepareEditor?.(
                        Object.freeze(prepared),
                        data,
                        column,
                    );
                    if (preparedEditor === false) return null;
                    editor = preparedEditor;
                }
                return prepared;
            });
            if (candidate && focus) {
                const position = {
                    kind: 'cell' as const,
                    rowId: identity.hasExplicitIdentity()
                        ? candidate.rowId
                        : String(candidate.sourceIndex),
                    displayIndex: candidate.displayIndex,
                    colId: candidate.colId,
                };
                if (!this.host.hooks.canFocus)
                    throw new Error('Grid focus bridge is not configured');
                if (!this.host.hooks.canFocus(position)) candidate = null;
                else {
                    focusChange = this.host.focusModel.prepareFocus(position);
                    if (
                        !this.host.requestVisibility({
                            colId: position.colId,
                            displayIndex: position.displayIndex,
                            alignment: 'nearest',
                            preserveVisibleSpan: true,
                        })
                    )
                        candidate = null;
                }
            }
            if (candidate) {
                pending?.assertCanCommit();
                if (pending?.selection) pending.model!.assertCanCommit(pending.selection);
                focusChange = focus ? focusChange : (pending?.focus ?? null);
                if (focusChange) this.host.focusModel.assertCanCommit(focusChange);
            }
        } catch (error) {
            const errors: unknown[] = [error];
            try {
                editor?.dispose();
            } catch (cleanup) {
                errors.push(cleanup);
            }
            this.host.emitValueErrors(
                errors.filter(
                    (entry): entry is GridValueError | RowIdentityError =>
                        entry instanceof GridValueError || entry instanceof RowIdentityError,
                ),
                source,
            );
            throw errors.length === 1
                ? error
                : new AggregateError(errors, 'Edit preparation and cleanup failed');
        }
        if (candidate === null) {
            try {
                editor?.dispose();
            } catch (error) {
                if (error instanceof GridValueError) this.host.emitValueError(error, source);
                throw error;
            }
            return false;
        }
        const previousState = pending ? this.host.getState() : undefined;
        const previous = this.getEditSession();
        if (pending) {
            this.host.acceptInteractionSource(pending);
            if (pending.selection) pending.model!.commitPrepared(pending.selection);
            this.host.retainSelectedIdentities();
        }
        this.host.editModel ??= new EditModel();
        const session = this.host.editModel.start(candidate);
        editor?.accept(session);
        if (focusChange) this.host.focusModel.commitPrepared(focusChange);
        if (focus || pending) {
            this.host.stampFocusProjection(this.host.focusModel.getCommittedFocus());
            this.host.cellAnchor = null;
        }
        this.publishEditChange(
            previous,
            'start',
            source,
            focusChange,
            pending?.selection,
            previousState,
        );
        return true;
    }

    commitEditing(newValue: unknown): Readonly<CellMutationResult> | null {
        this.host.assertCanMutate();
        const session = this.getEditSession();
        if (!session) return null;
        this.host.committingEditToken = session.token;
        let result: Readonly<CellMutationResult>;
        try {
            result = this.applyCellChanges(
                [
                    {
                        cell: { row: { displayIndex: session.displayIndex }, colId: session.colId },
                        newValue,
                    },
                ],
                {
                    origin: 'edit',
                    dataEpoch: session.dataEpoch,
                    modelVersion: session.modelVersion,
                },
            );
        } finally {
            this.host.committingEditToken = null;
        }
        if (this.getEditSession()?.token !== session.token) return result;
        if (
            result.status === 'invalid' ||
            result.status === 'readonly' ||
            result.status === 'unavailable'
        ) {
            this.host.editModel!.invalidate(result.message);
            this.publishEditChange(session, 'validation', 'ui');
        } else {
            this.host.editModel!.stop();
            this.publishEditChange(session, result.status === 'stale' ? 'stale' : 'commit', 'ui');
        }
        return result;
    }

    invalidateEditing(message: string): void {
        this.host.assertCanMutate();
        if (typeof message !== 'string' || !message.trim())
            throw new TypeError('Edit validation message must be nonblank');
        const previous = this.getEditSession();
        if (!previous) return;
        this.host.editModel!.invalidate(message);
        this.publishEditChange(previous, 'validation', 'ui');
    }

    cancelEditing(
        reason: EditSessionChangeReason = 'cancel',
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const previous = this.host.editModel?.stop();
        if (!previous) return false;
        this.publishEditChange(previous, reason, source);
        return true;
    }

    createEditEvent(
        previousSession: Readonly<EditSession>,
        reason: EditSessionChangeReason,
        source: GridEventSource,
    ): Readonly<EditSessionChangedEvent> {
        return Object.freeze({
            type: 'editSessionChanged',
            source,
            state: this.host.getState(),
            ...this.host.getVersions(),
            session: this.getEditSession(),
            previousSession,
            reason,
        });
    }

    private publishEditChange(
        previousSession: Readonly<EditSession> | null,
        reason: EditSessionChangeReason,
        source: GridEventSource,
        focusChange: Readonly<FocusChange> | null = null,
        selection: Readonly<SelectionChange> | null = null,
        previousState?: Readonly<GridState>,
    ): void {
        this.host.transactionVersion++;
        this.host.hooks.scheduleRender();
        this.host.emitEvents([
            Object.freeze({
                type: 'editSessionChanged',
                source,
                state: this.host.getState(),
                ...this.host.getVersions(),
                session: this.getEditSession(),
                previousSession,
                reason,
            }),
            ...this.host.createInteractionEvents(source, selection, focusChange, previousState),
        ]);
    }

    getHistoryState(): Readonly<HistoryState> {
        return (
            this.host.historyModel?.getState() ??
            Object.freeze({
                enabled: this.host.historyOptions !== false,
                undoCount: 0,
                redoCount: 0,
                retainedRows: 0,
                retainedCells: 0,
                version: 0,
            })
        );
    }

    getFillStamp(): string {
        const v = this.host.getVersions();
        return `${v.modelVersion}:${v.processingVersion}:${v.layoutVersion}:${v.selectionVersion}:${v.focusVersion}:${v.transactionVersion}`;
    }

    getFillSelection(): Readonly<FillSelection> | null {
        if (
            !this.host.fillOptions ||
            !this.host.cellSelection ||
            this.host.cellSelection.mode !== 'range'
        )
            return null;
        const stamp = this.getFillStamp();
        if (this.fillSelectionCache?.stamp === stamp) return this.fillSelectionCache.value;
        this.fillSelectionCache = { stamp, value: null };
        if (this.getEditSession()) return null;
        const selection = this.host.getSelectionState();
        if (selection.ranges.length !== 1) return null;
        const options = this.host.fillOptions;
        let bounds: Readonly<FillSelection> | null;
        try {
            bounds = this.host.withIdentityErrors('ui', () =>
                prepareFillSelection(
                    this.host.getClipboardContext(),
                    this.host.columnModel,
                    options.maxCells,
                ),
            );
        } catch (error) {
            if (error instanceof RangeError) return null;
            throw error;
        }
        this.fillSelectionCache.value = bounds;
        return bounds;
    }

    fillSelectionFromKeyboard(axis: 'down' | 'right'): void {
        this.host.assertCanMutate();
        if (this.host.getFocusPosition()?.kind === 'region') return;
        const target = this.getFillSelection();
        if (!target) {
            if (this.host.fillOptions && this.host.getSelectionState().ranges.length)
                this.host.emitDataCommandError(
                    'fill',
                    new Error('Fill requires one bounded rectangular selection'),
                    'ui',
                    'Fill',
                );
            return;
        }
        this.fillSelectionFromUi(
            {
                start: target.start,
                end:
                    axis === 'down'
                        ? { displayIndex: target.start.displayIndex, colId: target.end.colId }
                        : { displayIndex: target.end.displayIndex, colId: target.start.colId },
            },
            target,
        );
    }

    fillSelectionFromUi(source: Readonly<FillSelection>, target: Readonly<FillSelection>): void {
        const range = (value: Readonly<FillSelection>): Readonly<FillRange> => ({
            start: { row: { displayIndex: value.start.displayIndex }, colId: value.start.colId },
            end: { row: { displayIndex: value.end.displayIndex }, colId: value.end.colId },
        });
        try {
            const result = this.fillCells(range(source), range(target));
            if (
                result &&
                (result.status === 'readonly' ||
                    result.status === 'invalid' ||
                    result.status === 'unavailable')
            )
                this.host.emitDataCommandError('fill', new Error(result.message), 'ui', 'Fill');
        } catch (error) {
            if (error instanceof AggregateError) throw error;
            if (!(error instanceof GridValueError || error instanceof RowIdentityError))
                this.host.emitDataCommandError('fill', error, 'ui', 'Fill');
        }
    }

    fillCells(
        source: Readonly<FillRange>,
        target: Readonly<FillRange>,
    ): Readonly<CellMutationResult> | null {
        if (this.host.getPivotView())
            return Object.freeze({
                status: 'readonly',
                index: 0,
                message: 'Pivot results are read-only',
            });
        this.host.assertCanMutate();
        const options = this.host.fillOptions;
        if (!options) return null;
        let prepared:
            | { readonly changes: readonly Readonly<CellValueChange>[] }
            | { readonly result: Readonly<CellMutationResult> };
        try {
            prepared = this.host.runValueProcessing(() =>
                prepareFillMutation({
                    model: this.host.rowModel,
                    identity: this.host.getIdentityModel(),
                    context: this.host.getClipboardContext(),
                    layout: this.host.columnModel.getLayoutSnapshot(),
                    columns: this.host.columnModel,
                    values: this.host.valueService,
                    maxCells: options.maxCells,
                    source,
                    target,
                }),
            );
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.host.emitValueError(error, 'ui');
            throw error;
        }
        return 'result' in prepared
            ? prepared.result
            : this.applyCellChanges(prepared.changes, { origin: 'fill' });
    }

    clearHistory(): boolean {
        this.host.assertCanMutate();
        if (!this.host.historyModel?.clear()) return false;
        this.host.transactionVersion++;
        this.host.emitEvents([
            Object.freeze({
                type: 'historyChanged',
                source: 'api',
                state: this.host.getState(),
                ...this.host.getVersions(),
                reason: 'clear',
                history: this.getHistoryState(),
            }),
        ]);
        return true;
    }

    undo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('undo', source);
    }

    redo(source: GridEventSource = 'api'): Readonly<HistoryResult> {
        return this.replayHistory('redo', source);
    }

    private replayHistory(
        direction: HistoryDirection,
        source: GridEventSource,
    ): Readonly<HistoryResult> {
        this.host.assertCanMutate();
        if (this.host.historyOptions === false) return Object.freeze({ status: 'disabled' });
        const replay = this.host.historyModel?.prepare(direction);
        if (!replay) return Object.freeze({ status: 'empty' });
        const previous = this.host.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('History requires owned rows');
        const identity = this.host.getIdentityModel();
        const epoch = identity.getDataEpoch();
        if (epoch !== replay.record.value.dataEpoch) throw new Error('History data epoch is stale');
        const { candidate, cellChanges, tree } = prepareHistoryMutation({
            previous,
            identity,
            replay,
            inventory: this.host.treeInventory,
            requireGrouping: () => this.host.requireGrouping(),
            runIdentity: <R>(work: () => R): R => this.host.withIdentityErrors(source, work),
            runValue: <R>(work: () => R): R => this.host.runValueProcessing(work),
        });
        const transaction = this.host.commitRowTransaction(
            previous,
            candidate,
            epoch,
            source,
            cellChanges ? { origin: direction, changes: cellChanges } : undefined,
            replay,
            tree,
        );
        return Object.freeze({ status: 'applied', direction, transaction });
    }

    applyCellChanges(
        changes: readonly Readonly<CellValueChange>[],
        options: Readonly<CellMutationOptions> = {},
    ): Readonly<CellMutationResult> {
        this.host.assertCanMutate();
        const config = this.host.runValueProcessing(() => snapshotCellMutationOptions(options));
        if (this.host.getPivotView() && config.origin !== 'api')
            return Object.freeze({
                status: 'readonly',
                index: 0,
                message: 'Pivot results are read-only',
            });
        const hierarchy = this.host.getPivotView()
            ? this.host.hierarchy
            : this.host.getHierarchyView();
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        const dataEpoch = identity.getDataEpoch();
        if (
            (config.dataEpoch !== undefined && config.dataEpoch !== dataEpoch) ||
            (config.modelVersion !== undefined && config.modelVersion !== this.host.modelVersion)
        )
            return Object.freeze({ status: 'stale' });
        const origin = config.origin!;
        const source = origin === 'api' ? 'api' : 'ui';
        let prepared: ReturnType<typeof prepareCellChanges<T>>;
        try {
            prepared = this.host.runValueProcessing(() =>
                prepareCellChanges(
                    changes,
                    config,
                    this.host.rowModel,
                    identity,
                    this.host.columnModel,
                    this.host.valueService,
                    hierarchy
                        ? (index): number | undefined => hierarchy.getSourceIndex(index)
                        : undefined,
                ),
            );
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                this.host.emitValueError(error, source);
            throw error;
        }
        const result = prepared.result;
        if (result.status === 'requested') {
            const pending = this.host.prepareInteractionSource(source);
            pending?.assertCanCommit();
            if (pending?.selection) pending.model!.assertCanCommit(pending.selection);
            const previousState = pending ? this.host.getState() : undefined;
            if (pending) {
                this.host.acceptInteractionSource(pending);
                if (pending.selection) pending.model!.commitPrepared(pending.selection);
                if (pending.focus) this.host.commitReconciledFocus(pending.focus);
                this.host.retainSelectedIdentities();
            }
            const session = this.getEditSession();
            const previousEdit =
                session?.token === this.host.committingEditToken
                    ? this.host.editModel!.stop()
                    : null;
            if (previousEdit || pending) {
                // Request delivery is accepted before observers run, just like an owned commit.
                this.host.transactionVersion++;
                this.host.hooks.scheduleRender();
            }
            this.host.emitEvents([
                ...this.host.createInteractionEvents(
                    source,
                    pending?.selection ?? null,
                    pending?.focus ?? null,
                    previousState,
                ),
                Object.freeze({
                    type: 'cellEditRequest',
                    source,
                    state: this.host.getState(),
                    ...this.host.getVersions(),
                    requestId: ++this.editRequestSerial,
                    dataEpoch,
                    origin,
                    changes: result.changes,
                }),
                ...(previousEdit ? [this.createEditEvent(previousEdit, 'commit', source)] : []),
            ]);
            return result;
        }
        if (result.status !== 'applied') return result;
        const previous = this.host.rowModel;
        if (!(previous instanceof ClientSideRowModel))
            throw new Error('Cell writes require owned rows');
        const { candidate, accepted, tree } = prepareOwnedCellMutation({
            previous,
            identity,
            updates: prepared.updates,
            changes: result.changes,
            inventory: this.host.treeInventory,
            requireGrouping: () => this.host.requireGrouping(),
            runIdentity: <R>(work: () => R): R => this.host.withIdentityErrors(source, work),
        });
        this.host.commitRowTransaction(
            previous,
            candidate,
            dataEpoch,
            source,
            {
                origin,
                changes: accepted.changes,
            },
            undefined,
            tree,
        );
        return accepted;
    }
}
