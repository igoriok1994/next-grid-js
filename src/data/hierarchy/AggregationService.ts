import {
    assertAggregateValue,
    copyCallbackValue,
    snapshotAccumulator,
} from './AggregateCallback.ts';
import type { ClientSideRowModel } from '../../model/RowModel';
import type { ColumnModel, NormalizedColumn } from '../../model/ColumnModel';
import type { ValueService } from '../../model/ValueService';
import type {
    AggregateAccumulatorState,
    AggregateContext,
    AggregateDefinition,
    AggregateValue,
    AggregationScope,
    HierarchyBranchKey,
    ValueAggregation,
} from './HierarchyTypes';
import { snapshotHierarchyNodeKey } from './HierarchyKey.ts';
import { snapshotAggregateRegistry } from './HierarchyNormalization.ts';
import {
    addBuiltInAggregate,
    createBuiltInAggregate,
    getBuiltInAggregateValue,
    isBuiltInAggregate,
    mergeBuiltInAggregates,
    subtractBuiltInAggregates,
    type BuiltInAggregate,
    type BuiltInAggregateState,
} from './AggregateBuiltIns.ts';
import {
    getHierarchyStore,
    setHierarchyStore,
    deleteHierarchyStore,
    type HierarchyStore,
} from './HierarchyStore.ts';

export interface AggregateTopologyNode {
    readonly handle: number;
    readonly parentHandle: number | null;
    readonly children: readonly number[];
    readonly sourceIndex?: number;
    readonly aggregate?: boolean;
    readonly getKey: () => Readonly<HierarchyBranchKey> | null;
}
export interface AggregatePreparation<T extends object> {
    readonly rowModel: ClientSideRowModel<T>;
    readonly columnModel: ColumnModel<T>;
    readonly valueService: ValueService<T>;
    readonly topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>;
    readonly valueColumns: readonly Readonly<ValueAggregation>[];
    readonly registry: Readonly<Record<string, Readonly<AggregateDefinition>>>;
    readonly scope: AggregationScope;
    readonly eligibleSourceIndices: ReadonlySet<number> | null;
    readonly sourceEpoch: string;
    readonly sourceRemap?: ReadonlyMap<number, number>;
    readonly forceValueRefresh?: boolean;
    readonly runCallback?: <R>(work: () => R) => R;
}
export interface PreparedAggregates {
    readonly baseRevision: number;
    readonly nextRevision: number;
    readonly affectedHandles: readonly number[];
    readonly work: Readonly<{
        valueReads: number;
        contributionsUpdated: number;
        groupsComputed: number;
        childStatesVisited: number;
    }>;
    getValues(handle: number): Readonly<Record<string, AggregateValue>> | undefined;
    assertCanCommit(): void;
    commit(): void;
}
interface ResolvedColumn<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly name: string;
    readonly builtin: BuiltInAggregate | null;
    readonly custom: Readonly<AggregateDefinition> | null;
}
interface Contribution<T extends object> {
    readonly data: T;
    readonly eligible: boolean;
    readonly values: readonly unknown[];
    readonly states: readonly (Readonly<BuiltInAggregateState> | null)[];
}
interface ContributionChange<T extends object> {
    readonly before: Contribution<T> | undefined;
    readonly after: Contribution<T> | undefined;
}
interface NodeAggregates {
    readonly values: Readonly<Record<string, AggregateValue>>;
    readonly states: readonly (Readonly<BuiltInAggregateState> | null)[];
    readonly accumulators: readonly (AggregateAccumulatorState | null)[];
}
interface AggregateRecord<T extends object> {
    readonly input: Readonly<AggregatePreparation<T>>;
    readonly columns: readonly ResolvedColumn<T>[];
    readonly topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>;
    readonly groups: HierarchyStore<NodeAggregates> | null;
    readonly contributions: HierarchyStore<Contribution<T>> | null;
    readonly sourceVersion: number;
    readonly sourceCount: number;
    readonly baseRevision: number;
    readonly eligibleSourceRef: ReadonlySet<number> | null;
    readonly sourceHandles: ReadonlyMap<number, number>;
    committed: boolean;
}

