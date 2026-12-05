import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridDetailController } from '../src/grid/GridDetailController.ts';
import type { RealRowAddress, RealRowParams } from '../src/types/layout';
import { splitGridStateInput } from '../src/grid/GridStateModel.ts';

const params: Readonly<RealRowParams<{ id: string }>> = {
    kind: 'data',
    data: { id: 'a' },
    sourceIndex: 0,
    dataVersion: 1,
    address: { kind: 'source', sourceIndex: 0, dataEpoch: 'epoch:1' },
};

test('WP4 state split preserves normalized detail restore intent only for installed runtime', () => {
    const input = {
        version: 5 as const,
        details: {
            version: 1 as const,
            expanded: [{ kind: 'source' as const, sourceIndex: 0, dataEpoch: 'one' }],
        },
    };
    assert.throws(() => splitGridStateInput(input), /detail restore participant/);
    const split = splitGridStateInput(input, undefined, false, true);
    input.details.expanded[0].dataEpoch = 'changed';
    assert.deepEqual(split.details, {
        version: 1,
        expanded: [{ kind: 'source', sourceIndex: 0, dataEpoch: 'one' }],
    });
    assert.ok(Object.isFrozen(split.details!.expanded[0]));
    assert.throws(
        () =>
            splitGridStateInput(
                { version: 5, details: { version: 1, expanded: [{ rowId: 'a' }, { rowId: 'a' }] } },
                undefined,
                false,
                true,
            ),
        /Duplicate/,
    );
});

test('WP4 detail expansion snapshots epoch-qualified source addresses without fabricated IDs', () => {
    const seen: unknown[] = [];
    const owner = new GridDetailController<{ id: string }>((value) => {
        seen.push(value);
        return true;
    });
    const address = { kind: 'source' as const, sourceIndex: 0, dataEpoch: 'epoch:1' };
    const candidate = owner.prepareExpansion(params, address, true)!;
    address.dataEpoch = 'changed';
    assert.deepEqual(owner.getState().expanded, []);
    candidate.commit();
    assert.deepEqual(owner.getState().expanded, [params.address]);
    assert.ok(Object.isFrozen(owner.getState().expanded[0]));
    assert.equal(owner.isExpanded(params.address as RealRowAddress), true);
    assert.equal(owner.isExpanded({ kind: 'source', sourceIndex: 0, dataEpoch: 'epoch:2' }), false);
    assert.deepEqual(seen[0], params);
    owner.destroy();
});

test('WP4 detail restore rejects duplicate semantic keys and publishes atomically', () => {
    const owner = new GridDetailController<{ id: string }>(() => true);
    const resolve = (
        address: Readonly<RealRowAddress>,
    ): Readonly<RealRowParams<{ id: string }>> => ({ ...params, address });
    const node: RealRowAddress = {
        kind: 'node',
        key: { mode: 'tree', kind: 'branch', columns: [], path: ['["string","a"]'] },
    };
    const reordered: RealRowAddress = {
        kind: 'node',
        key: { path: ['["string","a"]'], columns: [], kind: 'branch', mode: 'tree' },
    };
    assert.throws(
        () => owner.prepareRestore({ version: 1, expanded: [node, reordered] }, resolve),
        /Duplicate/,
    );
    assert.deepEqual(owner.getState().expanded, []);
    const next = owner.prepareRestore(
        { version: 1, expanded: [node, params.address as RealRowAddress] },
        resolve,
    )!;
    const stale = owner.prepareExpansion(params, { rowId: 'b' }, true)!;
    next.commit();
    assert.equal(owner.isExpanded(reordered), true);
    assert.equal(owner.getState().expanded.length, 2);
    assert.throws(() => stale.commit(), /Stale/);
    assert.throws(
        () =>
            owner.prepareRestore({ version: 1, expanded: [{ rowId: 'missing' }] }, () => undefined),
        /master/,
    );
    assert.equal(owner.getState().expanded.length, 2);
    owner.destroy();
});
