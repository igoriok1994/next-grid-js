import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitGridStateInput } from '../src/grid/GridStateModel.ts';
import type { GridStatePatch } from '../src/types.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import {
    EMPTY_DETAIL_STATE,
    normalizeResultSelectionState,
    phase8StateSnapshot,
} from '../src/grid/GridStateV5.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { DetailState, SelectionStateV3 } from '../src/types.ts';
import { GridDetailController } from '../src/grid/GridDetailController.ts';
import { HierarchyStateModel } from '../src/data/hierarchy/HierarchyStateModel.ts';
import { encodeHierarchyKey } from '../src/data/hierarchy/HierarchyKey.ts';

test('disabled snapshots reuse immutable detail state without cloning; active details detach', () => {
    const first = phase8StateSnapshot();
    const second = phase8StateSnapshot(EMPTY_DETAIL_STATE);
    assert.equal(first.details, EMPTY_DETAIL_STATE);
    assert.equal(second.details, EMPTY_DETAIL_STATE);
    assert.ok(Object.isFrozen(first));
    assert.ok(Object.isFrozen(first.details.expanded));

    const details: DetailState = { version: 1, expanded: [{ rowId: 'a' }] };
    const snapshot = phase8StateSnapshot(details);
    assert.deepEqual(snapshot.details, details);
    assert.notEqual(snapshot.details, details);
    assert.notEqual(snapshot.details.expanded[0], details.expanded[0]);
    assert.ok(Object.isFrozen(snapshot.details.expanded[0]));
});

test('restore validates owner-issued lazy hierarchy snapshots and their JSON forms', () => {
    const owner = new HierarchyStateModel({
        mode: 'group',
        columns: ['id'],
        valueColumns: [],
        aggregationScope: 'filtered',
        groupTotals: false,
        grandTotal: false,
        expansion: {
            defaultExpandedDepth: 0,
            overrides: [
                {
                    key: {
                        mode: 'group',
                        columns: ['id'],
                        path: [encodeHierarchyKey('a')],
                        kind: 'branch',
                    },
                    expanded: true,
                },
            ],
        },
    });
    const hierarchy = owner.getSnapshot();
    assert.notEqual(hierarchy.mode, 'flat');
    if (hierarchy.mode === 'flat') throw new Error('Expected grouped state');
    assert.equal(
        typeof Object.getOwnPropertyDescriptor(hierarchy.expansion, 'overrides')?.get,
        'function',
    );
    const direct = splitGridStateInput({ version: 4, hierarchy });
    const shallow = splitGridStateInput({ version: 5, hierarchy: { ...hierarchy } });
    const json = splitGridStateInput(
        JSON.parse(JSON.stringify({ version: 5, hierarchy })) as GridStatePatch,
    );
    assert.deepEqual(direct.hierarchy, json.hierarchy);
    assert.deepEqual(shallow.hierarchy, direct.hierarchy);
    owner.destroy();
    assert.doesNotThrow(() => splitGridStateInput({ version: 5, hierarchy }));
});

test('restore never executes foreign hierarchy accessors or trusts copied descriptors', () => {
    let reads = 0;
    const expansion = {
        defaultExpandedDepth: 0,
        get overrides(): readonly unknown[] {
            reads++;
            return [];
        },
    };
    const hierarchy = {
        mode: 'group',
        columns: ['id'],
        valueColumns: [],
        aggregationScope: 'filtered',
        groupTotals: false,
        grandTotal: false,
        expansion,
    };
    const copied = Object.create(
        Object.prototype,
        Object.getOwnPropertyDescriptors(expansion),
    ) as typeof expansion;
    for (const value of [expansion, copied])
        assert.throws(
            () =>
                splitGridStateInput({
                    version: 5,
                    hierarchy: { ...hierarchy, expansion: value },
                } as unknown as GridStatePatch),
            /accessors/,
        );
    assert.equal(reads, 0);
});

function harness(
    initial?: GridStatePatch,
    details?: Readonly<DetailState> | (() => Readonly<DetailState>),
): {
    pipeline: GridCommandPipeline<{ id: string }>;
    events: string[];
    service: GridEventService;
    columns: ColumnModel<{ id: string }>;
    stateModel: GridStateModel;
} {
    const columns = new ColumnModel<{ id: string }>([{ key: 'id', isFilterable: true }]);
    const input = initial ? splitGridStateInput(initial) : undefined;
    const service = new GridEventService();
    const events: string[] = [];
    service.addEventListener('stateChanged', () => events.push('stateChanged'));
    const stateModel = new GridStateModel(input?.processing, (id) => columns.hasColumn(id));
    const pipeline = new GridCommandPipeline({
        columnModel: columns,
        stateModel,
        rowModel: new ClientSideRowModel([{ id: 'a' }]),
        rowIdentity: { kind: 'getter', getRowId: (row): string => row.id, sourceProvided: false },
        valueService: new ValueService<{ id: string }>(),
        eventService: service,
        hooks: {
            getDetailState: (): Readonly<DetailState> =>
                typeof details === 'function'
                    ? details()
                    : (details ?? { version: 1, expanded: [] }),
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
        },
    });
    pipeline.initialize();
    events.length = 0;
    return { pipeline, events, service, columns, stateModel };
}

