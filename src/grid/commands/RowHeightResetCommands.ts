import type { Grid } from '../Grid';
import { GridCommandPipeline } from '../GridCommandPipeline.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../../model/RowModel';
import { isAsyncRowModel } from '../../model/AsyncRowModel';
import type { PivotResultView } from '../../data/pivot/PivotResultView';

type GridOwner<T extends object> = Grid<T>;

/** Narrow pipeline state and operations used by RowHeightResetCommands; the pipeline remains their owner. */
export interface RowHeightResetCommandsHost<T extends object> {
    readonly columnModel: GridOwner<T>['columnModel'];
    readonly commandPipeline: GridOwner<T>['commandPipeline'];
    readonly detailContentController: GridOwner<T>['detailContentController'];
    readonly detailRows: GridOwner<T>['detailRows'];
    readonly frameCoordinator: GridOwner<T>['frameCoordinator'];
    measurementFailureKey: GridOwner<T>['measurementFailureKey'];
    readonly rowContentController: GridOwner<T>['rowContentController'];
    readonly rowHeightController: GridOwner<T>['rowHeightController'];
    rowHeightResetVersion: GridOwner<T>['rowHeightResetVersion'];
    readonly scheduleRender: GridOwner<T>['scheduleRender'];
    readonly stateModel: GridOwner<T>['stateModel'];
}

/** Public row height reset for flat, hierarchy, pivot and full-width rows. Measured geometry is republished through the existing row height controllers and presentation path. */
export class RowHeightResetCommands<T extends object> {
    private readonly host: RowHeightResetCommandsHost<T>;

    constructor(host: RowHeightResetCommandsHost<T>) {
        this.host = host;
    }

