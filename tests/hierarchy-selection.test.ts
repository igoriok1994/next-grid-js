import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SelectionModel } from '../src/model/SelectionModel.ts';
import { splitGridStateInput } from '../src/grid/GridStateModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';
import type {
    CellRangeState,
    SelectionState,
    GridStatePatch,
    HierarchyNodeKey,
} from '../src/types.ts';

const key = {
    mode: 'group' as const,
    columns: ['dept'],
    kind: 'branch' as const,
    path: [encodeHierarchyKey('Engineering')],
};
const hierarchy = {
    schemaKey: 'dept-group',
    keyContext: { mode: 'group' as const, columns: ['dept'], dataEpoch: 'e1' },
    hasNode: (): boolean => true,
    getDisplayIndex: (): number => 0,
};
function range(): CellRangeState {
    return {
        rangeId: 'structural',
        rows: { kind: 'hierarchy', schemaKey: hierarchy.schemaKey },
        colIds: ['amount'],
        anchor: { kind: 'node', node: { kind: 'node', key }, colId: 'amount' },
        focus: { kind: 'node', node: { kind: 'node', key }, colId: 'amount' },
    };
}
const stable = { kind: 'stable' as const };

describe('Versioned hierarchy selection and grid state', () => {
    test('row-factored columns preserve data/display union and re-read ranks without a selection version change', () => {
        let position = 4;
        let lookups = 0;
        const projected = {
            ...hierarchy,
            getDisplayIndex: (): number => {
                lookups++;
                return position;
            },
        };
        const model = new SelectionModel(false, stable, { mode: 'range' }, projected);
        model.commitPrepared(
            model.prepareRanges([
                range(),
                {
                    rangeId: 'data',
                    rows: { kind: 'ids', rowIds: ['row'] },
                    colIds: ['name'],
                    anchor: { kind: 'id', rowId: 'row', colId: 'name' },
                    focus: { kind: 'id', rowId: 'row', colId: 'name' },
                },
            ])!,
        );
        const output: ReadonlySet<string>[] = [];
        const verify = (): void => {
            const preparedLookups = lookups;
            for (const displayIndex of [-1, 0, 4, 7, Number.NaN])
                for (const rowId of ['row', null])
                    for (const hasData of [false, true])
                        for (const excluded of [undefined, 'structural', 'data']) {
                            model.collectCellSelectionColumns(
                                output,
                                rowId,
                                0,
                                'e1',
                                displayIndex,
                                hasData,
                                true,
                                excluded,
                            );
                            for (const colId of ['amount', 'name', 'other'])
                                assert.equal(
                                    output.some((columns) => columns.has(colId)),
                                    model.isDisplayCellSelected(displayIndex, colId, excluded) ||
                                        (hasData &&
                                            model.isCellSelected(rowId, 0, 'e1', colId, excluded)),
                                );
                        }
            assert.equal(lookups, preparedLookups);
        };
        verify();
        const version = model.getVersion();
        position = 7;
        model.commitPrepared(model.prepareHierarchy({ ...projected })!);
        assert.equal(model.getVersion(), version);
        verify();
    });

    test('hierarchy ranges compile ranks once per preparation and render membership never calls the resolver', () => {
        let lookups = 0;
        const end = { ...key, path: [encodeHierarchyKey('Sales')] };
        const projected = {
            ...hierarchy,
            getDisplayIndex: (node: Readonly<HierarchyNodeKey>): number => {
                lookups++;
                return node.path[0] === key.path[0] ? 1 : 4;
            },
        };
        const model = new SelectionModel('multiple', stable, { mode: 'range' }, projected);
        const selection = range();
        const change = model.prepareRanges([
            {
                ...selection,
                focus: { kind: 'node', node: { kind: 'node', key: end }, colId: 'amount' },
            },
        ])!;
        model.assertCanCommit(change);
        model.commitPrepared(change);
        assert.equal(lookups, 2);
        for (let index = 0; index < 10000; index++) {
            assert.equal(
                model.isDisplayCellSelected(index % 7, 'amount'),
                index % 7 >= 1 && index % 7 <= 4,
            );
            assert.equal(model.isDisplayCellSelected(index % 7, 'other'), false);
            assert.equal(model.isDisplayCellSelected(index % 7, 'amount', 'structural'), false);
        }
        assert.equal(lookups, 2);
        const before = model.getSnapshot();
        const version = model.getVersion();
        const stale = model.prepareRows([{ rowId: 'r1', sourceIndex: 0 }])!;
        const moved = {
            ...projected,
            getDisplayIndex: (node: Readonly<HierarchyNodeKey>): number =>
                node.path[0] === key.path[0] ? 2 : 5,
        };
        model.commitPrepared(model.prepareHierarchy(moved)!);
        assert.equal(model.getSnapshot(), before);
        assert.equal(model.getVersion(), version);
        assert.equal(model.isDisplayCellSelected(1, 'amount'), false);
        assert.equal(model.isDisplayCellSelected(5, 'amount'), true);
        assert.throws(() => model.assertCanCommit(stale), /stale/i);
        const hidden = { ...moved, getDisplayIndex: (): undefined => undefined };
        model.commitPrepared(model.prepareHierarchy(hidden)!);
        assert.equal(model.getSnapshot().ranges.length, 0);
        assert.equal(before.ranges.length, 1);
        model.destroy();
    });

    test('hierarchy projection callbacks cannot reenter reconciliation before compilation', () => {
        const model = new SelectionModel('multiple', stable, { mode: 'range' }, hierarchy);
        model.commitPrepared(model.prepareRanges([range()])!);
        const before = model.getSnapshot();
        const candidate = model.prepareRows([{ rowId: 'r1', sourceIndex: 0 }])!;
        for (const action of [
            (): void => model.commitPrepared(candidate),
            (): void => model.destroy(),
        ]) {
            assert.throws(
                () =>
                    model.prepareHierarchy({
                        ...hierarchy,
                        getDisplayIndex: (): number => {
                            action();
                            return 0;
                        },
                    }),
                /prepar|reentran/i,
            );
            assert.equal(model.getSnapshot(), before);
        }
        model.destroy();
    });

    test('hierarchy emits v2 even empty, round-trips frozen structural endpoints and rejects stale keys', () => {
        const model = new SelectionModel('multiple', stable, { mode: 'range' }, hierarchy);
        assert.equal(model.getSnapshot().version, 2);
        const state: SelectionState = {
            version: 2,
            rowIdentity: stable,
            rowIds: ['r1'],
            ranges: [range()],
        };
        const change = model.prepareSnapshot(state, [{ rowId: 'r1', sourceIndex: 0 }])!;
        assert.equal(model.getSnapshot().ranges.length, 0);
        model.commitPrepared(change);
        assert.deepEqual(model.getSnapshot(), state);
        assert.ok(Object.isFrozen(model.getSnapshot().ranges[0].anchor));
        assert.equal(model.prepareSnapshot(state, [{ rowId: 'r1', sourceIndex: 0 }]), null);
        const wrong = range();
        assert.throws(
            () =>
                model.prepareRanges([
                    { ...wrong, rows: { kind: 'hierarchy', schemaKey: 'stale' } },
                ]),
            /schema/i,
        );
        assert.throws(
            () =>
                model.prepareSelection([], [wrong], stable, { ...hierarchy, hasNode: () => false }),
            /node|member/i,
        );
        assert.equal(model.getSnapshot().ranges.length, 1);
    });

    test('v1 rejects hierarchy variants, flat rejects structural ranges, v2 data-only migrates to v1', () => {
        const flat = new SelectionModel(false, stable, { mode: 'range' });
        const active = new SelectionModel(false, stable, { mode: 'range' }, hierarchy);
        const invalid = {
            version: 1,
            rowIdentity: stable,
            rowIds: [],
            ranges: [range()],
        } as unknown as SelectionState;
        assert.throws(() => active.prepareSnapshot(invalid, []), /version|legacy|v1/i);
        assert.throws(() => flat.prepareRanges([range()]), /hierarchy/i);
        assert.throws(() => flat.prepareSnapshot({ ...invalid, version: 2 }, []), /hierarchy/i);
        assert.equal(
            flat.prepareSnapshot({ version: 2, rowIdentity: stable, rowIds: [], ranges: [] }, []),
            null,
        );
        assert.equal(flat.getSnapshot().version, 1);
    });

    test('switch to flat removes only structural ranges in the same selection commit', () => {
        const model = new SelectionModel('multiple', stable, { mode: 'range' }, hierarchy);
        model.commitPrepared(
            model.prepareSnapshot(
                { version: 2, rowIdentity: stable, rowIds: ['r1'], ranges: [range()] },
                [{ rowId: 'r1', sourceIndex: 0 }],
            )!,
        );
        const before = model.getSnapshot();
        const change = model.prepareHierarchy(null)!;
        assert.equal(model.getSnapshot(), before);
        assert.equal(change.selection.version, 1);
        assert.deepEqual(change.selection.rowIds, ['r1']);
        assert.deepEqual(change.selection.ranges, []);
        model.commitPrepared(change);
        assert.equal(model.getVersion(), 2);
        assert.equal(before.version, 2);
        assert.equal(before.ranges.length, 1);
    });

    test('legacy grid input rejects selection v2; v4 splits hierarchy without processing it', () => {
        for (const version of [1, 2, 3] as const) {
            assert.deepEqual(splitGridStateInput({ version, quickFilter: 'x' }).processing, {
                version: 1,
                quickFilter: 'x',
            });
        }
        const selection = { version: 2 as const, rowIdentity: stable, rowIds: [], ranges: [] };
        assert.throws(
            () => splitGridStateInput({ version: 3, selection } as unknown as GridStatePatch),
            /selection.*1|legacy/i,
        );
        const input: GridStatePatch = {
            version: 4,
            hierarchy: { mode: 'flat' },
            selection,
            quickFilter: 'next',
        };
        const result = splitGridStateInput(input);
        assert.deepEqual(result.processing, { version: 1, quickFilter: 'next' });
        assert.deepEqual(result.hierarchy, { mode: 'flat' });
        assert.equal(result.selection, selection);
        assert.throws(
            () =>
                splitGridStateInput({
                    version: 3,
                    selection: { ...selection, version: 1, ranges: [range()] },
                } as unknown as GridStatePatch),
            /legacy|v1/i,
        );
        assert.throws(
            () =>
                splitGridStateInput({
                    version: 4,
                    hierarchy: undefined,
                } as unknown as GridStatePatch),
            /hierarchy.*complete/i,
        );
    });

    test('membership validation cannot reenter a commit or destroy the accepted owner', () => {
        let reenter = false;
        let mutate: () => void = (): void => undefined;
        const model = new SelectionModel(
            false,
            stable,
            { mode: 'range' },
            {
                ...hierarchy,
                hasNode: (): boolean => {
                    if (reenter) mutate();
                    return true;
                },
            },
        );
        const empty = model.getSnapshot();
        const candidate = model.prepareRanges([range()])!;
        reenter = true;
        for (const action of [
            (): void => model.commitPrepared(candidate),
            (): void => model.destroy(),
        ]) {
            mutate = action;
            assert.throws(() => model.prepareRanges([range()]), /prepar|reentran/i);
            assert.equal(model.getSnapshot(), empty);
            assert.equal(model.getVersion(), 0);
        }
        reenter = false;
        model.commitPrepared(candidate);
        assert.equal(model.getSnapshot().ranges.length, 1);
    });
});
