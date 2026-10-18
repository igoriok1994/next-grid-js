import type { NormalizedGridOptions } from './GridOptionsModel';
import { ClientSideRowModel, DirectRowModel, type OwnedRowModel } from '../model/RowModel.ts';
import { InfiniteRowModel, ServerSideRowModel } from '../model/RemoteRowModel.ts';
import { ViewportRowModel } from '../model/ViewportRowModel.ts';
import { getRowKeyId } from '../model/RowIdentityModel.ts';

export function createGridRowModel<T extends object>(
    options: NormalizedGridOptions<T>,
    onChange: () => void,
    runCallback: <R>(work: () => R) => R = (work): ReturnType<typeof work> => work(),
): OwnedRowModel<T> {
    if (options.rowMode === 'client')
        return new ClientSideRowModel(options.rowData, options.getRowId);
    if (options.rowMode === 'direct')
        return new DirectRowModel(options.rowSource, options.getRowId);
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
    return new Model({
        ...options.remoteOptions,
        datasource: options.datasource,
        getRowId,
        onChange,
    });
}
