import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    GridSpanCommands,
    readSpanRowAddress,
    resolveSpanRow,
    type SpanPreparationContext,
} from '../src/grid/commands/GridSpanCommands.ts';
import { ClientSideRowModel, DirectRowModel } from '../src/model/RowModel.ts';
import { InfiniteRowModel, ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ViewportRowModel } from '../src/model/ViewportRowModel.ts';
import { RowIdentityModel } from '../src/model/RowIdentityModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { CellEligibilityError } from '../src/model/SelectionModel.ts';
import { normalizeHierarchyOptions } from '../src/data/hierarchy/HierarchyNormalization.ts';
import { prepareTreeInput } from '../src/data/hierarchy/TreeIngestion.ts';
import {
    normalizeSpanWriteChanges,
    prepareClipboardTargets,
} from '../src/data/clipboard/ClipboardTargets.ts';
import type { CellSpan, RealRowAddress } from '../src/types/layout.ts';
import type { GridCommandPipelineOptions } from '../src/grid/GridCommandPipeline.ts';
import type {
    GridEventType,
    RemoteRowsResult,
    RowSource,
    ViewportSubscription,
} from '../src/types.ts';
import type { TreeDataOptions } from '../src/data/hierarchy/HierarchyTypes.ts';
import { PIVOT_FEATURE } from './fixtures/pivotFeature.ts';
import { REMOTE_FEATURE } from './fixtures/remoteFeature.ts';
import { GROUPING_FEATURE } from './fixtures/groupingFeature.ts';
import { SPANS_FEATURE } from './fixtures/spansFeature.ts';
import { EMPTY_CELL_SPAN_STATE } from '../src/model/SpanIndex.ts';

const row = Object.freeze({ rowId: 'original' });
const alias = Object.freeze({ kind: 'source', sourceIndex: 4, dataEpoch: 'epoch-1' } as const);

function span(spanId: string, address: Readonly<RealRowAddress> = row): Readonly<CellSpan> {
    return { spanId, anchor: { row: address, colId: 'a' }, rows: [address], colIds: ['a', 'b'] };
}

function context(overrides: Partial<SpanPreparationContext> = {}): SpanPreparationContext {
    return {
        sourceEpoch: 'epoch-1',
        pivot: false,
        checkboxColId: null,
        resolveRow: () => ({ identity: 'original', displayIndex: 256 }),
        resolveColumn: (id) =>
            id === 'a' || id === 'b'
                ? {
                      partition: 'center',
                      index: id === 'a' ? 12 : 13,
                      order: id === 'a' ? 12 : 13,
                      offset: id === 'a' ? 800 : 870,
                      width: 70,
                  }
                : undefined,
        ...overrides,
    };
}

test('prepares and disposes without publication and rejects stale participants', () => {
    const owner = new GridSpanCommands();
    const empty = owner.prepare(undefined, context());
    const staged = owner.prepare([span('a')], context());
    assert.deepEqual(staged.state.active, ['a']);
    assert.deepEqual(empty.state.active, []);
    staged.dispose();
    assert.throws(() => staged.accept(), /stale|disposed/);
    assert.strictEqual(owner.prepare(undefined, context()).projection, empty.projection);
    const other = owner.prepare([span('a')], context());
    other.accept();
    assert.throws(() => empty.assertCanCommit(), /stale/i);
    const equivalent = owner.prepare([span('a')], context());
    assert.strictEqual(equivalent.state, other.state);
    assert.strictEqual(equivalent.projection, other.projection);
});

test('projects one ordered interval and finds its offscreen anchor by intersection', () => {
    const owner = new GridSpanCommands();
    const lookups: Readonly<RealRowAddress>[] = [];
    const projected = owner.prepare(
        [span('a')],
        context({
            resolveRow: (address) => {
                lookups.push(address);
                return { identity: 'original', displayIndex: 256 };
            },
        }),
    );
    assert.deepEqual(lookups, [row]);
    const bound = projected.projection.getSpanForCell(256, 'b');
    assert.ok(bound);
    assert.equal(bound.anchor.colId, 'a');
    assert.equal(bound.logicalStart, 800);
    assert.equal(bound.logicalEnd, 940);
    assert.deepEqual(projected.projection.getIntersectingSpans(256, 'center', 13, 14), [bound]);
    assert.deepEqual(projected.projection.getIntersectingSpans(256, 'center', 14, 20), []);
    assert.equal(projected.projection.getSpanForCell(255, 'b'), undefined);
    assert.ok(Object.isFrozen(bound));
});

test('rejects aliases and newly invalid declarations even when another span was suppressed', () => {
    const owner = new GridSpanCommands();
    assert.throws(() => owner.prepare([span('a'), span('b', alias)], context()), /overlap/);
    owner.prepare([span('a')], context()).accept();
    const hidden = context({ resolveColumn: () => undefined });
    owner.prepare(undefined, hidden).accept();
    assert.throws(() => owner.prepare([span('a'), span('b', alias)], hidden), /overlap/);
    assert.throws(() => owner.prepare([span('b', alias)], hidden), /columnMissing/);
});

