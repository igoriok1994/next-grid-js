import type {
    CellMutationResult,
    CellValueChange,
    CellValueChangeRecord,
    FillRange,
    RowDataUpdate,
} from '../types.ts';
import type { ColumnModel } from '../model/ColumnModel.ts';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout.ts';
import type { ClientSideRowModel, OwnedRowModel } from '../model/RowModel.ts';
import type { RowIdentityModel } from '../model/RowIdentityModel.ts';
import type { ValueService } from '../model/ValueService.ts';
import type { HistoryReplay } from '../model/UndoRedoModel.ts';
import type { RowHistoryEntry } from '../data/client/RowHistory.ts';
import {
    prepareClientRowTransaction,
    prepareClientRowTransactions,
    type ClientRowTransactionCandidate,
} from '../data/client/ClientRowTransactions.ts';
import type {
    PreparedTreeInventory,
    PreparedTreeTransaction,
} from '../data/hierarchy/TreeIngestion';
import type { GridGroupingFeature } from './modules/GridFeatures';
import { prepareFillPlan, type FillSelection } from '../data/client/CellFill.ts';
import {
    prepareClipboardTargets,
    normalizeSpanWriteChanges,
    type ClipboardTargetContext,
} from '../data/clipboard/ClipboardTargets.ts';

interface MutationGuards {
    readonly runIdentity: <R>(work: () => R) => R;
}

export interface HistoryMutationInput<T extends object> extends MutationGuards {
    readonly previous: ClientSideRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly replay: Readonly<HistoryReplay<RowHistoryEntry<T>>>;
    readonly inventory: Readonly<PreparedTreeInventory<T>> | undefined;
    /** Tree ingestion of the grouping module; called only with an inventory. */
    readonly requireGrouping: () => GridGroupingFeature;
    readonly runValue: <R>(work: () => R) => R;
}

export interface PreparedHistoryMutation<T extends object> {
    readonly candidate: Readonly<ClientRowTransactionCandidate<T>>;
    readonly cellChanges: readonly Readonly<CellValueChangeRecord>[] | undefined;
    readonly tree: Readonly<PreparedTreeTransaction<T>> | undefined;
}

export interface OwnedCellMutationInput<T extends object> extends MutationGuards {
    readonly previous: ClientSideRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly updates: readonly Readonly<RowDataUpdate<T>>[];
    readonly changes: readonly Readonly<CellValueChangeRecord>[];
    readonly inventory: Readonly<PreparedTreeInventory<T>> | undefined;
    /** Tree ingestion of the grouping module; called only with an inventory. */
    readonly requireGrouping: () => GridGroupingFeature;
}

export interface PreparedOwnedCellMutation<T extends object> {
    readonly candidate: Readonly<ClientRowTransactionCandidate<T>>;
    readonly accepted: Readonly<{
        status: 'applied';
        changes: readonly Readonly<CellValueChangeRecord>[];
    }>;
    readonly tree: Readonly<PreparedTreeTransaction<T>> | undefined;
}

export interface FillMutationInput<T extends object> {
    readonly model: OwnedRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly context: Readonly<ClipboardTargetContext>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
    readonly maxCells: number;
    readonly source: Readonly<FillRange>;
    readonly target: Readonly<FillRange>;
}

export type PreparedFillMutation =
    | { readonly changes: readonly Readonly<CellValueChange>[] }
    | { readonly result: Readonly<CellMutationResult> };

