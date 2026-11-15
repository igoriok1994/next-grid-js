import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FocusModel } from '../src/model/FocusModel.ts';
import type { FocusPosition } from '../src/types.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';

const cell = { kind: 'cell', rowId: 'row-3', displayIndex: 2, colId: 'b' } as const;

describe('Logical focus candidates', () => {
    test('full-width focus snapshots real addresses and a preferred column without inventing a cell', () => {
        const model = new FocusModel();
        const row = { kind: 'source' as const, sourceIndex: 3, dataEpoch: 'source:1' };
        const position = { kind: 'fullWidth' as const, row, preferredColId: 'b' };
        const change = model.prepareFocus(position);
        assert.ok(change);
        row.sourceIndex = 5;
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), {
            kind: 'fullWidth',
            row: { kind: 'source', sourceIndex: 3, dataEpoch: 'source:1' },
            preferredColId: 'b',
        });
        assert.equal(model.prepareFocus(structuredClone(model.getCommittedFocus())), null);
        assert.ok(model.prepareFocus({ ...position, preferredColId: null }));
        model.destroy();
    });

    test('full-width reconciliation retains its row while resolving the preferred column', () => {
        const model = new FocusModel();
        const row = { rowId: 'a' };
        model.commitPrepared(model.prepareFocus({ kind: 'fullWidth', row, preferredColId: 'b' })!);
        const change = model.prepareReconcile({
            rowCount: 3,
            colIds: ['a', 'c'],
            previousColIds: ['a', 'b', 'c'],
            row: null,
            fullWidthRow: row,
        });
        assert.ok(change);
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), {
            kind: 'fullWidth',
            row,
            preferredColId: 'c',
        });
        const hidden = model.prepareReconcile({
            rowCount: 3,
            colIds: [],
            row: null,
            fullWidthRow: row,
        });
        assert.ok(hidden);
        model.commitPrepared(hidden);
        assert.equal(model.getCommittedFocus(), null);
        model.destroy();
    });

    test('full-width focus rejects display-only ranks, synthetic nodes and hybrid addresses', () => {
        const model = new FocusModel();
        for (const row of [
            { displayIndex: 0 },
            { rowId: 'a', kind: 'source', sourceIndex: 0, dataEpoch: 'epoch' },
            { kind: 'source', sourceIndex: -1, dataEpoch: 'epoch' },
            { kind: 'source', sourceIndex: 0, dataEpoch: '' },
            {
                kind: 'node',
                key: {
                    kind: 'branch',
                    mode: 'group',
                    columns: ['team'],
                    path: [encodeHierarchyKey('A')],
                },
            },
        ]) {
            assert.throws(() =>
                model.prepareFocus({
                    kind: 'fullWidth',
                    row,
                    preferredColId: null,
                } as unknown as FocusPosition),
            );
        }
        assert.equal(model.getCommittedFocus(), null);
        model.destroy();
    });

    test('structural focus snapshots keys and distinguishes node identities at the same recycled rank', () => {
        const model = new FocusModel();
        const path = [encodeHierarchyKey('A')];
        const position = {
            kind: 'cell' as const,
            displayIndex: 1,
            colId: 'group',
            node: {
                kind: 'node' as const,
                key: { kind: 'branch' as const, mode: 'group' as const, columns: ['team'], path },
            },
        };
        const change = model.prepareFocus(position);
        assert.ok(change);
        path[0] = encodeHierarchyKey('changed');
        model.commitPrepared(change);
        const accepted = model.getCommittedFocus();
        if (accepted?.kind !== 'cell' || !accepted.node) assert.fail('Expected structural focus');
        assert.deepEqual(accepted.node.key.path, [encodeHierarchyKey('A')]);
        assert.equal(Object.prototype.hasOwnProperty.call(accepted, 'rowId'), false);
        assert.ok(Object.isFrozen(accepted.node));
        assert.ok(Object.isFrozen(accepted.node.key.path));
        assert.equal(model.prepareFocus(structuredClone(accepted)), null);
        const other = model.prepareFocus({
            ...accepted,
            node: { kind: 'node', key: { ...accepted.node.key, path: [encodeHierarchyKey('B')] } },
        });
        assert.ok(other);
        model.commitPrepared(other);
        assert.ok(
            model.prepareFocus({ kind: 'cell', rowId: null, displayIndex: 1, colId: 'group' }),
        );
        model.destroy();
        assert.deepEqual(accepted.node.key.path, [encodeHierarchyKey('A')]);
    });

    test('structural reconciliation uses an explicit prepared ancestor and never falls back to another row at its old rank', () => {
        const model = new FocusModel();
        const node = {
            kind: 'node' as const,
            key: {
                kind: 'branch' as const,
                mode: 'tree' as const,
                columns: [] as const,
                path: [encodeHierarchyKey('parent'), encodeHierarchyKey('child')],
            },
        };
        model.commitPrepared(
            model.prepareFocus({ kind: 'cell', node, displayIndex: 8, colId: 'group' })!,
        );
        const ancestor = { ...node, key: { ...node.key, path: node.key.path.slice(0, 1) } };
        const next = model.prepareReconcile({
            rowCount: 2,
            colIds: ['group'],
            row: { displayIndex: 0, node: ancestor },
        });
        assert.ok(next);
        model.assertCanCommit(next);
        assert.equal(model.getCommittedFocus()?.kind, 'cell');
        model.commitPrepared(next);
        assert.throws(() => model.assertCanCommit(next), /stale|invalid/i);
        assert.deepEqual(model.getCommittedFocus(), {
            kind: 'cell',
            node: ancestor,
            displayIndex: 0,
            colId: 'group',
        });
        const removed = model.prepareReconcile({ rowCount: 5, colIds: ['group'], row: null });
        assert.ok(removed);
        assert.equal(removed.focus, null);
        model.commitPrepared(removed);
    });

    test('structural focus rejects hybrid identities, malformed addresses and invalid node keys before publication', () => {
        const model = new FocusModel();
        const node = {
            kind: 'node',
            key: {
                mode: 'group',
                kind: 'branch',
                columns: ['team'],
                path: [encodeHierarchyKey('A')],
            },
        };
        const base = { kind: 'cell', displayIndex: 0, colId: 'group' };
        for (const value of [
            { ...base, rowId: 'fake', node },
            { ...base, rowId: undefined, node },
            { ...base, node: null },
            { ...base, node: { ...node, extra: true } },
            { ...base, node: { kind: 'row', key: node.key } },
            { ...base, node: { ...node, key: { ...node.key, path: ['invalid'] } } },
        ])
            assert.throws(() => model.prepareFocus(value as FocusPosition));
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.getVersion(), 0);
    });

    test('preparation is immutable and does not publish until commit', () => {
        const model = new FocusModel();
        const input: { kind: 'cell'; rowId: string | null; displayIndex: number; colId: string } = {
            ...cell,
        };
        const candidate = model.prepareFocus(input);
        assert.ok(candidate);
        input.colId = 'c';
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.getVersion(), 0);
        assert.ok(Object.isFrozen(candidate));
        assert.ok(Object.isFrozen(candidate.focus));
        model.commitPrepared(candidate);
        assert.deepEqual(model.getCommittedFocus(), cell);
        assert.notEqual(model.getCommittedFocus(), input);
        assert.equal(model.getVersion(), 1);
        assert.equal(model.prepareFocus({ ...cell }), null);
        assert.equal(model.getVersion(), 1);
    });

    test('row identity, rank, kind and column participate in equality', () => {
        const model = new FocusModel();
        for (const focus of [
            cell,
            { ...cell, rowId: null },
            { ...cell, displayIndex: 3 },
            { ...cell, colId: 'c' },
            { kind: 'header', colId: 'c' },
            null,
        ] satisfies FocusPosition[]) {
            const candidate = model.prepareFocus(focus);
            assert.ok(candidate);
            model.commitPrepared(candidate);
        }
        assert.equal(model.getVersion(), 6);
        assert.equal(model.prepareFocus(null), null);
    });

    test('stale, foreign and fabricated candidates cannot change focus', () => {
        const model = new FocusModel();
        const other = new FocusModel();
        const first = model.prepareFocus(cell);
        const stale = model.prepareFocus({ kind: 'header', colId: 'a' });
        assert.ok(first && stale);
        assert.throws(() => other.commitPrepared(first), /foreign|invalid/i);
        assert.throws(() => model.commitPrepared({ ...first }), /foreign|invalid/i);
        model.commitPrepared(first);
        assert.throws(() => model.commitPrepared(stale), /stale/i);
        const clear = model.prepareFocus(null);
        assert.ok(clear);
        model.commitPrepared(clear);
        assert.throws(() => model.commitPrepared(first), /stale/i);
        assert.equal(model.getCommittedFocus(), null);
    });

    test('bad runtime shapes reject before mutation', () => {
        const model = new FocusModel();
        for (const focus of [
            undefined,
            [],
            {},
            { kind: 'other', colId: 'a' },
            { kind: 'header', colId: '' },
            { kind: 'header', colId: 'a', rowId: 'row' },
            { ...cell, rowId: '' },
            { ...cell, rowId: 1 },
            { ...cell, displayIndex: -1 },
            { ...cell, displayIndex: 0.5 },
            { ...cell, displayIndex: Number.MAX_SAFE_INTEGER + 1 },
            { ...cell, extra: true },
        ]) {
            assert.throws(() => model.prepareFocus(focus as FocusPosition), /focus/i);
        }
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.getVersion(), 0);
    });

    test('sorted identity follows externally prepared page-relative projection', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 8,
            colIds: ['a', 'b', 'c'],
            previousColIds: ['a', 'b', 'c'],
            row: { rowId: 'row-3', displayIndex: 6 },
        });
        assert.ok(change);
        assert.equal(model.getCommittedFocus()?.kind, 'cell');
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), { ...cell, displayIndex: 6 });
    });

    test('removed/off-page row uses clamped rank and supplied fallback identity', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 2,
            colIds: ['a', 'b'],
            previousColIds: ['a', 'b'],
            row: { rowId: 'survivor', displayIndex: 1 },
        });
        assert.ok(change);
        model.commitPrepared(change);
        assert.deepEqual(model.getCommittedFocus(), {
            ...cell,
            displayIndex: 1,
            rowId: 'survivor',
        });
    });

    test('hidden leaf chooses nearest surviving previous rank, next on ties', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const change = model.prepareReconcile({
            rowCount: 3,
            colIds: ['a', 'c'],
            previousColIds: ['a', 'b', 'c'],
            row: { rowId: 'row-3', displayIndex: 2 },
        });
        assert.ok(change);
        model.commitPrepared(change);
        const reconciled = model.getCommittedFocus();
        assert.ok(
            reconciled && reconciled.kind !== 'fullWidth' && reconciled.kind !== 'pivotResult',
        );
        assert.equal(reconciled.colId, 'c');
        const reorder = model.prepareReconcile({
            rowCount: 3,
            colIds: ['c', 'a'],
            previousColIds: ['a', 'c'],
            row: { rowId: 'row-3', displayIndex: 2 },
        });
        assert.equal(reorder, null);
    });

    test('empty rows use reachable leaf header and all-hidden state clears to root', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        const empty = model.prepareReconcile({
            rowCount: 0,
            colIds: ['a', 'b'],
            previousColIds: ['a', 'b'],
            row: null,
        });
        assert.ok(empty);
        model.commitPrepared(empty);
        assert.deepEqual(model.getCommittedFocus(), { kind: 'header', colId: 'b' });
        const hidden = model.prepareReconcile({
            rowCount: 10,
            colIds: [],
            previousColIds: ['a', 'b'],
            row: null,
        });
        assert.ok(hidden);
        model.commitPrepared(hidden);
        assert.equal(model.getCommittedFocus(), null);
        assert.equal(model.prepareReconcile({ rowCount: 10, colIds: ['a'], row: null }), null);
    });

    test('invalid final projection cannot publish and destroy releases logical references', () => {
        const model = new FocusModel();
        model.commitPrepared(model.prepareFocus(cell)!);
        assert.throws(
            () =>
                model.prepareReconcile({
                    rowCount: 2,
                    colIds: ['b'],
                    row: { rowId: 'out', displayIndex: 2 },
                }),
            /projection/i,
        );
        assert.deepEqual(model.getCommittedFocus(), cell);
        model.destroy();
        model.destroy();
        assert.equal(model.getCommittedFocus(), null);
        assert.throws(() => model.prepareFocus(cell), /destroyed/i);
    });
});
