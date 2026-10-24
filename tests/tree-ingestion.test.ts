import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { prepareTreeInput } from '../src/data/hierarchy/TreeIngestion.ts';
import {
    materializeHierarchyPath,
    decodeHierarchyKey,
} from '../src/data/hierarchy/HierarchyKey.ts';
import type {
    TreeIngestionOptions,
    PreparedTreeInventory,
} from '../src/data/hierarchy/TreeIngestion.ts';

interface Row {
    id: string;
    amount?: number;
    path?: readonly string[];
    children?: readonly Row[];
}
const pathOptions: TreeIngestionOptions<Row> = {
    treeData: { getDataPath: (row) => row.path ?? [row.id] },
};
const nestedOptions: TreeIngestionOptions<Row> = {
    treeData: { getChildren: (row) => row.children, getTreeKey: (row) => row.id },
};
function paths(tree: PreparedTreeInventory<Row>): string[][] {
    return [...tree.nodes.values()].map((node) =>
        materializeHierarchyPath(node.path).map((segment) => String(decodeHierarchyKey(segment))),
    );
}

describe('Pure tree input preparation', () => {
    test('path input creates fillers and replaces them with real rows without copying source objects', () => {
        const x: Row = { id: 'x', path: ['A', 'x'] };
        const y: Row = { id: 'y', path: ['B', 'y'] };
        const a: Row = { id: 'a', path: ['A'] };
        const tree = prepareTreeInput([x, y, a], pathOptions);
        assert.deepEqual(tree.sourceRows, [x, y, a]);
        assert.equal(tree.sourceRows[0], x);
        assert.equal(tree.nodes.size, 4);
        assert.deepEqual(paths(tree), [['A'], ['A', 'x'], ['B'], ['B', 'y']]);
        const root = tree.nodes.get(tree.roots[0])!;
        assert.equal(root.sourceIndex, 2);
        assert.equal(tree.nodes.get(tree.roots[1])!.sourceIndex, undefined);
        assert.equal(tree.nodes.get(root.children[0])!.sourceIndex, 0);
        const next = prepareTreeInput([x, y], pathOptions, tree);
        assert.equal(next.roots[0], root.handle);
        assert.equal(next.nodes.get(root.handle)!.sourceIndex, undefined);
        assert.equal(tree.nodes.get(root.handle)!.sourceIndex, 2);
    });

    test('nested input has stable sibling paths, preorder owned source and original child collection references', () => {
        const child: Row = { id: 'child', amount: 2 };
        const children = Object.freeze([child]);
        const parent: Row = Object.freeze({ id: 'root', children });
        const other: Row = { id: 'other', children: [{ id: 'child', amount: 4 }] };
        const roots = Object.freeze([parent, other]);
        const tree = prepareTreeInput(roots, nestedOptions);
        assert.deepEqual(tree.sourceRows, [parent, child, other, other.children![0]]);
        assert.equal(tree.sourceRows[0], parent);
        assert.equal(tree.nodes.get(tree.roots[0])!.ingestedChildren, children);
        assert.deepEqual(paths(tree), [['root'], ['root', 'child'], ['other'], ['other', 'child']]);
        assert.equal(parent.children, children);
        assert.equal(children[0], child);
    });

    test('stable row identity can provide nested keys but generated identity cannot', () => {
        const row: Row = { id: 'parent', children: [{ id: 'child' }] };
        const treeData = { getChildren: (data: Row): readonly Row[] | undefined => data.children };
        const byGetter = prepareTreeInput([row], {
            treeData,
            identity: { kind: 'getter', sourceProvided: false, getRowId: (data) => data.id },
        });
        assert.deepEqual(paths(byGetter), [['parent'], ['parent', 'child']]);
        const byKey = prepareTreeInput([row], {
            treeData,
            identity: { kind: 'key', keys: ['id'] },
        });
        assert.equal(byKey.nodes.size, 2);
        assert.throws(() => prepareTreeInput([row], { treeData }), /stable.*key/i);
        assert.throws(
            () =>
                prepareTreeInput([row], {
                    treeData,
                    identity: { kind: 'generated', strategy: 'index' },
                }),
            /stable.*key/i,
        );
    });

    test('cycles, repeated membership, duplicate siblings/paths and malformed children fail before publication', () => {
        const cycle: Row = { id: 'cycle' };
        cycle.children = [cycle];
        assert.throws(() => prepareTreeInput([cycle], nestedOptions), /cycle/i);
        const child: Row = { id: 'child' };
        assert.throws(
            () =>
                prepareTreeInput(
                    [
                        { id: 'a', children: [child] },
                        { id: 'b', children: [child] },
                    ],
                    nestedOptions,
                ),
            /membership/i,
        );
        assert.throws(
            () => prepareTreeInput([{ id: 'same' }, { id: 'same' }], nestedOptions),
            /duplicate.*path|sibling/i,
        );
        assert.throws(
            () =>
                prepareTreeInput(
                    [
                        { id: 'a', path: ['A'] },
                        { id: 'b', path: ['A'] },
                    ],
                    pathOptions,
                ),
            /duplicate.*path/i,
        );
        assert.throws(() => prepareTreeInput([{ id: 'a', path: [] }], pathOptions), /path/i);
        assert.throws(() => prepareTreeInput([{ id: 'a', path: [''] }], pathOptions), /segment/i);
        assert.throws(
            () =>
                prepareTreeInput([{ id: 'bad', children: {} as unknown as Row[] }], nestedOptions),
            /children.*array/i,
        );
        assert.throws(
            () =>
                prepareTreeInput(
                    [{ id: 'bad', children: [null as unknown as Row] }],
                    nestedOptions,
                ),
            /row.*object/i,
        );
    });

    test('nested traversal is iterative at depth 10000 and retains one prefix record per node', () => {
        let row: Row = { id: '9999' };
        for (let index = 9998; index >= 0; index--) row = { id: String(index), children: [row] };
        const tree = prepareTreeInput([row], nestedOptions);
        assert.equal(tree.nodes.size, 10000);
        assert.equal(tree.sourceRows.length, 10000);
        const last = tree.nodes.get(tree.sourceHandles[9999])!;
        assert.equal(last.path.depth, 10000);
        assert.equal(last.path.parent, tree.nodes.get(last.parentHandle!)!.path);
        assert.equal(materializeHierarchyPath(last.path).length, 10000);
    });

    test('input callbacks run under the supplied guard and a failed rebuild leaves prior metadata unchanged', () => {
        let guarded = false;
        let fail = false;
        const options: TreeIngestionOptions<Row> = {
            treeData: {
                getDataPath: (row) => {
                    assert.equal(guarded, true);
                    if (fail && row.id === 'b') throw new Error('path failed');
                    return [row.id];
                },
            },
            runCallback: (work) => {
                guarded = true;
                try {
                    return work();
                } finally {
                    guarded = false;
                }
            },
        };
        const source: Row[] = [{ id: 'a' }, { id: 'b' }];
        const accepted = prepareTreeInput(source, options);
        fail = true;
        assert.throws(
            () => prepareTreeInput(source, options, accepted),
            /source row 1.*path failed/i,
        );
        assert.equal(accepted.nodes.size, 2);
        assert.equal(accepted.sourceRows[1], source[1]);
    });
});
