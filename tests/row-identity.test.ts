import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { RowIdentityModel, RowIdentityError } from '../src/model/RowIdentityModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import type { VisibilityRequest } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import type { NormalizedRowIdentity } from '../src/model/RowIdentityModel.ts';
import type { RowAddress } from '../src/types.ts';

interface Row {
    id: number;
    name: string;
}
const rows: Row[] = [
    { id: 1, name: 'one' },
    { id: 2, name: 'two' },
    { id: 3, name: 'three' },
];

function harness(
    identity: Readonly<NormalizedRowIdentity<Row>> | null,
    required = true,
    input = rows,
    ensureVisible?: (request: Readonly<VisibilityRequest>) => boolean,
    eager = false,
): { pipeline: GridCommandPipeline<Row>; events: string[] } {
    const columns = new ColumnModel<Row>([{ key: 'id', isSortable: true }, { key: 'name' }]);
    const events: string[] = [];
    const service = new GridEventService();
    service.addEventListener('error', (event) => events.push(`error:${event.operation}`));
    service.addEventListener('modelUpdated', () => events.push('model'));
    const options = {
        rowModel: new ClientSideRowModel(input),
        rowIdentity: identity,
        identityRequired: required,
        identityEager: eager,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        columnModel: columns,
        valueService: new ValueService<Row>(),
        eventService: service,
        hooks: {
            ensureVisible,
            resetScrollTop: (): number => events.push('scroll'),
            scheduleRender: (): number => events.push('schedule'),
            updatePresentation: (): number => events.push('present'),
        },
    };
    const pipeline = new GridCommandPipeline(options);
    return { pipeline, events };
}

describe('Eager client identity index', () => {
    const countedGetter = (calls: { count: number }): Readonly<NormalizedRowIdentity<Row>> => ({
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row): string => {
            calls.count++;
            return `row:${row.id}`;
        },
    });

    test('is prepared with each accepted source instead of on the first ID lookup', () => {
        const calls = { count: 0 };
        const { pipeline } = harness(countedGetter(calls), false, rows, undefined, true);
        pipeline.initialize();
        pipeline.setRowData([...rows, { id: 4, name: 'four' }]);
        const prepared = calls.count;
        assert.ok(prepared >= 4, 'every replacement row ID was computed during acceptance');
        const identity = pipeline.getIdentityModel();
        assert.equal(identity.getSourceIndexById('row:4'), 3);
        assert.equal(calls.count, prepared, 'lookup reuses the prepared reverse index');
    });

    test('stays lazy when the capability is not enabled', () => {
        const calls = { count: 0 };
        const { pipeline } = harness(countedGetter(calls), false);
        pipeline.initialize();
        pipeline.setRowData([...rows]);
        const before = calls.count;
        pipeline.getIdentityModel().getSourceIndexById('row:2');
        assert.ok(calls.count > before, 'the reverse index is built by the first lookup');
    });
});

