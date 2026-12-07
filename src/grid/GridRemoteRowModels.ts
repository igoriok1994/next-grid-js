import type { NormalizedGridOptions } from './GridOptionsModel';
import type { SourceRowModel } from '../model/RowModel';
import { InfiniteRowModel, ServerSideRowModel } from '../model/RemoteRowModel.ts';
import { ViewportRowModel } from '../model/ViewportRowModel.ts';
import { getRowKeyId } from '../model/RowIdentityModel.ts';
import type { NormalizedHierarchyOptions } from '../data/hierarchy/HierarchyNormalization';

/** The infinite, server-side and viewport row models; the remote module provides this factory. */
export function createRemoteRowModel<T extends object>(
    options: NormalizedGridOptions<T>,
    onChange: () => void,
    runCallback: <R>(work: () => R) => R = (work): ReturnType<typeof work> => work(),
    hierarchy?: Readonly<NormalizedHierarchyOptions<T>>,
    initiallyEmpty = false,
): SourceRowModel<T> {
    if (options.rowMode === 'client' || options.rowMode === 'direct')
        throw new Error('Remote row models require infinite, serverSide or viewport rows');
    const identity = options.rowIdentity;
    const identityGetter =
        identity?.kind === 'key'
            ? (row: T): string => getRowKeyId(row, identity.keys)
            : identity?.kind === 'getter'
              ? identity.getRowId
              : undefined;
    const getRowId = identityGetter
        ? (row: T, index: number): string => runCallback(() => identityGetter(row, index))
        : undefined;
    if (options.rowMode === 'viewport')
        return new ViewportRowModel({
            ...options.viewportOptions,
            datasource: options.viewportDatasource,
            getRowId,
            onChange,
        });
    const Model = options.rowMode === 'infinite' ? InfiniteRowModel<T> : ServerSideRowModel<T>;
    const rowHeights =
        options.variableRowHeights === false && !options.getFullWidth && !options.detail
            ? undefined
            : {
                  ...options.rowHeightBounds,
                  estimate: options.rowHeight,
              };
    if (options.rowMode === 'serverSide' && hierarchy?.mode === 'group')
        return new ServerSideRowModel(
            {
                ...options.remoteOptions,
                rowHeights,
                datasource: options.datasource,
                getRowId,
                onChange,
                initiallyEmpty,
                valueCols: hierarchy.state.valueColumns,
                aggregationScope: hierarchy.state.aggregationScope,
                groupTotals: hierarchy.state.groupTotals,
                grandTotal: hierarchy.state.grandTotal,
            },
            {
                rowGroupCols: hierarchy.state.columns,
                aggregateNames: new Set(Object.keys(hierarchy.aggregateFunctions)),
                expansion: hierarchy.state.expansion,
            },
        );
    return new Model({
        ...options.remoteOptions,
        rowHeights,
        datasource: options.datasource,
        getRowId,
        onChange,
        initiallyEmpty,
    });
}
