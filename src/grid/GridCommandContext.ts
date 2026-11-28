import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { PreparedColumnTransaction } from '../model/ColumnModel';
import type { FocusChange } from '../model/FocusModel';
import type { SelectionChange, ResultSelectionChange } from '../model/SelectionModel';
import type { DatasourceState } from '../data/remote/RemoteTypes';
import type { GridStateChange } from './GridStateModel';
import type { DataRowHeightParams } from '../types/layout';
import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { SourceRowModel, OwnedRowModel } from '../model/RowModel';
import type { SourceHeightContext } from '../model/SourceRowHeights';
import type { RowIdentityModel } from '../model/RowIdentityModel';
import type { PreparedDetailChange } from './GridDetailController';
import type { DetailState } from '../types/layout';
import type { PreparedPinnedRowsCommit } from './GridPinnedRowsController';
import type { PinnedRowBudget } from '../model/PinnedRowModel';
import type { PivotResultView } from '../data/pivot/PivotResultView';
import type { PreparedSpanChange } from './commands/GridSpanCommands';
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

export interface PreparedPresentationCommit<T extends object = object> {
    (): void;
    readonly rowGeometry?: import('../rendering/RowGeometry').RowGeometry;
    readonly validateSpanCapacity?: (retainedRows: number) => void;
    readonly fullWidth?: Readonly<PreparedFullWidthKinds>;
    readonly detailChange?: PreparedDetailChange | null;
    readonly pinnedRows?: PreparedPinnedRowsCommit<T>;
    readonly pinnedBudget?: Readonly<PinnedRowBudget>;
}

/** One command-owned publication witness, never a second source or scheduler. */
export interface SourceHeightTransition {
    readonly kind: 'page' | 'empty';
    getCommittedContext(): Readonly<SourceHeightContext> | null;
}

export interface GridPresentationCandidate<T extends object> {
    readonly spanRowReserve?: number;
    readonly headerRowCount?: number;
    readonly pivotView?: PivotResultView | null;
    readonly pinnedRows?: PreparedPinnedRowsCommit<T>;
    readonly pinnedRowsIntent?: 'command' | 'external';
    readonly retainPinnedHeights?: boolean;
    readonly state: Readonly<LegacyGridState>;
    readonly layout: Readonly<ColumnLayoutSnapshot<T>>;
    readonly rowCount: number;
    readonly totalRowCount: number;
    readonly sourceRowCount: number | null;
    readonly eligibleRowCount?: number | null;
    readonly getHeightRow?: (index: number) => Readonly<DataRowHeightParams<T>> | undefined;
    readonly detailState?: Readonly<DetailState>;
    readonly detailChange?: PreparedDetailChange;
    readonly heightIdentity?: RowIdentityModel<T>;
    readonly heightRows?: OwnedRowModel<T>;
    /** Set only by commands that cannot change row order, membership, data or callbacks (supplied pins). */
    readonly heightUnchanged?: true;
    readonly heightHierarchy?: ClientHierarchy<T> | RemoteHierarchyView<T>;
    readonly heightOwner?: object;
    readonly heightReserveKeys?: ReadonlySet<string>;
    readonly heightInvalidation?: { assertCanCommit(): void; accept(): void };
    readonly heightHandles?: ReadonlySet<number> | true;
    readonly heightIndices?: ReadonlySet<number>;
    readonly heightSourceModel?: SourceRowModel<T>;
    readonly heightSourceTransition?: Readonly<SourceHeightTransition>;
    readonly heightDemand?: boolean;
    readonly heightDetailDemand?: boolean;
    readonly detailHeightReset?: true | ReadonlySet<string>;
    readonly heightReset?: ReadonlySet<number> | true;
    readonly heightValues?: ReadonlyMap<number, number>;
    readonly fullWidthValues?: ReadonlyMap<number, boolean>;
    readonly heightRepair?: boolean;
}

export interface PreparedPresentation<T extends object> extends GridPresentationCandidate<T> {
    readonly spans?: Readonly<PreparedSpanChange>;
    readonly pinnedBudget?: Readonly<PinnedRowBudget>;
    readonly commit?: () => void;
    readonly fullWidth?: Readonly<PreparedFullWidthKinds>;
    readonly preparedDetail?: PreparedDetailChange | null;
}

export interface GridMutationContext<T extends object> {
    readonly resultSelection?: Readonly<ResultSelectionChange> | null;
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
