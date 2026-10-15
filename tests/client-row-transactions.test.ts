import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel, RowIdentityError } from '../src/model/RowIdentityModel.ts';
import type { NormalizedRowIdentity } from '../src/model/RowIdentityModel.ts';
import { prepareClientRowTransaction } from '../src/data/client/ClientRowTransactions.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueMutationService } from '../src/model/ValueMutationService.ts';
import type { RowDataTransaction, RowDataUpdate } from '../src/index.ts';

interface Row {
    id: string;
    value: number;
}
const initial: readonly Row[] = Object.freeze([
    Object.freeze({ id: 'a', value: 1 }),
    Object.freeze({ id: 'b', value: 2 }),
    Object.freeze({ id: 'c', value: 3 }),
]);
function harness(
    config: NormalizedRowIdentity<Row> | null = {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row): string => row.id,
    },
): { rows: ClientSideRowModel<Row>; identity: RowIdentityModel<Row> } {
    const rows = new ClientSideRowModel(initial);
    let serial = 0;
    const identity = new RowIdentityModel(rows, config, {
        createEpoch: (): string => 'accepted-epoch',
        createUUID: (): string => `uuid-${serial++}`,
    });
    identity.prepareClient();
    return { rows, identity };
}
function data(model: ClientSideRowModel<Row>): readonly Row[] {
    return Array.from(
        { length: model.getSourceRowCount() },
        (_, index) => model.getSourceRow(index)!,
    );
}