    resetRowHeights(addresses?: readonly import('../../types/layout').RowHeightAddress[]): void {
        this.host.commandPipeline.assertCanMutate();
        if (addresses !== undefined && !Array.isArray(addresses))
            throw new Error('Height reset addresses must be an array');
        if (!this.host.rowHeightController || addresses?.length === 0) return;
        const pivot = this.host.commandPipeline.getPivotView();
        if (pivot && addresses === undefined) {
            this.resetPivotRowHeights(pivot);
            return;
        }
        const rows = this.host.commandPipeline.getRowModel();
        if (pivot) {
            if (!(rows instanceof ClientSideRowModel))
                throw new Error('Addressed height resets require an active client source');
            if (
                addresses?.some(
                    (address) =>
                        address && typeof address === 'object' && 'displayIndex' in address,
                )
            )
                throw new Error('A display index is ambiguous while pivot is active');
        }
        const hierarchy = this.host.commandPipeline.prepareHierarchyHeightReset(addresses);
        let accepted = false;
        try {
            const heightReset = hierarchy
                ? undefined
                : this.prepareFlatHeightReset(rows, addresses);
            const heightValues = heightReset?.heights;
            // A full reset replaces every height positionally; only partial resets need the key set.
            const heightIndices =
                heightValues === undefined || addresses === undefined
                    ? undefined
                    : new Set(heightValues.keys());
            const counts =
                hierarchy?.view.getCounts() ?? this.host.commandPipeline.getHierarchyCounts();
            const content = this.host.rowContentController;
            const measurements = content?.getMeasurements();
            const oldMeasurementRevision = this.host.commandPipeline.runDatasourceCallback(
                () =>
                    this.host.rowHeightController?.getMeasurementGeometry(
                        counts?.pageNodes ?? rows.getDisplayedRowCount(),
                    )?.revision,
            );
            const keys =
                addresses === undefined
                    ? undefined
                    : content?.keysForSources(
                          hierarchy?.sourceIndices ?? heightReset?.sourceIndices ?? new Set(),
                      );
            const invalidation =
                measurements && content
                    ? content.prepareMeasurementInvalidation(measurements, keys)
                    : undefined;
            const detailContent = this.host.detailContentController;
            const detailMeasurements = detailContent?.getMeasurements();
            const resetSources =
                hierarchy?.sourceIndices ?? heightReset?.sourceIndices ?? new Set<number>();
            const detailKeys =
                addresses === undefined ? undefined : detailContent?.keysForSources(resetSources);
            const detailInvalidation =
                detailContent && detailMeasurements
                    ? detailContent.prepareMeasurementInvalidation(detailMeasurements, detailKeys)
                    : undefined;
            const oldDetailRevision = this.host.detailRows?.getGeometry()?.revision;
            const detailHeightReset =
                addresses === undefined
                    ? true
                    : this.host.detailRows?.keysForSources(resetSources, detailKeys);
            if (pivot) {
                // Grouped heights belong to the retained hierarchy. Flat geometry is rebuilt
                // on source restoration, so only its measured reserves need invalidation here.
                const detail =
                    detailHeightReset !== true && detailHeightReset?.size
                        ? this.host.commandPipeline.runValueProcessing(() =>
                              this.host.detailRows?.prepareMeasurementReset(detailHeightReset),
                          )
                        : undefined;
                this.host.commandPipeline.runDatasourceCallback(() => {
                    detail?.assertCanCommit?.();
                    invalidation?.assertCanCommit();
                    detailInvalidation?.assertCanCommit();
                    hierarchy?.commit();
                    this.host.rowHeightController?.invalidateFullWidthReserves(
                        heightReset?.reserveKeys,
                    );
                    detail?.accept?.();
                    invalidation?.accept();
                    detailInvalidation?.accept();
                });
                accepted = true;
                this.host.rowHeightResetVersion++;
                this.host.measurementFailureKey = null;
                return;
            }
            let contentChange: ReturnType<GridCommandPipeline<T>['prepareFullWidthHeightReset']>;
            const commit = this.host.commandPipeline.runValueProcessing(() =>
                this.host.frameCoordinator.preparePresentation({
                    state: this.host.stateModel.getCommittedState(),
                    layout: this.host.columnModel.getLayoutSnapshot(),
                    rowCount: counts?.pageNodes ?? rows.getDisplayedRowCount(),
                    totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                    sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                    eligibleRowCount: counts?.eligibleRows,
                    heightHierarchy: hierarchy?.view,
                    heightHandles: hierarchy?.handles,
                    retainPinnedHeights: addresses !== undefined,
                    heightIndices,
                    heightValues,
                    fullWidthValues: heightReset?.fullWidth,
                    heightReserveKeys: heightReset?.reserveKeys,
                    detailHeightReset,
                    heightInvalidation:
                        content || detailContent
                            ? {
                                  assertCanCommit: (): void => {
                                      invalidation?.assertCanCommit();
                                      detailInvalidation?.assertCanCommit();
                                      contentChange?.assertCanCommit();
                                  },
                                  accept: (): void => {
                                      invalidation?.accept();
                                      detailInvalidation?.accept();
                                      const revision =
                                          this.host.commandPipeline.runDatasourceCallback(
                                              () =>
                                                  this.host.rowHeightController?.getMeasurementGeometry(
                                                      counts?.pageNodes ??
                                                          rows.getDisplayedRowCount(),
                                                  )?.revision,
                                          );
                                      if (
                                          measurements &&
                                          oldMeasurementRevision !== undefined &&
                                          revision !== undefined
                                      )
                                          measurements.rearm(oldMeasurementRevision, revision);
                                      if (invalidation) content?.rearmInvalidatedBindings(keys);
                                      const newDetailRevision =
                                          this.host.detailRows?.getGeometry()?.revision;
                                      if (
                                          detailMeasurements &&
                                          oldDetailRevision !== undefined &&
                                          newDetailRevision !== undefined
                                      )
                                          detailMeasurements.rearm(
                                              oldDetailRevision,
                                              newDetailRevision,
                                          );
                                      if (detailInvalidation)
                                          detailContent?.rearmInvalidatedBindings(detailKeys);
                                      this.host.measurementFailureKey = null;
                                      contentChange?.accept();
                                      contentChange?.emit();
                                  },
                              }
                            : undefined,
                    heightSourceModel: rows instanceof ClientSideRowModel ? undefined : rows,
                    heightDemand: true,
                    heightReset: addresses === undefined ? true : heightIndices,
                }),
            );
            if (commit.fullWidth)
                contentChange = this.host.commandPipeline.runValueProcessing(() =>
                    this.host.commandPipeline.prepareFullWidthHeightReset(
                        commit.fullWidth,
                        hierarchy?.view,
                        hierarchy?.filteredFullWidthSourceIndices,
                    ),
                );
            contentChange?.assertCanCommit();
            const rowCount = counts?.pageNodes ?? rows.getDisplayedRowCount();
            const layout = this.host.columnModel.getLayoutSnapshot();
            const spans = this.host.commandPipeline.prepareFrameSpanChange({
                layout,
                rowCount,
                heightHierarchy: hierarchy?.view,
                rowGeometry: commit.rowGeometry,
            });
            spans?.assertCanCommit();
            hierarchy?.commit();
            accepted = true;
            this.host.rowHeightResetVersion++;
            if (spans)
                this.host.commandPipeline.applyDetailLayout(() => ({
                    presentation: {
                        state: this.host.stateModel.getCommittedState(),
                        layout,
                        rowCount,
                        totalRowCount: counts?.visibleNodes ?? rows.getTotalRowCount(),
                        sourceRowCount: counts ? counts.sourceRows : rows.getSourceRowCount(),
                        spans,
                        commit,
                    },
                }));
            else commit();
        } catch (error) {
            if (accepted && !pivot)
                this.host.frameCoordinator.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            if (!accepted) hierarchy?.dispose();
            // Presentation recovery uses the existing frame/debt path; no data events or ack.
            if (accepted && !pivot) this.host.scheduleRender();
        }
    }

