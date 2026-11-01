export interface RowDataUpdate<T extends object> {
    readonly rowId: string;
    readonly data: T;
}

export interface RowDataTransaction<T extends object> {
    readonly add?: readonly T[];
    readonly update?: readonly RowDataUpdate<T>[];
    readonly remove?: readonly string[];
    /** Source-order insertion position after removals; omitted means append. */
    readonly addIndex?: number;
}

export interface RowDataChange {
    readonly rowId: string;
    readonly sourceIndex: number;
}

export interface RowDataUpdateResult extends RowDataChange {
    readonly previousRowId: string;
    readonly previousSourceIndex: number;
}

export interface RowTransactionResult {
    readonly status: 'applied' | 'unchanged';
    readonly previousDataEpoch: string;
    readonly dataEpoch: string;
    readonly added: readonly Readonly<RowDataChange>[];
    readonly updated: readonly Readonly<RowDataUpdateResult>[];
    readonly removed: readonly Readonly<RowDataChange>[];
}

export type AsyncRowTransactionCancelReason = 'dataEpochChanged' | 'destroy';

export type AsyncRowTransactionResult =
    | {
          readonly status: 'applied' | 'unchanged';
          readonly batchId: number;
          readonly transaction: Readonly<RowTransactionResult>;
      }
    | {
          readonly status: 'cancelled';
          readonly batchId: number;
          readonly reason: AsyncRowTransactionCancelReason;
      };

export interface RowNode<T extends object = Record<string, unknown>> {
    id: string;
    data: T;
    displayIndex: number;
    sourceIndex: number;
}

export interface RowSource<T extends object = Record<string, unknown>> {
    getRowCount(): number;
    getRow(index: number): T | undefined;
    getRowId?(row: T, index: number): string;
    getRowIndexById?(rowId: string): number | undefined;
}

export type RowAddress =
    | { readonly displayIndex: number; readonly rowId?: never }
    | { readonly rowId: string; readonly displayIndex?: never };

/** Persistent membership never uses a display rank; generated indices are epoch-local. */
export type SourceRowAddress =
    | { readonly rowId: string; readonly displayIndex?: never; readonly kind?: never }
    | {
          readonly kind: 'source';
          readonly sourceIndex: number;
          readonly dataEpoch: string;
          readonly rowId?: never;
          readonly displayIndex?: never;
      };

export type RowIdentityStrategy<T extends object> =
    | { getRowId: (row: T, sourceIndex: number) => string; rowKey?: never; generateRowId?: never }
    | { getRowId?: never; rowKey: string | readonly string[]; generateRowId?: never }
    | { getRowId?: never; rowKey?: never; generateRowId: 'uuid' | 'index' };