test('records candidate suppression and only reactivates the original identity in the same epoch', () => {
    const owner = new GridSpanCommands();
    owner.prepare([span('a', alias)], context()).accept();
    const candidates: [string, Partial<SpanPreparationContext>][] = [
        ['rowMissing', { resolveRow: () => undefined, resolveColumn: () => undefined }],
        ['rowMissing', { resolveRow: () => ({ identity: 'replacement', displayIndex: 256 }) }],
        ['unloaded', { resolveRow: () => ({ identity: 'original', reason: 'unloaded' }) }],
        ['page', { resolveRow: () => ({ identity: 'original', reason: 'page' }) }],
        ['fullWidth', { resolveRow: () => ({ identity: 'original', reason: 'fullWidth' }) }],
        ['synthetic', { pivot: true }],
        ['columnMissing', { resolveColumn: () => undefined }],
        [
            'columnOrder',
            {
                resolveColumn: (id) => ({
                    ...context().resolveColumn(id)!,
                    order: id === 'a' ? 13 : 12,
                }),
            },
        ],
        [
            'partition',
            {
                resolveColumn: (id) => ({
                    ...context().resolveColumn(id)!,
                    partition: id === 'a' ? 'start' : 'center',
                }),
            },
        ],
        ['checkbox', { checkboxColId: 'b' }],
    ];
    for (const [reason, overrides] of candidates) {
        const suppressed = owner.prepare(undefined, context(overrides));
        assert.deepEqual(suppressed.state.suppressed, [{ spanId: 'a', reason }]);
        assert.ok(Object.isFrozen(suppressed.state.suppressed[0]));
        suppressed.accept();
        assert.deepEqual(owner.prepare(undefined, context()).state.active, ['a']);
    }
    owner.prepare(undefined, context({ sourceEpoch: 'epoch-2' })).accept();
    assert.deepEqual(owner.prepare(undefined, context()).state, { active: [], suppressed: [] });
});

test('rejects multi-row and stale positional declarations before resolving rows', () => {
    const owner = new GridSpanCommands();
    const original = span('a', alias);
    const resolveRow = (): never => {
        throw new Error('unexpected row read');
    };
    assert.throws(
        () => owner.prepare([{ ...original, rows: [alias, row] }], context({ resolveRow })),
        /one row/,
    );
    assert.throws(
        () => owner.prepare([original], context({ sourceEpoch: 'epoch-2', resolveRow })),
        /sourceEpoch/,
    );
});

test('resolves client ID and positional aliases to one row using the prepared rank lookup', () => {
    const rows = new ClientSideRowModel([{ id: 'original' }, { id: 'other' }]);
    const identity = new RowIdentityModel(
        rows,
        { kind: 'getter', getRowId: ({ id }): string => id, sourceProvided: false },
        { createEpoch: (): string => 'epoch-1' },
    );
    identity.prepareClient();
    const positional = { ...alias, sourceIndex: 0 };
    const lookup = { rows, identity, displayIndex: (index: number): number => 1 - index };
    assert.deepEqual(resolveSpanRow(row, lookup), resolveSpanRow(positional, lookup));
    assert.equal(resolveSpanRow(row, lookup)?.reason, undefined);
    assert.deepEqual(readSpanRowAddress(0, rows, identity, null), row);
    assert.equal(readSpanRowAddress(2, rows, identity, null), null);
    assert.throws(
        () =>
            new GridSpanCommands().prepare(
                [span('id'), span('pos', positional)],
                context({
                    resolveRow: (address) => resolveSpanRow(address, lookup),
                }),
            ),
        /overlap/,
    );
});

test('uses only the requested position in a lazy direct source and exposes no synthetic address', () => {
    const reads: number[] = [];
    const rows = new DirectRowModel({
        getRowCount: (): number => 1_000_000,
        getRow: (index: number): { id: string } => {
            reads.push(index);
            return { id: String(index) };
        },
    });
    const identity = new RowIdentityModel(rows, null, { createEpoch: (): string => 'epoch-1' });
    assert.equal(readSpanRowAddress(0.5, rows, identity, null), null);
    assert.equal(readSpanRowAddress(1_000_000, rows, identity, null), null);
    const address = readSpanRowAddress(900_000, rows, identity, null);
    assert.deepEqual(address, { ...alias, sourceIndex: 900_000 });
    assert.ok(address);
    const resolved = resolveSpanRow(address, {
        rows,
        identity,
        displayIndex: (index) => rows.getDisplayIndex(index),
    });
    assert.ok(resolved && 'displayIndex' in resolved);
    assert.equal(resolved.displayIndex, 900_000);
    assert.deepEqual(reads, [900_000, 900_000]);
});

for (const [kind, Model] of [
    ['infinite', InfiniteRowModel],
    ['serverSide', ServerSideRowModel],
] as const) {
    test(`${kind} span admission reads loaded rows without making requests`, async () => {
        let requests = 0;
        const rows = new Model<{ id: string }>({
            initialRowCount: { kind: 'known', count: 20 },
            blockSize: 1,
            prefetchBlocks: 0,
            datasource: {
                async getRows(request): Promise<RemoteRowsResult<{ id: string }>> {
                    requests++;
                    return { startRow: request.startRow, rows: [{ id: 'loaded' }] };
                },
            },
        });
        try {
            rows.setRange({ first: 4, last: 4 });
            await Promise.resolve();
            await Promise.resolve();
            const identity = new RowIdentityModel(rows, null, {
                createEpoch: (): string => 'epoch-1',
            });
            const lookup = { rows, identity, displayIndex: rows.getDisplayIndex.bind(rows) };
            assert.deepEqual(readSpanRowAddress(4, rows, identity, null), alias);
            assert.equal(readSpanRowAddress(5, rows, identity, null), null);
            const owner = new GridSpanCommands();
            const candidate = context({ resolveRow: (address) => resolveSpanRow(address, lookup) });
            assert.deepEqual(owner.prepare([span('loaded', alias)], candidate).state.active, [
                'loaded',
            ]);
            assert.throws(
                () => owner.prepare([span('missing', { ...alias, sourceIndex: 5 })], candidate),
                /unloaded/,
            );
            assert.equal(requests, 1);
        } finally {
            rows.destroy();
        }
    });
}

