import type {
    PivotConfig,
    PivotResultNode,
    PivotResultRowAddress,
    PivotResultRowKey,
    PivotExpansionState,
    SortModel,
    AggregateValue,
} from '../../types';
import { HierarchyIndex, type HierarchyIndexEntry } from '../hierarchy/HierarchyIndex.ts';
import { getPivotNodeId, getPivotNodeLevel, comparePivotSegments } from './PivotKey.ts';
import type {
    PivotBaseToken,
    PivotResultIndex,
    PreparedPivotAggregates,
    PreparedPivotSchema,
} from './PivotTypes';

type Address = Readonly<PivotResultRowAddress>;
type RowKind = PivotResultRowKey['totalKind'];
type ResultRecord = Readonly<Omit<PivotResultNode, 'displayIndex' | 'expanded'>>;
const emptyChildren: readonly Address[] = Object.freeze([]);

export function createPivotResultIndex(
    config: Readonly<PivotConfig>,
    schema: Readonly<PreparedPivotSchema>,
    aggregates: Readonly<PreparedPivotAggregates>,
    base: Readonly<PivotBaseToken>,
): Readonly<PivotResultIndex> {
    return buildPivotResultIndex(config, schema, aggregates, base).index;
}

export function buildPivotResultIndex(
    config: Readonly<PivotConfig>,
    schema: Readonly<PreparedPivotSchema>,
    aggregates: Readonly<PreparedPivotAggregates>,
    base: Readonly<PivotBaseToken>,
): { readonly index: Readonly<PivotResultIndex>; readonly count: number; dispose(): void } {
    const entries: HierarchyIndexEntry<never>[] = [];
    const groups = new Map<string, number>();
    const handles = new Map<string, number>();
    const addresses = new Map<number, Address>();
    const siblings = new Map<number | null, Address[]>();
    const values = new Map<number, PivotResultNode['values']>();

    function add(path: readonly string[], totalKind: RowKind, parentHandle: number | null): number {
        const key = Object.freeze({
            dataEpoch: base.dataEpoch,
            schemaKey: schema.schemaKey,
            groupPath: path,
            totalKind,
        });
        const address: Address = Object.freeze({ kind: 'pivotResult', key });
        const handle = entries.length + 1;
        const siblingsOfRow = siblings.get(parentHandle) ?? [];
        const node = {
            handle,
            parentHandle,
            siblingIndex: siblingsOfRow.length,
            segment: path.at(-1) ?? '',
        };
        entries.push({
            node:
                totalKind === 'none'
                    ? { ...node, kind: 'group', label: '' }
                    : { ...node, kind: 'aggregate', totalKind },
        });
        siblingsOfRow.push(address);
        siblings.set(parentHandle, siblingsOfRow);
        addresses.set(handle, address);
        handles.set(getPivotNodeId(key), handle);
        values.set(handle, aggregates.getValues(path, totalKind));
        return handle;
    }

    if (!config.rowGroupColumns.length) add(Object.freeze([]), 'none', null);
    else {
        for (const { path } of aggregates.groups) {
            const parent = path.length === 1 ? null : groups.get(JSON.stringify(path.slice(0, -1)));
            if (parent === undefined) throw new Error('Missing pivot result group parent');
            groups.set(JSON.stringify(path), add(path, 'none', parent));
        }
        if (config.groupTotals) {
            for (const { path } of aggregates.groups) {
                const handle = groups.get(JSON.stringify(path))!;
                entries[handle - 1] = {
                    ...entries[handle - 1],
                    totalHandle: add(path, 'groupTotal', handle),
                };
            }
        }
        if (config.columnTotals) add(Object.freeze([]), 'grandTotal', null);
    }

    const records = new Map<number, ResultRecord>();
    const children = new Map<number | null, readonly Address[]>(
        [...siblings].map(([parent, items]) => [parent, Object.freeze(items)]),
    );
    for (const { node } of entries) {
        const address = addresses.get(node.handle)!;
        const parent = node.parentHandle === null ? null : addresses.get(node.parentHandle)!;
        const level = getPivotNodeLevel(address.key);
        records.set(
            node.handle,
            Object.freeze({
                kind: 'pivotResult',
                address,
                nodeId: getPivotNodeId(address.key),
                level,
                parent,
                availability: 'loaded',
                revision: 0,
                childCount: Object.freeze({
                    kind: 'final',
                    count: children.get(node.handle)?.length ?? 0,
                }),
                values: values.get(node.handle)!,
            }),
        );
    }
    return ownResultIndex(new HierarchyIndex(entries), handles, records, children);
}

