import { ClientSideRowModel, type OwnedRowModel } from '../model/RowModel.ts';
import { ClientHierarchy } from '../data/hierarchy/ClientHierarchy.ts';
import type { RowIdentityModel } from '../model/RowIdentityModel';
import type { RealRowAddress, RealRowParams, DataRowHeightParams } from '../types/layout';
import type { GridPresentationCandidate } from './GridCommandContext';
import type { DetailProjection } from './GridDetailRowsController';
import type { ViewportModel } from '../rendering/ViewportModel';
import { snapshotRealRowAddress } from '../model/RealRowAddress.ts';

interface Input<T extends object> {
    readonly candidate: Readonly<GridPresentationCandidate<T>>;
    readonly rows: OwnedRowModel<T>;
    readonly acceptedRows: OwnedRowModel<T>;
    readonly owner: string;
    readonly viewport: ViewportModel;
    readonly identity: () => RowIdentityModel<T>;
    readonly key: (params: Readonly<DataRowHeightParams<T>>, rows: OwnedRowModel<T>) => unknown;
    readonly context: () => string;
    readonly fingerprint: () => string;
}

/** Rows kept ready on each side of the viewport, so ordinary scrolling does not demand a new detail pass per frame. */
const DETAIL_DEMAND_MARGIN = 512;
/** Must match the capacity check in GridDetailRowsController. */
const DETAIL_DEMAND_CAPACITY = 4096;