test('viewport span admission uses only pushed rows', () => {
    let requests = 0;
    const rows = new ViewportRowModel<{ id: string }>({
        initialRowCount: { kind: 'known', count: 20 },
        datasource: {
            connect: (consumer): ViewportSubscription => ({
                setViewport(request): void {
                    requests++;
                    consumer.push({
                        generation: request.generation,
                        version: 1,
                        startRow: request.firstRow,
                        rows: [{ id: 'loaded' }],
                    });
                },
                destroy(): void {},
            }),
        },
    });
    try {
        rows.setRange({ first: 4, last: 4 });
        rows.flushPendingDatasourceChanges();
        const identity = new RowIdentityModel(rows, null, { createEpoch: (): string => 'epoch-1' });
        const lookup = { rows, identity, displayIndex: rows.getDisplayIndex.bind(rows) };
        const owner = new GridSpanCommands();
        const candidate = context({ resolveRow: (address) => resolveSpanRow(address, lookup) });
        assert.deepEqual(owner.prepare([span('loaded', alias)], candidate).state.active, [
            'loaded',
        ]);
        assert.throws(
            () => owner.prepare([span('missing', { ...alias, sourceIndex: 5 })], candidate),
            /unloaded/,
        );
        assert.equal(requests, 1);
    } finally {
        rows.destroy();
    }
});

interface CommandRow {
    id: string;
    a: string;
    b: string;
}

const sourceRows: readonly CommandRow[] = [
    { id: 'original', a: 'first', b: 'second' },
    { id: 'other', a: 'different', b: 'third' },
];

function commandHarness(
    cellSpans?: readonly Readonly<CellSpan>[],
    group = false,
    options?: Pick<GridCommandPipelineOptions<CommandRow>, 'rowSelection' | 'cellSelection'> & {
        readonly assertCellSource?: GridCommandPipelineOptions<CommandRow>['hooks']['assertCellSource'];
        readonly source?: RowSource<CommandRow>;
        readonly withoutSpans?: boolean;
    },
): {
    pipeline: GridCommandPipeline<CommandRow>;
    events: GridEventType[];
    failure: { prepare: boolean };
} {
    const columnModel = new ColumnModel<CommandRow>([
        { key: 'a', isFilterable: true, isSortable: true },
        { key: 'b' },
    ]);
    const eventService = new GridEventService();
    const failure = { prepare: false };
    const hierarchy = group
        ? normalizeHierarchyOptions(
              { rowGrouping: { columns: ['a'] }, defaultExpandedDepth: 'all' },
              columnModel,
              'client',
              null,
          )
        : undefined;
    const events: GridEventType[] = [];
    for (const type of [
        'cellSpansChanged',
        'columnStateChanged',
        'stateChanged',
        'modelUpdated',
    ] as const)
        eventService.addEventListener(type, (event) => {
            events.push(event.type);
        });
    const hooks: GridCommandPipelineOptions<CommandRow>['hooks'] = {
        resetScrollTop(): void {},
        updatePresentation(): void {},
        scheduleRender(): void {},
        assertCellSource: options?.assertCellSource,
        canFocus: () => true,
        preparePresentation: (): (() => void) => {
            if (failure.prepare) throw new Error('late layout rejected');
            return (): void => {};
        },
    };
    const pipeline = new GridCommandPipeline({
        spans: options?.withoutSpans ? undefined : SPANS_FEATURE,
        grouping: GROUPING_FEATURE,
        remote: REMOTE_FEATURE,
        pivot: PIVOT_FEATURE,
        rowModel: options?.source
            ? new DirectRowModel(options.source)
            : new ClientSideRowModel(sourceRows),
        hierarchy: hierarchy && hierarchy.mode !== 'flat' ? hierarchy : undefined,
        rowIdentity: options?.source
            ? { kind: 'generated', strategy: 'index' }
            : { kind: 'getter', sourceProvided: false, getRowId: ({ id }): string => id },
        rowSelection: options?.rowSelection,
        cellSelection: options?.cellSelection,
        columnModel,
        stateModel: new GridStateModel(undefined, (id) => columnModel.hasColumn(id)),
        eventService,
        valueService: new ValueService<CommandRow>(),
        cellSpans,
        hooks,
    });
    pipeline.initialize();
    return { pipeline, events, failure };
}