    private resetPivotRowHeights(view: PivotResultView): void {
        const geometry = this.host.commandPipeline.preparePivotRowGeometry(
            view,
            view.getRowGeometry().revision + 1,
        );
        if (!geometry) return;
        const counts = view.getCounts();
        const commit = this.host.commandPipeline.runValueProcessing(() =>
            this.host.frameCoordinator.preparePresentation(
                {
                    state: this.host.stateModel.getCommittedState(),
                    layout: this.host.columnModel.getLayoutSnapshot(),
                    rowCount: counts.pageRows,
                    totalRowCount: counts.bodyRows,
                    sourceRowCount: counts.sourceRows,
                    eligibleRowCount: view.getEligibleRowCountForOverlay(),
                    pivotView: view,
                },
                {
                    geometry,
                    accept: (): void => view.setPreparedGeometry(geometry),
                    commit: (): void => {},
                },
            ),
        );
        this.host.rowHeightResetVersion++;
        try {
            commit();
            this.host.commandPipeline.reconcilePinnedRegionFocus();
        } catch (error) {
            this.host.frameCoordinator.handlePresentationFailure(error, 'api');
            throw error;
        } finally {
            this.host.scheduleRender();
        }
    }

    private prepareFlatHeightReset(
        rows: OwnedRowModel<T>,
        addresses?: readonly import('../../types/layout').RowHeightAddress[],
    ): import('../GridRowHeightController').PreparedHeightReset {
        const sourceSuspended = this.host.commandPipeline.getPivotView() !== null;
        const snapshot = this.host.commandPipeline.runValueProcessing(() => ({
            count: rows.getSourceRowCount(),
            version: rows.getDataVersion(),
            mapping: rows.getMappingVersion(),
        }));
        const indices =
            addresses === undefined
                ? rows instanceof ClientSideRowModel
                    ? (function* (): IterableIterator<number> {
                          for (let index = 0; index < snapshot.count; index++) yield index;
                      })()
                    : isAsyncRowModel(rows)
                      ? Array.from(rows.getLoadedSourceIndices())
                      : Array.from(this.host.rowHeightController!.getKnownSourceIndices(rows))
                : new Set(
                      addresses.map((address) => {
                          const sourceIndex =
                              this.host.commandPipeline.resolveHeightSourceAddress(address);
                          if (sourceIndex === undefined)
                              throw new Error('Unknown row for height reset');
                          return sourceIndex;
                      }),
                  );
        return this.host.commandPipeline.runValueProcessing(() => {
            const identity = this.host.commandPipeline.getIdentityModel();
            const values = this.host.rowHeightController!.prepareKnownReset(
                indices,
                (sourceIndex) => {
                    const data = rows.getSourceRow(sourceIndex);
                    // Internal only: callbacks receive the frozen copy built with their address.
                    return data === undefined
                        ? undefined
                        : {
                              kind: 'data' as const,
                              data,
                              sourceIndex,
                              dataVersion: snapshot.version,
                          };
                },
                (sourceIndex) => rows.getDisplayIndex(sourceIndex),
                (sourceIndex, rank, data) => {
                    if (identity.isStable()) {
                        const rowId = identity.getRowId(sourceIndex, data);
                        if (rowId === undefined) throw new Error('Missing height reset identity');
                        return Object.freeze({ rowId });
                    }
                    return sourceSuspended || rank === undefined
                        ? Object.freeze({
                              kind: 'source' as const,
                              sourceIndex,
                              dataEpoch: identity.getDataEpoch(),
                          })
                        : Object.freeze({ displayIndex: rank });
                },
            );
            if (
                rows !== this.host.commandPipeline.getRowModel() ||
                rows.getSourceRowCount() !== snapshot.count ||
                rows.getDataVersion() !== snapshot.version ||
                rows.getMappingVersion() !== snapshot.mapping
            )
                throw new Error('Stale source height reset context');
            return indices instanceof Set ? { ...values, sourceIndices: indices } : values;
        });
    }
}
