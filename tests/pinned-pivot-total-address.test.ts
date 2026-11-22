import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FocusModel } from '../src/model/FocusModel.ts';
import {
    pinnedRegionAddressKey,
    snapshotPinnedRegionAddress,
} from '../src/model/PinnedRegionAddress.ts';
import { getPivotNodeLevel } from '../src/data/pivot/PivotKey.ts';

type TotalKind = 'groupTotal' | 'grandTotal';
interface PivotKeyInput {
    dataEpoch: string;
    schemaKey: string;
    groupPath: string[];
    totalKind: TotalKind;
}
interface PivotTotalInput {
    kind: 'pinnedTotal';
    region: 'top';
    owner: { kind: 'pivotResult'; key: PivotKeyInput };
}
const address = (totalKind: TotalKind, groupPath: string[]): PivotTotalInput => ({
    kind: 'pinnedTotal',
    region: 'top',
    owner: {
        kind: 'pivotResult',
        key: { dataEpoch: 'epoch', schemaKey: 'schema', groupPath, totalKind },
    },
});

describe('Pinned pivot total addresses', () => {
    test('snapshots a pivot-result owner immutably', () => {
        const path = ['a'];
        const input = address('groupTotal', path);
        const snapshot = snapshotPinnedRegionAddress(input);
        path.push('b');
        assert.deepEqual(snapshot, address('groupTotal', ['a']));
        assert.ok(Object.isFrozen(snapshot));
        assert.equal(
            pinnedRegionAddressKey(snapshot),
            pinnedRegionAddressKey(address('groupTotal', ['a'])),
        );
    });

    test('rejects non-aggregate and malformed pivot owners', () => {
        assert.throws(() => snapshotPinnedRegionAddress(address('groupTotal', [])), /aggregate/);
        assert.throws(() => snapshotPinnedRegionAddress(address('grandTotal', ['a'])), /aggregate/);
        const bad = address('groupTotal', ['a']);
        assert.throws(
            () =>
                snapshotPinnedRegionAddress({
                    ...bad,
                    owner: {
                        ...bad.owner,
                        key: { ...bad.owner.key, totalKind: 'none' as unknown as TotalKind },
                    },
                }),
            /aggregate/,
        );
        assert.throws(
            () =>
                snapshotPinnedRegionAddress({
                    ...bad,
                    owner: { ...bad.owner, key: { ...bad.owner.key, extra: 1 } },
                }),
            /aggregate/,
        );
    });

    test('region focus on a pinned pivot total can be prepared and committed', () => {
        const model = new FocusModel();
        const row = address('grandTotal', []);
        const change = model.prepareFocus({ kind: 'region', row, colId: 'c0' });
        assert.ok(change);
        model.commitPrepared(change);
        assert.equal(model.prepareFocus({ kind: 'region', row, colId: 'c0' }), null);
        model.destroy();
    });
});

describe('Pivot node level', () => {
    test('uses zero-based levels for groups and totals', () => {
        const base = { dataEpoch: 'e', schemaKey: 's' };
        assert.equal(
            getPivotNodeLevel({
                ...base,
                groupPath: ['a'],
                totalKind: 'none' as unknown as TotalKind,
            }),
            0,
        );
        assert.equal(
            getPivotNodeLevel({
                ...base,
                groupPath: ['a', 'b'],
                totalKind: 'none' as unknown as TotalKind,
            }),
            1,
        );
        assert.equal(getPivotNodeLevel({ ...base, groupPath: [], totalKind: 'grandTotal' }), 0);
        assert.equal(getPivotNodeLevel({ ...base, groupPath: ['a'], totalKind: 'groupTotal' }), 1);
    });
});
