import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnGroupModel } from '../src/model/ColumnGroupModel.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import type { ColumnGroupDef, ColumnStatePatch } from '../src/types.ts';

const ids = ['a', 'b', 'c', 'd', 'e'];
const groups: readonly ColumnGroupDef[] = [
    {
        groupId: 'outer',
        name: 'Outer',
        children: ['a', { groupId: 'inner', children: ['b', 'c'] }],
    },
    { groupId: 'other', children: ['e'] },
];
const context = {
    availableWidth: 1000,
    isMeasurable: true,
    minCenterWidth: 80,
    direction: 'ltr' as const,
};
function columns(): ColumnModel<{ value: number }> {
    const model = new ColumnModel<{ value: number }>(
        ids.map((colId, index) => ({ key: 'value', colId, width: (index + 1) * 50 })),
    );
    const reflow = model.prepareReflow(context);
    if (reflow) model.commitPrepared(reflow);
    return model;
}
function patch(model: ColumnModel<{ value: number }>, patch: Readonly<ColumnStatePatch>): void {
    const prepared = model.prepareColumnState(patch, context);
    if (prepared) model.commitPrepared(prepared);
}

describe('Static column groups', () => {
    test('selects only intersecting runs from a wide fragmented layout and invalidates on reflow', () => {
        const ids = Array.from({ length: 1000 }, (_, index) => `wide${index}`);
        const columns = new ColumnModel<{ value: number }>(
            ids.map((colId) => ({ key: 'value', colId, width: 50 })),
        );
        const definitions = ids.map((colId) => ({ groupId: `group-${colId}`, children: [colId] }));
        const groups = new ColumnGroupModel(definitions, ids);
        const layout = columns.getLayoutSnapshot();
        assert.deepEqual(
            groups
                .getFragments(layout, { first: 500, last: 505 })
                .map((fragment) => fragment.first),
            [500, 501, 502, 503, 504, 505],
        );
        assert.deepEqual(
            groups
                .getFragments(layout, { first: 997, last: 999 })
                .map((fragment) => fragment.width),
            [50, 50, 50],
        );
        const candidate = columns.prepareColumnState(
            { version: 1, columns: [{ colId: 'wide999', width: 110 }] },
            context,
        );
        assert.ok(candidate);
        columns.commitPrepared(candidate);
        assert.equal(
            groups.getFragments(columns.getLayoutSnapshot(), { first: 999, last: 999 })[0].width,
            110,
        );
    });
    test('copies/freezes a nested forest, resolves names and preserves ungrouped leaves', () => {
        const input: ColumnGroupDef[] = [...structuredClone(groups)];
        const model = new ColumnGroupModel(input, ids);
        assert.equal(model.getDepth(), 2);
        assert.deepEqual(
            model.getPath('c').map((group) => group.groupId),
            ['outer', 'inner'],
        );
        assert.deepEqual(model.getPath('d'), []);
        assert.equal(model.getPath('e')[0].name, 'other');
        input[0] = { groupId: 'changed', children: ['d'] };
        assert.equal(model.getDefinitions()[0].groupId, 'outer');
        assert.ok(Object.isFrozen(model.getDefinitions()));
        assert.ok(Object.isFrozen(model.getDefinitions()[0]));
        assert.ok(Object.isFrozen(model.getDefinitions()[0].children));
        assert.ok(Object.isFrozen(model.getPath('a')));
    });

    test('undefined and empty forests keep single-row headers', () => {
        for (const input of [undefined, []]) {
            const model = new ColumnGroupModel(input, ids);
            assert.equal(model.getDepth(), 0);
            assert.deepEqual(
                model.getFragments(columns().getLayoutSnapshot(), { first: 0, last: 4 }),
                [],
            );
        }
    });

    test('rejects malformed JS-shaped groups and leaf references', () => {
        const cases: readonly unknown[] = [
            null,
            {},
            [null],
            ['a'],
            [{ groupId: '', children: ['a'] }],
            [{ groupId: 'a', children: ['b'] }],
            [{ groupId: 'g', name: 2, children: ['a'] }],
            [{ groupId: 'g', children: [] }],
            [{ groupId: 'g', children: {} }],
            [{ groupId: 'g', children: ['missing'] }],
            [{ groupId: 'g', children: ['a', 'a'] }],
            [
                { groupId: 'g', children: ['a'] },
                { groupId: 'g', children: ['b'] },
            ],
            [
                { groupId: 'g', children: ['a'] },
                { groupId: 'h', children: ['a'] },
            ],
            [{ groupId: 'g', children: [undefined] }],
            [{ groupId: 'g', children: ['a'], collapse: true }],
        ];
        for (const input of cases)
            assert.throws(
                () => new ColumnGroupModel(input as readonly ColumnGroupDef[], ids),
                /group|leaf|column/i,
            );
    });

    test('detects cycles and handles a deeply nested valid tree without recursive traversal', () => {
        const cyclic: { groupId: string; children: unknown[] } = { groupId: 'cycle', children: [] };
        cyclic.children.push(cyclic);
        assert.throws(
            () => new ColumnGroupModel([cyclic] as readonly ColumnGroupDef[], ids),
            /cycle/i,
        );
        let group: ColumnGroupDef = { groupId: 'deep0', children: ['a'] };
        for (let index = 1; index < 500; index++)
            group = { groupId: `deep${index}`, children: [group] };
        assert.equal(new ColumnGroupModel([group], ids).getDepth(), 500);
    });

    test('fragments use complete contiguous widths, not a viewport-cut approximation', () => {
        const model = new ColumnGroupModel(groups, ids);
        const layout = columns().getLayoutSnapshot();
        const fragments = model.getFragments(layout, { first: 1, last: 1 });
        assert.deepEqual(
            fragments.map(({ groupId, level, surface, first, last, left, width }) => ({
                groupId,
                level,
                surface,
                first,
                last,
                left,
                width,
            })),
            [
                {
                    groupId: 'outer',
                    level: 0,
                    surface: 'center',
                    first: 0,
                    last: 2,
                    left: 0,
                    width: 300,
                },
                {
                    groupId: 'inner',
                    level: 1,
                    surface: 'center',
                    first: 1,
                    last: 2,
                    left: 50,
                    width: 250,
                },
            ],
        );
        assert.ok(fragments.every(Object.isFrozen));
        assert.deepEqual(model.getFragments(layout, { first: 3, last: 3 }), []);
        assert.deepEqual(model.getFragments(layout, { first: 0, last: -1 }), []);
    });

    test('reorder splits visual segments without changing static paths or processing order', () => {
        const model = new ColumnGroupModel(groups, ids);
        const columnModel = columns();
        const path = model.getPath('c');
        patch(columnModel, {
            version: 1,
            applyOrder: true,
            columns: [
                { colId: 'a' },
                { colId: 'd' },
                { colId: 'b' },
                { colId: 'c' },
                { colId: 'e' },
            ],
        });
        const fragments = model.getFragments(columnModel.getLayoutSnapshot(), {
            first: 0,
            last: 4,
        });
        assert.deepEqual(
            fragments
                .filter((fragment) => fragment.groupId === 'outer')
                .map(({ first, last, width }) => [first, last, width]),
            [
                [0, 0, 50],
                [2, 3, 250],
            ],
        );
        assert.equal(model.getPath('c'), path);
        assert.deepEqual(
            columnModel.getColumns().map((column) => column.colId),
            ids,
        );
        assert.equal(new Set(fragments.map((fragment) => fragment.key)).size, fragments.length);
    });

    test('hiding descendants closes gaps and omits groups with no visible leaves', () => {
        const model = new ColumnGroupModel(groups, ids);
        const columnModel = columns();
        patch(columnModel, {
            version: 1,
            columns: [
                { colId: 'b', isVisible: false },
                { colId: 'c', isVisible: false },
            ],
        });
        let fragments = model.getFragments(columnModel.getLayoutSnapshot(), { first: 0, last: 2 });
        assert.deepEqual(
            fragments.map((fragment) => fragment.groupId),
            ['outer', 'other'],
        );
        patch(columnModel, {
            version: 1,
            columns: [
                { colId: 'a', isVisible: false },
                { colId: 'e', isVisible: false },
            ],
        });
        fragments = model.getFragments(columnModel.getLayoutSnapshot(), { first: 0, last: 0 });
        assert.deepEqual(fragments, []);
    });

    test('pin splits derive widths from each partition and ignore offscreen center groups', () => {
        const model = new ColumnGroupModel([{ groupId: 'all', children: ids }], ids);
        const columnModel = columns();
        patch(columnModel, {
            version: 1,
            columns: [
                { colId: 'a', pinned: 'start' },
                { colId: 'e', pinned: 'end' },
            ],
        });
        const layout = columnModel.getLayoutSnapshot();
        assert.deepEqual(
            model
                .getFragments(layout, { first: 1, last: 1 })
                .map(({ surface, left, width, first, last }) => [
                    surface,
                    left,
                    width,
                    first,
                    last,
                ]),
            [
                ['start', 0, 50, 0, 0],
                ['center', 0, 450, 0, 2],
                ['end', 0, 250, 0, 0],
            ],
        );
        assert.deepEqual(
            model.getFragments(layout, { first: 0, last: -1 }).map((fragment) => fragment.surface),
            ['start', 'end'],
        );
    });
});