export class HierarchyAggregateError extends Error {
    readonly operation = 'aggregate';
    readonly colId: string;
    readonly nodeHandle: number;
    readonly aggregateName: string;
    readonly originalError: unknown;
    constructor(colId: string, nodeHandle: number, aggregateName: string, originalError: unknown) {
        super(
            `Column "${colId}" aggregate "${aggregateName}" at hierarchy node ${nodeHandle} failed: ${originalError instanceof Error ? originalError.message : String(originalError)}`,
        );
        this.name = 'HierarchyAggregateError';
        this.colId = colId;
        this.nodeHandle = nodeHandle;
        this.aggregateName = aggregateName;
        this.originalError = originalError;
    }
}

/** One owner for resolved contributions and prepared immutable aggregate revisions. */
export class AggregationService<T extends object> {
    private revision = 0;
    private preparing = false;
    private destroyed = false;
    private accepted: Readonly<PreparedAggregates> | null = null;
    private records = new WeakMap<Readonly<PreparedAggregates>, AggregateRecord<T>>();

    getVersion(): number {
        return this.revision;
    }

    prepare(
        input: Readonly<AggregatePreparation<T>>,
        previous?: Readonly<PreparedAggregates>,
        affectedPaths?: ReadonlySet<number>,
    ): Readonly<PreparedAggregates> {
        this.assertActive();
        if ((previous ?? null) !== this.accepted)
            throw new Error('Foreign or stale previous aggregate revision');
        this.preparing = true;
        try {
            return this.prepareUnsafe(input, previous, affectedPaths);
        } finally {
            this.preparing = false;
        }
    }

    destroy(): void {
        if (this.preparing) throw new Error('Cannot destroy aggregate owner during preparation');
        this.destroyed = true;
        this.accepted = null;
        this.records = new WeakMap();
    }