test('without the spans module declarations fail and empty declarations stay a no-op', () => {
    const { pipeline, events } = commandHarness(undefined, false, { withoutSpans: true });
    try {
        const state = pipeline.getState();
        pipeline.setCellSpans([]);
        assert.throws(() => pipeline.setCellSpans([span('merged')]), {
            message: 'Cell spans require SpansModule',
        });
        assert.deepEqual(pipeline.getState(), state);
        assert.equal(pipeline.hasCellSpanDeclarations(), false);
        assert.deepEqual(pipeline.getCellSpanState(), EMPTY_CELL_SPAN_STATE);
        assert.equal(pipeline.getSpanProjection().spans.length, 0);
        assert.deepEqual(events, []);
    } finally {
        pipeline.destroy();
    }
});

test('multi-row ranges include complete spans without widening adjacent rows or partial clears', () => {
    const { pipeline } = commandHarness([span('merged')], false, {
        cellSelection: { mode: 'range' },
    });
    try {
        pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'b' },
            { row: { displayIndex: 1 }, colId: 'b' },
        );
        const context = pipeline.getClipboardContext();
        const targets = prepareClipboardTargets(context, 100);
        assert.ok(targets);
        assert.deepEqual(
            targets.cells.map(({ displayIndex, colId }) => [displayIndex, colId]).sort(),
            [
                [0, 'a'],
                [0, 'b'],
                [1, 'b'],
            ],
        );
        const changes = normalizeSpanWriteChanges(
            targets.cells.map(({ displayIndex, colId }) => ({
                cell: { row: { displayIndex }, colId },
                newValue: null,
            })),
            context.spans,
        );
        assert.deepEqual(
            changes
                .map(({ cell }) => cell)
                .sort((a, b) => a.row.displayIndex! - b.row.displayIndex!),
            [
                { row: { displayIndex: 0 }, colId: 'a' },
                { row: { displayIndex: 1 }, colId: 'b' },
            ],
        );
    } finally {
        pipeline.destroy();
    }
});

test('Shift-range contraction removes only its span supplements and preserves added ranges', () => {
    const { pipeline } = commandHarness([span('merged')], false, {
        cellSelection: { mode: 'range' },
    });
    try {
        pipeline.selectCellFromUi(1, 'a', 'replace');
        pipeline.selectCellFromUi(1, 'b', 'add');
        pipeline.selectCellFromUi(0, 'b', 'extend');
        const expanded = prepareClipboardTargets(pipeline.getClipboardContext(), 100);
        assert.ok(expanded);
        assert.equal(expanded.cells.length, 4);
        pipeline.selectCellFromUi(1, 'b', 'extend');
        const targets = prepareClipboardTargets(pipeline.getClipboardContext(), 100);
        assert.ok(targets);
        assert.deepEqual(
            targets.cells.map(({ displayIndex, colId }) => [displayIndex, colId]),
            [
                [1, 'a'],
                [1, 'b'],
            ],
        );
        assert.equal(pipeline.getSelectionState().ranges.length, 2);
    } finally {
        pipeline.destroy();
    }
});

test('span range expansion rejects range-limit overflow before selection or focus changes', () => {
    const { pipeline } = commandHarness([span('merged')], false, {
        cellSelection: { mode: 'range', maxRanges: 1 },
    });
    try {
        pipeline.selectCellFromUi(1, 'b', 'replace');
        const before = pipeline.getSelectionState();
        const focus = pipeline.getFocusPosition();
        const versions = pipeline.getVersions();
        assert.throws(() => pipeline.selectCellFromUi(0, 'b', 'extend'), /range limit/i);
        assert.strictEqual(pipeline.getSelectionState(), before);
        assert.deepEqual(pipeline.getFocusPosition(), focus);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.throws(
            () =>
                pipeline.setCellRange(
                    { row: { displayIndex: 0 }, colId: 'b' },
                    { row: { displayIndex: 1 }, colId: 'b' },
                ),
            /range limit/i,
        );
        assert.strictEqual(pipeline.getSelectionState(), before);
    } finally {
        pipeline.destroy();
    }
});

test('million-row direct range expansion visits declarations, not all source rows', () => {
    let reads = 0;
    const { pipeline } = commandHarness(undefined, false, {
        cellSelection: { mode: 'range' },
        source: {
            getRowCount: () => 1_000_000,
            getRow: (index) => {
                reads++;
                return { ...sourceRows[0], id: String(index) };
            },
        },
    });
    try {
        const address = pipeline.getRowAddress(900_000)!;
        pipeline.setCellSpans([span('lazy', address)]);
        reads = 0;
        pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'b' },
            { row: { displayIndex: 999_999 }, colId: 'b' },
        );
        const ranges = pipeline.getSelectionState().ranges;
        assert.equal(ranges.length, 2);
        assert.deepEqual(ranges[1].colIds, ['a', 'b']);
        assert.ok(ranges[1].rows.kind === 'sourceIntervals');
        assert.deepEqual(ranges[1].rows.intervals, [{ first: 900_000, last: 900_000 }]);
        assert.ok(reads < 30, `Unexpected source scan: ${reads} reads`);
    } finally {
        pipeline.destroy();
    }
});

test('hierarchy ranges expand only the intersected real row', () => {
    const { pipeline } = commandHarness(undefined, true, { cellSelection: { mode: 'range' } });
    try {
        pipeline.setCellSpans([span('leaf', pipeline.getRowAddress(1)!)]);
        pipeline.setCellRange(
            { row: { displayIndex: 0 }, colId: 'b' },
            { row: { displayIndex: 3 }, colId: 'b' },
        );
        const model = pipeline.getSelectionModel()!;
        assert.equal(model.isDisplayCellSelected(1, 'a'), true);
        assert.equal(model.isDisplayCellSelected(3, 'a'), false);
        assert.equal(model.isDisplayCellSelected(3, 'b'), true);
    } finally {
        pipeline.destroy();
    }
});

