import { RemoteRowModel } from './RemoteRowModel.ts';
import { ViewportRowModel } from './ViewportRowModel.ts';
import type { OwnedRowModel, SourceRowModel } from './RowModel';

export type AsyncRowModel<T extends object> = RemoteRowModel<T> | ViewportRowModel<T>;

export function isAsyncRowModel<T extends object>(
    rows: OwnedRowModel<T>,
): rows is SourceRowModel<T> & AsyncRowModel<T> {
    return rows instanceof RemoteRowModel || rows instanceof ViewportRowModel;
}
