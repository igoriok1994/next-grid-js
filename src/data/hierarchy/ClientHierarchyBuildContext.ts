import type { ClientHierarchyInput } from './ClientHierarchy';
import type { NormalizedColumn } from '../../model/ColumnModel';
import type { ValueService } from '../../model/ValueService';
import type { HierarchyState, HierarchyKeyValue, HierarchyCounts } from './HierarchyTypes';
import type { HierarchyPath } from './HierarchyKey';
import type { HierarchyIndex, HierarchyProjection } from './HierarchyIndex';
import type {
    AggregationService,
    AggregateTopologyNode,
    PreparedAggregates,
} from './AggregationService';
import type { PaginationProjection } from '../client/ClientSidePagination';
import type { PinnedTotalsProjection } from './PinnedTotalsProjection';

export type ActiveState = Exclude<HierarchyState, { mode: 'flat' }>;

export interface GroupRecord {
    readonly handle: number;
    readonly parent: number | null;
    readonly segment: string;
    readonly level: number;
    readonly firstSource: number;
    readonly keyValue: HierarchyKeyValue;
    readonly label: string;
    readonly path: HierarchyPath;
    readonly sourceIndex?: number;
    readonly children: Map<string, number>;
    readonly leaves: number[];
    totalHandle?: number;
    eligible: boolean;
}

export interface LeafRecord<T extends object> {
    readonly handle: number;
    readonly parent: number;
    readonly sourceIndex: number;
    readonly rowId: string;
    readonly data: T;
}

export interface Inventory<T extends object> {
    input: Readonly<ClientHierarchyInput<T>>;
    state: Readonly<ActiveState>;
    readonly groups: ReadonlyMap<number, GroupRecord>;
    readonly leaves: ReadonlyMap<number, LeafRecord<T>>;
    readonly sourceLeaves: readonly number[];
    readonly eligibleSourceIndices: ReadonlySet<number> | null;
    readonly visibleChildren: ReadonlyMap<number, readonly number[]>;
    readonly totals: ReadonlyMap<number, number>;
    readonly grandTotal: number | undefined;
    readonly index: HierarchyIndex<T>;
    view: Readonly<HierarchyProjection<T>>;
    unprojectedView?: Readonly<HierarchyProjection<T>>;
    pinnedTotals?: Readonly<PinnedTotalsProjection<T>>;
    readonly service: AggregationService<T>;
    readonly aggregates: Readonly<PreparedAggregates>;
    projection: Readonly<PaginationProjection>;
    counts: Readonly<HierarchyCounts>;
    readonly sourceVersion: number;
    readonly nextHandle: number;
    readonly ownerId: string;
    readonly revision: number;
    readonly keyColumns: readonly Readonly<NormalizedColumn<T>>[];
    readonly keyReader: ValueService<T>['getValue'];
    readonly sourceEpoch: string;
    readonly stableIdentity: boolean;
    readonly aggregateTopology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>;
}

export interface HierarchyStructure<T extends object> {
    readonly input: Readonly<ClientHierarchyInput<T>>;
    readonly state: Readonly<ActiveState>;
    readonly groups: Map<number, GroupRecord>;
    readonly leaves: Map<number, LeafRecord<T>>;
    readonly sourceLeaves: readonly number[];
    readonly visibleChildren: ReadonlyMap<number, readonly number[]>;
    readonly eligible: ReadonlySet<number> | null;
    readonly eligibleRows: number;
    readonly leafOrder: readonly number[];
    readonly nextHandle: number;
    readonly keyColumns: readonly Readonly<NormalizedColumn<T>>[];
    readonly sourceRemap: ReadonlyMap<number, number>;
}

export function sameStrings(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function invoke<T extends object, R>(
    input: Readonly<ClientHierarchyInput<T>>,
    work: () => R,
): R {
    return input.runCallback ? input.runCallback(work) : work();
}

export function findGroup(
    groups: ReadonlyMap<number, GroupRecord>,
    path: readonly string[],
): number | undefined {
    let group = groups.get(0)!;
    for (const segment of path) {
        const handle = group.children.get(segment);
        if (handle === undefined) return undefined;
        group = groups.get(handle)!;
    }
    return group.handle;
}