function ownResultIndex(
    topology: HierarchyIndex<never>,
    handles: Map<string, number>,
    records: Map<number, ResultRecord>,
    children: Map<number | null, readonly Address[]>,
    ownership = { references: 0 },
): { readonly index: Readonly<PivotResultIndex>; readonly count: number; dispose(): void } {
    ownership.references++;
    let disposed = false;
    const assertActive = (): void => {
        if (disposed) throw new Error('Pivot result index is disposed');
    };
    const index: Readonly<PivotResultIndex> = Object.freeze({
        *getTotals(): IterableIterator<
            Readonly<{ node: Readonly<PivotResultNode>; rank: number }>
        > {
            assertActive();
            for (const item of topology.getVisibleTotals()) {
                const node = records.get(item.node.handle)!;
                yield Object.freeze({
                    node: Object.freeze({ ...node, displayIndex: item.rank, expanded: false }),
                    rank: item.rank,
                });
            }
        },
        fork(): Readonly<PivotResultIndex> {
            assertActive();
            return ownResultIndex(topology, handles, records, children, ownership).index;
        },
        project(
            expansion: Readonly<PivotExpansionState>,
            sort: SortModel,
        ): Readonly<PivotResultIndex> {
            assertActive();
            const next = topology.fork();
            try {
                const overrides = new Map(
                    expansion.overrides.map((item) => [
                        JSON.stringify(item.groupPath),
                        item.expanded,
                    ]),
                );
                const policy = next.prepareExpansionPolicy((node) => {
                    const record = records.get(node.handle)!;
                    if (record.childCount.count <= 0) return false;
                    // Most queries carry no overrides; skip the per-record path encoding then.
                    const override = overrides.size
                        ? overrides.get(JSON.stringify(record.address.key.groupPath))
                        : undefined;
                    return (
                        override ??
                        (expansion.defaultExpandedDepth === 'all' ||
                            record.level < expansion.defaultExpandedDepth)
                    );
                });
                if (policy) next.commitPrepared(policy);
                const order = next.prepareSiblingOrder((a, b) => {
                    const left = records.get(a.handle)!;
                    const right = records.get(b.handle)!;
                    if (
                        left.address.key.totalKind === 'grandTotal' ||
                        right.address.key.totalKind === 'grandTotal'
                    )
                        return left.address.key.totalKind === right.address.key.totalKind
                            ? 0
                            : left.address.key.totalKind === 'grandTotal'
                              ? 1
                              : -1;
                    for (const item of sort) {
                        const result = compareScalar(
                            left.values[item.colId],
                            right.values[item.colId],
                            item.direction === 'desc',
                        );
                        if (result) return result;
                    }
                    return comparePivotSegments(
                        left.address.key.groupPath.at(-1) ?? 'null',
                        right.address.key.groupPath.at(-1) ?? 'null',
                    );
                });
                if (order) next.commitPrepared(order);
                return ownResultIndex(next, handles, records, children).index;
            } catch (error) {
                next.destroy();
                throw error;
            }
        },
        has(address: Address): boolean {
            assertActive();
            return handles.has(getPivotNodeId(address.key));
        },
        getNode(address: Address): Readonly<PivotResultNode> | undefined {
            assertActive();
            const handle = handles.get(getPivotNodeId(address.key));
            return handle === undefined
                ? undefined
                : Object.freeze({
                      ...records.get(handle)!,
                      displayIndex: topology.getRank(handle) ?? -1,
                      expanded: topology.isExpanded(handle),
                  });
        },
        dispose(): void {
            if (disposed) return;
            disposed = true;
            if (--ownership.references === 0) topology.destroy();
        },
        getVisibleCount(): number {
            assertActive();
            return topology.getVisibleCount();
        },
        getAt(rank: number): Readonly<PivotResultNode> | undefined {
            assertActive();
            if (!Number.isSafeInteger(rank) || rank < 0) return undefined;
            const node = topology.getAt(rank);
            if (!node || node.kind === 'sparse') return undefined;
            return Object.freeze({
                ...records.get(node.handle)!,
                displayIndex: rank,
                expanded: topology.isExpanded(node.handle),
            });
        },
        getRank(address: Address): number | undefined {
            assertActive();
            const handle = handles.get(getPivotNodeId(address.key));
            return handle === undefined ? undefined : topology.getRank(handle);
        },
        getChildren(parent: Address | null): readonly Address[] {
            assertActive();
            const handle = parent === null ? null : handles.get(getPivotNodeId(parent.key));
            return handle === undefined ? emptyChildren : (children.get(handle) ?? emptyChildren);
        },
    });
    return {
        index,
        count: records.size,
        dispose(): void {
            index.dispose();
        },
    };
}

function compareScalar(
    a: AggregateValue | undefined,
    b: AggregateValue | undefined,
    desc: boolean,
): number {
    const blankA = a === null || a === undefined;
    const blankB = b === null || b === undefined;
    if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
    const type = (value: AggregateValue): number =>
        typeof value === 'boolean' ? 0 : typeof value === 'number' ? 1 : 2;
    const order = type(a) - type(b) || (a < b ? -1 : a > b ? 1 : 0);
    return desc ? -order : order;
}
