import type { Grid } from '../Grid';
import type { GridEventSource, LegacyGridState } from '../../types';
import { type GridPresentationCandidate } from '../GridCommandPipeline.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../../model/RowModel';
import { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView.ts';
import { type DetailProjection } from '../GridDetailRowsController';
import { createDetailProjection } from '../GridDetailProjection';
import { snapshotRealRowAddress } from '../../model/RealRowAddress';
import { DetailRowGeometry } from '../../rendering/DetailRowGeometry';
import { getReachableLeafIds } from '../../model/GridNavigation';
import { EMPTY_DETAIL_STATE } from '../GridStateV5';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by DetailCommands; the pipeline remains their owner. */
export interface DetailCommandsHost<T extends object> {
    readonly assertActive: GridOwner<T>['assertActive'];
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly destroyed: GridOwner<T>['destroyed'];
    readonly detailController: GridOwner<T>['detailController'];
    readonly detailOwners: GridOwner<T>['detailOwners'];
    detailOwnerSequence: GridOwner<T>['detailOwnerSequence'];
    readonly detailRowKey: GridOwner<T>['detailRowKey'];
    readonly detailRows: GridOwner<T>['detailRows'];
    readonly displayedRowCount: GridOwner<T>['displayedRowCount'];
    readonly focusController: GridOwner<T>['focusController'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    readonly rowRenderer: GridOwner<T>['rowRenderer'];
    readonly stateModel: GridOwner<T>['stateModel'];
    readonly viewportModel: GridOwner<T>['viewportModel'];
}

/** Detail row expansion, owner identity, fingerprints and detail content projection. Detail state commits through the command pipeline; DOM content stays with the detail controllers. */
export class DetailCommands<T extends object> {
    private readonly host: DetailCommandsHost<T>;

    constructor(host: DetailCommandsHost<T>) {
        this.host = host;
    }

    returnDetailFocus(index: number | null): void {
        if (this.host.destroyed) return;
        const colId = getReachableLeafIds(this.host.columnModel.getLayoutSnapshot())[0];
        const button = index === null ? null : this.host.rowRenderer.getBoundDetailToggle(index);
        const geometry = this.host.viewportModel.getRowGeometry(this.host.displayedRowCount);
        const scroll = this.host.viewportModel.getVerticalScrollState(this.host.displayedRowCount);
        const slot = index === null ? undefined : geometry.slotOfDataRank(index);
        const top = slot === undefined ? -1 : geometry.offsetOf(slot);
        const visible =
            slot !== undefined &&
            top + geometry.heightOf(slot) > scroll.logicalScrollTop &&
            top < scroll.logicalScrollTop + this.host.viewportModel.getSnapshot().height;
        this.host.commandPipeline.setFocusedCell(
            index !== null && colId && button && visible
                ? { row: { displayIndex: index }, colId }
                : null,
            { focusDom: false, ensureVisible: false },
            'ui',
        );
        this.host.focusController.requestDomFocus();
        if (button && visible)
            this.host.commandPipeline.runDomFocus(() => button.focus({ preventScroll: true }));
    }

    getDetailOwner(rows: OwnedRowModel<T>, state: Readonly<LegacyGridState>): string {
        let owner = this.host.detailOwners!.get(rows);
        if (owner === undefined) {
            owner = ++this.host.detailOwnerSequence;
            this.host.detailOwners!.set(rows, owner);
        }
        return rows instanceof ClientSideRowModel
            ? String(owner)
            : `${owner}:${rows.getSourceIdentityRevision?.() ?? 0}:${JSON.stringify([state.sort, state.filters, state.quickFilter])}`;
    }

    getDetailFingerprint(): string {
        return `${this.host.commandPipeline.getRowProjectionStamp()}:${this.host.commandPipeline.getRowModel().getDataVersion()}:${this.host.columnModel.getLayoutSnapshot().layoutVersion}`;
    }

    /** The projection of the source rows behind a pivot result: no scroll anchor. */
    createSourceDetailProjection(
        candidate: Readonly<GridPresentationCandidate<T>>,
        rows: OwnedRowModel<T>,
    ): DetailProjection<T> {
        return createDetailProjection({
            candidate,
            rows,
            acceptedRows: this.host.commandPipeline.getRowModel(),
            owner: this.getDetailOwner(rows, candidate.state),
            viewport: this.host.viewportModel,
            identity: () =>
                candidate.heightIdentity ?? this.host.commandPipeline.getIdentityModel(),
            key: this.host.detailRowKey!,
            context: () => this.host.commandPipeline.getRowProjectionStamp(),
            fingerprint: () => this.getDetailFingerprint(),
        });
    }

    createDetailProjection(
        candidate: Readonly<GridPresentationCandidate<T>>,
        rows: OwnedRowModel<T>,
    ): DetailProjection<T> {
        const projection = createDetailProjection({
            candidate,
            rows,
            acceptedRows: this.host.commandPipeline.getRowModel(),
            owner: this.getDetailOwner(rows, candidate.state),
            viewport: this.host.viewportModel,
            identity: () => this.host.commandPipeline.getIdentityModel(),
            key: this.host.detailRowKey!,
            context: () => this.host.commandPipeline.getRowProjectionStamp(),
            fingerprint: () => this.getDetailFingerprint(),
        });
        const previous = this.host.detailRows?.getGeometry();
        if (!previous || !previous.dataCount || candidate.heightDetailDemand) return projection;
        const top = this.host.viewportModel.getVerticalScrollState(
            previous.dataCount,
            previous,
        ).logicalScrollTop;
        const slot = previous.slotAt(top) ?? previous.slotCount - 1;
        const rank = previous.dataRankOf(slot);
        const hierarchy = this.host.commandPipeline.getHierarchyView();
        const node = hierarchy?.getDisplayedRowNode(rank);
        let nextRank: number | undefined;
        if (node && node.kind !== 'leaf' && !(node.kind === 'tree' && node.hasData)) {
            nextRank = candidate.heightHierarchy?.getNodeDisplayIndex(node.key);
        } else {
            const currentRows = this.host.commandPipeline.getRowModel();
            const sourceIndex = node?.sourceIndex ?? currentRows.getSourceIndex(rank);
            const data =
                node?.data ??
                (sourceIndex === undefined ? undefined : currentRows.getSourceRow(sourceIndex));
            if (sourceIndex !== undefined && data !== undefined) {
                const identity =
                    hierarchy?.getIdentity() ?? this.host.commandPipeline.getIdentityModel();
                const address = node
                    ? snapshotRealRowAddress({ kind: 'node', key: node.key })
                    : identity.isStable()
                      ? { rowId: identity.getRowId(sourceIndex, data)! }
                      : {
                            kind: 'source' as const,
                            sourceIndex,
                            dataEpoch: identity.getDataEpoch(),
                        };
                nextRank = projection.resolve(address)?.rank;
            }
        }
        let parent = node?.parent;
        while (nextRank === undefined && parent) {
            nextRank = candidate.heightHierarchy?.getNodeDisplayIndex(parent.key);
            const oldRank = hierarchy?.getNodeDisplayIndex(parent.key);
            parent = oldRank === undefined ? null : hierarchy?.getDisplayedRowNode(oldRank)?.parent;
        }
        return {
            ...projection,
            anchor:
                nextRank === undefined
                    ? null
                    : {
                          rank: nextRank,
                          detail:
                              previous instanceof DetailRowGeometry &&
                              previous.detailSlotOfDataRank(rank) === slot,
                          intra: Math.max(0, top - previous.offsetOf(slot)),
                      },
        };
    }

    setDetailExpanded(
        row: Readonly<import('../../types/layout').DisplayNodeOrRowAddress>,
        expanded: boolean,
    ): boolean {
        return this.changeDetailExpanded(row, expanded, 'api');
    }

    changeDetailExpanded(
        row: Readonly<import('../../types/layout').DisplayNodeOrRowAddress>,
        expanded: boolean,
        source: GridEventSource,
    ): boolean {
        this.host.commandPipeline.assertCanMutate();
        const details = this.host.detailController;
        if (!details) return false;
        return this.host.commandPipeline.applyDetailLayout(() => {
            const rows = this.host.commandPipeline.getRowModel();
            const hierarchy = this.host.commandPipeline.getHierarchyView();
            const counts = this.host.commandPipeline.getHierarchyCounts();
            const candidate: GridPresentationCandidate<T> = {
                state: this.host.stateModel.getCommittedState(),
                layout: this.host.columnModel.getLayoutSnapshot(),
                rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                eligibleRowCount: counts?.eligibleRows,
                heightRows: rows,
                heightDetailDemand: true,
                heightIdentity:
                    hierarchy?.getIdentity() ?? this.host.commandPipeline.getIdentityModel(),
                heightHierarchy:
                    hierarchy instanceof RemoteHierarchyView
                        ? hierarchy
                        : (this.host.commandPipeline.getClientHierarchy() ?? undefined),
                heightSourceModel: rows instanceof ClientSideRowModel ? undefined : rows,
            };
            const projection = this.createDetailProjection(candidate, rows);
            if (!row || typeof row !== 'object' || Array.isArray(row))
                throw new Error('Invalid detail master address');
            const params =
                'displayIndex' in row && row.displayIndex !== undefined
                    ? projection.read(row.displayIndex)
                    : projection.resolve(snapshotRealRowAddress(row))?.params;
            if (!params) throw new Error('Unknown or unavailable detail master');
            const change = details.prepareExpansion(params, projection.address(params), expanded);
            if (!change) return null;
            const detailCandidate = { ...candidate, detailChange: change };
            const commit = this.host.frameCoordinator.preparePresentation(detailCandidate);
            const spans = this.host.commandPipeline.prepareFrameSpanChange({
                ...detailCandidate,
                rowGeometry: commit.rowGeometry,
            });
            spans?.assertCanCommit();
            if (spans) commit.validateSpanCapacity?.(spans.projection.retainedRowCapacity);
            return {
                change,
                presentation: {
                    ...detailCandidate,
                    commit,
                    preparedDetail: commit.detailChange,
                    pinnedRows: commit.pinnedRows,
                    pinnedBudget: commit.pinnedBudget,
                    spans,
                },
            };
        }, source);
    }

    getDetailState(): Readonly<import('../../types/layout').DetailState> {
        this.host.assertActive();
        return this.host.detailController?.getState() ?? EMPTY_DETAIL_STATE;
    }
}
