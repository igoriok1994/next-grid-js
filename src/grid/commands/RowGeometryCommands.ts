import type { GridCommandPipeline } from '../GridCommandPipeline';
import type { GridEventSource } from '../../types.ts';
import type { ClientHierarchy } from '../../data/hierarchy/ClientHierarchy';
import type { RemoteHierarchyView } from '../../data/hierarchy/RemoteHierarchyView';
import type { PreparedPresentation } from '../GridCommandContext';

type Pipeline<T extends object> = GridCommandPipeline<T>;

/** Narrow pipeline state and operations used by RowGeometryCommands; the pipeline remains their owner. */
export interface RowGeometryCommandsHost<T extends object> {
    readonly assertCanMutate: Pipeline<T>['assertCanMutate'];
    readonly columnModel: Pipeline<T>['columnModel'];
    readonly commandTransactions: Pipeline<T>['commandTransactions'];
    readonly focusModel: Pipeline<T>['focusModel'];
    readonly getFocusPosition: Pipeline<T>['getFocusPosition'];
    readonly getIdentityModel: Pipeline<T>['getIdentityModel'];
    readonly getState: Pipeline<T>['getState'];
    readonly hierarchyCommands: Pipeline<T>['hierarchyCommands'];
    readonly navigationCommands: Pipeline<T>['navigationCommands'];
    readonly resolveRowAddress: Pipeline<T>['resolveRowAddress'];
    readonly rowModel: Pipeline<T>['rowModel'];
    readonly runValueProcessing: Pipeline<T>['runValueProcessing'];
    readonly selectionCommands: Pipeline<T>['selectionCommands'];
    readonly selectionModel: Pipeline<T>['selectionModel'];
    readonly stateModel: Pipeline<T>['stateModel'];
    transactionVersion: Pipeline<T>['transactionVersion'];
}

/** Row height source addressing, full-width/detail height resets and detail layout. Measurement and geometry publication stay with the existing row-height controllers. */
export class RowGeometryCommands<T extends object> {
    private readonly host: RowGeometryCommandsHost<T>;

    constructor(host: RowGeometryCommandsHost<T>) {
        this.host = host;
    }