    private prepareUnsafe(
        input: Readonly<AggregatePreparation<T>>,
        previous: Readonly<PreparedAggregates> | undefined,
        affectedPaths: ReadonlySet<number> | undefined,
    ): Readonly<PreparedAggregates> {
        const baseRevision = this.revision;
        const old = previous ? this.records.get(previous)! : undefined;
        const eligibleSourceRef = input.eligibleSourceIndices;
        input = Object.freeze({
            rowModel: input.rowModel,
            columnModel: input.columnModel,
            valueService: input.valueService,
            topology: input.topology,
            valueColumns: input.valueColumns,
            registry: input.registry,
            scope: input.scope,
            sourceEpoch: input.sourceEpoch,
            sourceRemap: input.sourceRemap === undefined ? undefined : new Map(input.sourceRemap),
            forceValueRefresh: input.forceValueRefresh,
            runCallback: input.runCallback,
            eligibleSourceIndices:
                old && eligibleSourceRef === old.eligibleSourceRef
                    ? old.input.eligibleSourceIndices
                    : eligibleSourceRef === null
                      ? null
                      : new Set(eligibleSourceRef),
        });
        const columns = invoke(input, () => resolveColumns(input));
        if (input.scope !== 'filtered' && input.scope !== 'all')
            throw new Error('Invalid aggregate scope');
        const configMatches =
            old !== undefined &&
            sameColumns(columns, old.columns) &&
            input.scope === old.input.scope &&
            input.sourceEpoch === old.input.sourceEpoch &&
            input.valueService === old.input.valueService;
        const sourceVersion = input.rowModel.getDataVersion();
        const sourceCount = input.rowModel.getSourceRowCount();
        const sourceCacheValid =
            configMatches &&
            old.input.rowModel.getDataVersion() === old.sourceVersion &&
            input.forceValueRefresh !== true;
        const incremental =
            sourceCacheValid &&
            affectedPaths !== undefined &&
            (sourceCount === old.sourceCount || input.sourceRemap !== undefined);
        const topologyChanged = old !== undefined && input.topology !== old.input.topology;
        const topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>> = columns.length === 0
            ? new Map()
            : incremental && !topologyChanged
              ? old.topology
              : snapshotTopology(input.topology, sourceCount, old?.input.topology, old?.topology);
        const sourceHandles =
            old && topology === old.topology
                ? old.sourceHandles
                : new Map(
                      Array.from(topology.values()).flatMap((node) =>
                          node.sourceIndex === undefined
                              ? []
                              : [[node.sourceIndex, node.handle] as const],
                      ),
                  );
        const remapped =
            incremental &&
            (sourceCount !== old.sourceCount ||
                (input.sourceRemap !== undefined &&
                    !identitySourceRemap(input.sourceRemap, sourceCount)));
        const removedHandles = new Set<number>();
        if (incremental && topologyChanged)
            for (const handle of old.topology.keys())
                if (!topology.has(handle)) removedHandles.add(handle);
        const work = {
            valueReads: 0,
            contributionsUpdated: 0,
            groupsComputed: 0,
            childStatesVisited: 0,
        };
        let contributions = incremental && !remapped ? old.contributions : null;
        let groups = incremental ? old.groups : null;
        let emptyFilteredLeaf: Readonly<NodeAggregates> | undefined;
        let emptyContributionValues: readonly undefined[] | undefined;
        if (
            !incremental &&
            input.scope === 'filtered' &&
            input.eligibleSourceIndices !== null &&
            columns.length > 0 &&
            columns.every(({ builtin }) => builtin !== null)
        ) {
            // Filtered leaves have the same neutral result while source identity stays per row.
            const values = Object.create(null) as Record<string, AggregateValue>;
            const states = columns.map(({ column, builtin }) => {
                const state = createBuiltInAggregate(builtin!);
                values[column.colId] = getBuiltInAggregateValue(state);
                return state;
            });
            emptyFilteredLeaf = Object.freeze({
                values: Object.freeze(values),
                states: Object.freeze(states),
                accumulators: Object.freeze(columns.map(() => null)),
            });
            emptyContributionValues = Object.freeze(columns.map(() => undefined));
        }
        for (const handle of removedHandles) groups = deleteHierarchyStore(groups, handle);
        const requestedPaths = new Set(affectedPaths);
        if (
            incremental &&
            input.scope === 'filtered' &&
            input.eligibleSourceIndices !== old.input.eligibleSourceIndices
        ) {
            for (const [sourceIndex, handle] of sourceHandles) {
                const previousIndex =
                    input.sourceRemap === undefined
                        ? (old.topology.get(handle)?.sourceIndex ?? sourceIndex)
                        : input.sourceRemap.get(sourceIndex);
                const before =
                    previousIndex !== undefined &&
                    (old.input.eligibleSourceIndices === null ||
                        old.input.eligibleSourceIndices.has(previousIndex));
                const after =
                    input.eligibleSourceIndices === null ||
                    input.eligibleSourceIndices.has(sourceIndex);
                if (before !== after) requestedPaths.add(handle);
            }
        }
        const selected =
            columns.length === 0
                ? new Set<number>()
                : incremental
                  ? affectedAggregatePaths(
                        topology,
                        old.topology,
                        requestedPaths,
                        removedHandles,
                        input.sourceRemap,
                    )
                  : new Set(topology.keys());
        const order = postorder(topology, selected);
        const affectedChildren = new Map<number, Set<number>>();
        const addChild = (parent: number | null, handle: number): void => {
            if (parent === null) return;
            const children = affectedChildren.get(parent) ?? new Set<number>();
            children.add(handle);
            affectedChildren.set(parent, children);
        };
        for (const handle of order) {
            const parent = topology.get(handle)!.parentHandle;
            addChild(parent, handle);
            if (incremental) addChild(old.topology.get(handle)?.parentHandle ?? null, handle);
        }
        if (incremental)
            for (const handle of removedHandles)
                addChild(old.topology.get(handle)!.parentHandle, handle);
        const contributionChanges = new Map<number, ContributionChange<T>[]>();
        const needsReducerDeltas = columns.some(
            (column) => column.custom?.accumulator !== undefined,
        );
        const matchedOldSources = new Set<number>();
        // Parent changes are consumed only when collecting custom reducer deltas.
        const changedAncestry =
            needsReducerDeltas && incremental && topologyChanged
                ? changedParentPaths(topology, old.topology)
                : new Set<number>();
        const reusableSource = sourceCacheValid;
        const sourceOrder =
            !incremental || topologyChanged || remapped ? sourceHandles.values() : order;
        for (const handle of sourceOrder) {
            const node = topology.get(handle)!;
            if (node.sourceIndex === undefined) continue;
            const sourceIndex = node.sourceIndex;
            const data = input.rowModel.getSourceRow(sourceIndex);
            if (data === undefined)
                throw new Error('Aggregate topology references an unavailable source row');
            const eligible =
                input.scope === 'all' ||
                input.eligibleSourceIndices === null ||
                input.eligibleSourceIndices.has(sourceIndex);
            const previousSourceIndex = old
                ? input.sourceRemap === undefined
                    ? ((incremental ? old.topology.get(handle)?.sourceIndex : undefined) ??
                      (sourceIndex < old.sourceCount ? sourceIndex : undefined))
                    : input.sourceRemap.get(sourceIndex)
                : undefined;
            if (previousSourceIndex !== undefined) {
                if (
                    previousSourceIndex < 0 ||
                    previousSourceIndex >= old!.sourceCount ||
                    matchedOldSources.has(previousSourceIndex)
                )
                    throw new Error('Invalid or duplicate aggregate source remap');
                matchedOldSources.add(previousSourceIndex);
            }
            const before =
                old && previousSourceIndex !== undefined
                    ? getHierarchyStore(old.contributions, previousSourceIndex)
                    : undefined;
            const cached = reusableSource ? before : undefined;
            let contribution = cached;
            if (!cached || cached.data !== data || cached.eligible !== eligible) {
                const values = eligible
                    ? columns.map(({ column }) => {
                          work.valueReads++;
                          return invoke(input, () =>
                              input.valueService.getValue(column, data, sourceIndex),
                          );
                      })
                    : (emptyContributionValues ?? columns.map(() => undefined));
                contribution = Object.freeze({
                    data,
                    eligible,
                    values: Object.freeze(values),
                    states:
                        !eligible && emptyFilteredLeaf
                            ? emptyFilteredLeaf.states
                            : Object.freeze(
                                  columns.map(({ builtin }, index) =>
                                      builtin
                                          ? eligible
                                              ? addBuiltInAggregate(
                                                    createBuiltInAggregate(builtin),
                                                    values[index],
                                                )
                                              : createBuiltInAggregate(builtin)
                                          : null,
                                  ),
                              ),
                });
                work.contributionsUpdated++;
            }
            if (
                incremental &&
                needsReducerDeltas &&
                (contribution !== before || changedAncestry.has(handle))
            )
                recordContributionChange(
                    contributionChanges,
                    old.topology,
                    topology,
                    previousSourceIndex === undefined
                        ? undefined
                        : old.sourceHandles.get(previousSourceIndex),
                    handle,
                    before,
                    contribution,
                );
            contributions = setHierarchyStore(contributions, sourceIndex, contribution!);
        }
        if (incremental && (topologyChanged || remapped) && needsReducerDeltas)
            for (const [sourceIndex, handle] of old.sourceHandles)
                if (!matchedOldSources.has(sourceIndex))
                    recordContributionChange(
                        contributionChanges,
                        old.topology,
                        topology,
                        handle,
                        undefined,
                        getHierarchyStore(old.contributions, sourceIndex),
                        undefined,
                    );
        for (const handle of order) {
            const node = topology.get(handle)!;
            const previousNode = incremental ? old!.topology.get(handle) : undefined;
            const childListsChanged =
                previousNode !== undefined && previousNode.children !== node.children;
            const beforeChildren = childListsChanged ? new Set(previousNode.children) : undefined;
            const afterChildren = childListsChanged ? new Set(node.children) : undefined;
            const changedChildren = new Set(affectedChildren.get(handle));
            if (childListsChanged) {
                for (const child of previousNode.children)
                    if (!afterChildren!.has(child)) changedChildren.add(child);
                for (const child of node.children)
                    if (!beforeChildren!.has(child)) changedChildren.add(child);
            }
            const own =
                node.sourceIndex === undefined
                    ? undefined
                    : getHierarchyStore(contributions, node.sourceIndex);
            if (
                emptyFilteredLeaf &&
                own?.eligible === false &&
                node.aggregate === false &&
                node.children.length === 0
            ) {
                groups = setHierarchyStore(groups, handle, emptyFilteredLeaf);
                work.groupsComputed++;
                continue;
            }
            const values: Record<string, AggregateValue> = Object.create(null) as Record<
                string,
                AggregateValue
            >;
            const states: (Readonly<BuiltInAggregateState> | null)[] = [];
            const accumulators: (AggregateAccumulatorState | null)[] = [];
            for (let index = 0; index < columns.length; index++) {
                const column = columns[index];
                try {
                    if (column.builtin) {
                        const acceptedState = incremental
                            ? getHierarchyStore(old.groups, handle)?.states[index]
                            : undefined;
                        const invertible =
                            column.builtin === 'sum' ||
                            column.builtin === 'count' ||
                            column.builtin === 'avg';
                        let state =
                            acceptedState && invertible
                                ? acceptedState
                                : (own?.states[index] ?? createBuiltInAggregate(column.builtin));
                        if (acceptedState && invertible) {
                            const beforeOwn =
                                previousNode!.sourceIndex === undefined
                                    ? undefined
                                    : getHierarchyStore(
                                          old!.contributions,
                                          previousNode!.sourceIndex,
                                      )?.states[index];
                            const afterOwn = own?.states[index];
                            if (beforeOwn !== afterOwn) {
                                if (beforeOwn) state = subtractBuiltInAggregates(state, beforeOwn)!;
                                if (afterOwn) state = mergeBuiltInAggregates(state, afterOwn);
                            }
                            for (const child of changedChildren) {
                                work.childStatesVisited++;
                                const before =
                                    beforeChildren === undefined || beforeChildren.has(child)
                                        ? getHierarchyStore(old!.groups, child)?.states[index]
                                        : undefined;
                                const after =
                                    afterChildren === undefined || afterChildren.has(child)
                                        ? getHierarchyStore(groups, child)?.states[index]
                                        : undefined;
                                if (before !== after) {
                                    if (before) state = subtractBuiltInAggregates(state, before)!;
                                    if (after) state = mergeBuiltInAggregates(state, after);
                                }
                            }
                        } else
                            for (const child of node.children) {
                                work.childStatesVisited++;
                                const childState = getHierarchyStore(groups, child)?.states[index];
                                if (!childState)
                                    throw new Error('Missing prepared aggregate child state');
                                state = mergeBuiltInAggregates(state, childState);
                            }
                        states.push(state);
                        accumulators.push(null);
                        values[column.column.colId] = getBuiltInAggregateValue(state);
                    } else {
                        if (
                            node.aggregate === false ||
                            (node.sourceIndex !== undefined &&
                                node.aggregate !== true &&
                                node.children.length === 0)
                        ) {
                            states.push(null);
                            accumulators.push(null);
                            continue;
                        }
                        const context: Readonly<AggregateContext> = invoke(input, () => {
                            const key = node.getKey();
                            return Object.freeze({
                                node: key === null ? null : snapshotBranchKey(key),
                                colId: column.column.colId,
                                scope: input.scope,
                            });
                        });
                        const custom = column.custom!;
                        let accumulator: AggregateAccumulatorState | null = null;
                        let result: unknown;
                        if (custom.accumulator) {
                            const reducer = custom.accumulator;
                            const changes = contributionChanges.get(handle) ?? [];
                            // A changed sibling layout can alter an ordered custom fold even
                            // when every cached source contribution is unchanged.
                            const previousAccumulator =
                                incremental && !topologyChanged
                                    ? getHierarchyStore(old.groups, handle)?.accumulators[index]
                                    : null;
                            if (previousAccumulator && reducer.remove) {
                                accumulator = previousAccumulator;
                                for (const change of changes) {
                                    if (change.before?.eligible) {
                                        const before: AggregateAccumulatorState = accumulator;
                                        accumulator = invoke(input, () =>
                                            snapshotAccumulator(
                                                reducer.remove!(
                                                    before,
                                                    copyCallbackValue(change.before!.values[index]),
                                                    context,
                                                ),
                                            ),
                                        );
                                    }
                                    if (change.after?.eligible) {
                                        const before: AggregateAccumulatorState = accumulator;
                                        accumulator = invoke(input, () =>
                                            snapshotAccumulator(
                                                reducer.add(
                                                    before,
                                                    copyCallbackValue(change.after!.values[index]),
                                                    context,
                                                ),
                                            ),
                                        );
                                    }
                                }
                            } else {
                                accumulator = invoke(input, () =>
                                    snapshotAccumulator(reducer.create(context)),
                                );
                                for (const value of collectValues(
                                    topology,
                                    handle,
                                    contributions,
                                    index,
                                )) {
                                    const before: AggregateAccumulatorState = accumulator;
                                    accumulator = invoke(input, () =>
                                        snapshotAccumulator(
                                            reducer.add(before, copyCallbackValue(value), context),
                                        ),
                                    );
                                }
                            }
                            const final: AggregateAccumulatorState = accumulator!;
                            result = invoke(input, () => reducer.finish(final, context));
                        } else {
                            const resolved = collectValues(topology, handle, contributions, index);
                            const params = invoke(input, () =>
                                Object.freeze({
                                    ...context,
                                    values: Object.freeze(resolved.map(copyCallbackValue)),
                                }),
                            );
                            result = invoke(input, () => custom.compute(params));
                        }
                        values[column.column.colId] = assertAggregateValue(result);
                        states.push(null);
                        accumulators.push(accumulator);
                    }
                } catch (error) {
                    throw new HierarchyAggregateError(
                        column.column.colId,
                        handle,
                        column.name,
                        error,
                    );
                }
            }
            const result = Object.freeze({
                values: Object.freeze(values),
                states: Object.freeze(states),
                accumulators: Object.freeze(accumulators),
            });
            groups = setHierarchyStore(groups, handle, result);
            work.groupsComputed++;
        }
        const record: AggregateRecord<T> = {
            input,
            columns,
            topology,
            groups,
            contributions,
            sourceVersion,
            sourceCount,
            baseRevision,
            eligibleSourceRef,
            sourceHandles,
            committed: false,
        };
        const assertCanCommit = (): void => {
            this.assertActive();
            if (record.committed || record.baseRevision !== this.revision)
                throw new Error('Prepared aggregate revision is stale or consumed');
            if (
                input.rowModel.getDataVersion() !== sourceVersion ||
                input.rowModel.getSourceRowCount() !== sourceCount
            )
                throw new Error('Prepared aggregate source revision is stale');
        };
        const commit = (): void => {
            assertCanCommit();
            record.committed = true;
            this.revision++;
            this.accepted = candidate;
        };
        const snapshotGroups = groups;
        const candidate: Readonly<PreparedAggregates> = Object.freeze({
            baseRevision,
            nextRevision: baseRevision + 1,
            affectedHandles: Object.freeze(order),
            work: Object.freeze(work),
            getValues: (handle: number): Readonly<Record<string, AggregateValue>> | undefined =>
                getHierarchyStore(snapshotGroups, handle)?.values,
            assertCanCommit,
            commit,
        });
        this.records.set(candidate, record);
        return candidate;
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed aggregate owner');
        if (this.preparing) throw new Error('Cannot reenter aggregate preparation');
    }
}