test('constructor and setter publish prepared spans, with no-op and late rejection preserving state', () => {
    const { pipeline, events, failure } = commandHarness([span('authored')]);
    const accepted = pipeline.getCellSpanState();
    const versions = pipeline.getVersions();
    assert.deepEqual(accepted.active, ['authored']);
    assert.deepEqual(pipeline.getRowAddress(0), row);
    pipeline.setCellSpans([span('authored')]);
    assert.strictEqual(pipeline.getCellSpanState(), accepted);
    assert.deepEqual(pipeline.getVersions(), versions);
    failure.prepare = true;
    assert.throws(() => pipeline.setCellSpans([span('replacement')]), /late layout rejected/);
    assert.strictEqual(pipeline.getCellSpanState(), accepted);
    assert.deepEqual(pipeline.getVersions(), versions);
    assert.deepEqual(events, []);
    failure.prepare = false;
    pipeline.setCellSpans([]);
    assert.deepEqual(pipeline.getCellSpanState().active, []);
    assert.deepEqual(events, ['cellSpansChanged']);
    pipeline.destroy();
});

test('rectangular activation is atomic and suppresses ordered members without retargeting', () => {
    const rectangle: CellSpan = {
        ...span('rectangle'),
        rows: [{ rowId: 'original' }, { rowId: 'other' }],
    };
    const { pipeline, failure } = commandHarness([rectangle]);
    try {
        assert.equal(pipeline.getSpanProjection().getSpanForCell(1, 'b')?.lastDisplayIndex, 1);
        const before = pipeline.getVersions();
        const projection = pipeline.getSpanProjection();
        failure.prepare = true;
        assert.throws(
            () => pipeline.setCellSpans([{ ...rectangle, spanId: 'replacement' }]),
            /late layout/,
        );
        assert.deepEqual(pipeline.getVersions(), before);
        assert.strictEqual(pipeline.getSpanProjection(), projection);
        failure.prepare = false;
        pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'a', direction: 'asc' }] }, 'api');
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'rowOrder' },
        ]);
        pipeline.applyStatePatch({ version: 1, sort: [] }, 'api');
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
        pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: true, pageSize: 1, page: 0 } },
            'api',
        );
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'page' },
        ]);
        pipeline.applyStatePatch(
            { version: 1, pagination: { enabled: false, pageSize: 1, page: 0 } },
            'api',
        );
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
    } finally {
        pipeline.destroy();
    }
});

test('rectangular selection expands lower coverage, focuses the anchor and keeps row selection independent', () => {
    const rectangle: CellSpan = {
        ...span('rectangle'),
        rows: [{ rowId: 'original' }, { rowId: 'other' }],
    };
    const { pipeline } = commandHarness([rectangle], false, {
        cellSelection: { mode: 'range' },
        rowSelection: { mode: 'multiple', showCheckbox: false },
    });
    try {
        pipeline.selectCellFromUi(1, 'b', 'replace', true);
        const model = pipeline.getSelectionModel()!;
        for (const row of [0, 1])
            for (const col of ['a', 'b'])
                assert.equal(
                    model.isCellSelected(
                        sourceRows[row].id,
                        row,
                        pipeline.getIdentityModel().getDataEpoch(),
                        col,
                    ),
                    true,
                );
        assert.deepEqual(pipeline.getSelectionState().rowIds, ['other']);
        assert.deepEqual(pipeline.getFocusPosition(), {
            kind: 'cell',
            displayIndex: 0,
            rowId: 'original',
            colId: 'a',
        });
    } finally {
        pipeline.destroy();
    }
});

test('rectangular activation expands an existing selection before publishing the span', () => {
    const rows = [{ rowId: 'original' }, { rowId: 'other' }];
    const rectangle: CellSpan = { ...span('rectangle'), rows };
    const { pipeline } = commandHarness(undefined, false, {
        cellSelection: { mode: 'range' },
    });
    try {
        pipeline.setCellRange(
            { row: { displayIndex: 1 }, colId: 'b' },
            { row: { displayIndex: 1 }, colId: 'b' },
        );
        pipeline.setCellSpans([rectangle]);
        const context = pipeline.getClipboardContext();
        const targets = prepareClipboardTargets(context, 100);
        assert.ok(targets);
        assert.equal(targets.cells.length, 4);
        assert.equal(
            normalizeSpanWriteChanges(
                targets.cells.map(({ displayIndex, colId }) => ({
                    cell: { row: { displayIndex }, colId },
                    newValue: null,
                })),
                context.spans,
            ).length,
            1,
        );
    } finally {
        pipeline.destroy();
    }
});

test('rectangular activation rejects selection overflow without publishing any participant', () => {
    const rows = [{ rowId: 'original' }, { rowId: 'other' }];
    const { pipeline, events } = commandHarness(undefined, false, {
        cellSelection: { mode: 'range', maxRanges: 1 },
    });
    try {
        pipeline.selectCellFromUi(1, 'b', 'replace');
        const selection = pipeline.getSelectionState();
        const focus = pipeline.getFocusPosition();
        const projection = pipeline.getSpanProjection();
        const versions = pipeline.getVersions();
        events.length = 0;
        assert.throws(
            () => pipeline.setCellSpans([{ ...span('rectangle'), rows }]),
            /range limit/i,
        );
        assert.strictEqual(pipeline.getSelectionState(), selection);
        assert.strictEqual(pipeline.getSpanProjection(), projection);
        assert.deepEqual(pipeline.getFocusPosition(), focus);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
    } finally {
        pipeline.destroy();
    }
});

