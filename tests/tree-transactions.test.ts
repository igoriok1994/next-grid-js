import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as treeModule from '../src/data/hierarchy/TreeIngestion.ts';
import type {
    PreparedTreeInventory,
    TreeIngestionOptions,
} from '../src/data/hierarchy/TreeIngestion.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import {
    materializeHierarchyPath,
    decodeHierarchyKey,
} from '../src/data/hierarchy/HierarchyKey.ts';

interface Row {
    id: string;
    amount?: number;
    path?: readonly string[];
    children?: readonly Row[];
}
const nested: TreeIngestionOptions<Row> = {
    treeData: { getChildren: (row) => row.children, getTreeKey: (row) => row.id },
};
const path: TreeIngestionOptions<Row> = {
    treeData: { getDataPath: (row) => row.path ?? [row.id] },
};
function identity(tree: Readonly<PreparedTreeInventory<Row>>): RowIdentityModel<Row> {
    const result = new RowIdentityModel(tree.rowModel, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row): string => row.id,
    });
    result.prepareClient();
    return result;
}
function structure(tree: Readonly<PreparedTreeInventory<Row>>): string[] {
    return [...tree.nodes.values()].map(
        (node) =>
            `${materializeHierarchyPath(node.path)
                .map((segment) => String(decodeHierarchyKey(segment)))
                .join(
                    '/',
                )}:${node.sourceIndex === undefined ? '-' : tree.sourceRows[node.sourceIndex].id}`,
    );
}

