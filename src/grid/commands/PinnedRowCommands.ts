import type { CommandTransactions } from './CommandTransactions';
import type { GridGroupingFeature } from '../modules/GridFeatures';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import type { GridEventSource } from '../../types.ts';
import {
    GridPinnedRowsController,
    type PinnedRowsSnapshot,
    type PreparedPinnedRowsCommit,
} from '../GridPinnedRowsController.ts';
import type { PinnedRow, PinnedRowRegion, PinnedTotalsOptions } from '../../types/layout';
import {
    snapshotPinnedRegionAddress,
    pinnedRegionAddressKey,
    type PinnedRegionAddress,
} from '../../model/PinnedRegionAddress.ts';
import { isPinnedRowReachable } from '../../rendering/PinnedRowsWindow.ts';
import type { PinnedRowBudget } from '../../model/PinnedRowModel';
import type { ClientHierarchy, ClientHierarchyInput } from '../../data/hierarchy/ClientHierarchy';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import type { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView';
import { EMPTY_PIN_PROJECTION } from './GridCommandSupport.ts';
import { isRemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyKind.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by PinnedRowCommands; the pipeline remains their owner. */
export interface PinnedRowCommandsHost<T extends object> {
    /** The grouping module, or `missingGroupingModule` without it. */
    requireGrouping(): GridGroupingFeature;
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getHierarchyView: Pipeline<T>['getHierarchyView'];
    readonly getPivotView: Pipeline<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    readonly hierarchyCommands: Pipeline<T>['hierarchyCommands'];
    readonly hooks: Pipeline<T>['hooks'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    pendingPins: Pipeline<T>['pendingPins'];
    readonly pinBounds: Pipeline<T>['pinBounds'];
    pinnedRowsController: Pipeline<T>['pinnedRowsController'];
    readonly pinRowHeight: Pipeline<T>['pinRowHeight'];
    readonly pivotViewCommands: NonNullable<Pipeline<T>['pivotViewCommands']>;
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    readonly rowHeights: Pipeline<T>['rowHeights'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly stateModel: Pipeline<T>['stateModel'];
}

/** Supplied pinned rows and pinned totals: state, rank lookup and prepared pinned-row presentation through GridPinnedRowsController. */
export class PinnedRowCommands<T extends object> {
    private readonly host: PinnedRowCommandsHost<T>;

    constructor(host: PinnedRowCommandsHost<T>) {
        this.host = host;
    }

    getPinnedRowsSnapshot(): Readonly<PinnedRowsSnapshot<T>> | undefined {
        return this.host.pinnedRowsController?.getSnapshot();
    }

    getPinnedRegionRank(
        address: PinnedRegionAddress,
        snapshot: Readonly<PinnedRowsSnapshot<T>> | undefined = this.getPinnedRowsSnapshot(),
        budget: Readonly<PinnedRowBudget> | undefined = this.host.hooks.getPinnedBudget?.(),
    ): number | undefined {
        const row = snapshotPinnedRegionAddress(address);
        if (!snapshot || !budget) return undefined;
        const region = snapshot[row.region];
        const key = pinnedRegionAddressKey(row);
        const rank = region.rows.findIndex((entry) => JSON.stringify(entry.address) === key);
        return rank >= 0 &&
            isPinnedRowReachable(
                region.geometry,
                rank,
                row.region === 'top' ? budget.topClip : budget.bottomClip,
            )
            ? rank
            : undefined;
    }

    getPinnedRows(region: PinnedRowRegion): readonly Readonly<PinnedRow<T>>[] {
        if (region !== 'top' && region !== 'bottom')
            throw new Error('Pinned region must be top or bottom');
        return (
            this.host.pinnedRowsController?.getSnapshot()[region].supplied ??
            EMPTY_PIN_PROJECTION.top
        );
    }

    setPinnedRows(region: PinnedRowRegion, rows: readonly Readonly<PinnedRow<T>>[]): void {
        this.host.assertCanMutate();
        if (region !== 'top' && region !== 'bottom')
            throw new Error('Pinned region must be top or bottom');
        const current = this.ensurePinnedRowsController().getSnapshot();
        this.changePinnedRows(
            region === 'top' ? rows : current.top.supplied,
            region === 'bottom' ? rows : current.bottom.supplied,
            current.totals,
        );
    }

    clearPinnedRows(source: GridEventSource = 'api'): void {
        this.host.assertCanMutate();
        if (!this.host.pinnedRowsController) return;
        this.changePinnedRows([], [], false, source);
    }

    setPinnedTotals(options: false | Readonly<PinnedTotalsOptions>): void {
        this.host.assertCanMutate();
        const current = this.ensurePinnedRowsController().getSnapshot();
        this.changePinnedRows(current.top.supplied, current.bottom.supplied, options);
    }

    ensurePinnedRowsController(): GridPinnedRowsController<T> {
        return (this.host.pinnedRowsController ??= new GridPinnedRowsController(
            this.host.pinRowHeight,
            this.host.pinBounds,
        ));
    }

    pinnedHierarchyOptions():
        | Pick<ClientHierarchyInput<T>, 'pinnedTotals' | 'pinnedSuppliedCounts'>
        | undefined {
        const snapshot = this.host.pinnedRowsController?.getSnapshot();
        if (!snapshot) return undefined;
        return {
            pinnedTotals: this.host.pendingPins?.totals ?? snapshot.totals,
            pinnedSuppliedCounts: {
                top: this.host.pendingPins?.top.length ?? snapshot.top.supplied.length,
                bottom: this.host.pendingPins?.bottom.length ?? snapshot.bottom.supplied.length,
            },
        };
    }

    preparePinnedRowsPresentation(
        hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        retainHeights = false,
        pivot = this.host.getPivotView(),
    ): PreparedPinnedRowsCommit<T> | undefined {
        const controller = this.host.pinnedRowsController;
        if (!controller) return undefined;
        if (retainHeights) return controller.prepareRetained();
        const before = controller.getSnapshot();
        const pending = this.host.pendingPins;
        const prepared = controller.prepare({
            top: pending?.top ?? before.top.supplied,
            bottom: pending?.bottom ?? before.bottom.supplied,
            totals: pending?.totals ?? before.totals,
            projection: hierarchy?.getPinnedTotals() ?? EMPTY_PIN_PROJECTION,
            ...(pivot ? { projection: pivot.getPinnedTotals(), suspendSupplied: true } : {}),
            getHeight: this.host.rowHeights?.getHeight,
        });
        return Object.freeze({
            ...prepared,
            accept: (): void => {
                prepared.accept();
                if (this.host.pendingPins === pending) this.host.pendingPins = undefined;
            },
        });
    }

    private changePinnedRows(
        top: readonly Readonly<PinnedRow<T>>[],
        bottom: readonly Readonly<PinnedRow<T>>[],
        totals: false | Readonly<PinnedTotalsOptions>,
        source: GridEventSource = 'api',
    ): void {
        const controller = this.ensurePinnedRowsController();
        const captured = this.host.runValueProcessing(() =>
            controller.prepare({ top, bottom, totals, projection: EMPTY_PIN_PROJECTION }),
        );
        const previousState = this.host.getState();
        this.host.pendingPins = {
            top: captured.snapshot.top.supplied,
            bottom: captured.snapshot.bottom.supplied,
            totals: captured.snapshot.totals,
        };
        try {
            if (this.host.getPivotView()) {
                this.host.pivotViewCommands.commitPivotCommand(
                    this.host.getPivotView()!.kernel.config,
                    source,
                );
                return;
            }
            const current = this.host.getHierarchyView();
            if (isClientHierarchy(current)) {
                const options = this.pinnedHierarchyOptions()!;
                const command = this.host.runValueProcessing(() =>
                    this.host
                        .requireGrouping()
                        .prepareGridHierarchyPinnedTotals(
                            current,
                            this.host.pendingPins!.totals,
                            options.pinnedSuppliedCounts!,
                        ),
                );
                this.host.hierarchyCommands.commitHierarchyView(command, source);
            } else if (isRemoteHierarchyView(current)) {
                const options = this.pinnedHierarchyOptions()!;
                const next = this.host.runValueProcessing(() =>
                    current.withPinnedTotals(
                        this.host.pendingPins!.totals,
                        options.pinnedSuppliedCounts,
                    ),
                );
                let consumed = false;
                const assertCanCommit = (): void => {
                    if (consumed) throw new Error('Pinned hierarchy candidate is consumed');
                    next.getIndex();
                };
                this.host.hierarchyCommands.commitHierarchyView(
                    {
                        view: {
                            hierarchy: next,
                            index: next.getIndex(),
                            counts: next.getCounts(),
                            pagination: next.getPagination(),
                        },
                        assertCanCommit,
                        commit: (): RemoteHierarchyView<T> => {
                            assertCanCommit();
                            consumed = true;
                            return next;
                        },
                        dispose: (): void => {
                            consumed = true;
                        },
                    },
                    source,
                );
            } else {
                const state = this.host.stateModel.getCommittedState();
                // Supplied pins neither reorder rows nor change their data, so heights stay accepted.
                const presentation = this.host.preparePresentation(
                    state,
                    null,
                    this.host.columnCommands.captureDisplayedRowCount(),
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { heightUnchanged: true },
                );
                if (presentation.pinnedRows?.snapshot === presentation.pinnedRows?.previous) return;
                const focus = this.host.navigationCommands.prepareRegionFocusReconcile(
                    presentation.layout,
                    presentation.rowCount,
                    presentation,
                );
                presentation.pinnedRows?.assertCanCommit();
                if (focus) this.host.focusModel.assertCanCommit(focus);
                this.host.navigationCommands.commitReconciledFocus(focus);
                this.host.finishMutation({
                    source,
                    state,
                    previousState,
                    rowMutation: false,
                    presentation,
                    focus,
                });
            }
        } finally {
            this.host.pendingPins = undefined;
        }
    }
}
