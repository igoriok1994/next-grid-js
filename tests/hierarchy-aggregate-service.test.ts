import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as aggregateModule from '../src/data/hierarchy/AggregationService.ts';
import type {
    AggregatePreparation,
    AggregateTopologyNode,
} from '../src/data/hierarchy/AggregationService.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { AggregateDefinition } from '../src/types.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';

interface Row {
    id: string;
    amount: number | null;
}
function input(
    data: readonly Row[],
    aggregate = 'sum',
    custom: Readonly<Record<string, AggregateDefinition>> = {},
): AggregatePreparation<Row> {
    const nodes: AggregateTopologyNode[] = [
        { handle: 0, parentHandle: null, children: [1, 2], getKey: () => null },
        {
            handle: 1,
            parentHandle: 0,
            children: [3, 4, 5],
            getKey: () => ({
                mode: 'group',
                columns: ['id'],
                kind: 'branch',
                path: [encodeHierarchyKey('A')],
            }),
        },
        {
            handle: 2,
            parentHandle: 0,
            children: [6],
            getKey: () => ({
                mode: 'group',
                columns: ['id'],
                kind: 'branch',
                path: [encodeHierarchyKey('B')],
            }),
        },
        ...data.map((_, index) => ({
            handle: index + 3,
            parentHandle: index < 3 ? 1 : 2,
            children: [],
            sourceIndex: index,
            getKey: () => null,
        })),
    ];
    return {
        rowModel: new ClientSideRowModel(data),
        columnModel: new ColumnModel<Row>([{ key: 'id' }, { key: 'amount' }]),
        valueService: new ValueService<Row>(),
        topology: new Map(nodes.map((node) => [node.handle, node])),
        valueColumns: [{ colId: 'amount', aggFunc: aggregate }],
        registry: custom,
        scope: 'filtered',
        eligibleSourceIndices: null,
        sourceEpoch: 'one',
    };
}
const rows: readonly Row[] = [
    { id: 'a', amount: 2 },
    { id: 'b', amount: 4 },
    { id: 'c', amount: 6 },
    { id: 'd', amount: 100 },
];

