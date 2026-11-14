import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PinnedRowModel, resolvePinnedRowBudget } from '../src/model/PinnedRowModel.ts';
import * as pinned from '../src/model/PinnedRowModel.ts';

test('WP5 supplied addresses are canonical and reject accessors without calling them', () => {
    assert.equal(typeof pinned.snapshotPinnedRowAddress, 'function');
    const top = pinned.snapshotPinnedRowAddress({ id: 'same', region: 'top', kind: 'pinned' });
    assert.equal(Object.isFrozen(top), true);
    assert.equal(
        pinned.pinnedRowAddressKey(top),
        pinned.pinnedRowAddressKey({ kind: 'pinned', region: 'top', id: 'same' }),
    );
    assert.notEqual(
        pinned.pinnedRowAddressKey(top),
        pinned.pinnedRowAddressKey({ kind: 'pinned', region: 'bottom', id: 'same' }),
    );
    let calls = 0;
    const accessor = {
        kind: 'pinned',
        region: 'top',
        get id(): string {
            calls++;
            return 'same';
        },
    };
    for (const value of [
        accessor,
        null,
        [],
        { kind: 'pinned', region: 'body', id: 'same' },
        { kind: 'pinned', region: 'top', id: '' },
        { ...top, sourceIndex: 0 },
    ])
        assert.throws(() => pinned.snapshotPinnedRowAddress(value), /pinned.*address/i);
    assert.equal(calls, 0);
});

test('WP5 supplied two-region candidate is atomic and rejects stale publication', () => {
    const model = new PinnedRowModel<{ value: number }>(26);
    assert.equal(typeof Reflect.get(model, 'prepareSnapshot'), 'function');
    const data = { value: 1 };
    const input = [{ id: 'same', data }];
    const first = model.prepareSnapshot(input, input)!;
    assert.deepEqual(model.getRows('top'), []);
    assert.deepEqual(model.getRows('bottom'), []);
    input[0].id = 'changed';
    first.commit();
    first.commit();
    assert.equal(model.getRevision(), 1);
    assert.equal(model.getRows('top')[0].id, 'same');
    assert.equal(model.getRows('bottom')[0].id, 'same');
    assert.equal(model.getRows('top')[0].data, data);
    const before = model.getRows('top');
    assert.throws(
        () =>
            model.prepareSnapshot(
                [{ id: 'new', data }],
                Array.from({ length: 101 }, (_, index) => ({ id: String(index), data })),
            ),
        /100/,
    );
    assert.throws(
        () =>
            model.prepareSnapshot([{ id: 'new', data }], [{ id: 'bad', data }], (_row, region) =>
                region === 'bottom' ? NaN : 13.5,
            ),
        /height/i,
    );
    assert.equal(model.getRows('top'), before);
    assert.equal(model.getRevision(), 1);
    const stale = model.prepareSnapshot([], [])!;
    model.prepareSet('top', [])!.commit();
    assert.throws(() => stale.commit(), /stale/i);
    model.destroy();
    assert.throws(() => first.commit(), /retired/i);
});

test('WP5 supplied height-only changes retain data versions and record identity', () => {
    const model = new PinnedRowModel<{ value: number }>(26);
    assert.equal(typeof Reflect.get(model, 'getDataVersion'), 'function');
    const data = { value: 1 };
    const input = [{ id: 'same', data }];
    model.prepareSet('top', input)!.commit();
    const rows = model.getRows('top');
    const dataVersion = model.getDataVersion('top');
    model.prepareSet('top', input, () => 13.5)!.commit();
    assert.equal(model.getRows('top'), rows);
    assert.equal(model.getHeight('top'), 13.5);
    assert.equal(model.getDataVersion('top'), dataVersion);
    assert.equal(model.getDataVersion('bottom'), 0);
    model.prepareSet('top', [{ id: 'same', data: { value: 2 } }], () => 13.5)!.commit();
    assert.equal(model.getDataVersion('top'), dataVersion + 1);
    assert.equal(
        model.prepareSet('top', model.getRows('top'), () => 13.5),
        null,
    );
    model.prepareClear()!.commit();
    assert.equal(model.getDataVersion('top'), dataVersion + 2);
    assert.equal(model.getDataVersion('bottom'), 0);
    model.destroy();
});

test('WP5 supplied records are captured before height callbacks observe caller mutations', () => {
    const model = new PinnedRowModel<object>(26);
    const input = [
        { id: 'a', data: {} },
        { id: 'b', data: {} },
    ];
    const prepared = model.prepareSet('top', input, (_row, _region, index) => {
        if (index === 0) input[1].id = 'mutated';
        return 26;
    })!;
    prepared.commit();
    assert.deepEqual(
        model.getRows('top').map((row) => row.id),
        ['a', 'b'],
    );
    model.destroy();
});

test('WP5 supplied snapshot captures both regions before any height callback', () => {
    const model = new PinnedRowModel<object>(26);
    const bottom = [{ id: 'bottom', data: {} }];
    model
        .prepareSnapshot([{ id: 'top', data: {} }], bottom, (_row, region) => {
            if (region === 'top') bottom[0].id = 'mutated';
            return 26;
        })!
        .commit();
    assert.equal(model.getRows('bottom')[0].id, 'bottom');
    model.destroy();
});

