import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as tree from '../src/data/hierarchy/TreeIngestion.ts';
import type { PreparedTreeInventory } from '../src/data/hierarchy/TreeIngestion.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { prepareRowHistory } from '../src/data/client/RowHistory.ts';
import type { RowHistoryEntry } from '../src/data/client/RowHistory.ts';
import { prepareClientRowTransactions } from '../src/data/client/ClientRowTransactions.ts';

interface Row {
    id: string;
    amount?: number;
    children?: readonly Row[];
    path?: readonly string[];
}
const limits = { maxEntries: 10, maxRows: 1000, maxCells: 1000 };
function identity(inventory: Readonly<PreparedTreeInventory<Row>>): RowIdentityModel<Row> {
    const ids = new RowIdentityModel(inventory.rowModel, {
        kind: 'getter',
        sourceProvided: false,
        getRowId: (row): string => row.id,
    });
    ids.prepareClient();
    return ids;
}
function replay(
    current: Readonly<PreparedTreeInventory<Row>>,
    ids: RowIdentityModel<Row>,
    entry: Readonly<RowHistoryEntry<Row>>,
    direction: 'undo' | 'redo',
): { inventory: Readonly<PreparedTreeInventory<Row>>; identity: RowIdentityModel<Row> } {
    const delta = direction === 'undo' ? entry.inverse : entry.forward;
    const source = prepareClientRowTransactions(
        current.rowModel,
        ids,
        [{ update: delta.update, remove: delta.remove }],
        delta.insert,
    );
    const inventory = tree.prepareTreeReplay(
        current,
        source,
        direction === 'undo' ? entry.hierarchy!.inverseEdges : entry.hierarchy!.forwardEdges,
    );
    return { inventory, identity: source.identity };
}

describe('Bounded hierarchy source and edge history', () => {
    test('undo/redo restores nested cascade rows and edges without invoking tree getters again', () => {
        let callbacksAllowed = true;
        const child: Row = { id: 'x', children: [{ id: 'y' }] };
        const root: Row = { id: 'root', children: [child] };
        const accepted = tree.prepareTreeInput([root], {
            treeData: {
                getChildren: (row) => {
                    assert.equal(callbacksAllowed, true);
                    return row.children;
                },
                getTreeKey: (row) => {
                    assert.equal(callbacksAllowed, true);
                    return row.id;
                },
            },
        });
        const ids = identity(accepted);
        const change = tree.prepareTreeTransaction(accepted, { remove: ['x'] }, ids);
        const entry = prepareRowHistory(
            change.source,
            ids.getDataEpoch(),
            limits,
            undefined,
            change,
        )!;
        assert.ok(entry.hierarchy);
        assert.equal(Object.prototype.hasOwnProperty.call(entry, 'inventory'), false);
        assert.equal(Object.prototype.hasOwnProperty.call(entry.hierarchy, 'source'), false);
        callbacksAllowed = false;
        const undone = replay(change.inventory, change.source.identity, entry, 'undo');
        assert.deepEqual(
            undone.inventory.sourceRows.map((row) => row.id),
            ['root', 'x', 'y'],
        );
        const rootNode = undone.inventory.nodes.get(undone.inventory.roots[0])!;
        assert.equal(rootNode.children.length, 1);
        const restoredChild = undone.inventory.nodes.get(rootNode.children[0])!;
        assert.equal(restoredChild.children.length, 1);
        assert.equal(undone.inventory.sourceRows[0], root);
        assert.equal(undone.inventory.sourceRows[1], child);
        assert.equal(rootNode.ingestedChildren, root.children);
        const redone = replay(undone.inventory, undone.identity, entry, 'redo');
        assert.deepEqual(redone.inventory.sourceRows, [root]);
        assert.equal(redone.inventory.nodes.get(redone.inventory.roots[0])!.children.length, 0);
        assert.equal(root.children![0], child);
    });

    test('stale caller collections and their retained descendants are charged even after owned removal', () => {
        const children: readonly Row[] = Array.from({ length: 100 }, (_, index) => ({
            id: `c${index}`,
        }));
        const parent: Row = { id: 'root', amount: 1, children };
        const accepted = tree.prepareTreeInput([parent], {
            treeData: { getChildren: (row) => row.children, getTreeKey: (row) => row.id },
        });
        const ids = identity(accepted);
        const removed = tree.prepareTreeTransaction(
            accepted,
            { remove: children.map((row) => row.id) },
            ids,
        );
        const scalar = tree.prepareTreeTransaction(
            removed.inventory,
            { update: [{ rowId: 'root', data: { ...parent, amount: 2 } }] },
            removed.source.identity,
        );
        assert.equal(scalar.inventory.sourceRows.length, 1);
        assert.equal(
            scalar.inventory.nodes.get(scalar.inventory.roots[0])!.ingestedDescendantCount,
            100,
        );
        assert.equal(
            prepareRowHistory(
                scalar.source,
                ids.getDataEpoch(),
                { ...limits, maxRows: 10 },
                undefined,
                scalar,
            ),
            null,
        );
        const large = prepareRowHistory(
            scalar.source,
            ids.getDataEpoch(),
            limits,
            undefined,
            scalar,
        )!;
        assert.ok(
            large.rows >= 104,
            'source references + two edge endpoints + one shared ingested descendant closure',
        );
    });

    test('edge records consume history row budget independently of scalar source changes', () => {
        const accepted = tree.prepareTreeInput<Row>([{ id: 'a', children: [{ id: 'x' }] }], {
            treeData: { getChildren: (row) => row.children, getTreeKey: (row) => row.id },
        });
        const ids = identity(accepted);
        const change = tree.prepareTreeTransaction(accepted, { remove: ['x'] }, ids);
        assert.equal(change.source.removed.length, 1);
        assert.equal(
            prepareRowHistory(
                change.source,
                ids.getDataEpoch(),
                { ...limits, maxRows: 2 },
                undefined,
                change,
            ),
            null,
        );
        const entry = prepareRowHistory(
            change.source,
            ids.getDataEpoch(),
            limits,
            undefined,
            change,
        )!;
        assert.equal(entry.rows, 3);
    });

    test('path replay restores recorded paths rather than re-evaluating an application getter', () => {
        let allowed = true;
        const parent: Row = { id: 'a', path: ['A'] };
        const child: Row = { id: 'x', path: ['A', 'x'] };
        const accepted = tree.prepareTreeInput([parent, child], {
            treeData: {
                getDataPath: (row) => {
                    assert.equal(allowed, true);
                    return row.path!;
                },
            },
        });
        const ids = identity(accepted);
        const change = tree.prepareTreeTransaction(
            accepted,
            { update: [{ rowId: 'a', data: { ...parent, path: ['B'] } }] },
            ids,
        );
        const entry = prepareRowHistory(
            change.source,
            ids.getDataEpoch(),
            limits,
            undefined,
            change,
        )!;
        allowed = false;
        const undone = replay(change.inventory, change.source.identity, entry, 'undo');
        assert.equal(undone.inventory.nodes.size, 2);
        assert.equal(undone.inventory.nodes.get(undone.inventory.roots[0])!.label, 'A');
        assert.equal(undone.inventory.sourceRows[0], parent);
        const redone = replay(undone.inventory, undone.identity, entry, 'redo');
        assert.equal(redone.inventory.nodes.size, 3);
        assert.equal(redone.inventory.nodes.get(redone.inventory.roots[0])!.label, 'B');
    });
});