describe('Prepared hierarchy aggregate owner', () => {
    test('parent-change analysis is reserved for custom reducer deltas during topology changes', () => {
        const registry: Readonly<Record<string, AggregateDefinition>> = {
            compute: {
                compute: ({ values }): number =>
                    [...values].reduce<number>((sum, value) => sum + Number(value), 0),
            },
            reducer: {
                compute: (): number => 0,
                accumulator: {
                    create: (): Record<string, number> => ({ total: 0 }),
                    add: (state, value): Record<string, number> => ({
                        total: Number(state.total) + Number(value),
                    }),
                    finish: (state): number => Number(state.total),
                },
            },
        };
        for (const aggregate of ['sum', 'count', 'avg', 'min', 'max', 'compute', 'reducer']) {
            const base = input(rows, aggregate, registry);
            const service = new aggregateModule.AggregationService<Row>();
            const accepted = service.prepare(base);
            accepted.commit();
            const moved = new Map(base.topology);
            moved.set(1, { ...moved.get(1)!, children: [4, 5] });
            moved.set(2, { ...moved.get(2)!, children: [3, 6] });
            moved.set(3, { ...moved.get(3)!, parentHandle: 2 });
            const nextInput = { ...base, topology: moved };
            const affected = new Set([3]);
            const original = globalThis.Set;
            let fullKeySets = 0;
            globalThis.Set = class<T> extends original<T> {
                constructor(values?: Iterable<T> | null) {
                    if (Object.prototype.toString.call(values) === '[object Map Iterator]')
                        fullKeySets++;
                    super(values);
                }
            };
            let candidate: ReturnType<typeof service.prepare>;
            try {
                candidate = service.prepare(nextInput, accepted, affected);
            } finally {
                globalThis.Set = original;
            }
            // Full topology validation is mandatory; only reducer deltas need a second walk.
            assert.equal(fullKeySets, aggregate === 'reducer' ? 2 : 1, aggregate);
            const oracleService = new aggregateModule.AggregationService<Row>();
            const oracle = oracleService.prepare(nextInput);
            for (const handle of [0, 1, 2])
                assert.deepEqual(candidate.getValues(handle), oracle.getValues(handle), aggregate);
            assert.equal(candidate.work.valueReads, 0, aggregate);
            candidate.commit();
            oracleService.destroy();
            service.destroy();
        }
    });

    test('snapshot validation avoids duplicate sets for zero/single-child nodes without borrowing caller arrays', () => {
        const base = input(rows);
        const original = globalThis.Set;
        let trivialSets = 0;
        const service = new aggregateModule.AggregationService<Row>();
        globalThis.Set = class<T> extends original<T> {
            constructor(values?: Iterable<T> | null) {
                if (Array.isArray(values) && values.length < 2) trivialSets++;
                super(values);
            }
        };
        let candidate: ReturnType<typeof service.prepare>;
        try {
            candidate = service.prepare(base);
        } finally {
            globalThis.Set = original;
        }
        assert.equal(trivialSets, 0);
        assert.equal(candidate.getValues(0)?.amount, 112);
        assert.equal(candidate.work.valueReads, 4);
        (base.topology.get(3)!.children as number[]).push(999);
        candidate.commit();
        assert.equal(candidate.getValues(0)?.amount, 112);
        service.destroy();
    });

    test('an add-only ordered reducer rebuilds affected groups when filtering admits an earlier source', () => {
        const registry: Readonly<Record<string, AggregateDefinition>> = {
            custom: {
                compute: ({ values }): string => Array.from(values).join(','),
                accumulator: {
                    create: (): Record<string, string> => ({ text: '' }),
                    add: (state, value): Record<string, string> => ({
                        text: state.text ? `${String(state.text)},${String(value)}` : String(value),
                    }),
                    finish: (state): string => String(state.text),
                },
            },
        };
        const base = input(rows, 'custom', registry);
        const service = new aggregateModule.AggregationService<Row>();
        const accepted = service.prepare({ ...base, eligibleSourceIndices: new Set([1, 2, 3]) });
        accepted.commit();
        const next = service.prepare(
            { ...base, eligibleSourceIndices: new Set([0, 1, 2, 3]) },
            accepted,
            new Set([3]),
        );
        assert.equal(next.getValues(1)?.amount, '2,4,6');
        assert.equal(next.getValues(0)?.amount, '2,4,6,100');
        assert.equal(next.getValues(2), accepted.getValues(2));
    });

    test('a structural reorder rebuilds affected custom folds even without changed contribution values', () => {
        const registry: Readonly<Record<string, AggregateDefinition>> = {
            custom: {
                compute: ({ values }): string => Array.from(values).join(','),
                accumulator: {
                    create: (): Record<string, string> => ({ text: '' }),
                    add: (state, value): Record<string, string> => ({
                        text: state.text ? `${String(state.text)},${String(value)}` : String(value),
                    }),
                    finish: (state): string => String(state.text),
                },
            },
        };
        const base = input(rows, 'custom', registry);
        const service = new aggregateModule.AggregationService<Row>();
        const accepted = service.prepare(base);
        accepted.commit();
        const topology = new Map(base.topology);
        topology.set(1, { ...topology.get(1)!, children: [5, 4, 3] });
        const next = service.prepare({ ...base, topology }, accepted, new Set([1]));
        assert.equal(next.getValues(1)?.amount, '6,4,2');
        assert.equal(next.getValues(0)?.amount, '6,4,2,100');
        assert.equal(next.getValues(2), accepted.getValues(2));
        assert.equal(next.work.valueReads, 0);
        assert.equal(accepted.getValues(1)?.amount, '2,4,6');
    });

    test('changed eligible membership is authoritative even when topology and the declared row delta stay the same', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const accepted = service.prepare({ ...base, eligibleSourceIndices: new Set([0, 3]) });
        accepted.commit();
        const changed = [...rows];
        changed[0] = { id: 'a', amount: 10 };
        const next = service.prepare(
            {
                ...base,
                rowModel: new ClientSideRowModel<Row>(changed),
                eligibleSourceIndices: new Set([0, 1, 3]),
            },
            accepted,
            new Set([3]),
        );
        assert.equal(next.getValues(0)?.amount, 114);
        assert.equal(next.getValues(1)?.amount, 14);
        assert.equal(next.getValues(2), accepted.getValues(2));
        assert.equal(next.work.valueReads, 2);
    });

    test('moving a contribution updates old/new ancestor paths without recomputing an unrelated branch', () => {
        const base = input(rows);
        const topology = new Map(base.topology);
        topology.set(0, { ...topology.get(0)!, children: [1, 2, 7] });
        topology.set(7, { handle: 7, parentHandle: 0, children: [], getKey: (): null => null });
        const service = new aggregateModule.AggregationService<Row>();
        const accepted = service.prepare({ ...base, topology });
        accepted.commit();
        const moved = new Map(topology);
        moved.set(1, { ...topology.get(1)!, children: [4, 5] });
        moved.set(2, { ...topology.get(2)!, children: [3, 6] });
        moved.set(3, { ...topology.get(3)!, parentHandle: 2 });
        const changed = [...rows];
        changed[0] = { id: 'a', amount: 10 };
        const candidate = service.prepare(
            { ...base, topology: moved, rowModel: new ClientSideRowModel<Row>(changed) },
            accepted,
            new Set([3]),
        );
        assert.equal(candidate.getValues(1)?.amount, 10);
        assert.equal(candidate.getValues(2)?.amount, 110);
        assert.equal(candidate.getValues(0)?.amount, 120);
        assert.equal(candidate.getValues(7), accepted.getValues(7));
        assert.equal(candidate.work.valueReads, 1);
    });

    test('structural source remapping reuses unchanged values, releases removed handles and supports the next edit', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const accepted = service.prepare(base);
        accepted.commit();
        const topology = new Map(base.topology);
        topology.delete(3);
        topology.set(1, { ...topology.get(1)!, children: [4, 5] });
        for (const [handle, sourceIndex] of [
            [4, 0],
            [5, 1],
            [6, 2],
        ])
            topology.set(handle, { ...topology.get(handle)!, sourceIndex });
        const sourceRemap = new Map([
            [0, 1],
            [1, 2],
            [2, 3],
        ]);
        const removed = service.prepare(
            {
                ...base,
                topology,
                sourceRemap,
                rowModel: new ClientSideRowModel<Row>(rows.slice(1)),
            },
            accepted,
            new Set([3]),
        );
        assert.equal(removed.getValues(0)?.amount, 110);
        assert.equal(removed.getValues(1)?.amount, 10);
        assert.equal(removed.getValues(2), accepted.getValues(2));
        assert.equal(removed.getValues(3), undefined);
        assert.equal(removed.work.valueReads, 0);
        removed.commit();
        const nextRows: Row[] = [{ id: 'b', amount: 40 }, rows[2], rows[3]];
        const next = service.prepare(
            { ...base, topology, rowModel: new ClientSideRowModel<Row>(nextRows) },
            removed,
            new Set([4]),
        );
        assert.equal(next.getValues(0)?.amount, 146);
        assert.equal(next.getValues(1)?.amount, 46);
        assert.equal(next.getValues(2), accepted.getValues(2));
        assert.equal(next.work.valueReads, 1);
    });

    test('an empty value-column list does not allocate per-source aggregate contributions', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const candidate = service.prepare({ ...input(rows), valueColumns: [] });
        assert.equal(candidate.work.contributionsUpdated, 0);
        assert.equal(candidate.work.groupsComputed, 0);
        assert.equal(candidate.work.valueReads, 0);
        assert.equal(candidate.getValues(0), undefined);
        candidate.commit();
    });

    test('callbacks cannot change the source, scope or eligible membership of the in-flight request', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const eligible = new Set([0]);
        const valueService = new ValueService<Row>();
        const get = valueService.getValue.bind(valueService);
        const request = { ...input(rows), valueService, eligibleSourceIndices: eligible };
        valueService.getValue = (...args): unknown => {
            request.rowModel = new ClientSideRowModel<Row>(
                rows.map((row) => ({ ...row, amount: 999 })),
            );
            request.scope = 'all';
            request.sourceEpoch = 'changed';
            eligible.add(3);
            return get(...args);
        };
        const prepared = service.prepare(request);
        assert.equal(prepared.getValues(0)?.amount, 2);
        assert.equal(prepared.work.valueReads, 1);
        prepared.commit();
    });

    test('prepares weighted aggregates privately and publishes one version with immutable old values', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const candidate = service.prepare(input(rows, 'avg'));
        assert.equal(service.getVersion(), 0);
        assert.equal(candidate.getValues(0)?.amount, 28);
        assert.equal(candidate.getValues(1)?.amount, 4);
        assert.equal(candidate.getValues(2)?.amount, 100);
        candidate.commit();
        assert.equal(service.getVersion(), 1);
        assert.ok(Object.isFrozen(candidate.getValues(0)));
        assert.throws(() => candidate.commit(), /stale|consum/i);
    });

    test('filtered/all scope use eligible source rows without changing source objects', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const filtered = service.prepare({ ...base, eligibleSourceIndices: new Set([0, 3]) });
        assert.equal(filtered.getValues(1)?.amount, 2);
        assert.equal(filtered.getValues(0)?.amount, 102);
        filtered.commit();
        const all = service.prepare(
            { ...base, scope: 'all', eligibleSourceIndices: new Set([0, 3]) },
            filtered,
        );
        assert.equal(all.getValues(1)?.amount, 12);
        assert.equal(all.getValues(0)?.amount, 112);
        assert.equal(filtered.getValues(0)?.amount, 102);
        assert.equal(base.rowModel.getSourceRow(0), rows[0]);
        all.commit();
    });

    test('full filtered built-in preparation shares empty source leaves and restores their values', () => {
        for (const [aggregate, emptyValue] of [
            ['sum', 0],
            ['count', 0],
            ['avg', null],
            ['min', null],
            ['max', null],
        ] as const) {
            const service = new aggregateModule.AggregationService<Row>();
            const base = input(rows, aggregate);
            const topology = new Map(base.topology);
            for (const handle of [3, 4, 5, 6]) {
                topology.set(handle, { ...topology.get(handle)!, aggregate: false });
            }
            const filtered = service.prepare({
                ...base,
                topology,
                eligibleSourceIndices: new Set([0, 3]),
            });
            const empty = filtered.getValues(4);
            assert.equal(empty?.amount, emptyValue, aggregate);
            assert.equal(filtered.getValues(5), empty, aggregate);
            assert.ok(Object.isFrozen(empty), aggregate);
            filtered.commit();

            const includeOne = { ...base, topology, eligibleSourceIndices: new Set([0, 1, 3]) };
            const next = service.prepare(includeOne, filtered, new Set([4]));
            const rebuilt = new aggregateModule.AggregationService<Row>().prepare(includeOne);
            for (const handle of topology.keys()) {
                assert.deepEqual(next.getValues(handle), rebuilt.getValues(handle), aggregate);
            }
            assert.equal(filtered.getValues(4), empty, aggregate);
            assert.equal(filtered.getValues(4)?.amount, emptyValue, aggregate);
        }
    });

    test('a single source update resolves only that contribution and leaves unrelated group references intact', () => {
        let reads = 0;
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const valueService = new ValueService<Row>();
        const get = valueService.getValue.bind(valueService);
        valueService.getValue = (...args): unknown => {
            reads++;
            return get(...args);
        };
        const accepted = service.prepare({ ...base, valueService });
        accepted.commit();
        assert.equal(reads, 4);
        const changed = [...rows];
        changed[0] = { id: 'a', amount: 10 };
        reads = 0;
        const next = service.prepare(
            { ...base, rowModel: new ClientSideRowModel(changed), valueService },
            accepted,
            new Set([3, 1, 0]),
        );
        assert.equal(next.getValues(0)?.amount, 120);
        assert.equal(next.getValues(2), accepted.getValues(2));
        assert.equal(accepted.getValues(0)?.amount, 112);
        assert.equal(reads, 1);
        assert.equal(next.work.contributionsUpdated, 1);
        assert.equal(next.work.childStatesVisited, 2);
        next.commit();
    });

    test('incremental built-ins match a full rebuild when finite values become numeric, blank or nonnumeric', () => {
        for (const name of ['sum', 'count', 'min', 'max', 'avg']) {
            for (const amount of [10, null, NaN]) {
                const service = new aggregateModule.AggregationService<Row>();
                const base = input(rows, name);
                const accepted = service.prepare(base);
                accepted.commit();
                const changed = [...rows];
                changed[0] = { id: 'a', amount };
                const request = { ...base, rowModel: new ClientSideRowModel<Row>(changed) };
                const delta = service.prepare(request, accepted, new Set([3]));
                const full = new aggregateModule.AggregationService<Row>().prepare(request);
                for (const handle of [0, 1, 2])
                    assert.deepEqual(
                        delta.getValues(handle),
                        full.getValues(handle),
                        `${name}/${amount}/${handle}`,
                    );
                assert.equal(delta.getValues(2), accepted.getValues(2));
                assert.equal(delta.work.valueReads, 1);
            }
        }
    });

    test('custom invertible reducers update only changed contributions and never mutate accepted accumulator records', () => {
        let adds = 0;
        let removes = 0;
        let creates = 0;
        const registry = {
            custom: {
                compute: (): number => {
                    throw new Error('Reducer must be used');
                },
                accumulator: {
                    create: (): Record<string, number> => {
                        creates++;
                        return { total: 0 };
                    },
                    add: (
                        state: Readonly<Record<string, unknown>>,
                        value: unknown,
                    ): Record<string, number> => {
                        adds++;
                        return { total: Number(state.total) + Number(value) };
                    },
                    remove: (
                        state: Readonly<Record<string, unknown>>,
                        value: unknown,
                    ): Record<string, number> => {
                        removes++;
                        return { total: Number(state.total) - Number(value) };
                    },
                    finish: (state: Readonly<Record<string, unknown>>): number =>
                        Number(state.total),
                },
            },
        };
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows, 'custom', registry);
        const accepted = service.prepare(base);
        accepted.commit();
        creates = 0;
        adds = 0;
        removes = 0;
        const changed = [...rows];
        changed[0] = { id: 'a', amount: 10 };
        const candidate = service.prepare(
            { ...base, rowModel: new ClientSideRowModel(changed) },
            accepted,
            new Set([3]),
        );
        assert.equal(candidate.getValues(0)?.amount, 120);
        assert.equal(accepted.getValues(0)?.amount, 112);
        assert.equal(candidate.getValues(2), accepted.getValues(2));
        assert.equal(creates, 0);
        assert.equal(adds, 2);
        assert.equal(removes, 2);
    });

    test('ordinary source leaves contribute values but never invoke application aggregates as fake groups', () => {
        const calls: (number | string)[] = [];
        const custom: AggregateDefinition = {
            compute: ({ node, values }): number => {
                const count = Array.from(values).length;
                calls.push(node === null ? count : node.path[0]);
                return count;
            },
        };
        const service = new aggregateModule.AggregationService<Row>();
        const candidate = service.prepare(input(rows, 'custom', { custom }));
        assert.equal(calls.length, 3);
        assert.equal(calls.filter((item) => typeof item === 'number').length, 1);
        assert.ok(calls.includes(4));
        assert.equal(candidate.getValues(3)?.amount, undefined);
    });

    test('a hidden branch suppresses custom callbacks without removing its all-scope grand-total contribution', () => {
        const calls: number[] = [];
        const custom: AggregateDefinition = {
            compute: ({ values }): number => {
                const count = Array.from(values).length;
                calls.push(count);
                return count;
            },
        };
        const base = input(rows, 'custom', { custom });
        const topology = new Map(base.topology);
        topology.set(1, { ...topology.get(1)!, aggregate: false });
        const service = new aggregateModule.AggregationService<Row>();
        const candidate = service.prepare({
            ...base,
            topology,
            scope: 'all',
            eligibleSourceIndices: new Set([3]),
        });
        assert.equal(candidate.getValues(1)?.amount, undefined);
        assert.equal(candidate.getValues(0)?.amount, 4);
        assert.deepEqual(
            calls.sort((a, b) => a - b),
            [1, 4],
        );
    });

    test('custom callbacks receive copied scalar accumulator state; invalid/failing/reentrant candidates roll back', () => {
        let retained: Record<string, number> | undefined;
        const custom: AggregateDefinition = {
            compute: ({ values }): number => Array.from(values).length,
            accumulator: {
                create: (): Record<string, number> => {
                    retained = { total: 0 };
                    return retained;
                },
                add: (state): Record<string, number> => ({ total: Number(state.total) + 1 }),
                remove: (state): Record<string, number> => ({ total: Number(state.total) - 1 }),
                finish: (state): number => Number(state.total),
            },
        };
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows, 'custom', { custom });
        const accepted = service.prepare(base);
        accepted.commit();
        retained!.total = 999;
        assert.equal(accepted.getValues(0)?.amount, 4);
        const version = service.getVersion();
        for (const compute of [
            (): number => {
                throw new Error('custom failure');
            },
            (): number => {
                service.destroy();
                return 1;
            },
            (): number => Infinity,
        ]) {
            assert.throws(
                () => service.prepare({ ...base, registry: { custom: { compute } } }, accepted),
                /aggregate|prepar|finite/i,
            );
            assert.equal(service.getVersion(), version);
            assert.equal(accepted.getValues(0)?.amount, 4);
        }
    });

    test('registry normalization preserves inherited reducer methods and rejects invalid hooks before value reads', () => {
        const reducer = {
            create: (): Readonly<Record<string, number>> => ({ count: 0 }),
            add: (state: Readonly<Record<string, unknown>>): Readonly<Record<string, number>> => ({
                count: Number(state.count) + 1,
            }),
            finish: (state: Readonly<Record<string, unknown>>): number => Number(state.count),
        };
        const custom: AggregateDefinition = {
            compute: (): number => 0,
            accumulator: Object.create(reducer) as typeof reducer,
        };
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows, 'custom', { custom });
        const accepted = service.prepare(base);
        accepted.commit();
        assert.equal(accepted.getValues(0)?.amount, 4);
        let reads = 0;
        const valueService = new ValueService<Row>();
        valueService.getValue = (): number => {
            reads++;
            return 1;
        };
        const invalid = {
            compute: custom.compute,
            accumulator: { ...reducer, add: null },
        } as unknown as AggregateDefinition;
        assert.throws(
            () =>
                service.prepare({ ...base, valueService, registry: { custom: invalid } }, accepted),
            /add|accumulator/i,
        );
        assert.equal(reads, 0);
        assert.equal(service.getVersion(), 1);
    });

    test('overflow and invalid custom scalar outputs include column/node context and preserve accepted aggregates', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const accepted = service.prepare(base);
        accepted.commit();
        const overflow = [
            { id: 'a', amount: Number.MAX_VALUE },
            { id: 'b', amount: Number.MAX_VALUE },
            { id: 'c', amount: null },
            { id: 'd', amount: 0 },
        ];
        assert.throws(
            () =>
                service.prepare(
                    { ...base, rowModel: new ClientSideRowModel<Row>(overflow) },
                    accepted,
                ),
            /Column "amount" aggregate "sum" at hierarchy node 1.*overflow/i,
        );
        assert.equal(service.getVersion(), 1);
        assert.equal(accepted.getValues(0)?.amount, 112);
        for (const result of [undefined, {}, [], NaN, Infinity, 1n]) {
            const compute = ((): unknown => result) as AggregateDefinition['compute'];
            assert.throws(
                () =>
                    service.prepare(
                        {
                            ...base,
                            valueColumns: [{ colId: 'amount', aggFunc: 'custom' }],
                            registry: { custom: { compute } },
                        },
                        accepted,
                    ),
                /Column "amount" aggregate "custom" at hierarchy node.*scalar/i,
            );
            assert.equal(service.getVersion(), 1);
            assert.equal(accepted.getValues(0)?.amount, 112);
        }
    });

    test('late value failure, unknown/duplicate columns and stale source revisions never publish', () => {
        const service = new aggregateModule.AggregationService<Row>();
        const base = input(rows);
        const accepted = service.prepare(base);
        accepted.commit();
        assert.throws(
            () =>
                service.prepare(
                    { ...base, valueColumns: [{ colId: 'missing', aggFunc: 'sum' }] },
                    accepted,
                ),
            /column/i,
        );
        assert.throws(
            () =>
                service.prepare(
                    { ...base, valueColumns: [...base.valueColumns, ...base.valueColumns] },
                    accepted,
                ),
            /duplicate/i,
        );
        const failingColumns = new ColumnModel<Row>([
            { key: 'id' },
            {
                key: 'amount',
                valueGetter: ({ data }): unknown => {
                    if (data.id === 'd') throw new Error('late value failure');
                    return data.amount;
                },
            },
        ]);
        assert.throws(
            () => service.prepare({ ...base, columnModel: failingColumns }, accepted),
            /Column "amount".*source row 3.*late value failure/i,
        );
        assert.equal(accepted.getValues(0)?.amount, 112);
        assert.equal(service.getVersion(), 1);
        const candidate = service.prepare(base, accepted);
        base.rowModel.invalidate();
        assert.throws(() => candidate.commit(), /stale|source/i);
        assert.equal(service.getVersion(), 1);
        service.destroy();
        service.destroy();
        assert.throws(() => service.prepare(base), /destroy/i);
    });

    test('custom callback values are isolated and accessor normalization stays inside the supplied callback guard', () => {
        let guarded = false;
        let calls = 0;
        const payload = { nested: { amount: 5 } };
        const values = new ValueService<Row>();
        values.getValue = (): unknown => payload;
        const custom: AggregateDefinition = {
            compute: ({ values: collection }): number => {
                assert.equal(guarded, true);
                const first = Array.from(collection)[0] as typeof payload;
                first.nested.amount = 999;
                return 1;
            },
        };
        const service = new aggregateModule.AggregationService<Row>();
        const base = {
            ...input(rows, 'custom', { custom }),
            valueService: values,
            runCallback: <R>(work: () => R): R => {
                calls++;
                assert.equal(guarded, false);
                guarded = true;
                try {
                    return work();
                } finally {
                    guarded = false;
                }
            },
        };
        const accepted = service.prepare(base);
        accepted.commit();
        assert.equal(payload.nested.amount, 5);
        assert.ok(calls > 4);
        const accessor: AggregateDefinition = {
            compute: (): number => 0,
            accumulator: {
                create: (): Readonly<Record<string, number>> => ({
                    get total(): number {
                        assert.equal(guarded, true);
                        return 0;
                    },
                }),
                add: (state): Readonly<Record<string, number>> => ({
                    total: Number(state.total) + 1,
                }),
                finish: (state): number => Number(state.total),
            },
        };
        const candidate = service.prepare({ ...base, registry: { custom: accessor } }, accepted);
        assert.equal(candidate.getValues(0)?.amount, 4);
    });

    test('deep aggregate topology merges bottom-up without recursion through 10000 parent levels', () => {
        const depth = 10_000;
        const topology = new Map<number, AggregateTopologyNode>(
            Array.from({ length: depth }, (_, index) => [
                index,
                {
                    handle: index,
                    parentHandle: index === 0 ? null : index - 1,
                    children: index + 1 < depth ? [index + 1] : [],
                    sourceIndex: index + 1 === depth ? 0 : undefined,
                    getKey: (): null => null,
                },
            ]),
        );
        const service = new aggregateModule.AggregationService<Row>();
        const candidate = service.prepare({
            ...input([{ id: 'one', amount: 7 }], 'avg'),
            topology,
        });
        assert.equal(candidate.getValues(0)?.amount, 7);
        assert.equal(candidate.work.valueReads, 1);
        assert.equal(candidate.work.groupsComputed, depth);
        candidate.commit();
    });
});
