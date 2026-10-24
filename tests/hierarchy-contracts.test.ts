import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    encodeHierarchyKey,
    decodeHierarchyKey,
    snapshotHierarchyNodeKey,
    validateHierarchyNodeKey,
    hierarchyNodeKeysEqual,
} from '../src/data/hierarchy/HierarchyKey.ts';
import type { HierarchyNodeKey } from '../src/data/hierarchy/HierarchyTypes.ts';

describe('Hierarchy canonical key codec', () => {
    test('wire decoder rejects non-string input without coercing application objects', () => {
        let calls = 0;
        const value = {
            toString: (): string => {
                calls++;
                return '["string","x"]';
            },
        };
        assert.throws(() => decodeHierarchyKey(value as unknown as string), /hierarchy key/i);
        assert.equal(calls, 0);
    });
    test('typed keys distinguish numbers, strings and booleans without label collisions', () => {
        assert.equal(encodeHierarchyKey(1), '["number",1]');
        assert.equal(encodeHierarchyKey('1'), '["string","1"]');
        assert.equal(encodeHierarchyKey(true), '["boolean",true]');
        assert.equal(encodeHierarchyKey('true'), '["string","true"]');
        assert.equal(encodeHierarchyKey('a/b|"c'), '["string","a/b|\\"c"]');
        assert.equal(encodeHierarchyKey(''), '["string",""]');
    });

    test('null and undefined share blank and negative zero shares positive zero', () => {
        assert.equal(encodeHierarchyKey(null), '["blank"]');
        assert.equal(encodeHierarchyKey(undefined), encodeHierarchyKey(null));
        assert.equal(encodeHierarchyKey(-0), encodeHierarchyKey(0));
        assert.equal(decodeHierarchyKey('["blank"]'), null);
    });

    test('valid dates round-trip independently of application overrides', () => {
        const date = new Date('2026-10-19T12:30:00.000Z');
        date.toISOString = (): string => {
            throw new Error('Application override');
        };
        const key = encodeHierarchyKey(date);
        assert.equal(key, '["date","2026-10-19T12:30:00.000Z"]');
        const decoded = decodeHierarchyKey(key);
        assert.ok(decoded instanceof Date);
        assert.equal(decoded.getTime(), date.getTime());
        assert.notEqual(decoded, date);
    });

    test('unsupported grouping values require an explicit key callback', () => {
        for (const value of [
            NaN,
            Infinity,
            -Infinity,
            new Date(NaN),
            {},
            [],
            1n,
            Symbol('x'),
            (): number => 1,
        ])
            assert.throws(() => encodeHierarchyKey(value), /hierarchy key/i);
    });

    test('wire input must be canonical and exactly match the tagged shape', () => {
        const invalid = [
            'null',
            '{}',
            '[]',
            '["unknown",1]',
            '["blank",null]',
            '["number","1"]',
            '["number",null]',
            '["number",-0]',
            '["string",1]',
            '["boolean",1]',
            '["string","a",0]',
            '[ "number", 1 ]',
            '["string","\\u0061"]',
            '["date","2026-10-19"]',
            '["date","invalid"]',
            'not JSON',
        ];
        for (const segment of invalid)
            assert.throws(() => decodeHierarchyKey(segment), /hierarchy key/i, segment);
        for (const value of [null, false, true, 0, -15.25, ' x ', 'a/b', '"']) {
            const key = encodeHierarchyKey(value);
            assert.equal(encodeHierarchyKey(decodeHierarchyKey(key)), key);
        }
    });
});

