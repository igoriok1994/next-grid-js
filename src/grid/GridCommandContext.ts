import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { PreparedColumnTransaction } from '../model/ColumnModel';
import type { FocusChange } from '../model/FocusModel';
import type { SelectionChange } from '../model/SelectionModel';
import type { DatasourceState } from '../data/remote/RemoteTypes';
import type { GridStateChange } from './GridStateModel';
import type {
    CellValueChangeRecord,
    GridEventSource,
    GridState,
    HistoryChangedEvent,
    LegacyGridState,
    RowTransactionResult,
    ValueChangeOrigin,
} from '../types';

export interface GridPresentationCandidate<T extends object> {
    readonly state: Readonly<LegacyGridState>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly rowCount: number;
    readonly totalRowCount: number;
    readonly sourceRowCount: number | null;
    readonly eligibleRowCount?: number | null;
}

export interface PreparedPresentation<T extends object> extends GridPresentationCandidate<T> {
    readonly commit?: () => void;
}

export interface GridMutationContext<T extends object> {
    readonly source: GridEventSource;
    readonly change?: GridStateChange | null;
    readonly columns?: PreparedColumnTransaction<T> | null;
    readonly previousState?: Readonly<GridState>;
    readonly rowMutation?: boolean;
    readonly presentation?: Readonly<PreparedPresentation<T>>;
    readonly selection?: Readonly<SelectionChange> | null;
    readonly focus?: Readonly<FocusChange> | null;
    readonly committedVersion?: number;
    readonly rowTransaction?: Readonly<RowTransactionResult>;
    readonly cellChanges?: Readonly<{
        origin: ValueChangeOrigin;
        changes: readonly Readonly<CellValueChangeRecord>[];
    }>;
    readonly historyReason?: HistoryChangedEvent['reason'];
    readonly datasource?: Readonly<DatasourceState>;
}

export interface GridFinishMutationContext<T extends object> extends Omit<
    GridMutationContext<T>,
    'committedVersion' | 'datasource'
> {
    // Preserve evaluation of the former positional state expression during migration.
    readonly state: Readonly<LegacyGridState>;
    readonly resetScrollTop?: boolean;
}