/** A command-local view only; no caller may retain it after detail publication. */
export function createDetailProjection<T extends object>(
    input: Readonly<Input<T>>,
): DetailProjection<T> {
    const { candidate, rows } = input;
    const hierarchy = candidate.heightHierarchy;
    const inMemory =
        rows instanceof ClientSideRowModel && (!hierarchy || hierarchy instanceof ClientHierarchy);
    const identity = (): RowIdentityModel<T> =>
        hierarchy?.getIdentity() ?? candidate.heightIdentity ?? input.identity();
    const ids = new Map<number, string | undefined>();
    const id = (params: Readonly<DataRowHeightParams<T>>): string | undefined => {
        if (ids.has(params.sourceIndex)) return ids.get(params.sourceIndex);
        let result: string | undefined;
        if (hierarchy || candidate.heightIdentity || rows === input.acceptedRows) {
            const owner = identity();
            if (owner.isStable()) result = owner.getRowId(params.sourceIndex, params.data);
        }
        if (result === undefined) {
            const key = input.key(params, rows);
            if (typeof key === 'string') result = key;
        }
        if (result === undefined && !(rows instanceof ClientSideRowModel))
            throw new Error('Detail source rows require stable identity');
        ids.set(params.sourceIndex, result);
        return result;
    };
    const address = (params: Readonly<RealRowParams<T>>): Readonly<RealRowAddress> => {
        const nodeKey = hierarchy?.getSourceNodeKey(params.sourceIndex);
        if (nodeKey) return snapshotRealRowAddress({ kind: 'node', key: nodeKey });
        if ('kind' in params.address && params.address.kind === 'node')
            return snapshotRealRowAddress(params.address);
        const rowId = id(params);
        return rowId === undefined
            ? Object.freeze({
                  kind: 'source',
                  sourceIndex: params.sourceIndex,
                  dataEpoch: identity().getDataEpoch(),
              })
            : Object.freeze({ rowId });
    };
    const read = (rank: number): Readonly<RealRowParams<T>> | undefined => {
        if (candidate.heightSourceTransition?.kind === 'empty') return undefined;
        if (!Number.isSafeInteger(rank) || rank < 0 || rank >= candidate.rowCount) return undefined;
        if (hierarchy) {
            const node = hierarchy.getDisplayedRowNode(rank);
            if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData)) return undefined;
            id({
                kind: 'data',
                data: node.data,
                sourceIndex: node.sourceIndex,
                dataVersion: rows.getDataVersion(),
            });
            return Object.freeze({
                kind: 'data',
                data: node.data,
                sourceIndex: node.sourceIndex,
                dataVersion: rows.getDataVersion(),
                address: snapshotRealRowAddress({ kind: 'node', key: node.key }),
            });
        }
        const params = candidate.getHeightRow
            ? candidate.getHeightRow(rank)
            : (():
                  | { kind: 'data'; data: T; sourceIndex: number; dataVersion: number }
                  | undefined => {
                  const sourceIndex = rows.getSourceIndex(rank);
                  const data =
                      sourceIndex === undefined ? undefined : rows.getSourceRow(sourceIndex);
                  return data === undefined || sourceIndex === undefined
                      ? undefined
                      : {
                            kind: 'data' as const,
                            data,
                            sourceIndex,
                            dataVersion: rows.getDataVersion(),
                        };
              })();
        if (!params) return undefined;
        const rowId = id(params);
        const rowAddress =
            rowId !== undefined
                ? { rowId }
                : rows === input.acceptedRows || candidate.heightIdentity
                  ? {
                        kind: 'source' as const,
                        sourceIndex: params.sourceIndex,
                        dataEpoch: identity().getDataEpoch(),
                    }
                  : { displayIndex: rank };
        return Object.freeze({ ...params, address: Object.freeze(rowAddress) });
    };
    let clientRanks: Map<number, number> | undefined;
    const rankOf = (sourceIndex: number): number | undefined => {
        if (hierarchy) return hierarchy.getSourceDisplayIndex(sourceIndex);
        if (
            !candidate.getHeightRow &&
            rows === input.acceptedRows &&
            !candidate.heightSourceTransition
        )
            return rows.getDisplayIndex(sourceIndex);
        if (rows instanceof ClientSideRowModel && candidate.getHeightRow) {
            if (!clientRanks) {
                clientRanks = new Map();
                for (let rank = 0; rank < candidate.rowCount; rank++) {
                    const params = candidate.getHeightRow(rank);
                    if (params) clientRanks.set(params.sourceIndex, rank);
                }
            }
            return clientRanks.get(sourceIndex);
        }
        const rank =
            sourceIndex -
            (candidate.state.pagination.enabled
                ? candidate.state.pagination.page * candidate.state.pagination.pageSize
                : 0);
        return rank >= 0 && rank < candidate.rowCount ? rank : undefined;
    };
    let clientIds: Map<string, number> | undefined;
    const sourceOfId = (rowId: string): number | undefined => {
        if (candidate.heightIdentity || rows === input.acceptedRows || hierarchy)
            return identity().getSourceIndexById(rowId);
        if (!(rows instanceof ClientSideRowModel)) return rows.getSourceIndexById(rowId);
        if (!clientIds) {
            clientIds = new Map();
            for (let sourceIndex = 0; sourceIndex < rows.getSourceRowCount(); sourceIndex++) {
                const data = rows.getSourceRow(sourceIndex)!;
                const key = input.key(
                    { kind: 'data', data, sourceIndex, dataVersion: rows.getDataVersion() },
                    rows,
                );
                if (typeof key === 'string') {
                    if (clientIds.has(key)) throw new Error('Duplicate detail source identity');
                    clientIds.set(key, sourceIndex);
                }
            }
        }
        return clientIds.get(rowId);
    };
    return {
        owner: input.owner,
        count: candidate.rowCount,
        read,
        address,
        reuseAccepted: candidate.heightDetailDemand === true,
        resolve: (target, witness): ReturnType<DetailProjection<T>['resolve']> => {
            if (candidate.heightSourceTransition?.kind === 'empty') return undefined;
            let sourceIndex: number | undefined;
            let rank: number | undefined;
            if (target.kind === 'node') {
                if (!hierarchy) return undefined;
                const state = hierarchy.getState();
                if (
                    state.mode !== target.key.mode ||
                    state.columns.length !== target.key.columns.length ||
                    state.columns.some((key, index) => key !== target.key.columns[index])
                )
                    return undefined;
                rank = hierarchy.getNodeDisplayIndex(target.key);
                if (rank !== undefined) {
                    const params = read(rank);
                    return params ? { params, rank, sourceIndex: params.sourceIndex } : undefined;
                }
                if (target.key.kind === 'data')
                    sourceIndex =
                        target.key.dataIdentity.kind === 'stable'
                            ? hierarchy
                                  .getIdentity()
                                  .getSourceIndexById(target.key.dataIdentity.rowId)
                            : target.key.dataIdentity.dataEpoch ===
                                hierarchy.getIdentity().getDataEpoch()
                              ? target.key.dataIdentity.sourceIndex
                              : undefined;
                else {
                    const handle = hierarchy.getBranchHandle(target.key);
                    sourceIndex =
                        handle === undefined ? undefined : hierarchy.getHeightSourceIndex(handle);
                }
            } else if (target.kind === 'source') {
                if (
                    (!candidate.heightIdentity && rows !== input.acceptedRows) ||
                    target.dataEpoch !== identity().getDataEpoch()
                )
                    return undefined;
                sourceIndex = target.sourceIndex;
            } else sourceIndex = sourceOfId(target.rowId) ?? witness?.sourceIndex;
            if (sourceIndex === undefined) return undefined;
            rank = rankOf(sourceIndex);
            const data = rows.getSourceRow(sourceIndex);
            if (data === undefined) return witness ? { sourceIndex, rank } : undefined;
            const params = Object.freeze({
                kind: 'data' as const,
                data,
                sourceIndex,
                dataVersion: rows.getDataVersion(),
                address: target,
            });
            id(params);
            if (target.kind === undefined && id(params) !== target.rowId) return undefined;
            return { sourceIndex, rank, params };
        },
        range: (geometry): { first: number; last: number } => {
            const visible = input.viewport.getRowRange(candidate.rowCount, geometry);
            // Reads of in-memory rows have no side effects. Source-backed and remote rows keep
            // the exact range, because reading beyond the viewport could request data.
            if (!inMemory || visible.last < visible.first) return visible;
            const room = Math.floor(
                (DETAIL_DEMAND_CAPACITY - (visible.last - visible.first + 1)) / 2,
            );
            const margin = Math.max(0, Math.min(DETAIL_DEMAND_MARGIN, room));
            return {
                first: Math.max(0, visible.first - margin),
                last: Math.min(candidate.rowCount - 1, visible.last + margin),
            };
        },
        context: input.context,
        fingerprint: input.fingerprint,
        dataVersion: (): number => rows.getDataVersion(),
    };
}