    prepareFullWidthHeightReset(
        kinds: Readonly<import('../GridCommandContext').PreparedFullWidthKinds> | undefined,
        hierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>,
        filteredSources?: ReadonlySet<number>,
    ):
        | {
              assertCanCommit(): void;
              accept(): void;
              emit(): void;
          }
        | undefined {
        if (!kinds) return undefined;
        if (filteredSources?.size) {
            const indexed = kinds;
            kinds = {
                ...indexed,
                sourceIndices: {
                    *[Symbol.iterator](): IterableIterator<number> {
                        yield* indexed.sourceIndices ?? [];
                        yield* filteredSources;
                    },
                },
            };
        }
        const rows = this.host.rowModel;
        const identity = hierarchy?.getIdentity() ?? this.host.getIdentityModel();
        const previousState = this.host.getState();
        const version = this.host.transactionVersion;
        const content = hierarchy
            ? this.host.hierarchyCommands.hierarchyContentPresentation(
                  hierarchy,
                  this.host.columnModel.getLayoutSnapshot(),
              )
            : undefined;
        const presentation: Readonly<PreparedPresentation<T>> = content
            ? { ...content, fullWidth: kinds }
            : {
                  state: this.host.stateModel.getCommittedState(),
                  layout: this.host.columnModel.getLayoutSnapshot(),
                  rowCount: rows.getDisplayedRowCount(),
                  totalRowCount: rows.getTotalRowCount(),
                  sourceRowCount: rows.getSourceRowCount(),
                  fullWidth: kinds,
                  getHeightRow: (
                      index,
                  ): Readonly<import('../../types/layout').DataRowHeightParams<T>> => {
                      const sourceIndex = rows.getSourceIndex(index);
                      const data =
                          sourceIndex === undefined ? undefined : rows.getSourceRow(sourceIndex);
                      if (sourceIndex === undefined || data === undefined)
                          throw new Error('Reset content row is unavailable');
                      return {
                          kind: 'data',
                          data,
                          sourceIndex,
                          dataVersion: rows.getDataVersion(),
                      };
                  },
              };
        const selection = this.host.selectionCommands.prepareContentSelection(
            null,
            presentation,
            identity,
        );
        const current = this.host.getFocusPosition();
        const focus =
            current?.kind === 'fullWidth' ||
            (current?.kind === 'cell' && kinds.has(current.displayIndex))
                ? this.host.navigationCommands.prepareContentFocus(
                      current,
                      presentation,
                      rows,
                      identity,
                  )
                : null;
        let accepted = false,
            emitted = false;
        const assertCanCommit = (): void => {
            if (this.host.transactionVersion !== version || this.host.rowModel !== rows)
                throw new Error('Stale full-width reset interaction');
            if (selection) this.host.selectionModel!.assertCanCommit(selection);
            if (focus) this.host.focusModel.assertCanCommit(focus);
        };
        return {
            assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                assertCanCommit();
                if (selection) this.host.selectionModel!.commitPrepared(selection);
                this.host.navigationCommands.commitReconciledFocus(focus);
                if (selection || focus) this.host.transactionVersion++;
                accepted = true;
            },
            emit: (): void => {
                if (!accepted || emitted) return;
                emitted = true;
                this.host.commandTransactions.emitEvents(
                    this.host.commandTransactions.createInteractionEvents(
                        'api',
                        selection,
                        focus,
                        previousState,
                    ),
                );
            },
        };
    }

    /** Height invalidation can address known input outside the current display projection. */
    resolveHeightSourceAddress(
        address: Readonly<import('../../types/layout').RowHeightAddress>,
    ): number | undefined {
        this.host.assertCanMutate();
        if (!address || typeof address !== 'object' || Array.isArray(address))
            throw new Error('Invalid height row address');
        if ('kind' in address && address.kind === 'source') {
            const keys = Object.keys(address);
            if (
                keys.length !== 3 ||
                keys.some((key) => !['kind', 'sourceIndex', 'dataEpoch'].includes(key)) ||
                !Number.isSafeInteger(address.sourceIndex) ||
                address.sourceIndex < 0 ||
                typeof address.dataEpoch !== 'string' ||
                !address.dataEpoch
            )
                throw new Error('Invalid epoch-qualified height address');
            const identity = this.host.getIdentityModel();
            if (identity.isStable())
                throw new Error('Stable height identity requires rowId, not source coordinates');
            if (!identity.isSourceCurrent() || address.dataEpoch !== identity.getDataEpoch())
                throw new Error('Stale height source epoch');
            return this.host.runValueProcessing(() =>
                address.sourceIndex < this.host.rowModel.getSourceRowCount()
                    ? address.sourceIndex
                    : undefined,
            );
        }
        if ('kind' in address && address.kind === 'node')
            throw new Error('Node height address requires an active hierarchy');
        const rank = this.host.resolveRowAddress(address, true);
        if ('rowId' in address && address.rowId !== undefined)
            return this.host.runValueProcessing(() =>
                this.host.getIdentityModel().getSourceIndexById(address.rowId!),
            );
        return rank === undefined ? undefined : this.host.rowModel.getSourceIndex(rank);
    }

    applyDetailLayout(
        prepare: () => Readonly<{
            presentation: PreparedPresentation<T>;
            change?: import('../GridDetailController').PreparedDetailChange;
        }> | null,
        source: GridEventSource = 'api',
    ): boolean {
        this.host.assertCanMutate();
        const prepared = this.host.runValueProcessing(prepare);
        if (!prepared) return false;
        const previousState = this.host.getState();
        prepared.presentation.spans?.assertCanCommit();
        prepared.change?.assertCanCommit();
        prepared.change?.commit();
        this.host.commandTransactions.finishMutation({
            state: this.host.stateModel.getCommittedState(),
            source,
            previousState,
            rowMutation: Boolean(prepared.change),
            presentation: prepared.presentation,
            detail: prepared.change
                ? { state: prepared.change.state, previousState: prepared.change.previousState }
                : undefined,
        });
        return true;
    }
}