test('v5 disabled groups normalize without reaching processing state', () => {
    const result = splitGridStateInput({
        version: 5,
        quickFilter: 'a',
        pivot: { enabled: false },
        details: { version: 1, expanded: [] },
        pinnedTotals: false,
        focus: null,
        dormantColumns: [],
        suspended: null,
    } as unknown as GridStatePatch);
    assert.deepEqual(result.processing, { version: 1, quickFilter: 'a' });
});

for (const version of [1, 2, 3, 4, 5] as const) {
    test(`state v${version} preserves omitted advanced groups`, () => {
        assert.deepEqual(splitGridStateInput({ version, quickFilter: 'x' }).processing, {
            version: 1,
            quickFilter: 'x',
        });
    });
    test(`constructor-path migration from v${version} emits a complete frozen v5 snapshot`, () => {
        const { pipeline } = harness({ version, quickFilter: ' a ' });
        try {
            const saved = pipeline.getState();
            assert.equal(saved.version, 5);
            assert.equal(saved.quickFilter, 'a');
            assert.deepEqual(saved.pivot, { enabled: false });
            assert.deepEqual(saved.details, { version: 1, expanded: [] });
            assert.equal(saved.pinnedTotals, false);
            assert.equal(saved.focus, null);
            assert.deepEqual(saved.dormantColumns, []);
            assert.equal(saved.suspended, null);
            assert.equal(saved.selection.version, 1);
            assert.ok(Object.isFrozen(saved));
            assert.ok(Object.isFrozen(saved.details.expanded));
            pipeline.applyStatePatch(saved, 'stateRestore');
            assert.deepEqual(pipeline.getState(), saved);
        } finally {
            pipeline.destroy();
        }
    });
}

test('unsupported activation and nonserializable state reject explicitly', () => {
    for (const patch of [
        { pivot: { enabled: true } },
        { details: { version: 1, expanded: [{ rowId: 'a' }] } },
        { pinnedTotals: { grand: 'top', placement: 'copy' } },
        { focus: { kind: 'fullWidth', row: { rowId: 'a' }, preferredColId: null } },
        { dormantColumns: [{}] },
        { suspended: {} },
        { details: undefined },
        { pivot: { enabled: false, limit: 500 } },
        { pinnedRows: [{ id: 'a', data: {} }] },
        { spans: [] },
        { details: { version: 1, expanded: [], renderer: (): void => {} } },
    ]) {
        assert.throws(() => splitGridStateInput({ version: 5, ...patch } as GridStatePatch));
    }
});

test('invalid v5 state retains accepted snapshot, revisions and events', () => {
    const { pipeline, events } = harness();
    try {
        const saved = pipeline.getState();
        const versions = pipeline.getVersions();
        for (const patch of [
            { pivot: { enabled: true } },
            { details: { version: 1, expanded: [{ rowId: 'a' }] } },
            {
                focus: {
                    kind: 'region',
                    row: { kind: 'pinned', region: 'invalid', id: 'a' },
                    colId: 'id',
                },
            },
            { selection: { version: 3, ranges: [] } },
            { quickFilter: (): string => 'a' },
        ]) {
            assert.throws(() =>
                pipeline.applyStatePatch(
                    { version: 5, quickFilter: 'a', ...patch } as unknown as GridStatePatch,
                    'stateRestore',
                ),
            );
            assert.deepEqual(pipeline.getState(), saved);
            assert.deepEqual(pipeline.getVersions(), versions);
            assert.deepEqual(events, []);
        }
    } finally {
        pipeline.destroy();
    }
});

test('legacy and v5 omitted groups retain actual detail expansion; changed restore rejects', () => {
    const details: DetailState = { version: 1, expanded: [{ rowId: 'a' }] };
    const { pipeline } = harness(undefined, details);
    try {
        const saved = pipeline.getState();
        assert.deepEqual(saved.details, details);
        assert.notEqual(saved.details, details);
        for (const version of [1, 2, 3, 4, 5] as const) {
            pipeline.applyStatePatch({ version, quickFilter: 'a' }, 'stateRestore');
            assert.deepEqual(pipeline.getState().details, details);
        }
        pipeline.applyStatePatch(pipeline.getState(), 'stateRestore');
        assert.throws(
            () =>
                pipeline.applyStatePatch(
                    { version: 5, details: { version: 1, expanded: [] } },
                    'stateRestore',
                ),
            /detail restore participant/,
        );
        assert.deepEqual(pipeline.getState().details, details);
    } finally {
        pipeline.destroy();
    }
});