test('restoring a hidden column expands selection against the reactivated rectangle', () => {
    const rows = [{ rowId: 'original' }, { rowId: 'other' }];
    const { pipeline } = commandHarness([{ ...span('rectangle'), rows }], false, {
        cellSelection: { mode: 'range' },
    });
    try {
        pipeline.setColumnVisibility('b', false, 'api');
        pipeline.setCellRange(
            { row: { displayIndex: 1 }, colId: 'a' },
            { row: { displayIndex: 1 }, colId: 'a' },
        );
        pipeline.setColumnVisibility('b', true, 'api');
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
        const targets = prepareClipboardTargets(pipeline.getClipboardContext(), 100);
        assert.ok(targets);
        assert.equal(targets.cells.length, 4);
        const selection = pipeline.getSelectionState();
        for (const width of [120, 130, 140]) pipeline.setColumnWidth('a', width, 'api');
        assert.strictEqual(pipeline.getSelectionState(), selection);
    } finally {
        pipeline.destroy();
    }
});

test('restoring source selection normalizes covered membership to the active rectangle', () => {
    const rows = [{ rowId: 'original' }, { rowId: 'other' }];
    const { pipeline } = commandHarness(undefined, false, {
        cellSelection: { mode: 'range' },
    });
    try {
        pipeline.setCellRange(
            { row: { displayIndex: 1 }, colId: 'b' },
            { row: { displayIndex: 1 }, colId: 'b' },
        );
        const saved = pipeline.getSelectionState();
        pipeline.setCellSpans([{ ...span('rectangle'), rows }]);
        pipeline.clearCellSelection();
        pipeline.applySelectionState(saved);
        const targets = prepareClipboardTargets(pipeline.getClipboardContext(), 100);
        assert.ok(targets);
        assert.equal(targets.cells.length, 4);
    } finally {
        pipeline.destroy();
    }
});

test('rectangular nonanchor mutation eligibility and rollback preserve every accepted participant', () => {
    const rectangle: CellSpan = {
        ...span('rectangle'),
        rows: [{ rowId: 'original' }, { rowId: 'other' }],
    };
    const { pipeline } = commandHarness([rectangle], false, {
        assertCellSource(_index, params): void {
            if (params?.data.a === 'broken') throw new Error('member callback failed');
            if (params?.data.a === 'full-width') throw new CellEligibilityError();
        },
    });
    try {
        const before = pipeline.getVersions();
        const rows = pipeline.getRowModel();
        const update = (a: string): void => {
            pipeline.applyRowTransactions([
                { update: [{ rowId: 'other', data: { ...sourceRows[1], a } }] },
            ]);
        };
        assert.throws(() => update('broken'), /member callback/);
        assert.deepEqual(pipeline.getVersions(), before);
        assert.strictEqual(pipeline.getRowModel(), rows);
        update('full-width');
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'fullWidth' },
        ]);
        update(sourceRows[1].a);
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
        pipeline.applyStatePatch(
            { version: 1, filters: { a: { type: 'text', operator: 'equals', value: 'first' } } },
            'api',
        );
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'rowMissing' },
        ]);
        pipeline.applyStatePatch({ version: 1, filters: {} }, 'api');
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
        pipeline.applyRowTransaction({ remove: ['other'] });
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'rowMissing' },
        ]);
        pipeline.applyRowTransaction({ add: [sourceRows[1]] });
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
    } finally {
        pipeline.destroy();
    }
});

test('rectangular checkbox placement reprojects and single-cell selection keeps one anchor range', () => {
    const rows = [{ rowId: 'original' }, { rowId: 'other' }];
    const declaration: CellSpan = {
        spanId: 'rectangle',
        rows,
        anchor: { row: rows[0], colId: 'b' },
        colIds: ['b'],
    };
    const { pipeline } = commandHarness([declaration], false, {
        rowSelection: { mode: 'multiple', showCheckbox: true },
        cellSelection: { mode: 'single' },
    });
    try {
        pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', isVisible: false }] },
            'api',
        );
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'rectangle', reason: 'checkbox' },
        ]);
        pipeline.applyColumnStatePatch(
            { version: 1, columns: [{ colId: 'a', isVisible: true }] },
            'api',
        );
        assert.deepEqual(pipeline.getCellSpanState().active, ['rectangle']);
        pipeline.selectCellFromUi(1, 'b', 'replace');
        const ranges = pipeline.getSelectionState().ranges;
        assert.equal(ranges.length, 1);
        assert.deepEqual(ranges[0].rows, { kind: 'ids', rowIds: ['original'] });
        assert.deepEqual(ranges[0].colIds, ['b']);
    } finally {
        pipeline.destroy();
    }
});

