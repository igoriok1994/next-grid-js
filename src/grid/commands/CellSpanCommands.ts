import type { CommandTransactions } from './CommandTransactions';
import type { GridCommandPipeline } from '../GridCommandPipeline';
import type { ColumnLayoutSnapshot } from '../../model/ColumnLayout.ts';
import type { PreparedSpanChange, ResolvedSpanColumn, StagedSpanRows } from './GridSpanCommands';
import type { GridSpansFeature } from '../modules/GridFeatures';
import { missingSpansModule } from '../SpansAbsence.ts';
import {
    EMPTY_CELL_SPAN_STATE,
    EMPTY_SPAN_PROJECTION,
    type SpanProjection,
} from '../../model/SpanIndex.ts';
import type { CellSpan, CellSpanState, RealRowParams } from '../../types/layout';
import {
    ClientSideRowModel,
    DirectRowModel,
    type ClientDisplayView,
} from '../../model/RowModel.ts';
import type { OwnedRowModel } from '../../model/RowModel.ts';
import { RowIdentityModel } from '../../model/RowIdentityModel.ts';
import { CellEligibilityError, type SelectionChange } from '../../model/SelectionModel.ts';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import type { GridPresentationCandidate } from '../GridCommandContext';
import { isRemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyKind.ts';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by CellSpanCommands; the pipeline remains their owner. */
export interface CellSpanCommandsHost<T extends object> {
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    cellAnchor: Pipeline<T>['cellAnchor'];
    readonly columnCommands: Pipeline<T>['columnCommands'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly finishMutation: CommandTransactions<T>['finishMutation'];
    readonly getCheckboxColumnId: Pipeline<T>['getCheckboxColumnId'];
    readonly getHierarchyView: Pipeline<T>['getHierarchyView'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getPivotView: Pipeline<T>['getPivotView'];
    readonly getState: Pipeline<T>['getState'];
    readonly hooks: Pipeline<T>['hooks'];
    initialSpans: Pipeline<T>['initialSpans'];
    readonly preparePresentation: CommandTransactions<T>['preparePresentation'];
    remoteSpanScope: Pipeline<T>['remoteSpanScope'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runDatasourceCallback: Pipeline<T>['runDatasourceCallback'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    spanCommands: Pipeline<T>['spanCommands'];
    /** The spans module, or null without it: then no grid has span declarations. */
    readonly spans: GridSpansFeature | null;
    readonly stateModel: Pipeline<T>['stateModel'];
}

/** Cell span declarations and the span projection prepared with each presentation. Span geometry stays with GridSpanCommands. */
export class CellSpanCommands<T extends object> {
    private readonly host: CellSpanCommandsHost<T>;

    constructor(host: CellSpanCommandsHost<T>) {
        this.host = host;
    }

    getCellSpanState(): Readonly<CellSpanState> {
        return this.host.spanCommands?.state ?? EMPTY_CELL_SPAN_STATE;
    }

    getSpanProjection(): Readonly<SpanProjection> {
        return this.host.spanCommands?.projection ?? EMPTY_SPAN_PROJECTION;
    }

    hasCellSpanDeclarations(): boolean {
        return Boolean(this.host.initialSpans?.length || this.host.spanCommands?.hasDeclarations);
    }

    setCellSpans(declarations: readonly Readonly<CellSpan>[]): void {
        this.host.assertCanMutate();
        if (!Array.isArray(declarations)) throw new Error('Cell spans must be an array');
        if (!this.host.spans) {
            // Without the module no declarations exist, so clearing them changes nothing.
            if (declarations.length) throw missingSpansModule();
            return;
        }
        const previousState = this.host.getState();
        const hierarchy = this.host.getHierarchyView();
        const layout = this.host.columnModel.getLayoutSnapshot();
        const count = this.host.columnCommands.captureDisplayedRowCount();
        const spans = this.prepareSpanChange(layout, count, this.host.rowModel, {
            declarations,
            hierarchy,
            pivot: Boolean(this.host.getPivotView()),
        })!;
        if (spans.state === spans.previousState) {
            spans.dispose();
            return;
        }
        spans.dispose();
        const presentation = this.host.preparePresentation(
            this.host.stateModel.getCommittedState(),
            null,
            count,
            undefined,
            this.host.rowModel,
            undefined,
            undefined,
            undefined,
            undefined,
            isClientHierarchy(hierarchy) || isRemoteHierarchyView(hierarchy)
                ? hierarchy
                : undefined,
            undefined,
            {
                spanDeclarations: declarations,
                spanRowReserve: spans.projection.retainedRowCapacity,
                // Declarations change cell ownership, not row order or callback inputs.
                heightUnchanged: true,
            },
        );
        let selection: Readonly<SelectionChange> | null = null;
        try {
            selection = this.host.selectionCommands.prepareSpanSelection(presentation, 'api');
            if (selection) this.host.selectionModel!.assertCanCommit(selection);
            presentation.spans?.assertCanCommit();
        } catch (error) {
            presentation.spans?.dispose();
            throw error;
        }
        if (selection) {
            this.host.selectionModel!.commitPrepared(selection);
            this.host.selectionCommands.retainSelectedIdentities();
            this.host.cellAnchor = null;
        }
        this.host.finishMutation({
            source: 'api',
            state: presentation.state,
            previousState,
            rowMutation: false,
            presentation,
            selection,
        });
    }

    prepareFrameSpanChange(
        candidate: Readonly<
            Pick<
                GridPresentationCandidate<T>,
                'layout' | 'rowCount' | 'heightHierarchy' | 'pivotView'
            > & { readonly rowGeometry?: import('../../rendering/RowGeometry').RowGeometry }
        >,
    ): Readonly<PreparedSpanChange> | undefined {
        if (!this.host.spanCommands?.hasDeclarations) return undefined;
        const change = this.prepareSpanChange(
            candidate.layout,
            candidate.rowCount,
            this.host.rowModel,
            {
                hierarchy: candidate.heightHierarchy ?? this.host.getHierarchyView(),
                pivot: Boolean(candidate.pivotView),
                geometry: candidate.rowGeometry,
                sourceEpoch:
                    candidate.pivotView && this.host.remoteSpanScope
                        ? this.host.spanCommands.sourceEpoch
                        : undefined,
            },
        );
        if (
            change &&
            change.state === change.previousState &&
            change.projection === change.previousProjection
        ) {
            change.dispose();
            return undefined;
        }
        return change;
    }

    prepareSpanChange(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        rowCount: number,
        model: OwnedRowModel<T>,
        input: Readonly<{
            declarations?: readonly Readonly<CellSpan>[];
            pivot?: boolean;
            identity?: RowIdentityModel<T>;
            hierarchy?: HierarchyAddressView<T> | null;
            view?: Readonly<ClientDisplayView>;
            page?: Readonly<{ windowStart: number; windowLength: number }>;
            sourceEpoch?: string;
            staged?: Readonly<StagedSpanRows<T>>;
            geometry?: import('../../rendering/RowGeometry').RowGeometry;
        }> = {},
    ): Readonly<PreparedSpanChange> | undefined {
        if (input.declarations === undefined && !this.host.spanCommands?.hasDeclarations)
            return undefined;
        const { view, page, hierarchy } = input;
        const identity = hierarchy?.getIdentity() ?? input.identity ?? this.host.getIdentityModel();
        const spans = this.host.spans;
        if (!spans) throw missingSpansModule();
        const owner = (this.host.spanCommands ??= new spans.GridSpanCommands());
        const columns = new Map<string, ResolvedSpanColumn>();
        let order = 0;
        for (const partition of ['start', 'center', 'end'] as const) {
            const { columns: leaves, offsets } = layout[partition];
            for (const [index, column] of leaves.entries()) {
                if (!column.kind)
                    columns.set(column.colId, {
                        partition,
                        index,
                        order,
                        offset: offsets[index],
                        width: column.width,
                    });
                order++;
            }
        }
        const displayIndex = (sourceIndex: number): number | undefined => {
            if (hierarchy) return hierarchy.getSourceDisplayIndex(sourceIndex);
            if (view) {
                const rank =
                    model instanceof ClientSideRowModel
                        ? model.getRankInPreparedView(sourceIndex, view)
                        : sourceIndex;
                return rank !== undefined &&
                    rank >= view.windowStart &&
                    rank < view.windowStart + rowCount
                    ? rank - view.windowStart
                    : undefined;
            }
            if (page) {
                if (model instanceof ClientSideRowModel)
                    return model.getDisplayIndexInWindow(
                        sourceIndex,
                        page.windowStart,
                        page.windowLength,
                    );
                const rank = sourceIndex - page.windowStart;
                return rank >= 0 && rank < rowCount ? rank : undefined;
            }
            const rank = model.getDisplayIndex(sourceIndex);
            return rank !== undefined && rank < rowCount ? rank : undefined;
        };
        const isFilteredOut = (index: number): boolean =>
            hierarchy
                ? !hierarchy.isSourceEligible(index)
                : model instanceof ClientSideRowModel &&
                  (view
                      ? model.getRankInPreparedView(index, view) === undefined
                      : model.getDisplayIndexInWindow(index, 0, model.getTotalRowCount()) ===
                        undefined);
        const assertSource = this.host.hooks.assertCellSource;
        const isFullWidth = assertSource
            ? (params: Readonly<RealRowParams<T>>): boolean => {
                  try {
                      assertSource(params.sourceIndex, params);
                      return false;
                  } catch (error) {
                      if (error instanceof CellEligibilityError) return true;
                      throw error;
                  }
              }
            : undefined;
        return this.host.runDatasourceCallback(() =>
            owner.prepare(input.declarations, {
                allowRowSpans: true,
                rowSpansSupported:
                    model instanceof ClientSideRowModel || model instanceof DirectRowModel,
                sourceEpoch: input.sourceEpoch ?? identity.getDataEpoch(),
                pivot: Boolean(input.pivot),
                resumeStableMembers: Boolean(input.staged),
                checkboxColId: input.pivot ? null : this.host.getCheckboxColumnId(layout),
                resolveRow: (address, previous) =>
                    spans.resolveSpanRow(
                        address,
                        {
                            rows: model,
                            identity,
                            hierarchy,
                            displayIndex,
                            isFilteredOut,
                            isFullWidth,
                            staged: input.staged,
                            geometry: input.geometry,
                        },
                        previous,
                    ),
                resolveColumn: (id) => columns.get(id),
            }),
        );
    }

    acceptSpanChange(change: Readonly<PreparedSpanChange> | undefined): void {
        if (!change) return;
        change.accept();
        this.host.initialSpans = undefined;
        if (!this.host.spanCommands?.hasDeclarations) {
            this.host.spanCommands = undefined;
            this.host.remoteSpanScope = undefined;
        }
    }
}