describe('Hierarchy structural keys', () => {
    const segment = encodeHierarchyKey('Engineering');
    const branch = {
        mode: 'group' as const,
        columns: ['dept'],
        path: [segment],
        kind: 'branch' as const,
    };
    const leaf = (rowId: string): HierarchyNodeKey => ({
        ...branch,
        kind: 'data',
        dataIdentity: { kind: 'stable', rowId },
    });

    test('two grouped leaves never share a key solely because their group path matches', () => {
        const first = snapshotHierarchyNodeKey(leaf('first'));
        const second = snapshotHierarchyNodeKey(leaf('second'));
        assert.equal(hierarchyNodeKeysEqual(first, second), false);
        assert.equal(hierarchyNodeKeysEqual(first, snapshotHierarchyNodeKey(leaf('first'))), true);
        assert.equal(hierarchyNodeKeysEqual(first, snapshotHierarchyNodeKey(branch)), false);
    });

    test('snapshots freeze copied paths, schema and data identity', () => {
        const input = {
            ...branch,
            columns: ['dept'],
            path: [segment],
            kind: 'data',
            dataIdentity: { kind: 'stable', rowId: 'first' },
        };
        const saved = snapshotHierarchyNodeKey(input);
        input.columns.push('team');
        input.path[0] = encodeHierarchyKey('Other');
        input.dataIdentity.rowId = 'changed';
        assert.deepEqual(saved.columns, ['dept']);
        assert.deepEqual(saved.path, [segment]);
        assert.ok(
            Object.isFrozen(saved) && Object.isFrozen(saved.path) && Object.isFrozen(saved.columns),
        );
        assert.equal(saved.kind, 'data');
        if (saved.kind === 'data') {
            assert.deepEqual(saved.dataIdentity, { kind: 'stable', rowId: 'first' });
            assert.ok(Object.isFrozen(saved.dataIdentity));
        }
    });

    test('source identities reject stale epochs, while stable keys ignore source order', () => {
        const source = {
            ...branch,
            kind: 'data',
            dataIdentity: { kind: 'source', sourceIndex: 9, dataEpoch: 'old' },
        };
        assert.throws(
            () =>
                validateHierarchyNodeKey(source, {
                    mode: 'group',
                    columns: ['dept'],
                    dataEpoch: 'new',
                }),
            /epoch/i,
        );
        const current = validateHierarchyNodeKey(source, {
            mode: 'group',
            columns: ['dept'],
            dataEpoch: 'old',
        });
        assert.equal(current.kind, 'data');
        assert.deepEqual(
            validateHierarchyNodeKey(leaf('first'), {
                mode: 'group',
                columns: ['dept'],
                dataEpoch: 'different',
            }),
            leaf('first'),
        );
    });

    test('schema is validated before structural membership is consulted', () => {
        let calls = 0;
        const context = {
            mode: 'group' as const,
            columns: ['team'],
            hasNode: (): boolean => {
                calls++;
                return true;
            },
        };
        assert.throws(() => validateHierarchyNodeKey(branch, context), /schema/i);
        assert.equal(calls, 0);
        assert.throws(
            () =>
                validateHierarchyNodeKey(branch, {
                    ...context,
                    columns: ['dept'],
                    hasNode: (): boolean => false,
                }),
            /unavailable/i,
        );
        assert.deepEqual(
            validateHierarchyNodeKey(branch, {
                mode: 'group',
                columns: ['dept'],
                hasNode: (): boolean => true,
            }),
            branch,
        );
    });

    test('tree path identity is independent of whether a path currently has data or children', () => {
        const tree = {
            mode: 'tree',
            columns: [],
            path: [encodeHierarchyKey('root')],
            kind: 'branch',
        };
        assert.deepEqual(snapshotHierarchyNodeKey(tree), tree);
        assert.throws(
            () =>
                snapshotHierarchyNodeKey({
                    ...tree,
                    kind: 'data',
                    dataIdentity: { kind: 'stable', rowId: 'a' },
                }),
            /hierarchy/i,
        );
        assert.deepEqual(snapshotHierarchyNodeKey({ ...tree, kind: 'grandTotal', path: [] }), {
            ...tree,
            kind: 'grandTotal',
            path: [],
        });
    });

    test('malformed and cross-kind structural keys are rejected without coercion', () => {
        for (const input of [
            null,
            [],
            { ...branch, extra: true },
            { ...branch, columns: [] },
            { ...branch, columns: ['dept', 'dept'] },
            { ...branch, path: [] },
            { ...branch, path: ['Engineering'] },
            { ...branch, path: [segment, segment] },
            { ...branch, kind: 'data' },
            { ...branch, dataIdentity: undefined },
            { ...branch, kind: 'data', dataIdentity: { kind: 'stable', rowId: '' } },
            {
                ...branch,
                kind: 'data',
                dataIdentity: { kind: 'source', sourceIndex: -1, dataEpoch: 'a' },
            },
            { ...branch, kind: 'grandTotal' },
        ])
            assert.throws(() => snapshotHierarchyNodeKey(input), /hierarchy/i);
    });
});