test('accepted column suppression joins the column command and replacement rows retire declarations', () => {
    const { pipeline, events } = commandHarness();
    pipeline.setCellSpans([span('authored')]);
    pipeline.applyColumnStatePatch(
        { version: 1, columns: [{ colId: 'b', isVisible: false }] },
        'api',
    );
    assert.deepEqual(pipeline.getCellSpanState().suppressed, [
        { spanId: 'authored', reason: 'columnMissing' },
    ]);
    assert.deepEqual(events, [
        'cellSpansChanged',
        'columnStateChanged',
        'cellSpansChanged',
        'stateChanged',
    ]);
    pipeline.setRowData(sourceRows.map((data) => ({ ...data })));
    assert.deepEqual(pipeline.getCellSpanState(), { active: [], suppressed: [] });
    pipeline.destroy();
});

test('admission permits an embedded checkbox at the anchor and rejects a covered checkbox', () => {
    for (const checkboxColId of ['a', 'b']) {
        const { pipeline } = commandHarness(undefined, false, {
            rowSelection: { mode: 'multiple', showCheckbox: true, checkboxColId },
        });
        try {
            if (checkboxColId === 'a') {
                pipeline.setCellSpans([span('checkbox')]);
                assert.deepEqual(pipeline.getCellSpanState().active, ['checkbox']);
            } else {
                const before = pipeline.getVersions();
                assert.throws(() => pipeline.setCellSpans([span('checkbox')]), /checkbox/);
                assert.deepEqual(pipeline.getVersions(), before);
                assert.deepEqual(pipeline.getCellSpanState().active, []);
            }
        } finally {
            pipeline.destroy();
        }
    }
});

test('row mutations prepare span kind eligibility against the candidate and reject late callback failures', () => {
    const { pipeline, events } = commandHarness([span('authored')], false, {
        assertCellSource(_index, params): void {
            if (params?.data.a === 'broken') throw new Error('kind callback failed');
            if (params?.data.a === 'full-width') throw new CellEligibilityError();
        },
    });
    try {
        const before = pipeline.getRowModel();
        const active = pipeline.getCellSpanState();
        const versions = pipeline.getVersions();
        const update = (a: string): void => {
            pipeline.applyRowTransactions([
                { update: [{ rowId: 'original', data: { ...sourceRows[0], a } }] },
            ]);
        };
        assert.throws(() => update('broken'), /kind callback failed/);
        assert.strictEqual(pipeline.getRowModel(), before);
        assert.strictEqual(pipeline.getCellSpanState(), active);
        assert.deepEqual(pipeline.getVersions(), versions);
        assert.deepEqual(events, []);
        update('full-width');
        assert.deepEqual(pipeline.getRowAddress(0), row);
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'authored', reason: 'fullWidth' },
        ]);
        update('first');
        assert.deepEqual(pipeline.getCellSpanState().active, ['authored']);
    } finally {
        pipeline.destroy();
    }
});

test('a prepared sort and page move spans without retargeting their underlying rows', () => {
    const { pipeline } = commandHarness([span('authored')]);
    pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'a', direction: 'asc' }] }, 'api');
    assert.equal(pipeline.getSpanProjection().getSpanForCell(0, 'a'), undefined);
    assert.equal(pipeline.getSpanProjection().getSpanForCell(1, 'b')?.spanId, 'authored');
    pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 0, pageSize: 1 } },
        'api',
    );
    assert.deepEqual(pipeline.getCellSpanState().suppressed, [
        { spanId: 'authored', reason: 'page' },
    ]);
    pipeline.applyStatePatch(
        { version: 1, pagination: { enabled: true, page: 1, pageSize: 1 } },
        'api',
    );
    assert.deepEqual(pipeline.getRowAddress(0), row);
    assert.equal(pipeline.getSpanProjection().getSpanForCell(0, 'b')?.spanId, 'authored');
    pipeline.destroy();
});

test('actual client group leaves share their source identity and group rows expose no address', () => {
    const { pipeline } = commandHarness(undefined, true);
    assert.equal(pipeline.getRowAddress(0), null);
    const leaf = pipeline.getRowAddress(1);
    assert.ok(leaf?.kind === 'node');
    assert.throws(
        () => pipeline.setCellSpans([span('leaf', leaf), span('source', row)]),
        /overlap/,
    );
    pipeline.setCellSpans([span('leaf', leaf)]);
    assert.equal(pipeline.getSpanProjection().getSpanForCell(1, 'b')?.spanId, 'leaf');
    pipeline.destroy();
});