function resultSelection(): SelectionStateV3 {
    const row = {
        kind: 'pivotResult' as const,
        key: {
            dataEpoch: 'epoch',
            schemaKey: 'schema',
            groupPath: ['s:A'],
            totalKind: 'none' as const,
        },
    };
    const column = { kind: 'pivotColumn' as const, schemaKey: 'schema', colId: 'generated' };
    return {
        version: 3,
        ranges: [
            {
                rangeId: 'r',
                rows: [row],
                columns: [column],
                anchor: { row, column },
                focus: { row, column },
            },
        ],
    };
}

test('selection v3 pure normalization copies result ranges but runtime rejects activation', () => {
    const input = resultSelection();
    const normalized = normalizeResultSelectionState(input);
    assert.deepEqual(normalized, input);
    assert.notEqual(normalized, input);
    assert.ok(Object.isFrozen(normalized.ranges[0].anchor.row.key.groupPath));
    assert.throws(
        () => splitGridStateInput({ version: 5, selection: normalized }),
        /pivot interaction runtime/,
    );
    for (const version of [3, 4] as const)
        assert.throws(() =>
            splitGridStateInput({ version, selection: normalized } as unknown as GridStatePatch),
        );
});

test('selection v3 rejects source operands, mixed epochs/schemas and foreign endpoints', () => {
    const base = resultSelection().ranges[0];
    for (const patch of [
        { rows: [{ rowId: 'a' }] },
        { columns: [{ kind: 'pivotColumn', schemaKey: 'other', colId: 'generated' }] },
        {
            rows: [
                ...base.rows,
                { ...base.rows[0], key: { ...base.rows[0].key, dataEpoch: 'other' } },
            ],
        },
        { anchor: { row: base.rows[0], column: { ...base.columns[0], colId: 'other' } } },
        { colIds: ['source'] },
    ])
        assert.throws(() =>
            normalizeResultSelectionState({ version: 3, ranges: [{ ...base, ...patch }] }),
        );
});

test('state excludes cycles, DOM-like instances and accessors without invoking them', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    let calls = 0;
    const accessor = {
        get quickFilter(): string {
            calls++;
            return 'a';
        },
    };
    for (const patch of [{ focus: cyclic }, { focus: new Date() }])
        assert.throws(() =>
            splitGridStateInput({ version: 5, ...patch } as unknown as GridStatePatch),
        );
    const state = Object.defineProperty(
        { version: 5 },
        'quickFilter',
        Object.getOwnPropertyDescriptor(accessor, 'quickFilter')!,
    );
    assert.throws(() => splitGridStateInput(state as GridStatePatch));
    assert.equal(calls, 0);
});

test('installed detail expansion emits detailChanged then a truthful v5 stateChanged', () => {
    const detail = new GridDetailController<{ id: string }>(() => true);
    const { pipeline, service, columns, stateModel } = harness(undefined, () => detail.getState());
    const trace: string[] = [];
    service.addEventListener('detailChanged', () => trace.push('detailChanged'));
    service.addEventListener('stateChanged', (event) => {
        trace.push('stateChanged');
        assert.deepEqual(event.previousState.details.expanded, []);
        assert.deepEqual(event.state.details.expanded, [{ rowId: 'a' }]);
        assert.equal(event.previousState.version, 5);
        assert.equal(event.state.version, 5);
    });
    try {
        pipeline.applyDetailLayout(() => ({
            change: detail.prepareExpansion(
                { kind: 'data', data: { id: 'a' }, sourceIndex: 0, dataVersion: 0 },
                'a',
                true,
            )!,
            presentation: {
                state: stateModel.getCommittedState(),
                layout: columns.getLayoutSnapshot(),
                rowCount: 1,
                totalRowCount: 1,
                sourceRowCount: 1,
                commit: (): void => {},
            },
        }));
        assert.deepEqual(trace, ['detailChanged', 'stateChanged']);
    } finally {
        pipeline.destroy();
        detail.destroy();
    }
});

test('sparse detail arrays cannot masquerade as the accepted expansion', () => {
    assert.throws(() =>
        splitGridStateInput(
            { version: 5, details: { version: 1, expanded: Array(1) as { rowId: string }[] } },
            { version: 1, expanded: [{ rowId: 'a' }] },
        ),
    );
});

test('selection v1/v2 retain the legacy namespace and reject invalid restore atomically', () => {
    const { pipeline } = harness();
    try {
        const saved = pipeline.getState();
        const selection = {
            version: 1 as const,
            rowIdentity: { kind: 'stable' as const },
            rowIds: [],
            ranges: [],
        };
        for (const version of [1, 2] as const) {
            pipeline.applyStatePatch(
                { version: 5, selection: { ...selection, version } },
                'stateRestore',
            );
            assert.throws(() =>
                pipeline.applyStatePatch(
                    { version: 5, selection: { ...selection, version, rowIds: ['missing'] } },
                    'stateRestore',
                ),
            );
            assert.deepEqual(pipeline.getState(), saved);
        }
        assert.throws(() =>
            splitGridStateInput({
                version: 3,
                selection: { ...selection, version: 2 },
            } as unknown as GridStatePatch),
        );
    } finally {
        pipeline.destroy();
    }
});