describe('Row identity transaction integration', () => {
    test('prepares typed composite keys before publication and preserves them across sort/page', () => {
        const { pipeline } = harness({ kind: 'key', keys: ['id', 'name'] });
        pipeline.initialize();
        const first = pipeline.getRowModel().getRowNode(0)?.id;
        assert.equal(first, 'key:[["number",1],["string","one"]]');
        pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'id', direction: 'desc' }] }, 'api');
        assert.equal(pipeline.getRowModel().getRowNode(2)?.id, first);
        pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 2, pageSize: 1 } },
            'api',
        );
        assert.equal(pipeline.getRowModel().getRowNode(0)?.id, first);
    });

    test('scalar/composite key mutation publishes only on refresh; a later collision preserves the accepted index', (context) => {
        context.mock.method(console, 'warn', () => undefined);
        for (const keys of [['id'], ['id', 'name']]) {
            const input = rows.map((row) => ({ ...row }));
            const { pipeline } = harness({ kind: 'key', keys }, true, input);
            pipeline.initialize();
            const previousIdentity = pipeline.getIdentityModel();
            const previousId = pipeline.getRowModel().getRowNode(0)!.id;
            input[0].id = 40;
            input[0].name = 'changed';
            assert.equal(pipeline.getRowModel().getRowNode(0)!.id, previousId);
            pipeline.refreshRows();
            const acceptedId = pipeline.getRowModel().getRowNode(0)!.id;
            assert.notEqual(acceptedId, previousId);
            assert.equal(pipeline.resolveRowAddress({ rowId: previousId }), undefined);
            assert.equal(pipeline.resolveRowAddress({ rowId: acceptedId }), 0);
            assert.equal(previousIdentity.getCacheSize(), 0);
            const model = pipeline.getRowModel();
            const state = pipeline.getState();
            const versions = pipeline.getVersions();
            input[0].id = input[1].id;
            input[0].name = input[1].name;
            assert.throws(() => pipeline.refreshRows(), /Duplicate row ID/);
            assert.equal(pipeline.getRowModel(), model);
            assert.deepEqual(pipeline.getState(), state);
            assert.deepEqual(pipeline.getVersions(), versions);
            assert.equal(pipeline.getRowModel().getRowNode(0)!.id, acceptedId);
            pipeline.destroy();
        }
    });

    test('getter IDs are validated once per accepted data revision, not once per row binding', () => {
        let calls = 0;
        const { pipeline } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row) => {
                calls++;
                return String(row.id);
            },
        });
        pipeline.initialize();
        assert.equal(calls, 3);
        for (let repeat = 0; repeat < 10; repeat++) pipeline.getRowModel().getRowNode(0);
        pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
            'api',
        );
        assert.equal(calls, 3);
        pipeline.refreshRows();
        assert.equal(calls, 6);
    });

    test('duplicates warn once per candidate and reject replacement without changing state/versions/model', (context) => {
        const warning = context.mock.method(console, 'warn', () => undefined);
        const { pipeline, events } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row) => String(row.id),
        });
        pipeline.initialize();
        const model = pipeline.getRowModel();
        const versions = pipeline.getVersions();
        const state = pipeline.getState();
        assert.throws(() => pipeline.setRowData([rows[0], rows[0]]), /Duplicate row ID/);
        assert.equal(warning.mock.callCount(), 1);
        assert.equal(pipeline.getRowModel(), model);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(pipeline.getState(), state);
        assert.deepEqual(events, ['error:rowIdentity']);
    });

    test('failed getter and nested mutation leave all accepted state unchanged', () => {
        let throws = false;
        const { pipeline, events } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row) => {
                if (throws) {
                    pipeline.refreshRows();
                }
                return String(row.id);
            },
        });
        pipeline.initialize();
        const model = pipeline.getRowModel();
        const versions = pipeline.getVersions();
        throws = true;
        assert.throws(() => pipeline.refreshRows(), /row identity.*value processing/i);
        assert.equal(model.getDataVersion(), 0);
        assert.equal(pipeline.getRowModel(), model);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, ['error:rowIdentity']);
    });

    test('generated source-index identity is stable through processing and resets on refresh/replacement', () => {
        const { pipeline } = harness({ kind: 'generated', strategy: 'index' });
        pipeline.initialize();
        const id = pipeline.getRowModel().getRowNode(0)?.id;
        assert.match(id ?? '', /^generated:.*:0$/);
        pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'id', direction: 'desc' }] }, 'api');
        assert.equal(pipeline.getRowModel().getRowNode(2)?.id, id);
        pipeline.refreshRows();
        assert.notEqual(pipeline.getRowModel().getRowNode(2)?.id, id);
        const refreshed = pipeline.getRowModel().getRowNode(2)?.id;
        pipeline.setRowData([...rows]);
        assert.notEqual(pipeline.getRowModel().getRowNode(2)?.id, refreshed);
    });

    test('source switches revalidate mandatory identity and use the new source-provided getter', () => {
        const { pipeline } = harness(null, false);
        pipeline.initialize();
        pipeline.setRowSource({
            getRowCount: () => 1,
            getRow: () => rows[0],
            getRowId: () => 'from-source',
        });
        assert.equal(pipeline.getRowModel().getRowNode(0)?.id, 'from-source');
        const strict = harness({
            kind: 'getter',
            sourceProvided: true,
            getRowId: () => 'old-source',
        });
        assert.throws(() => strict.pipeline.initialize(), /identity.*source/i);
    });

    test('destroy releases the retained identity configuration and callbacks', () => {
        const { pipeline } = harness({
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row) => String(row.id),
        });
        pipeline.initialize();
        const identity = pipeline.getIdentityModel();
        pipeline.destroy();
        assert.equal(Reflect.get(pipeline, 'identityConfig'), null);
        assert.equal(Reflect.get(pipeline, 'rowIdGetter'), undefined);
        assert.equal(Reflect.get(identity, 'createUUID'), null);
        assert.throws(() => pipeline.getIdentityModel(), /not initialized/);
    });

    test('row addresses use current-page ranks and do not change state/versions or run processing', () => {
        const { pipeline, events } = harness({ kind: 'key', keys: ['id'] });
        pipeline.initialize();
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'id', direction: 'desc' }],
                pagination: { enabled: true, page: 1, pageSize: 1 },
            },
            'api',
        );
        const versions = pipeline.getVersions();
        events.length = 0;
        assert.equal(pipeline.resolveRowAddress({ displayIndex: 0 }), 0);
        assert.equal(pipeline.resolveRowAddress({ displayIndex: 1 }), undefined);
        assert.equal(pipeline.resolveRowAddress({ rowId: 'key:[["number",2]]' }), 0);
        assert.equal(pipeline.resolveRowAddress({ rowId: 'key:[["number",1]]' }), undefined);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    });

    test('bad row addresses and unsupported identity fail before a visibility hook', () => {
        const { pipeline } = harness(null, false);
        pipeline.initialize();
        for (const address of [
            null,
            {},
            [],
            { displayIndex: -1 },
            { displayIndex: 0.5 },
            { displayIndex: 0, rowId: '1' },
            { rowId: '' },
            { displayIndex: 0, extra: true },
        ]) {
            assert.throws(
                () => pipeline.resolveRowAddress(address as RowAddress),
                /address|index|identity/i,
            );
        }
        assert.throws(() => pipeline.resolveRowAddress({ rowId: '1' }), /identity.*support/i);
    });

    test('unavailable direct index targets require only the requested row and placeholder opt-in', () => {
        const { pipeline } = harness(null, false);
        pipeline.initialize();
        let reads = 0;
        pipeline.setRowSource({
            getRowCount: (): number => 1_000_000,
            getRow: (): undefined => {
                reads++;
                return undefined;
            },
        });
        assert.equal(pipeline.resolveRowAddress({ displayIndex: 999999 }), undefined);
        assert.equal(reads, 1);
        assert.equal(pipeline.resolveRowAddress({ displayIndex: 999999 }, true), 999999);
        assert.equal(reads, 1);
    });

    test('visibility-only requests preserve accepted mapping, versions, callbacks and events', () => {
        const requests: Readonly<VisibilityRequest>[] = [];
        let getters = 0;
        const { pipeline, events } = harness(
            {
                kind: 'getter',
                sourceProvided: false,
                getRowId: (row): string => {
                    getters++;
                    return String(row.id);
                },
            },
            true,
            rows,
            (request): boolean => {
                requests.push(request);
                return true;
            },
        );
        pipeline.initialize();
        pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'id', direction: 'desc' }] }, 'api');
        const versions = pipeline.getVersions();
        const accepted = pipeline.getRowModel();
        const mapping = Reflect.get(accepted, 'displayMapping') as unknown;
        assert.ok(mapping instanceof Uint32Array);
        events.length = 0;
        assert.equal(
            pipeline.ensureCellVisible({ row: { rowId: '1' }, colId: 'id' }, 'center'),
            true,
        );
        assert.equal(pipeline.ensureRowVisible({ displayIndex: 1 }, 'end'), true);
        assert.equal(pipeline.ensureColumnVisible('name', 'start'), true);
        assert.deepEqual(requests, [
            { displayIndex: 2, colId: 'id', alignment: 'center' },
            { displayIndex: 1, alignment: 'end' },
            { colId: 'name', alignment: 'start' },
        ]);
        assert.ok(requests.every(Object.isFrozen));
        assert.equal(getters, rows.length);
        assert.equal(pipeline.getRowModel(), accepted);
        assert.equal(Reflect.get(accepted, 'displayMapping'), mapping);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    });

    test('reentrant visibility from a row callback is rejected before native scroll', () => {
        let writes = 0;
        const { pipeline } = harness(null, false, rows, (): boolean => {
            writes++;
            return true;
        });
        pipeline.initialize();
        pipeline.setRowSource({
            getRowCount: (): number => 1,
            getRow: (): Row => {
                pipeline.ensureColumnVisible('id');
                return rows[0];
            },
        });
        assert.throws(() => pipeline.ensureRowVisible({ displayIndex: 0 }), /value processing/i);
        assert.equal(writes, 0);
    });
});

