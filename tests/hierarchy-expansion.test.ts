import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    HierarchyStateModel,
    hierarchyStatesEqual,
} from '../src/data/hierarchy/HierarchyStateModel.ts';
import { encodeHierarchyKey, HierarchyPathInterner } from '../src/data/hierarchy/HierarchyKey.ts';
import type { HierarchyBranchKey, HierarchyState } from '../src/data/hierarchy/HierarchyTypes.ts';

function key(...path: string[]): Extract<HierarchyBranchKey, { mode: 'group' }> {
    return {
        mode: 'group',
        columns: ['dept', 'team'],
        path: path.map(encodeHierarchyKey),
        kind: 'branch',
    };
}
function initial(
    depth: number | 'all' = 0,
    overrides: readonly { key: HierarchyBranchKey; expanded: boolean }[] = [],
): HierarchyState {
    return {
        mode: 'group',
        columns: ['dept', 'team'],
        valueColumns: [],
        aggregationScope: 'filtered',
        groupTotals: false,
        grandTotal: false,
        expansion: { defaultExpandedDepth: depth, overrides },
    };
}

describe('Owned hierarchy expansion state', () => {
    test('detached root equality preserves equivalent policies and separates intern namespaces', () => {
        const first = new HierarchyStateModel(initial());
        first.commitPrepared(first.prepareExpansion(key('A'), true)!);
        const old = first.getSnapshot();
        first.commitPrepared(first.prepareExpansion(key('B'), true)!);
        first.commitPrepared(first.prepareExpansion(key('B'), false)!);
        assert.equal(hierarchyStatesEqual(old, first.getSnapshot()), true);
        const other = new HierarchyStateModel(initial(0, [{ key: key('B'), expanded: true }]));
        assert.equal(hierarchyStatesEqual(old, other.getSnapshot()), false);
        const equal = new HierarchyStateModel(initial(0, [{ key: key('A'), expanded: true }]));
        assert.equal(hierarchyStatesEqual(old, equal.getSnapshot()), true);
        const saved = first.getSnapshot();
        first.destroy();
        other.destroy();
        equal.destroy();
        assert.equal(hierarchyStatesEqual(old, saved), true);
        assert.equal(
            JSON.stringify(saved).includes(encodeHierarchyKey('A').replaceAll('"', '\\"')),
            true,
        );
    });

    test('authoritative prefix removal retires only its persistent overrides and preserves shared index paths', () => {
        const paths = new HierarchyPathInterner();
        const tx = paths.begin();
        const held = tx.intern(key('A', 'a').path);
        tx.commit();
        paths.retain(held);
        const model = new HierarchyStateModel(
            initial(0, [
                { key: key('A', 'a'), expanded: true },
                { key: key('A', 'b'), expanded: true },
                { key: key('B'), expanded: true },
            ]),
            paths,
        );
        const before = model.getSnapshot();
        const change = model.prepareRemovePrefixes([paths.find(key('A').path)!])!;
        assert.equal(model.isExpanded(key('A', 'a')), true);
        model.commitPrepared(change);
        assert.equal(model.isExpanded(key('A', 'a')), false);
        assert.equal(model.isExpanded(key('B')), true);
        assert.equal(paths.has(held), true);
        assert.equal(paths.getSize(), 3);
        assert.equal(before.mode !== 'flat' && before.expansion.overrides.length, 3);
        model.destroy();
        paths.release(held);
        assert.equal(paths.getSize(), 0);
    });
    test('snapshots retain only declared scalar metadata, never extra owner properties', () => {
        const state = initial();
        if (state.mode === 'flat') assert.fail('Expected hierarchy');
        const entry = { colId: 'dept', aggFunc: 'count', owner: { privateGrid: true } };
        const model = new HierarchyStateModel({ ...state, valueColumns: [entry] });
        const saved = model.getSnapshot();
        if (saved.mode === 'flat') assert.fail('Expected hierarchy');
        assert.deepEqual(Object.keys(saved.valueColumns[0]), ['colId', 'aggFunc']);
        model.destroy();
        assert.equal(JSON.stringify(saved).includes('privateGrid'), false);
    });

    test('path interning stages atomically and rejects stale transactions before publication', () => {
        const paths = new HierarchyPathInterner();
        const first = paths.begin();
        const abandoned = first.intern(key('A').path);
        const second = paths.begin();
        const current = second.intern(key('B', 'b').path);
        assert.equal(paths.getSize(), 0);
        second.commit();
        paths.retain(current);
        assert.throws(() => first.commit(), /stale/i);
        assert.throws(() => paths.retain(abandoned), /foreign|released/i);
        assert.equal(paths.getSize(), 2);
        paths.release(current);
        assert.equal(paths.getSize(), 0);
    });

    test('destroy releases only the state participant references from a shared interner', () => {
        const paths = new HierarchyPathInterner();
        const transaction = paths.begin();
        const heldByIndex = transaction.intern(key('A', 'a').path);
        transaction.commit();
        paths.retain(heldByIndex);
        const model = new HierarchyStateModel(
            initial(0, [{ key: key('A', 'a'), expanded: true }]),
            paths,
        );
        const old = model.getSnapshot();
        model.destroy();
        assert.equal(paths.getSize(), 2);
        paths.release(heldByIndex);
        assert.equal(paths.getSize(), 0);
        paths.destroy();
        assert.ok(JSON.stringify(old).includes('expanded'));
    });

    test('schema failure and reentrant preparation cannot commit a queued candidate', () => {
        const model = new HierarchyStateModel(initial());
        const queued = model.prepareExpansion(key('A'), true)!;
        const state = initial();
        Object.defineProperty(state, 'valueColumns', {
            get: (): never => {
                model.commitPrepared(queued);
                throw new Error('Unreachable');
            },
        });
        assert.throws(() => model.prepareState(state), /preparation/i);
        assert.throws(
            () => model.prepareExpansion({ ...key('A'), columns: ['other'] }, true),
            /schema/i,
        );
        assert.equal(model.getVersion(), 0);
        assert.equal(model.getPathCount(), 0);
        model.commitPrepared(queued);
        assert.equal(model.isExpanded(key('A')), true);
    });

    test('deep tree paths build, release and serialize iteratively', () => {
        const path = Array.from({ length: 10000 }, (_, index) => encodeHierarchyKey(String(index)));
        const branch: HierarchyBranchKey = { mode: 'tree', columns: [], path, kind: 'branch' };
        const state: HierarchyState = {
            mode: 'tree',
            columns: [],
            valueColumns: [],
            aggregationScope: 'filtered',
            groupTotals: false,
            grandTotal: false,
            expansion: { defaultExpandedDepth: 0, overrides: [] },
        };
        const model = new HierarchyStateModel(state);
        const change = model.prepareExpansion(branch, true)!;
        assert.equal(change.work.pathNodesCreated, 10000);
        model.commitPrepared(change);
        const snapshot = model.getSnapshot();
        model.commitPrepared(model.prepareExpansion(branch, false)!);
        assert.equal(model.getPathCount(), 0);
        model.destroy();
        if (snapshot.mode === 'flat') assert.fail('Expected tree');
        assert.deepEqual(snapshot.expansion.overrides[0].key.path, path);
        assert.ok(JSON.stringify(snapshot).length > 10000);
    });
    test('prepares without publishing and commits one immutable revision', () => {
        const model = new HierarchyStateModel(initial());
        const before = model.getSnapshot();
        const change = model.prepareExpansion(key('A'), true);
        assert.ok(change);
        assert.equal(model.getSnapshot(), before);
        assert.equal(model.getVersion(), 0);
        assert.equal(model.isExpanded(key('A')), false);
        assert.equal(model.getPathCount(), 0);
        model.commitPrepared(change);
        assert.equal(model.getVersion(), 1);
        assert.equal(model.isExpanded(key('A')), true);
        assert.equal(model.getPathCount(), 1);
        assert.ok(Object.isFrozen(model.getSnapshot()));
        assert.throws(() => model.commitPrepared(change), /stale|foreign|invalid/i);
    });
    test('equivalent commands preserve snapshots, revisions and path allocation', () => {
        const model = new HierarchyStateModel(initial());
        assert.equal(model.prepareExpansion(key('A'), false), null);
        assert.equal(model.getPathCount(), 0);
        model.commitPrepared(model.prepareExpansion(key('A'), true)!);
        const snapshot = model.getSnapshot();
        assert.equal(model.prepareExpansion(key('A'), true), null);
        assert.equal(
            model.prepareState(JSON.parse(JSON.stringify(snapshot)) as HierarchyState),
            null,
        );
        assert.equal(model.getVersion(), 1);
        assert.equal(model.getSnapshot(), snapshot);
    });
    test('a discarded, stale or foreign candidate cannot leak paths or publish partial state', () => {
        const model = new HierarchyStateModel(initial());
        const other = new HierarchyStateModel(initial());
        const first = model.prepareExpansion(key('A'), true)!;
        const second = model.prepareExpansion(key('B', 'b'), true)!;
        assert.equal(model.getPathCount(), 0);
        assert.throws(() => other.commitPrepared(first), /foreign|invalid/i);
        model.commitPrepared(second);
        assert.equal(model.getPathCount(), 2);
        assert.throws(() => model.commitPrepared(first), /stale/i);
        assert.equal(model.getPathCount(), 2);
        assert.equal(model.isExpanded(key('A')), false);
    });
    test('old lazy snapshots survive more toggles, path reclamation and destroy', () => {
        const model = new HierarchyStateModel(initial());
        model.commitPrepared(model.prepareExpansion(key('A', 'a'), true)!);
        const old = model.getSnapshot();
        model.commitPrepared(model.prepareExpansion(key('A', 'a'), false)!);
        assert.equal(model.getPathCount(), 0);
        model.destroy();
        if (old.mode === 'flat') assert.fail('Expected hierarchy');
        const saved = old.expansion.overrides;
        assert.deepEqual(saved, [{ key: key('A', 'a'), expanded: true }]);
        assert.equal(old.expansion.overrides, saved);
        assert.ok(Object.isFrozen(saved) && Object.isFrozen(saved[0].key.path));
        assert.throws(() => model.getSnapshot(), /destroyed/i);
        assert.throws(() => model.prepareExpansion(key('B'), true), /destroyed/i);
    });
    test('finite and all depth policies canonicalize redundant overrides', () => {
        const model = new HierarchyStateModel(initial(1));
        assert.equal(model.isExpanded(key('A')), true);
        assert.equal(model.isExpanded(key('A', 'a')), false);
        model.commitPrepared(model.prepareExpansion(key('A'), false)!);
        assert.equal(model.isExpanded(key('A')), false);
        model.commitPrepared(model.prepareExpansion(key('A'), true)!);
        assert.equal(model.getPathCount(), 0);
        const all = new HierarchyStateModel(initial('all'));
        assert.equal(all.isExpanded(key('A', 'a')), true);
        assert.equal(all.prepareExpansion(key('A'), true), null);
    });
    test('large override set copies only balanced-map paths, not every expansion', () => {
        const count = 5000;
        const overrides = Array.from({ length: count }, (_, i) => ({
            key: key('A', String(i)),
            expanded: true,
        }));
        const model = new HierarchyStateModel(initial(0, overrides));
        assert.equal(model.getPathCount(), count + 1);
        const change = model.prepareExpansion(key('A', '2500'), false)!;
        assert.equal(change.work.pathNodesCreated, 0);
        assert.ok(change.work.overrideNodesCopied < 100, String(change.work.overrideNodesCopied));
        model.commitPrepared(change);
        assert.equal(model.getPathCount(), count);
        assert.equal(model.isExpanded(key('A', '2499')), true);
        assert.equal(model.isExpanded(key('A', '2500')), false);
        assert.equal(model.isExpanded(key('A', '2501')), true);
    });
    test('restoring equivalent overrides in different order is a real no-op', () => {
        const model = new HierarchyStateModel(
            initial(0, [
                { key: key('A'), expanded: true },
                { key: key('B'), expanded: true },
            ]),
        );
        assert.equal(
            model.prepareState(
                initial(0, [
                    { key: key('B'), expanded: true },
                    { key: key('A'), expanded: true },
                ]),
            ),
            null,
        );
        model.commitPrepared(model.prepareState({ mode: 'flat' })!);
        assert.deepEqual(model.getSnapshot(), { mode: 'flat' });
        assert.equal(model.getPathCount(), 0);
        assert.throws(() => model.prepareExpansion(key('A'), true), /flat|disabled/i);
    });
    test('randomized toggles agree with a reference set and release unused prefixes', () => {
        const model = new HierarchyStateModel(initial());
        const expected = new Set<string>();
        let seed = 17;
        for (let step = 0; step < 1000; step++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const id = String(seed % 100);
            const expanded = (seed & 256) !== 0;
            const change = model.prepareExpansion(key('A', id), expanded);
            assert.equal(change !== null, expected.has(id) !== expanded);
            if (change) model.commitPrepared(change);
            if (expanded) expected.add(id);
            else expected.delete(id);
            assert.equal(model.isExpanded(key('A', id)), expanded);
            assert.equal(model.getPathCount(), expected.size ? expected.size + 1 : 0);
        }
        const snapshot = model.getSnapshot();
        if (snapshot.mode === 'flat') assert.fail('Expected hierarchy');
        assert.equal(snapshot.expansion.overrides.length, expected.size);
    });
});
