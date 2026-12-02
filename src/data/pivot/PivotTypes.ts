import type { ColumnModel } from '../../model/ColumnModel';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { ValueService } from '../../model/ValueService';
import type {
    AggregateDefinition,
    AggregateValue,
    GridState,
    HierarchyKeyValue,
    PivotConfig,
    PivotKeyParams,
    PivotOptions,
    PivotResultColumn,
    PivotResultNode,
    PivotResultRowAddress,
    PivotResultRowKey,
    PivotSchemaIdentity,
    PivotExpansionState,
    SortModel,
    ServerPivotCounts,
} from '../../types';
import type { RemotePivotProjection } from '../remote/RemotePivotStore';

export interface PivotBaseToken {
    readonly owner: object;
    readonly dataEpoch: string;
    readonly sourceRevision: number;
    readonly contextRevision: number;
}

export interface ClientPivotInput<T extends object> {
    readonly rowMode: 'client' | 'direct' | 'infinite' | 'serverSide' | 'viewport';
    readonly treeData: boolean;
    readonly rowModel: ClientSideRowModel<T>;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly options: Readonly<PivotOptions>;
    readonly pivotColumnLimit?: number;
    readonly processing: Readonly<Pick<GridState, 'filters' | 'quickFilter'>>;
    readonly base: Readonly<PivotBaseToken>;
    readonly aggregateFunctions?: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    readonly pivotKeyGetter?: (params: Readonly<PivotKeyParams<T>>) => HierarchyKeyValue;
    readonly runCallback: <R>(work: () => R) => R;
    readonly assertCurrent: () => void;
}

export type PivotSourceColumns<T extends object> = Pick<
    ColumnModel<T>,
    'getColumns' | 'getColumnById' | 'getProcessingIndex'
> &
    Partial<Pick<ColumnModel<T>, 'valueLabels'>>;

export type PivotWorkInput<T extends object> = Omit<ClientPivotInput<T>, 'columnModel'> & {
    readonly columnModel: PivotSourceColumns<T>;
};

export interface PreparedPivotSchema extends PivotSchemaIdentity {
    readonly columns: readonly Readonly<PivotResultColumn>[];
    readonly pivotPaths: readonly (readonly string[])[];
}

export interface PivotResultIndex {
    getTotals(): IterableIterator<Readonly<{ node: Readonly<PivotResultNode>; rank: number }>>;
    fork(): Readonly<PivotResultIndex>;
    project(expansion: Readonly<PivotExpansionState>, sort: SortModel): Readonly<PivotResultIndex>;
    has(address: Readonly<PivotResultRowAddress>): boolean;
    getNode(address: Readonly<PivotResultRowAddress>): Readonly<PivotResultNode> | undefined;
    dispose(): void;
    getVisibleCount(): number;
    getAt(rank: number): Readonly<PivotResultNode> | undefined;
    getRank(address: Readonly<PivotResultRowAddress>): number | undefined;
    getChildren(
        parent: Readonly<PivotResultRowAddress> | null,
    ): readonly Readonly<PivotResultRowAddress>[];
}

export interface PivotAggregateGroup {
    readonly path: readonly string[];
    readonly matchedDescendants: number;
}

export interface PreparedPivotAggregates {
    readonly groups: readonly Readonly<PivotAggregateGroup>[];
    getValues(
        groupPath: readonly string[],
        totalKind: PivotResultRowKey['totalKind'],
    ): Readonly<Record<string, AggregateValue>>;
}

export interface PreparedPivotView {
    readonly config: Readonly<PivotConfig>;
    readonly base: Readonly<PivotBaseToken>;
    readonly schema: Readonly<PreparedPivotSchema>;
    readonly index: Readonly<PivotResultIndex>;
    readonly counts: Readonly<{ source: number; matched: number; resultNodes: number }>;
    readonly work: Readonly<{ keyReads: number; valueReads: number; bucketContributions: number }>;
    assertCanCommit(): void;
    dispose(): void;
}

export interface PreparedRemotePivotView extends Pick<
    PreparedPivotView,
    'config' | 'base' | 'schema' | 'assertCanCommit' | 'dispose'
> {
    readonly remote: Readonly<{
        projection: Readonly<RemotePivotProjection>;
        counts: Readonly<Pick<ServerPivotCounts, 'rootRows' | 'sourceRows' | 'matchingRows'>>;
    }>;
}