test('pinned rows prepare independently with region-qualified IDs and immutable record ownership', () => {
    const model = new PinnedRowModel<{ value: number }>(26);
    const data = { value: 1 };
    const input = [{ id: 'same', data }];
    const top = model.prepareSet('top', input)!;
    assert.deepEqual(model.getRows('top'), []);
    input[0].id = 'changed';
    top.commit();
    assert.deepEqual(model.getRows('top'), [{ id: 'same', data }]);
    assert.equal(Object.isFrozen(model.getRows('top')), true);
    assert.equal(Object.isFrozen(model.getRows('top')[0]), true);
    assert.equal(Object.isFrozen(data), false);
    const bottom = model.prepareSet('bottom', [{ id: 'same', data }])!;
    bottom.commit();
    assert.equal(model.getHeight('top'), 26);
    assert.equal(model.getHeight('bottom'), 26);
    assert.equal(model.getRevision(), 2);
    assert.equal(model.prepareSet('top', [{ id: 'same', data }]), null);
    const clear = model.prepareClear()!;
    assert.equal(model.getRows('top').length, 1);
    clear.commit();
    clear.commit();
    assert.equal(model.getRevision(), 3);
    assert.deepEqual(model.getRows('top'), []);
    assert.deepEqual(model.getRows('bottom'), []);
    assert.equal(model.prepareClear(), null);
});

test('pinned rows reject invalid collections/heights and stale candidates without partial publication', () => {
    const model = new PinnedRowModel<object>(26);
    const row = { id: 'x', data: {} };
    const first = model.prepareSet('top', [row])!;
    const stale = model.prepareSet('bottom', [row])!;
    assert.throws(() => model.prepareSet('top', [row, row]), /duplicate/i);
    assert.throws(
        () =>
            model.prepareSet(
                'top',
                Array.from({ length: 101 }, (_, id) => ({ id: String(id), data: {} })),
            ),
        /100/,
    );
    assert.throws(() => model.prepareSet('top', [{ id: '', data: {} }]), /id/i);
    assert.throws(() => model.prepareSet('top', [{ id: 'x', data: null }] as never), /data/i);
    assert.throws(() => model.prepareSet('top', [row], () => NaN), /height/i);
    assert.throws(() => model.prepareSet('top', [row], () => 7), /height/i);
    assert.deepEqual(model.getRows('top'), []);
    first.commit();
    assert.throws(() => stale.commit(), /stale/i);
    assert.deepEqual(model.getRows('bottom'), []);
    model.destroy();
    assert.throws(() => model.getRows('top'), /destroyed/i);
    assert.throws(() => first.commit(), /retired/i);
});

test('pinned explicit heights use bounded indexed offsets without changing caller data', () => {
    const model = new PinnedRowModel<{ height: number }>(30, { minHeight: 10, maxHeight: 60 });
    model
        .prepareSet(
            'top',
            [
                { id: 'a', data: { height: 10 } },
                { id: 'b', data: { height: 60 } },
            ],
            (row) => row.data.height,
        )!
        .commit();
    assert.equal(model.getHeight('top'), 70);
    assert.equal(model.getGeometry('top').offsetOf(1), 10);
    assert.equal(model.getGeometry('top').slotAt(10), 1);
});

test('pinned budget rejects explicit excess and degrades external shrink proportionally once', () => {
    const base = {
        availableLane: 300,
        topHeight: 100,
        bottomHeight: 150,
        minBodyHeight: 80,
        recoveryHeight: 30,
        measurable: true,
    };
    assert.throws(() => resolvePinnedRowBudget({ ...base, intent: 'command' }), /budget/i);
    const result = resolvePinnedRowBudget({ ...base, intent: 'external' });
    assert.equal(result.recoveryVisible, true);
    assert.equal(result.bodyHeight, 80);
    assert.equal(result.topClip, 76);
    assert.equal(result.bottomClip, 114);
    assert.equal(
        result.topClip + result.bottomClip + result.bodyHeight + result.recoveryHeight,
        300,
    );
    assert.deepEqual(
        resolvePinnedRowBudget({ ...base, intent: 'command', previousTotal: 260 }),
        result,
    );
    assert.throws(
        () => resolvePinnedRowBudget({ ...base, intent: 'command', previousTotal: 240 }),
        /budget/i,
    );
    const clear = resolvePinnedRowBudget({
        ...base,
        topHeight: 0,
        bottomHeight: 0,
        intent: 'command',
    });
    assert.equal(clear.recoveryVisible, false);
    assert.equal(clear.bodyHeight, 300);
    assert.equal(clear.topClip, 0);
});

test('pinned budget reserves no fake visible controls for hidden or tiny hosts', () => {
    const base = {
        availableLane: 40,
        topHeight: 100,
        bottomHeight: 100,
        minBodyHeight: 80,
        recoveryHeight: 30,
        measurable: true,
        intent: 'external' as const,
    };
    const tiny = resolvePinnedRowBudget(base);
    assert.equal(tiny.topClip, 0);
    assert.equal(tiny.bottomClip, 0);
    assert.equal(tiny.bodyHeight, 10);
    assert.equal(tiny.recoveryHeight, 30);
    const hidden = resolvePinnedRowBudget({ ...base, measurable: false, intent: 'command' });
    assert.deepEqual(hidden, {
        topClip: 0,
        bottomClip: 0,
        bodyHeight: 0,
        recoveryHeight: 0,
        recoveryVisible: false,
        pinBudgetExceeded: false,
    });
    const zero = resolvePinnedRowBudget({ ...base, availableLane: 0 });
    assert.equal(zero.recoveryVisible, false);
    assert.equal(zero.bodyHeight, 0);
    for (const availableLane of [-1, NaN, Infinity])
        assert.throws(() => resolvePinnedRowBudget({ ...base, availableLane }));
});
