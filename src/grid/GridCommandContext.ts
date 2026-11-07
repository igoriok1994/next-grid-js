import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { PreparedColumnTransaction } from '../model/ColumnModel';
import type { FocusChange } from '../model/FocusModel';
import type { SelectionChange } from '../model/SelectionModel';
import type { DatasourceState } from '../data/remote/RemoteTypes';
import type { GridStateChange } from './GridStateModel';
import type { DataRowHeightParams } from '../types/layout';
import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { SourceRowModel } from '../model/RowModel';
import type { SourceHeightContext } from '../model/SourceRowHeights';
import type {
    CellValueChangeRecord,
    GridEventSource,
    GridState,
    HistoryChangedEvent,
    LegacyGridState,
    RowTransactionResult,
    ValueChangeOrigin,
} from '../types';

export interface PreparedFullWidthKinds {
    readonly ranks: Iterable<number>;
    readonly sourceIndices?: Iterable<number>;
    has(displayIndex: number): boolean;
}

export interface PreparedPresentationCommit {
    (): void;
    readonly fullWidth?: Readonly<PreparedFullWidthKinds>;
}

/** One command-owned publication witness, never a second source or scheduler. */
export interface SourceHeightTransition {
    readonly kind: 'page' | 'empty';
    getCommittedContext(): Readonly<SourceHeightContext> | null;
}

export interface GridPresentationCandidate<T extends object> {
    readonly state: Readonly<LegacyGridState>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly rowCount: number;
    readonly totalRowCount: number;
    readonly sourceRowCount: number | null;
    readonly eligibleRowCount?: number | null;
    readonly getHeightRow?: (index: number) => Readonly<DataRowHeightParams<T>> | undefined;
    readonly detailExpansion?: ReadonlySet<string>;
    readonly heightHierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>;
    readonly heightOwner?: object;
    readonly heightReserveKeys?: ReadonlySet<string>;
    readonly heightInvalidation?: { assertCanCommit(): void; accept(): void };
    readonly heightHandles?: ReadonlySet<number> | true;
    readonly heightIndices?: ReadonlySet<number>;
    readonly heightSourceModel?: SourceRowModel<T>;
    readonly heightSourceTransition?: Readonly<SourceHeightTransition>;
    readonly heightDemand?: boolean;
    readonly heightReset?: ReadonlySet<number> | true;
    readonly heightValues?: ReadonlyMap<number, number>;
    readonly fullWidthValues?: ReadonlyMap<number, boolean>;
    readonly heightRepair?: boolean;
}

export interface PreparedPresentation<T extends object> extends GridPresentationCandidate<T> {
    readonly commit?: () => void;
    readonly fullWidth?: Readonly<PreparedFullWidthKinds>;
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
    readonly detail?: Readonly<{
        state: import('../types/layout').DetailState;
        previousState: import('../types/layout').DetailState;
    }>;
}

export interface GridFinishMutationContext<T extends object> extends Omit<
    GridMutationContext<T>,
    'committedVersion' | 'datasource'
> {
    // Preserve evaluation of the former positional state expression during migration.
    readonly state: Readonly<LegacyGridState>;
    readonly resetScrollTop?: boolean;
}