for (const mode of ['path', 'nested'] as const) {
    test(`${mode} tree spans admit real data and gate structural row membership`, () => {
        interface TreeRow extends CommandRow {
            path?: readonly string[];
            children?: readonly TreeRow[];
        }
        const leaf: TreeRow = { ...sourceRows[0], path: ['Branch', 'Real'] };
        const rows: readonly TreeRow[] =
            mode === 'path' ? [leaf] : [{ ...sourceRows[1], children: [leaf] }];
        const treeData: TreeDataOptions<TreeRow> =
            mode === 'path'
                ? { getDataPath: (data): readonly string[] => data.path! }
                : {
                      getChildren: (data): readonly TreeRow[] | undefined => data.children,
                      getTreeKey: (data): string => data.id,
                  };
        const columns = new ColumnModel<TreeRow>([{ key: 'a' }, { key: 'b' }]);
        const hierarchy = normalizeHierarchyOptions(
            { treeData, defaultExpandedDepth: 'all' },
            columns,
            'client',
            null,
        );
        assert.ok(hierarchy.mode === 'tree');
        const tree = prepareTreeInput(rows, { treeData });
        const pipeline = new GridCommandPipeline({
            spans: SPANS_FEATURE,
            grouping: GROUPING_FEATURE,
            remote: REMOTE_FEATURE,
            pivot: PIVOT_FEATURE,
            tree,
            hierarchy,
            rowModel: tree.rowModel,
            columnModel: columns,
            rowIdentity: {
                kind: 'getter',
                sourceProvided: false,
                getRowId: (data): string => data.id,
            },
            stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
            valueService: new ValueService<TreeRow>(),
            eventService: new GridEventService(),
            hooks: {
                resetScrollTop(): void {},
                updatePresentation(): void {},
                scheduleRender(): void {},
            },
        });
        try {
            pipeline.initialize();
            const address = pipeline.getRowAddress(1);
            assert.equal(address?.kind, 'node');
            const branch = pipeline.getRowAddress(0);
            if (mode === 'path') {
                assert.equal(branch, null);
                const key = pipeline.getDisplayedRowNode(0)?.key;
                assert.ok(key?.mode === 'tree' && key.kind === 'branch');
                assert.throws(
                    () =>
                        pipeline.setCellSpans([
                            span('filler', { kind: 'node', key: { ...key, kind: 'branch' } }),
                        ]),
                    /synthetic/,
                );
            } else {
                assert.equal(branch?.kind, 'node');
                pipeline.setCellSpans([span('branch', branch!)]);
                assert.equal(pipeline.getSpanProjection().getSpanForCell(0, 'b')?.spanId, 'branch');
            }
            assert.throws(
                () => pipeline.setCellSpans([span('node', address!), span('alias', row)]),
                /overlap/,
            );
            pipeline.setCellSpans([span('leaf', address!)]);
            assert.equal(pipeline.getSpanProjection().getSpanForCell(1, 'b')?.spanId, 'leaf');
        } finally {
            pipeline.destroy();
        }
    });
}

test('client pivot suspends source spans and exit projects the same source membership', () => {
    const { pipeline } = commandHarness([span('authored')]);
    pipeline.setPivot({
        rowGroupColumns: ['a'],
        pivotColumns: ['b'],
        measures: [{ measureId: 'count', colId: 'b', aggFunc: 'count' }],
    });
    assert.deepEqual(pipeline.getCellSpanState().suppressed, [
        { spanId: 'authored', reason: 'synthetic' },
    ]);
    assert.equal(pipeline.getRowAddress(0), null);
    pipeline.setPivot(false);
    assert.deepEqual(pipeline.getCellSpanState().active, ['authored']);
    assert.deepEqual(pipeline.getRowAddress(0), row);
    pipeline.destroy();
});

test('datasource frame eviction and same-epoch reload keep stable spans on their original rows', async () => {
    interface RemoteRow {
        id: string;
        a: number;
        b: number;
    }
    const rows = new InfiniteRowModel<RemoteRow>({
        initialRowCount: { kind: 'known', count: 10 },
        blockSize: 1,
        maxBlocks: 1,
        prefetchBlocks: 0,
        getRowId: ({ id }): string => id,
        datasource: {
            async getRows({ startRow }): Promise<RemoteRowsResult<RemoteRow>> {
                return { startRow, rows: [{ id: String(startRow), a: startRow, b: startRow }] };
            },
        },
    });
    const columnModel = new ColumnModel<RemoteRow>([{ key: 'a', isSortable: true }, { key: 'b' }]);
    const pipeline = new GridCommandPipeline({
        spans: SPANS_FEATURE,
        grouping: GROUPING_FEATURE,
        remote: REMOTE_FEATURE,
        pivot: PIVOT_FEATURE,
        rowModel: rows,
        columnModel,
        rowIdentity: { kind: 'getter', getRowId: ({ id }): string => id, sourceProvided: false },
        eventService: new GridEventService(),
        valueService: new ValueService<RemoteRow>(),
        stateModel: new GridStateModel(undefined, (id) => columnModel.hasColumn(id)),
        hooks: {
            resetScrollTop(): void {},
            updatePresentation(): void {},
            scheduleRender(): void {},
        },
    });
    pipeline.initialize();
    const load = async (index: number): Promise<void> => {
        rows.setRange({ first: index, last: index });
        await Promise.resolve();
        await Promise.resolve();
        const frame = pipeline.prepareDatasourceFrame()?.prepare(columnModel.getLayoutSnapshot());
        frame?.commit();
        frame?.emit();
    };
    try {
        await load(0);
        const address = pipeline.getRowAddress(0);
        assert.deepEqual(address, { rowId: '0' });
        pipeline.setCellSpans([span('remote', address!)]);
        assert.deepEqual(pipeline.getCellSpanState().active, ['remote']);
        await load(1);
        assert.deepEqual(pipeline.getCellSpanState().suppressed, [
            { spanId: 'remote', reason: 'unloaded' },
        ]);
        await load(0);
        assert.deepEqual(pipeline.getCellSpanState().active, ['remote']);
        pipeline.applyStatePatch({ version: 1, sort: [{ colId: 'a', direction: 'desc' }] }, 'api');
        await load(0);
        assert.deepEqual(pipeline.getCellSpanState(), { active: [], suppressed: [] });
    } finally {
        pipeline.destroy();
    }
});