describe('Row identity projection and bounded capabilities', () => {
    test('typed tuples do not collide by concatenation, primitive type or inherited fields', () => {
        const input = [
            { a: 'a|b', b: 'c' },
            { a: 'a', b: 'b|c' },
            { a: 1, b: false },
            { a: '1', b: false },
        ];
        const identity = new RowIdentityModel(new ClientSideRowModel(input), {
            kind: 'key',
            keys: ['a', 'b'],
        });
        identity.prepareClient();
        assert.equal(new Set(input.map((_, index) => identity.getRowId(index))).size, 4);
        for (const row of [
            Object.create({ a: 1, b: 2 }) as object,
            { a: null, b: 1 },
            { a: Infinity, b: 1 },
            { a: {}, b: 1 },
        ]) {
            const invalid = new RowIdentityModel(new ClientSideRowModel([row]), {
                kind: 'key',
                keys: ['a', 'b'],
            });
            assert.throws(() => invalid.prepareClient(), RowIdentityError);
            assert.equal(invalid.getCacheSize(), 0);
        }
    });

    test('index generation neither scans nor allocates a full client identity map', (context) => {
        const model = new ClientSideRowModel(rows);
        const read = context.mock.method(model, 'getSourceRow');
        const identity = new RowIdentityModel(
            model,
            { kind: 'generated', strategy: 'index' },
            { createEpoch: (): string => 'epoch' },
        );
        identity.prepareClient();
        assert.equal(read.mock.callCount(), 0);
        assert.equal(identity.getCacheSize(), 0);
        assert.equal(identity.getRowId(2), 'generated:epoch:2');
        assert.equal(identity.getSourceIndexById('generated:epoch:2'), 2);
        assert.equal(identity.getSourceIndexById('generated:epoch:02'), undefined);
        assert.equal(identity.getSourceIndexById('generated:other:2'), undefined);
        assert.equal(identity.getCacheSize(), 0);
    });

    test('UUID generation runs once per client row and remains independent of epoch generation', () => {
        let calls = 0;
        const model = new ClientSideRowModel(rows);
        const identity = new RowIdentityModel(
            model,
            { kind: 'generated', strategy: 'uuid' },
            { createEpoch: (): string => 'epoch', createUUID: (): string => `uuid-${++calls}` },
        );
        identity.prepareClient();
        assert.equal(calls, 3);
        assert.equal(identity.getRowId(0), 'generated:epoch:uuid-1');
        identity.prepareClient();
        for (let repeat = 0; repeat < 5; repeat++) identity.getRowId(0);
        assert.equal(calls, 3);
    });

    test('first partial UUID access is reused when the full client index is prepared later', () => {
        let calls = 0;
        const identity = new RowIdentityModel(
            new ClientSideRowModel(rows),
            { kind: 'generated', strategy: 'uuid' },
            { createEpoch: (): string => 'epoch', createUUID: (): string => `uuid-${++calls}` },
        );
        const first = identity.getRowId(0);
        identity.prepareClient();
        assert.equal(identity.getRowId(0), first);
        assert.equal(calls, 3);
    });

    test('client retention does not consume an unused source-sized cohort but still checks lifecycle', () => {
        const identity = new RowIdentityModel(new ClientSideRowModel(rows), {
            kind: 'key',
            keys: ['id'],
        });
        identity.prepareClient();
        let iterations = 0;
        function* indices(): Generator<number> {
            iterations++;
            yield* rows.keys();
        }
        const ids = rows.map((_, index) => identity.getRowId(index));
        identity.retainSourceIndices(indices());
        assert.equal(iterations, 0);
        assert.equal((Reflect.get(identity, 'retained') as ReadonlySet<number>).size, 0);
        assert.deepEqual(
            rows.map((_, index) => identity.getRowId(index)),
            ids,
        );
        identity.destroy();
        assert.throws(() => identity.retainSourceIndices(indices()), /destroyed/);
        assert.equal(iterations, 0);
    });

    test('direct retention consumes lazy indices synchronously and rejects stale epochs before iteration', () => {
        class RevisionedRows extends DirectRowModel<Row> {
            revision = 0;
            getSourceIdentityRevision(): number {
                return this.revision;
            }
        }
        let getters = 0;
        const source = new RevisionedRows({
            getRowCount: (): number => rows.length,
            getRow: (index): Row => rows[index],
            getRowId: (row): string => {
                getters++;
                return String(row.id);
            },
        });
        const identity = new RowIdentityModel(source, null, { directCacheLimit: 1 });
        identity.getRowId(0);
        let iterations = 0;
        function* indices(): Generator<number> {
            iterations++;
            yield 0;
        }
        identity.retainSourceIndices(indices());
        assert.equal(iterations, 1);
        identity.getRowId(1);
        identity.getRowId(2);
        const calls = getters;
        assert.equal(identity.getRowId(0), '1');
        assert.equal(getters, calls);
        assert.ok(identity.getCacheSize() <= 2);
        source.revision++;
        assert.throws(() => identity.retainSourceIndices(indices()), /epoch is stale/);
        assert.equal(iterations, 1);
        assert.deepEqual([...(Reflect.get(identity, 'retained') as ReadonlySet<number>)], [0]);
        identity.destroy();
        assert.throws(() => identity.retainSourceIndices(indices()), /destroyed/);
        assert.equal(iterations, 1);
    });

    test('lazy million-source reads stay bounded and retained identities are not evicted', () => {
        let reads = 0;
        let getters = 0;
        const source = {
            getRowCount: (): number => 1_000_000,
            getRow: (index: number): Row => {
                reads++;
                return { id: index, name: 'row' };
            },
            getRowId: (row: Row): string => {
                getters++;
                return String(row.id);
            },
            getRowIndexById: (id: string): number => Number(id),
        };
        const identity = new RowIdentityModel(new DirectRowModel(source), null, {
            required: true,
            directCacheLimit: 4,
        });
        identity.prepareClient();
        assert.equal(reads, 0);
        identity.getRowId(0);
        identity.retainSourceIndices([0]);
        for (let index = 1; index <= 20; index++) identity.getRowId(index);
        assert.ok(identity.getCacheSize() <= 5);
        const count = getters;
        assert.equal(identity.getRowId(0), '0');
        assert.equal(getters, count);
        assert.equal(identity.getDisplayIndexById('999999'), 999999);
        assert.ok(reads < 30);
        identity.destroy();
        assert.equal(identity.getCacheSize(), 0);
        assert.throws(() => identity.getRowId(0), /destroyed/);
    });

    test('destroy clears client UUID storage, reverse index and generator even if retained', () => {
        const identity = new RowIdentityModel(
            new ClientSideRowModel(rows),
            { kind: 'generated', strategy: 'uuid' },
            { createEpoch: (): string => 'epoch', createUUID: (): string => crypto.randomUUID() },
        );
        identity.getRowId(0);
        identity.prepareClient();
        identity.retainSourceIndices([0, 1]);
        assert.equal(identity.getCacheSize(), 3);
        assert.equal((Reflect.get(identity, 'byId') as ReadonlyMap<string, number>).size, 3);
        identity.destroy();
        identity.destroy();
        for (const field of ['rows', 'config', 'createUUID', 'clientIds'])
            assert.equal(Reflect.get(identity, field), null);
        for (const field of ['byId', 'byIndex', 'conflicts', 'retained'])
            assert.equal((Reflect.get(identity, field) as { readonly size: number }).size, 0);
        assert.throws(() => identity.prepareClient(), /destroyed/);
        assert.throws(() => identity.retainSourceIndices([0]), /destroyed/);
    });

    test('destroy clears bounded direct collision diagnostics and retained entries', (context) => {
        context.mock.method(console, 'warn', () => undefined);
        const identity = new RowIdentityModel(
            new DirectRowModel({
                getRowCount: (): number => 3,
                getRow: (): Row => rows[0],
                getRowId: (): string => 'duplicate',
            }),
            null,
            { required: true },
        );
        identity.getRowId(0);
        identity.retainSourceIndices([0]);
        assert.throws(() => identity.getRowId(1), /Duplicate row ID/);
        assert.equal((Reflect.get(identity, 'conflicts') as ReadonlyMap<string, unknown>).size, 1);
        identity.destroy();
        for (const field of ['byId', 'byIndex', 'conflicts', 'retained'])
            assert.equal((Reflect.get(identity, field) as { readonly size: number }).size, 0);
        assert.equal(identity.getCacheSize(), 0);
        assert.equal(Reflect.get(identity, 'rows'), null);
        assert.equal(Reflect.get(identity, 'config'), null);
        assert.throws(() => identity.getSourceIndexById('duplicate'), /destroyed/);
    });

    test('observed direct collisions reject both identities and log once', (context) => {
        const warning = context.mock.method(console, 'warn', () => undefined);
        const model = new DirectRowModel({
            getRowCount: (): number => 2,
            getRow: (): Row => rows[0],
            getRowId: (): string => 'duplicate',
            getRowIndexById: (): number => 0,
        });
        const identity = new RowIdentityModel(model, null, { required: true });
        identity.getRowId(0);
        assert.throws(() => identity.getRowId(1), /Duplicate row ID/);
        assert.throws(() => identity.getRowId(1), /Duplicate row ID/);
        assert.throws(() => identity.getRowId(0), /Duplicate row ID/);
        assert.throws(() => identity.getSourceIndexById('duplicate'), /Duplicate row ID/);
        assert.equal(warning.mock.callCount(), 1);
        assert.equal(identity.getCacheSize(), 1);
    });

    test('lookup validates callbacks, safe bounds and matching ID without source enumeration', () => {
        for (const lookup of [
            (): number => -1,
            (): number => 2,
            (): number => 0.5,
            (): number => NaN,
            (): number => Number.MAX_SAFE_INTEGER,
            (): never => {
                throw new Error('lookup failed');
            },
        ]) {
            const identity = new RowIdentityModel(
                new DirectRowModel({
                    getRowCount: (): number => 2,
                    getRow: (index: number): Row => rows[index],
                    getRowId: (row: Row): string => String(row.id),
                    getRowIndexById: lookup,
                }),
                null,
            );
            assert.throws(() => identity.getSourceIndexById('1'), RowIdentityError);
        }
        const wrong = new RowIdentityModel(
            new DirectRowModel({
                getRowCount: (): number => 2,
                getRow: (index: number): Row => rows[index],
                getRowId: (row: Row): string => String(row.id),
                getRowIndexById: (): number => 1,
            }),
            null,
        );
        assert.throws(() => wrong.getSourceIndexById('1'), /mismatch/);
        const missing = new RowIdentityModel(
            new DirectRowModel({
                getRowCount: (): number => 2,
                getRow: (): undefined => undefined,
                getRowId: (): string => '1',
                getRowIndexById: (): number => 0,
            }),
            null,
        );
        assert.equal(missing.getSourceIndexById('1'), undefined);
        const unavailable = new RowIdentityModel(
            new DirectRowModel({
                getRowCount: (): number => 2,
                getRow: (index: number): Row => rows[index],
                getRowId: (row: Row): string => String(row.id),
            }),
            null,
        );
        assert.throws(() => unavailable.getSourceIndexById('1'), /does not support/);
    });

    test('reverse projection uses final mapping/window and preserves IDs across pagination-only changes', () => {
        const model = new ClientSideRowModel(rows);
        const identity = new RowIdentityModel(model, {
            kind: 'getter',
            sourceProvided: false,
            getRowId: (row): string => String(row.id),
        });
        identity.prepareClient();
        model.commitDisplayView(
            { mapping: new Uint32Array([2, 0]), totalRowCount: 2, windowStart: 0, windowLength: 1 },
            1,
        );
        assert.equal(identity.getDisplayIndexById('3'), 0);
        assert.equal(identity.getDisplayIndexById('1'), undefined);
        assert.equal(identity.getDisplayIndexById('2'), undefined);
        model.commitPaginationWindow(1, 1, 2);
        assert.equal(identity.getDisplayIndexById('1'), 0);
        assert.equal(identity.getDisplayIndexById('3'), undefined);
        assert.equal(identity.getRowId(0), '1');
    });
});
