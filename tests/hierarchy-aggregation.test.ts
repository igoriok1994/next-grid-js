import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as builtins from '../src/data/hierarchy/AggregateBuiltIns.ts';

describe('Immutable built-in hierarchy aggregates', () => {
    const names = ['sum', 'count', 'min', 'max', 'avg'] as const;
    test('finite numeric semantics and eligible row counts include blank/non-numeric inputs', () => {
        const expected = [8, 5, 2, 6, 4];
        for (const [index, name] of names.entries()) {
            let state = builtins.createBuiltInAggregate(name);
            for (const value of [2, null, 6, '8', NaN])
                state = builtins.addBuiltInAggregate(state, value);
            assert.equal(builtins.getBuiltInAggregateValue(state), expected[index]);
            assert.ok(Object.isFrozen(state));
        }
        for (const [index, name] of names.entries())
            assert.equal(
                builtins.getBuiltInAggregateValue(builtins.createBuiltInAggregate(name)),
                [0, 0, null, null, null][index],
            );
    });

    test('merge carries sums/numeric counts, not subgroup averages; accepted inputs stay immutable', () => {
        let left = builtins.createBuiltInAggregate('avg');
        for (const value of [2, 4, 6]) left = builtins.addBuiltInAggregate(left, value);
        const right = builtins.addBuiltInAggregate(builtins.createBuiltInAggregate('avg'), 100);
        const before = { ...left };
        const result = builtins.mergeBuiltInAggregates(left, right);
        assert.equal(builtins.getBuiltInAggregateValue(result), 28);
        assert.deepEqual(left, before);
        assert.equal(builtins.getBuiltInAggregateValue(left), 4);
        assert.equal(builtins.getBuiltInAggregateValue(right), 100);
    });

    test('incremental removal supports sum/count/avg; min/max signal an affected-group rescan', () => {
        for (const name of names) {
            const state = builtins.addBuiltInAggregate(
                builtins.addBuiltInAggregate(builtins.createBuiltInAggregate(name), 2),
                6,
            );
            const removed = builtins.removeBuiltInAggregate(state, 2);
            if (name === 'min' || name === 'max') assert.equal(removed, null);
            else {
                assert.ok(removed);
                assert.equal(builtins.getBuiltInAggregateValue(removed), name === 'count' ? 1 : 6);
                const empty = builtins.removeBuiltInAggregate(removed, 6)!;
                assert.equal(builtins.getBuiltInAggregateValue(empty), name === 'avg' ? null : 0);
            }
            assert.equal(
                builtins.getBuiltInAggregateValue(state),
                name === 'count'
                    ? 2
                    : name === 'avg'
                      ? 4
                      : name === 'min'
                        ? 2
                        : name === 'max'
                          ? 6
                          : 8,
            );
        }
    });

    test('finite arithmetic overflow rejects candidates without corrupting accepted state', () => {
        for (const name of ['sum', 'avg'] as const) {
            const one = builtins.addBuiltInAggregate(
                builtins.createBuiltInAggregate(name),
                Number.MAX_VALUE,
            );
            assert.throws(
                () => builtins.addBuiltInAggregate(one, Number.MAX_VALUE),
                /overflow|finite/i,
            );
            assert.throws(() => builtins.mergeBuiltInAggregates(one, one), /overflow|finite/i);
            assert.equal(builtins.getBuiltInAggregateValue(one), Number.MAX_VALUE);
        }
        const min = builtins.addBuiltInAggregate(
            builtins.createBuiltInAggregate('min'),
            Number.MAX_VALUE,
        );
        assert.equal(
            builtins.getBuiltInAggregateValue(builtins.addBuiltInAggregate(min, Number.MAX_VALUE)),
            Number.MAX_VALUE,
        );
        assert.throws(
            () => builtins.mergeBuiltInAggregates(min, builtins.createBuiltInAggregate('max')),
            /function|kind/i,
        );
    });
});