describe('Prepared tree source and sidecar transactions', () => {
    test('batch addIndex validation uses the earliest cascade/replacement that removes a source row', () => {
        const parent: Row = {
            id: 'root',
            children: [{ id: 'child', children: [{ id: 'grand' }] }],
        };
        const accepted = treeModule.prepareTreeInput([parent, { id: 'other' }], nested);
        assert.throws(
            () =>
                treeModule.prepareTreeTransactions(
                    accepted,
                    [
                        { update: [{ rowId: 'root', data: { ...parent, children: [] } }] },
                        { add: [{ id: 'new' }], addIndex: 3 },
                        { remove: ['child'] },
                    ],
                    identity(accepted),
                ),
            /addIndex/,
        );
        assert.equal(accepted.sourceRows.length, 4);
    });

    test('an explicit whole-subtree path batch reconstructs the same tree after re-ingestion', () => {
        const data: readonly Row[] = [
            { id: 'a', path: ['A'] },
            { id: 'x', path: ['A', 'x'] },
            { id: 'b', path: ['B'] },
            { id: 'y', path: ['B', 'y'] },
        ];
        const accepted = treeModule.prepareTreeInput(data, path);
        const candidate = treeModule.prepareTreeTransaction(
            accepted,
            {
                update: data.map((row) => ({
                    rowId: row.id,
                    data: {
                        ...row,
                        path: row.path!.map((segment, index) =>
                            index === 0 ? (segment === 'A' ? 'B' : 'A') : segment,
                        ),
                    },
                })),
            },
            identity(accepted),
        );
        assert.deepEqual(structure(candidate.inventory), ['B:a', 'B/x:x', 'A:b', 'A/y:y']);
        assert.equal(candidate.source.updated.length, 4);
        assert.deepEqual(
            structure(treeModule.prepareTreeInput(candidate.inventory.sourceRows, path)),
            structure(candidate.inventory),
        );
        assert.deepEqual(data[0].path, ['A']);
    });

    test('a parent-only path edit moves only the real row and leaves descendants under a filler', () => {
        const parent: Row = { id: 'a', path: ['A'] };
        const child: Row = { id: 'x', path: ['A', 'x'] };
        const accepted = treeModule.prepareTreeInput([parent, child], path);
        const ids = identity(accepted);
        const candidate = treeModule.prepareTreeTransaction(
            accepted,
            { update: [{ rowId: 'a', data: { ...parent, path: ['B'] } }] },
            ids,
        );
        assert.deepEqual(structure(candidate.inventory), ['B:a', 'A:-', 'A/x:x']);
        assert.equal(candidate.source.updated.length, 1);
        assert.equal(candidate.source.removed.length, 0);
        assert.equal(candidate.inventory.sourceRows[1], child);
        assert.deepEqual(structure(accepted), ['A:a', 'A/x:x']);
        assert.equal(ids.getSourceIndexById('a'), 0);
        assert.ok(candidate.forwardEdges.length > 0);
        assert.equal(candidate.inverseEdges.length, candidate.forwardEdges.length);
    });

    test('path batch validation permits vacated destinations and rejects only final collisions', () => {
        const a: Row = { id: 'a', path: ['A'] };
        const b: Row = { id: 'b', path: ['B'] };
        const accepted = treeModule.prepareTreeInput([a, b], path);
        const ids = identity(accepted);
        const swapped = treeModule.prepareTreeTransaction(
            accepted,
            {
                update: [
                    { rowId: 'a', data: { ...a, path: ['B'] } },
                    { rowId: 'b', data: { ...b, path: ['A'] } },
                ],
            },
            ids,
        );
        assert.deepEqual(structure(swapped.inventory), ['B:a', 'A:b']);
        const reingested = treeModule.prepareTreeInput(swapped.inventory.sourceRows, path);
        assert.deepEqual(structure(reingested), structure(swapped.inventory));
        assert.throws(
            () =>
                treeModule.prepareTreeTransaction(
                    accepted,
                    { update: [{ rowId: 'a', data: { ...a, path: ['B'] } }] },
                    ids,
                ),
            /duplicate.*path|sibling/i,
        );
        assert.deepEqual(structure(accepted), ['A:a', 'B:b']);
    });

    test('same-reference or undefined children preserve owned edges after a descendant was removed', () => {
        const child: Row = { id: 'x' };
        const children = Object.freeze([child]);
        const parent: Row = { id: 'a', children };
        const accepted = treeModule.prepareTreeInput([parent], nested);
        const removed = treeModule.prepareTreeTransaction(
            accepted,
            { remove: ['x'] },
            identity(accepted),
        );
        assert.deepEqual(structure(removed.inventory), ['a:a']);
        const scalar = treeModule.prepareTreeTransaction(
            removed.inventory,
            { update: [{ rowId: 'a', data: { ...parent, amount: 2 } }] },
            removed.source.identity,
        );
        assert.deepEqual(structure(scalar.inventory), ['a:a']);
        assert.equal(
            scalar.inventory.nodes.get(scalar.inventory.roots[0])!.ingestedChildren,
            children,
        );
        const undefinedChildren = treeModule.prepareTreeTransaction(
            scalar.inventory,
            { update: [{ rowId: 'a', data: { id: 'a', amount: 3 } }] },
            scalar.source.identity,
        );
        assert.deepEqual(structure(undefinedChildren.inventory), ['a:a']);
        assert.equal(
            undefinedChildren.inventory.nodes.get(undefinedChildren.inventory.roots[0])!
                .ingestedChildren,
            children,
        );
        const originalCollectionAgain = treeModule.prepareTreeTransaction(
            undefinedChildren.inventory,
            { update: [{ rowId: 'a', data: { ...parent, amount: 4 } }] },
            undefinedChildren.source.identity,
        );
        assert.deepEqual(structure(originalCollectionAgain.inventory), ['a:a']);
        assert.equal(parent.children![0], child);
    });

    test('a new nested collection replaces the complete subtree, empty clears it and parent removal cascades', () => {
        const child: Row = { id: 'x', children: [{ id: 'y' }] };
        const parent: Row = { id: 'a', children: [child] };
        const accepted = treeModule.prepareTreeInput([parent], nested);
        const replacement: Row = { id: 'z', children: [{ id: 'last' }] };
        const updatedParent: Row = { ...parent, children: [replacement] };
        const replaced = treeModule.prepareTreeTransaction(
            accepted,
            { update: [{ rowId: 'a', data: updatedParent }] },
            identity(accepted),
        );
        assert.deepEqual(structure(replaced.inventory), ['a:a', 'a/z:z', 'a/z/last:last']);
        assert.deepEqual(
            replaced.source.removed.map((row) => row.rowId),
            ['x', 'y'],
        );
        assert.equal(replaced.source.added.length, 2);
        assert.equal(replaced.inventory.sourceRows[0], updatedParent);
        const cleared = treeModule.prepareTreeTransaction(
            replaced.inventory,
            { update: [{ rowId: 'a', data: { ...updatedParent, children: [] } }] },
            replaced.source.identity,
        );
        assert.deepEqual(structure(cleared.inventory), ['a:a']);
        const removed = treeModule.prepareTreeTransaction(
            replaced.inventory,
            { remove: ['a'] },
            replaced.source.identity,
        );
        assert.equal(removed.inventory.sourceRows.length, 0);
        assert.equal(removed.inventory.roots.length, 0);
        assert.equal(removed.source.removed.length, 3);
        assert.equal(removed.inverseEdges.filter((edge) => edge.state !== null).length, 3);
        assert.equal(parent.children![0], child);
    });

    test('new root subtrees use the owned transaction source and no-op source updates retain the inventory', () => {
        const first: Row = { id: 'a' };
        const last: Row = { id: 'b' };
        const accepted = treeModule.prepareTreeInput([first, last], nested);
        const ids = identity(accepted);
        const noop = treeModule.prepareTreeTransaction(
            accepted,
            { update: [{ rowId: 'a', data: first }] },
            ids,
        );
        assert.equal(noop.kind, 'unchanged');
        assert.equal(noop.inventory, accepted);
        assert.equal(noop.source.rowModel, accepted.rowModel);
        const added = treeModule.prepareTreeTransaction(
            accepted,
            { add: [{ id: 'new', children: [{ id: 'child' }] }], addIndex: 1 },
            ids,
        );
        assert.deepEqual(structure(added.inventory), ['a:a', 'new:new', 'new/child:child', 'b:b']);
        assert.deepEqual(
            added.inventory.sourceRows.map((row) => row.id),
            ['a', 'new', 'child', 'b'],
        );
        assert.equal(added.inventory.rowModel, added.source.rowModel);
        assert.equal(added.source.identity.ownsRowModel(added.inventory.rowModel), true);
    });

    test('conflicting nested updates and repeated subtree membership fail atomically', () => {
        const child: Row = { id: 'x' };
        const parent: Row = { id: 'a', children: [child] };
        const accepted = treeModule.prepareTreeInput([parent], nested);
        const ids = identity(accepted);
        assert.throws(
            () =>
                treeModule.prepareTreeTransaction(
                    accepted,
                    {
                        update: [
                            { rowId: 'a', data: { id: 'a', children: [] } },
                            { rowId: 'x', data: { id: 'x', amount: 1 } },
                        ],
                    },
                    ids,
                ),
            /conflict/i,
        );
        assert.throws(
            () =>
                treeModule.prepareTreeTransaction(
                    accepted,
                    { add: [{ id: 'b', children: [child] }] },
                    ids,
                ),
            /membership|duplicate/i,
        );
        assert.deepEqual(structure(accepted), ['a:a', 'a/x:x']);
        assert.equal(accepted.rowModel.getDataVersion(), 0);
    });
});