function resolveColumns<T extends object>(
    input: Readonly<AggregatePreparation<T>>,
): readonly ResolvedColumn<T>[] {
    const seen = new Set<string>();
    const registry = snapshotAggregateRegistry(input.registry);
    return Object.freeze(
        Array.from(input.valueColumns, ({ colId, aggFunc }) => {
            const column = input.columnModel.getColumnById(colId);
            if (!column || column.kind !== undefined)
                throw new Error(`Unknown aggregate data column "${colId}"`);
            if (seen.has(colId)) throw new Error(`Duplicate aggregate value column "${colId}"`);
            seen.add(colId);
            const builtin = isBuiltInAggregate(aggFunc) ? aggFunc : null;
            const definition = registry[aggFunc];
            if (!builtin && (!definition || typeof definition.compute !== 'function'))
                throw new Error(`Unknown aggregate function "${aggFunc}"`);
            const custom = builtin ? null : definition;
            return Object.freeze({ column, name: aggFunc, builtin, custom });
        }),
    );
}

function sameColumns<T extends object>(
    left: readonly ResolvedColumn<T>[],
    right: readonly ResolvedColumn<T>[],
): boolean {
    return (
        left.length === right.length &&
        left.every((item, index) => {
            const other = right[index];
            return (
                item.column === other.column &&
                item.name === other.name &&
                item.custom?.compute === other.custom?.compute &&
                item.custom?.accumulator?.create === other.custom?.accumulator?.create &&
                item.custom?.accumulator?.add === other.custom?.accumulator?.add &&
                item.custom?.accumulator?.remove === other.custom?.accumulator?.remove &&
                item.custom?.accumulator?.finish === other.custom?.accumulator?.finish
            );
        })
    );
}
function snapshotTopology(
    input: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    count: number,
    previousInput?: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    previous?: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
): ReadonlyMap<number, Readonly<AggregateTopologyNode>> {
    const result = new Map<number, Readonly<AggregateTopologyNode>>();
    const sources = new Set<number>();
    for (const [handle, node] of input) {
        if (
            handle !== node.handle ||
            !Number.isSafeInteger(handle) ||
            handle < 0 ||
            typeof node.getKey !== 'function' ||
            !Array.isArray(node.children)
        )
            throw new Error('Invalid aggregate topology node');
        if (node.sourceIndex !== undefined) {
            if (
                !Number.isSafeInteger(node.sourceIndex) ||
                node.sourceIndex < 0 ||
                node.sourceIndex >= count ||
                sources.has(node.sourceIndex)
            )
                throw new Error('Invalid or duplicate aggregate source membership');
            sources.add(node.sourceIndex);
        }
        const retained = previousInput?.get(handle) === node ? previous?.get(handle) : undefined;
        result.set(
            handle,
            retained ??
                Object.freeze({
                    handle,
                    parentHandle: node.parentHandle,
                    sourceIndex: node.sourceIndex,
                    aggregate: node.aggregate,
                    getKey: node.getKey,
                    children: Object.freeze([...node.children]),
                }),
        );
    }
    const edges = new Set<number>();
    for (const node of result.values()) {
        // Snapshot children are frozen arrays; fewer than two entries cannot duplicate.
        if (node.children.length > 1 && new Set(node.children).size !== node.children.length)
            throw new Error('Duplicate aggregate child membership');
        if (node.parentHandle !== null && !result.has(node.parentHandle))
            throw new Error('Missing aggregate parent');
        for (const child of node.children) {
            if (result.get(child)?.parentHandle !== node.handle || edges.has(child))
                throw new Error('Inconsistent aggregate parent/child membership');
            edges.add(child);
        }
    }
    for (const node of result.values())
        if (node.parentHandle !== null && !edges.has(node.handle))
            throw new Error('Missing aggregate parent edge');
    postorder(result, new Set(result.keys()));
    return result;
}

