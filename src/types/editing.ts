import type { ValueGetterParams } from './columns';
import type { CellAddress } from './interaction';
import type { GridApi } from './options';
import type { RowTransactionResult } from './rows';

export type ValueChangeOrigin =
    | 'edit'
    | 'paste'
    | 'cut'
    | 'delete'
    | 'fill'
    | 'api'
    | 'undo'
    | 'redo';

export interface CellEditParams<T extends object> extends ValueGetterParams<T> {
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly dataEpoch: string;
    readonly origin: ValueChangeOrigin;
}

export interface ValueChangeParams<T extends object> extends CellEditParams<T> {
    readonly oldValue: unknown;
    readonly newValue: unknown;
}

export interface CellEditorParams<T extends object> extends CellEditParams<T> {
    readonly value: unknown;
    readonly document: Document;
    readonly api: GridApi<T>;
}

export interface CellEditorInstance {
    readonly element: HTMLElement;
    getValue(): unknown;
    destroy(): void;
    mount?(): void;
    start?(): void;
    focus?(): void;
    validate?(value: unknown): string | null;
    commit?(): void;
    cancel?(): void;
}

export interface CellValueChange {
    readonly cell: Readonly<CellAddress>;
    readonly newValue: unknown;
}

export interface CellMutationOptions {
    readonly origin?: ValueChangeOrigin;
    readonly dataEpoch?: string;
    readonly modelVersion?: number;
}

export interface CellValueChangeRecord {
    readonly previousRowId: string;
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly colId: string;
    readonly oldValue: unknown;
    readonly newValue: unknown;
}

export type CellMutationResult =
    | {
          readonly status: 'applied' | 'requested' | 'unchanged';
          readonly changes: readonly Readonly<CellValueChangeRecord>[];
      }
    | {
          readonly status: 'invalid' | 'readonly' | 'unavailable';
          readonly index: number;
          readonly message: string;
      }
    | { readonly status: 'stale' };

export interface EditSession {
    readonly token: number;
    readonly rowId: string;
    readonly colId: string;
    readonly sourceIndex: number;
    readonly displayIndex: number;
    readonly dataEpoch: string;
    readonly modelVersion: number;
    readonly initialValue: unknown;
    readonly validationMessage: string | null;
}

export type EditSessionChangeReason =
    | 'start'
    | 'cancel'
    | 'commit'
    | 'validation'
    | 'stale'
    | 'dataChange'
    | 'columnChange'
    | 'focusChange'
    | 'recycle'
    | 'error';

export interface ClipboardOptions {
    readonly copyMode?: 'formatted' | 'raw';
    readonly maxCells?: number;
    readonly maxTextLength?: number;
}

export interface ClipboardCopyOptions {
    readonly raw?: boolean;
}

export interface HistoryOptions {
    readonly maxEntries?: number;
    readonly maxRows?: number;
    readonly maxCells?: number;
}

export interface FillOptions {
    readonly maxCells?: number;
    readonly showHandle?: boolean;
}

export interface FillRange {
    readonly start: Readonly<CellAddress>;
    readonly end: Readonly<CellAddress>;
}

export interface HistoryState {
    readonly enabled: boolean;
    readonly undoCount: number;
    readonly redoCount: number;
    readonly retainedRows: number;
    readonly retainedCells: number;
    readonly version: number;
}

export type HistoryResult =
    | {
          readonly status: 'applied';
          readonly direction: 'undo' | 'redo';
          readonly transaction: Readonly<RowTransactionResult>;
      }
    | { readonly status: 'empty' | 'disabled' };
