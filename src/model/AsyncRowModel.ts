import type { RemoteRowModel } from './RemoteRowModel';
import type { ViewportRowModel } from './ViewportRowModel';
import type { OwnedRowModel, SourceRowModel } from './RowModel';

// The remote and viewport row models come from the remote module. The core tells them apart by
// their `kind`, so it never imports their classes.

export type AsyncRowModel<T extends object> = RemoteRowModel<T> | ViewportRowModel<T>;

const kindOf = (rows: unknown): unknown => (rows as { readonly kind?: unknown } | null)?.kind;

/** Infinite or server-side rows. */
export function isRemoteRowModel<T extends object>(
    rows: OwnedRowModel<T> | null | undefined,
): rows is SourceRowModel<T> & RemoteRowModel<T> {
    const kind = kindOf(rows);
    return kind === 'infinite' || kind === 'serverSide';
}

export function isViewportRowModel<T extends object>(
    rows: OwnedRowModel<T> | null | undefined,
): rows is SourceRowModel<T> & ViewportRowModel<T> {
    return kindOf(rows) === 'viewport';
}

export function isAsyncRowModel<T extends object>(
    rows: OwnedRowModel<T>,
): rows is SourceRowModel<T> & AsyncRowModel<T> {
    const kind = kindOf(rows);
    return kind === 'infinite' || kind === 'serverSide' || kind === 'viewport';
}