function identitySourceRemap(remap: ReadonlyMap<number, number>, count: number): boolean {
    if (remap.size !== count) return false;
    for (const [next, previous] of remap) if (next !== previous) return false;
    return true;
}

function sameChildren(left: readonly number[], right: readonly number[]): boolean {
    return (
        left === right ||
        (left.length === right.length && left.every((handle, index) => handle === right[index]))
    );
}

function affectedAggregatePaths(
    next: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    previous: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    requested: ReadonlySet<number>,
    removed: ReadonlySet<number>,
    remap?: ReadonlyMap<number, number>,
): ReadonlySet<number> {
    if (next === previous) return closeAncestors(next, requested);
    const affected = new Set(requested);
    for (const handle of requested)
        if (!next.has(handle) && !previous.has(handle))
            throw new Error('Unknown affected aggregate handle');
    for (const [handle, node] of next) {
        const old = previous.get(handle);
        const sameSource =
            old !== undefined &&
            (old.sourceIndex === node.sourceIndex ||
                (node.sourceIndex !== undefined &&
                    remap?.get(node.sourceIndex) === old.sourceIndex));
        if (
            !old ||
            !sameSource ||
            old.parentHandle !== node.parentHandle ||
            old.aggregate !== node.aggregate ||
            !sameChildren(old.children, node.children)
        )
            affected.add(handle);
    }
    for (const handle of removed) affected.add(handle);
    for (const start of [...affected]) {
        let node = previous.get(start);
        while (node) {
            if (next.has(node.handle)) affected.add(node.handle);
            node = node.parentHandle === null ? undefined : previous.get(node.parentHandle);
        }
    }
    return closeAncestors(next, new Set([...affected].filter((handle) => next.has(handle))));
}