describe('Pure client row transactions', () => {
    test('client revision seeds reject invalid and overflowed transaction versions', () => {
        for (const version of [-1, 0.5, NaN, Infinity])
            assert.throws(
                () => new ClientSideRowModel(initial, undefined, version),
                /data version/,
            );
        const rows = new ClientSideRowModel(initial, undefined, Number.MAX_SAFE_INTEGER);
        const identity = new RowIdentityModel(rows, { kind: 'key', keys: ['id'] });
        identity.prepareClient();
        const rowId = identity.getRowId(0)!;
        assert.throws(
            () =>
                prepareClientRowTransaction(rows, identity, {
                    update: [{ rowId, data: { id: 'a', value: 2 } }],
                }),
            /data version/,
        );
        assert.equal(rows.getDataVersion(), Number.MAX_SAFE_INTEGER);
        assert.equal(rows.getSourceRow(0), initial[0]);
    });
    test('immutable replacements advance data revision without changing the accepted revision', () => {
        const { rows, identity } = harness();
        rows.invalidate();
        rows.invalidate();
        const candidate = prepareClientRowTransaction(rows, identity, {
            update: [{ rowId: 'b', data: { id: 'b', value: 20 } }],
        });
        assert.equal(rows.getDataVersion(), 2);
        assert.equal(candidate.rowModel.getDataVersion(), 3);
    });
    test('parsed key edits reach final identity validation without publishing a duplicate', (context) => {
        context.mock.method(console, 'warn', (): void => undefined);
        const { rows, identity } = harness({ kind: 'key', keys: ['id'] });
        const column = new ColumnModel<Row>([
            {
                key: 'id',
                isEditable: true,
                cellDataType: 'text',
                valueParser: ({ newValue }): unknown =>
                    typeof newValue === 'string' ? newValue.trim() : newValue,
            },
        ]).getColumns()[0];
        const values = new ValueMutationService<Row>();
        const oldId = identity.getRowId(0)!;
        try {
            for (const newValue of [' b ', ' d ']) {
                const value = values.prepare({
                    column,
                    data: initial[0],
                    rowId: oldId,
                    sourceIndex: 0,
                    dataEpoch: identity.getDataEpoch(),
                    origin: 'edit',
                    newValue,
                });
                assert.equal(value.kind, 'changed');
                if (value.kind !== 'changed') assert.fail('Expected a parsed key candidate');
                const prepare = (): ReturnType<typeof prepareClientRowTransaction<Row>> =>
                    prepareClientRowTransaction(rows, identity, {
                        update: [{ rowId: oldId, data: value.data }],
                    });
                if (newValue.trim() === 'b') assert.throws(prepare, RowIdentityError);
                else {
                    const candidate = prepare();
                    assert.equal(candidate.identity.getSourceIndexById(oldId), undefined);
                    assert.equal(candidate.identity.getRowId(0), 'key:[["string","d"]]');
                    assert.equal(candidate.rowModel.getSourceRow(1), initial[1]);
                    candidate.identity.destroy();
                }
                assert.equal(identity.getRowId(0), oldId);
                assert.equal(rows.getSourceRow(0), initial[0]);
                assert.equal(rows.getDataVersion(), 0);
            }
        } finally {
            values.destroy();
        }
    });
    test('mixed updates/removals use old IDs and insert into survivor source order', () => {
        const { rows, identity } = harness();
        const replacement = Object.freeze({ id: 'new-c', value: 30 });
        const added = Object.freeze({ id: 'd', value: 4 });
        const candidate = prepareClientRowTransaction(rows, identity, {
            update: [{ rowId: 'c', data: replacement }],
            remove: ['a'],
            add: [added],
            addIndex: 1,
        });
        assert.equal(candidate.kind, 'changed');
        assert.equal(candidate.structural, true);
        assert.deepEqual(data(candidate.rowModel), [initial[1], added, replacement]);
        assert.deepEqual(candidate.added, [{ data: added, sourceIndex: 1 }]);
        assert.deepEqual(candidate.updated, [
            {
                rowId: 'c',
                previousData: initial[2],
                data: replacement,
                previousSourceIndex: 2,
                sourceIndex: 2,
            },
        ]);
        assert.deepEqual(candidate.removed, [{ rowId: 'a', data: initial[0], sourceIndex: 0 }]);
        assert.equal(candidate.identity.getDataEpoch(), identity.getDataEpoch());
        assert.equal(candidate.identity.getRowId(2), 'new-c');
        assert.equal(candidate.identity.getSourceIndexById('c'), undefined);
        assert.deepEqual(data(rows), initial);
        assert.equal(identity.getSourceIndexById('c'), 2);
    });

    test('empty and same-reference updates retain the accepted model and identity', () => {
        const { rows, identity } = harness();
        for (const transaction of [
            {},
            { add: [], update: [], remove: [] },
            { update: [{ rowId: 'b', data: initial[1] }] },
        ]) {
            const candidate = prepareClientRowTransaction(rows, identity, transaction);
            assert.equal(candidate.kind, 'unchanged');
            assert.equal(candidate.rowModel, rows);
            assert.equal(candidate.identity, identity);
            assert.equal(candidate.structural, false);
            assert.deepEqual([candidate.added, candidate.updated, candidate.removed], [[], [], []]);
        }
        const replacement = { ...initial[1] };
        assert.equal(
            prepareClientRowTransaction(rows, identity, {
                update: [{ rowId: 'b', data: replacement }],
            }).kind,
            'changed',
        );
    });

    test('default append, first insertion, last insertion and deleting all rows are explicit', () => {
        const { rows, identity } = harness();
        const added = { id: 'd', value: 4 };
        for (const addIndex of [undefined, 0, 3]) {
            const candidate = prepareClientRowTransaction(rows, identity, {
                add: [added],
                addIndex,
            });
            const expected = [...initial];
            expected.splice(addIndex ?? 3, 0, added);
            assert.deepEqual(data(candidate.rowModel), expected);
        }
        const empty = prepareClientRowTransaction(rows, identity, { remove: ['c', 'a', 'b'] });
        assert.equal(empty.rowModel.getSourceRowCount(), 0);
        assert.deepEqual(
            empty.removed.map((item) => item.rowId),
            ['c', 'a', 'b'],
        );
    });

    test('source addresses do not follow a sorted, paginated display mapping', () => {
        const { rows, identity } = harness();
        rows.commitDisplayView(
            {
                mapping: new Uint32Array([2, 0, 1]),
                totalRowCount: 3,
                windowStart: 1,
                windowLength: 1,
            },
            7,
        );
        const replacement = { id: 'c', value: 99 };
        const candidate = prepareClientRowTransaction(rows, identity, {
            update: [{ rowId: 'c', data: replacement }],
        });
        assert.equal(candidate.rowModel.getSourceRow(2), replacement);
        assert.equal(rows.getRow(0), initial[0]);
        assert.equal(rows.getMappingVersion(), 1);
        assert.equal(rows.getDataVersion(), 0);
        assert.equal(rows.getAcceptedProcessingVersion(), 7);
    });

    test('unknown, repeated and conflicting addresses reject instead of applying a prefix', () => {
        const { rows, identity } = harness();
        const transactions: readonly RowDataTransaction<Row>[] = [
            { update: [{ rowId: 'unknown', data: initial[0] }] },
            { remove: ['unknown'] },
            { remove: ['a', 'a'] },
            {
                update: [
                    { rowId: 'b', data: initial[0] },
                    { rowId: 'b', data: initial[1] },
                ],
            },
            { update: [{ rowId: 'b', data: initial[0] }], remove: ['b'] },
        ];
        for (const transaction of transactions) {
            assert.throws(
                () => prepareClientRowTransaction(rows, identity, transaction),
                /row|ID/i,
            );
            assert.deepEqual(data(rows), initial);
            assert.equal(identity.getRowId(1), 'b');
        }
    });

    test('duplicate final identities reject additions, key edits and index-sensitive IDs', (context) => {
        const warn = context.mock.method(console, 'warn', (): void => undefined);
        const { rows, identity } = harness();
        for (const transaction of [
            { add: [{ id: 'b', value: 7 }] },
            { update: [{ rowId: 'c', data: { id: 'a', value: 7 } }] },
        ])
            assert.throws(
                () => prepareClientRowTransaction(rows, identity, transaction),
                RowIdentityError,
            );
        assert.equal(warn.mock.callCount(), 2);
        const indexSensitive = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row, index): string => (row.id === 'd' ? 'b:1' : `${row.id}:${index}`),
        });
        assert.throws(
            () =>
                prepareClientRowTransaction(indexSensitive.rows, indexSensitive.identity, {
                    add: [{ id: 'd', value: 4 }],
                    addIndex: 3,
                }),
            RowIdentityError,
        );
        assert.equal(identity.getSourceIndexById('c'), 2);
        assert.deepEqual(data(rows), initial);
    });

    test('remove and re-add of one stable ID succeeds when the final set is unique', () => {
        const { rows, identity } = harness();
        const replacement = { id: 'b', value: 20 };
        const candidate = prepareClientRowTransaction(rows, identity, {
            remove: ['b'],
            add: [replacement],
        });
        assert.deepEqual(data(candidate.rowModel), [initial[0], initial[2], replacement]);
        assert.equal(candidate.identity.getSourceIndexById('b'), 2);
    });

    test('change lists retain input order while final indices account for removals and insertion', () => {
        const { rows, identity } = harness();
        const candidate = prepareClientRowTransaction(rows, identity, {
            update: [
                { rowId: 'c', data: { id: 'c', value: 30 } },
                { rowId: 'a', data: { id: 'a', value: 10 } },
            ],
            add: [
                { id: 'd', value: 4 },
                { id: 'e', value: 5 },
            ],
            remove: ['b'],
            addIndex: 1,
        });
        assert.deepEqual(
            candidate.updated.map((item) => [
                item.rowId,
                item.previousSourceIndex,
                item.sourceIndex,
            ]),
            [
                ['c', 2, 3],
                ['a', 0, 0],
            ],
        );
        assert.deepEqual(
            candidate.added.map((item) => item.sourceIndex),
            [1, 2],
        );
        assert.equal(candidate.rowModel.getSourceRow(0), candidate.updated[1].data);
    });

    test('generated replacements preserve assigned IDs and epoch; structural changes reset the epoch', () => {
        for (const config of [
            null,
            { kind: 'generated', strategy: 'index' },
            { kind: 'generated', strategy: 'uuid' },
        ] as const) {
            const { rows, identity } = harness(config);
            const oldId = identity.getRowId(1)!;
            const candidate = prepareClientRowTransaction(rows, identity, {
                update: [{ rowId: oldId, data: { id: 'changed', value: 20 } }],
            });
            assert.equal(candidate.identity.getDataEpoch(), identity.getDataEpoch());
            for (let index = 0; index < 3; index++)
                assert.equal(candidate.identity.getRowId(index), identity.getRowId(index));
            const structural = prepareClientRowTransaction(rows, identity, { remove: [oldId] });
            assert.notEqual(structural.identity.getDataEpoch(), identity.getDataEpoch());
            assert.notEqual(structural.identity.getRowId(0), identity.getRowId(0));
            assert.equal(identity.getRowId(1), oldId);
        }
    });

    test('frozen change metadata does not freeze caller-owned rows or publish mutable input arrays', () => {
        const { rows, identity } = harness();
        const added = { id: 'd', value: 4 };
        const add = [added];
        const candidate = prepareClientRowTransaction(rows, identity, { add });
        add.length = 0;
        assert.equal(candidate.rowModel.getSourceRow(3), added);
        assert.equal(Object.isFrozen(added), false);
        assert.equal(Object.isFrozen(candidate), true);
        for (const list of [candidate.added, candidate.updated, candidate.removed]) {
            assert.equal(Object.isFrozen(list), true);
            for (const record of list) assert.equal(Object.isFrozen(record), true);
        }
    });

    test('input lists are snapshotted before candidate identity callbacks can alter them', () => {
        const add: Row[] = [
            { id: 'd', value: 4 },
            { id: 'e', value: 5 },
        ];
        let mutate = false;
        const { rows, identity } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row): string => {
                if (mutate) add.length = 0;
                return row.id;
            },
        });
        mutate = true;
        const candidate = prepareClientRowTransaction(rows, identity, { add });
        assert.equal(candidate.rowModel.getSourceRowCount(), 5);
        assert.deepEqual(
            candidate.added.map((item) => item.data.id),
            ['d', 'e'],
        );
    });

    test('late getter failure leaves the accepted mapping, IDs, versions and row objects intact', () => {
        let fail = false;
        const { rows, identity } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row): string => {
                if (fail && row.id === 'c') throw new Error('late failure');
                return row.id;
            },
        });
        rows.commitDisplayView(
            { mapping: new Uint32Array([2, 0]), totalRowCount: 2, windowStart: 0, windowLength: 2 },
            8,
        );
        const cache = identity.getCacheSize();
        fail = true;
        assert.throws(
            () =>
                prepareClientRowTransaction(rows, identity, {
                    update: [{ rowId: 'a', data: { id: 'new-a', value: 7 } }],
                }),
            /late failure/,
        );
        assert.deepEqual(data(rows), initial);
        assert.equal(rows.getRow(0), initial[2]);
        assert.deepEqual(
            [rows.getDataVersion(), rows.getMappingVersion(), rows.getAcceptedProcessingVersion()],
            [0, 1, 8],
        );
        assert.equal(identity.getCacheSize(), cache);
        assert.equal(identity.getRowId(0), 'a');
        assert.equal(identity.getDataEpoch(), 'accepted-epoch');
    });

    test('direct transaction rejection never reads the lazy source', () => {
        let reads = 0;
        const direct = new DirectRowModel<Row>({
            getRowCount: (): number => 1_000_000,
            getRow: (): Row => {
                reads++;
                return initial[0];
            },
        });
        const identity = new RowIdentityModel(direct, null);
        assert.throws(
            () =>
                prepareClientRowTransaction(
                    direct as unknown as ClientSideRowModel<Row>,
                    identity,
                    { add: [initial[0]] },
                ),
            /client/i,
        );
        assert.equal(reads, 0);
    });

    test('untyped malformed collections, rows, indices, addresses and fields fail atomically', () => {
        const { rows, identity } = harness();
        const invalid: readonly unknown[] = [
            null,
            [],
            2,
            { unexpected: [] },
            { add: {} },
            { update: {} },
            { remove: 'a' },
            { add: [null] },
            { add: new Array(1) },
            { update: [null] },
            { update: [{ data: initial[0] }] },
            { update: [{ rowId: ' ', data: initial[0] }] },
            { update: [{ rowId: 'b', data: 2 }] },
            { update: [{ rowId: 'b', data: initial[0], typo: true }] },
            { remove: [2] },
            { remove: [''] },
            { addIndex: -1 },
            { addIndex: 4 },
            { addIndex: 0.5 },
            { addIndex: NaN },
            { addIndex: null },
            { addIndex: '1' },
            { remove: ['a'], addIndex: 3 },
        ];
        for (const transaction of invalid)
            assert.throws(() =>
                prepareClientRowTransaction(rows, identity, transaction as RowDataTransaction<Row>),
            );
        assert.deepEqual(data(rows), initial);
    });

    test('public row transaction declarations stay structural and preserve row typing', () => {
        const update: RowDataUpdate<Row> = { rowId: 'a', data: initial[0] };
        const transaction: RowDataTransaction<Row> = {
            update: [update],
            add: initial,
            remove: ['b'],
            addIndex: 0,
        };
        assert.equal(transaction.update?.[0], update);
        // @ts-expect-error Updates require complete typed row data, not a field patch.
        const invalid: RowDataUpdate<Row> = { rowId: 'a', data: { value: 2 } };
        void invalid;
    });

    test('foreign or destroyed identity cannot authorize even an empty source transaction', () => {
        const first = harness();
        const second = harness();
        assert.throws(
            () => prepareClientRowTransaction(first.rows, second.identity, {}),
            /identity.*row model/i,
        );
        first.identity.destroy();
        assert.throws(
            () => prepareClientRowTransaction(first.rows, first.identity, {}),
            /destroyed/i,
        );
    });

    test('a failed identity candidate releases its source and callback references', (context) => {
        context.mock.method(console, 'warn', (): void => undefined);
        const destroyed: RowIdentityModel<Row>[] = [];
        const original = RowIdentityModel.prototype.destroy;
        context.mock.method(
            RowIdentityModel.prototype,
            'destroy',
            function (this: RowIdentityModel<Row>): void {
                destroyed.push(this);
                original.call(this);
            },
        );
        const { rows, identity } = harness();
        assert.throws(
            () => prepareClientRowTransaction(rows, identity, { add: [{ id: 'b', value: 9 }] }),
            RowIdentityError,
        );
        assert.equal(destroyed.length, 1);
        assert.notEqual(destroyed[0], identity);
        assert.equal(destroyed[0].getCacheSize(), 0);
        assert.throws(() => destroyed[0].getRowId(0), /destroyed/);
        assert.equal(identity.getRowId(1), 'b');
    });

    test('large additions do not spread arguments or mutate source arrays', () => {
        const { rows, identity } = harness();
        const add = Array.from({ length: 100_000 }, (_, index) => ({
            id: `added-${index}`,
            value: index,
        }));
        const candidate = prepareClientRowTransaction(rows, identity, { add, addIndex: 1 });
        assert.equal(candidate.rowModel.getSourceRowCount(), 100_003);
        assert.equal(candidate.rowModel.getSourceRow(100_001), initial[1]);
        assert.equal(candidate.added[99_999].sourceIndex, 100_000);
        assert.equal(candidate.identity.getSourceIndexById('added-99999'), 100_000);
        assert.deepEqual(data(rows), initial);
        assert.equal(add.length, 100_000);
        candidate.identity.destroy();
    });
});