/** Candidate preparation only: publication, history acceptance and event order stay with Pipeline. */
export function prepareHistoryMutation<T extends object>(
    input: Readonly<HistoryMutationInput<T>>,
): Readonly<PreparedHistoryMutation<T>> {
    const { previous, identity, replay } = input;
    const direction = replay.direction;
    const entry = replay.record.value;
    const delta = direction === 'undo' ? entry.inverse : entry.forward;
    const candidate = input.runIdentity(() =>
        prepareClientRowTransactions(
            previous,
            identity,
            [{ remove: delta.remove, update: delta.update }],
            delta.insert,
        ),
    );
    let cellChanges: readonly Readonly<CellValueChangeRecord>[] | undefined;
    let tree: Readonly<PreparedTreeTransaction<T>> | undefined;
    try {
        if (input.inventory) {
            const metadata = entry.hierarchy;
            if (!metadata || metadata.inputKind !== input.inventory.inputKind)
                throw new Error('History tree adapter is stale');
            const forwardEdges =
                direction === 'undo' ? metadata.inverseEdges : metadata.forwardEdges;
            const inverseEdges =
                direction === 'undo' ? metadata.forwardEdges : metadata.inverseEdges;
            const inventory = input.runValue(() =>
                input
                    .requireGrouping()
                    .prepareTreeReplay(input.inventory!, candidate, forwardEdges),
            );
            tree = Object.freeze({
                kind: 'changed',
                inventory,
                source: candidate,
                forwardEdges,
                inverseEdges,
            });
        }
        cellChanges =
            entry.cellChanges &&
            input.runIdentity(() =>
                Object.freeze(
                    entry.cellChanges!.map((change) => {
                        const rowId = direction === 'undo' ? change.previousRowId : change.rowId;
                        const sourceIndex = candidate.identity.getSourceIndexById(rowId);
                        if (sourceIndex === undefined)
                            throw new Error('History cell identity unavailable');
                        return Object.freeze({
                            previousRowId:
                                direction === 'undo' ? change.rowId : change.previousRowId,
                            rowId,
                            sourceIndex,
                            colId: change.colId,
                            oldValue: direction === 'undo' ? change.newValue : change.oldValue,
                            newValue: direction === 'undo' ? change.oldValue : change.newValue,
                        });
                    }),
                ),
            );
    } catch (error) {
        if (candidate.kind === 'changed') candidate.identity.destroy();
        throw error;
    }
    return { candidate, cellChanges, tree };
}
export function prepareOwnedCellMutation<T extends object>(
    input: Readonly<OwnedCellMutationInput<T>>,
): Readonly<PreparedOwnedCellMutation<T>> {
    const { previous, identity } = input;
    let tree: Readonly<PreparedTreeTransaction<T>> | undefined;
    const candidate = input.runIdentity(() => {
        if (input.inventory) {
            tree = input
                .requireGrouping()
                .prepareTreeTransaction(input.inventory, { update: input.updates }, identity);
            return tree.source;
        }
        return prepareClientRowTransaction(previous, identity, { update: input.updates });
    });
    let accepted: PreparedOwnedCellMutation<T>['accepted'];
    try {
        const movedIndices = tree?.source.structural
            ? new Map(candidate.updated.map((row) => [row.previousSourceIndex, row.sourceIndex]))
            : undefined;
        accepted = input.runIdentity(() =>
            Object.freeze({
                status: 'applied',
                changes: Object.freeze(
                    input.changes.map((change) =>
                        Object.freeze({
                            ...change,
                            sourceIndex:
                                movedIndices?.get(change.sourceIndex) ?? change.sourceIndex,
                            rowId: candidate.identity.getRowId(
                                movedIndices?.get(change.sourceIndex) ?? change.sourceIndex,
                            )!,
                        }),
                    ),
                ),
            }),
        );
    } catch (error) {
        if (candidate.kind === 'changed') candidate.identity.destroy();
        throw error;
    }
    if (accepted.status !== 'applied') throw new Error('Invalid prepared cell result');
    return { candidate, accepted, tree };
}
export function prepareFillMutation<T extends object>(
    input: Readonly<FillMutationInput<T>>,
): PreparedFillMutation {
    const { model, identity, context, layout, source, target } = input;
    const plan = prepareFillPlan(
        source,
        target,
        {
            columns: [...layout.start.columns, ...layout.center.columns, ...layout.end.columns]
                .filter((column) => column.kind !== 'selection')
                .map((column) => column.colId),
            rowCount: context.rowCount,
            spans: context.spans,
            assertCellRows: context.assertCellRows,
            getDisplayIndexById: (id): number | undefined => {
                if (!identity.hasExplicitIdentity())
                    throw new Error('Fill row ID addressing requires explicit identity');
                return context.getDisplayIndexById(id);
            },
            getSourceIndex: (index): number | undefined => context.getSourceIndex(index),
        },
        input.maxCells,
    );
    if (!plan.targets.length)
        return {
            result: Object.freeze({ status: 'unchanged', changes: Object.freeze([]) }),
        };
    if (
        plan.source.some((cell) => input.columns.getColumnById(cell.colId)?.kind !== undefined) ||
        plan.targets.some(
            (target) => input.columns.getColumnById(target.cell.colId)?.kind !== undefined,
        )
    )
        return {
            result: Object.freeze({
                status: 'readonly',
                index: 0,
                message: 'Hierarchy utility cells are read-only',
            }),
        };
    const rows = new Map<number, T>();
    const values: unknown[] = [];
    for (const sample of plan.source) {
        if (sample.covered) {
            values.push(null);
            continue;
        }
        let data = rows.get(sample.sourceIndex);
        if (data === undefined) {
            data = model.getSourceRow(sample.sourceIndex);
            if (data === undefined)
                return {
                    result: Object.freeze({
                        status: 'unavailable',
                        index: values.length,
                        message: 'Fill source row data unavailable',
                    }),
                };
            rows.set(sample.sourceIndex, data);
        }
        values.push(
            input.values.getValue(
                input.columns.getColumnById(sample.colId)!,
                data,
                sample.sourceIndex,
            ),
        );
    }
    return {
        changes: Object.freeze(
            normalizeSpanWriteChanges(
                plan.targets.map((item) =>
                    Object.freeze({ cell: item.cell, newValue: values[item.sample] }),
                ),
                context.spans,
            ),
        ),
    };
}
export function prepareFillSelection<T extends object>(
    context: Readonly<ClipboardTargetContext>,
    columnModel: ColumnModel<T>,
    maxCells: number,
): Readonly<FillSelection> | null {
    const columns = context.columns;
    const targets = prepareClipboardTargets({ ...context, focus: null }, maxCells);
    if (
        !targets ||
        targets.cells.some((cell) => cell.sourceIndex === undefined) ||
        targets.columns.some((id) => columnModel.getColumnById(id)?.kind === 'hierarchy') ||
        targets.cells.length !== targets.rows.length * targets.columns.length ||
        targets.rows.at(-1)! - targets.rows[0] + 1 !== targets.rows.length ||
        columns.indexOf(targets.columns.at(-1)!) - columns.indexOf(targets.columns[0]) + 1 !==
            targets.columns.length
    )
        return null;
    return Object.freeze({
        start: Object.freeze({
            displayIndex: targets.rows[0],
            colId: targets.columns[0],
        }),
        end: Object.freeze({
            displayIndex: targets.rows.at(-1)!,
            colId: targets.columns.at(-1)!,
        }),
    });
}