function changedParentPaths(
    next: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    previous: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
): ReadonlySet<number> {
    const changed = new Set<number>();
    const order = postorder(next, new Set(next.keys())).reverse();
    for (const handle of order) {
        const node = next.get(handle)!;
        if (
            previous.get(handle)?.parentHandle !== node.parentHandle ||
            (node.parentHandle !== null && changed.has(node.parentHandle))
        )
            changed.add(handle);
    }
    return changed;
}

function recordContributionChange<T extends object>(
    changes: Map<number, ContributionChange<T>[]>,
    oldTopology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    oldHandle: number | undefined,
    handle: number | undefined,
    before: Contribution<T> | undefined,
    after: Contribution<T> | undefined,
): void {
    const targets = new Map<
        number,
        { before: Contribution<T> | undefined; after: Contribution<T> | undefined }
    >();
    let oldNode = oldHandle === undefined ? undefined : oldTopology.get(oldHandle);
    while (oldNode) {
        if (topology.has(oldNode.handle)) targets.set(oldNode.handle, { before, after: undefined });
        oldNode = oldNode.parentHandle === null ? undefined : oldTopology.get(oldNode.parentHandle);
    }
    let node = handle === undefined ? undefined : topology.get(handle);
    while (node) {
        const change = targets.get(node.handle) ?? { before: undefined, after: undefined };
        change.after = after;
        targets.set(node.handle, change);
        node = node.parentHandle === null ? undefined : topology.get(node.parentHandle);
    }
    for (const [target, change] of targets) {
        const values = changes.get(target) ?? [];
        values.push(change);
        changes.set(target, values);
    }
}
function closeAncestors(
    topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    handles: ReadonlySet<number>,
): ReadonlySet<number> {
    const result = new Set<number>();
    for (const start of handles) {
        let handle: number | null = start;
        while (handle !== null && !result.has(handle)) {
            const node = topology.get(handle);
            if (!node) throw new Error('Unknown affected aggregate handle');
            result.add(handle);
            handle = node.parentHandle;
        }
    }
    return result;
}
function postorder(
    topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    selected: ReadonlySet<number>,
): number[] {
    const order: number[] = [];
    const visited = new Set<number>();
    const children = new Map<number, number[]>();
    const stack: number[] = [];
    for (const handle of selected) {
        const node = topology.get(handle);
        if (!node) throw new Error('Missing aggregate topology node');
        const parent = node.parentHandle;
        if (parent === null || !selected.has(parent)) stack.push(handle);
        else {
            const siblings = children.get(parent) ?? [];
            siblings.push(handle);
            children.set(parent, siblings);
        }
    }
    while (stack.length) {
        const handle = stack.pop()!;
        if (visited.has(handle))
            throw new Error('Aggregate topology cycle or duplicate membership');
        visited.add(handle);
        order.push(handle);
        const node = topology.get(handle);
        if (!node) throw new Error('Missing aggregate topology node');
        const descendants = children.get(handle);
        if (descendants) for (const child of descendants) stack.push(child);
    }
    if (visited.size !== selected.size) throw new Error('Aggregate topology cycle');
    return order.reverse();
}
function collectValues<T extends object>(
    topology: ReadonlyMap<number, Readonly<AggregateTopologyNode>>,
    handle: number,
    cache: HierarchyStore<Contribution<T>> | null,
    column: number,
): unknown[] {
    const result: unknown[] = [];
    const stack = [handle];
    while (stack.length) {
        const node = topology.get(stack.pop()!)!;
        if (node.sourceIndex !== undefined) {
            const contribution = getHierarchyStore(cache, node.sourceIndex);
            if (contribution?.eligible) result.push(contribution.values[column]);
        }
        for (let index = node.children.length - 1; index >= 0; index--)
            stack.push(node.children[index]);
    }
    return result;
}
function invoke<T extends object, R>(
    input: Readonly<AggregatePreparation<T>>,
    callback: () => R,
): R {
    return input.runCallback ? input.runCallback(callback) : callback();
}
function snapshotBranchKey(key: Readonly<HierarchyBranchKey>): Readonly<HierarchyBranchKey> {
    const result = snapshotHierarchyNodeKey(key);
    if (result.kind !== 'branch') throw new Error('Aggregate context requires a branch key');
    return result.mode === 'group'
        ? Object.freeze({ ...result, kind: 'branch' })
        : Object.freeze({ ...result, kind: 'branch' });
}
