import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeGridOptions } from '../src/grid/GridOptionsModel.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';
import { RowPool } from '../src/rendering/RowPool.ts';
import type { GridOptions } from '../src/types.ts';
import { cellPoolCapacity, rowPoolCapacity } from '../src/rendering/LayoutCapacity.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { RowAddress } from '../src/types.ts';

test('construction and filtering prepare height rows only for the enabled layout participant', () => {
    for (const enabled of [false, true]) {
        const columns = new ColumnModel<{ id: string }>([{ key: 'id', isFilterable: true }]);
        const candidates: boolean[] = [];
        const heightRows: string[] = [];
        const pipeline = new GridCommandPipeline({
            columnModel: columns,
            stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
            rowModel: new ClientSideRowModel([{ id: 'a' }, { id: 'b' }]),
            valueService: new ValueService<{ id: string }>(),
            eventService: new GridEventService(),
            hooks: {
                prepareRowHeights: enabled,
                resetScrollTop: (): void => {},
                scheduleRender: (): void => {},
                updatePresentation: (): void => {},
                preparePresentation: (candidate): (() => void) => {
                    candidates.push(candidate.getHeightRow !== undefined);
                    if (candidate.getHeightRow) {
                        const row = candidate.getHeightRow(0);
                        assert.ok(row);
                        heightRows.push(row.data.id);
                    }
                    return (): void => {};
                },
            },
        });
        pipeline.initialize();
        pipeline.applyStatePatch(
            { version: 1, filters: { id: { type: 'text', operator: 'equals', value: 'b' } } },
            'api',
        );
        assert.deepEqual(candidates, [enabled, enabled]);
        assert.deepEqual(heightRows, enabled ? ['a', 'b'] : []);
        assert.deepEqual(pipeline.getRowModel().getRow(0), { id: 'b' });
        pipeline.destroy();
    }
});

function options(extra: Record<string, unknown> = {}): GridOptions<{ id: string }> {
    class Element {}
    const container = new Element();
    Object.defineProperty(container, 'ownerDocument', {
        value: { defaultView: { HTMLElement: Element } },
    });
    return {
        container: container as HTMLElement,
        columnDefs: [{ key: 'id' }],
        rowData: [{ id: 'a' }],
        ...extra,
    } as GridOptions<{ id: string }>;
}

test('malformed span options reject during normalization', () => {
    for (const extra of [{ cellSpans: [{ rows: [{ rowId: 'a' }, { rowId: 'b' }] }] }])
        assert.throws(() => normalizeGridOptions(options(extra)), /Cell span record/);
});

test('default pivot runtime is immutable and reused without sharing custom configuration', () => {
    const first = normalizeGridOptions(options()).pivotRuntime;
    assert.equal(normalizeGridOptions(options()).pivotRuntime, first);
    assert.ok(Object.isFrozen(first));
    assert.ok(Object.isFrozen(first.pivotAggregateFunctions));
    assert.ok(Object.isFrozen(first.pivotGroupColumn));
    const custom = normalizeGridOptions(options({ pivotColumnLimit: 17 })).pivotRuntime;
    assert.equal(custom.pivotColumnLimit, 17);
    assert.equal(first.pivotColumnLimit, 256);
    assert.throws(() => normalizeGridOptions(options({ pivotKeyGetter: null })), /callback/);
});

test('pivot admits client and serverSide with no source reads during option normalization', () => {
    const callback = (): never => {
        throw new Error('must not run');
    };
    const inert = normalizeGridOptions(
        options({ pivotColumnLimit: 256, pivotKeyGetter: callback, pivotValueFormatter: callback }),
    );
    assert.equal(inert.pivot, false);
    const pivot = {
        pivotColumns: ['id'],
        rowGroupColumns: [],
        measures: [{ measureId: 'sum', colId: 'id', aggFunc: 'sum' }],
    };
    assert.notEqual(normalizeGridOptions(options({ pivot })).pivot, false);
    const server = normalizeGridOptions(
        options({
            rowModelType: 'serverSide',
            datasource: { getRows: callback },
            rowData: undefined,
            pivot,
        }),
    );
    assert.equal(server.rowMode, 'serverSide');
    assert.notEqual(server.pivot, false);
    for (const extra of [
        { treeData: {}, pivot },
        { rowSource: { getRowCount: callback, getRow: callback }, rowData: undefined, pivot },
        { rowModelType: 'infinite', rowData: undefined, pivot },
        { rowModelType: 'viewport', rowData: undefined, pivot },
    ])
        assert.throws(() => normalizeGridOptions(options(extra)), /client|treeData/);
});

test('WP5 admits supplied rows, projection and vertical budget only with installed contracts', () => {
    const normalized = normalizeGridOptions(
        options({
            pinnedRows: { top: [{ id: 'a', data: { id: 'summary' } }] },
            pinnedTotals: { grand: 'bottom', placement: 'copy' },
            minBodyHeight: 63.5,
        }),
    );
    assert.equal(normalized.pinnedRows?.top?.[0].id, 'a');
    assert.deepEqual(normalized.pinnedTotals, { grand: 'bottom', placement: 'copy' });
    assert.equal(normalized.minBodyHeight, 63.5);
    for (const extra of [
        { minBodyHeight: 0 },
        { pinnedRows: { top: [{ id: '', data: {} }] } },
        { pinnedTotals: { placement: 'invalid' } },
    ])
        assert.throws(() => normalizeGridOptions(options(extra)));
});

test('disabled full-width measurement and explicit false allocate no observer', () => {
    const disabled = normalizeGridOptions(options());
    assert.equal(Reflect.get(disabled, 'fullWidthMeasureHeight'), false);
    const prototype = normalizeGridOptions(
        options({
            getFullWidth: (): boolean => true,
            fullWidthRenderer: (): never => {
                throw new Error('normalization must not mount');
            },
            fullWidthHeight: { estimatedHeight: 120, measureHeight: false },
        }),
    );
    assert.equal(Reflect.get(prototype, 'fullWidthMeasureHeight'), false);
});

test('WP3 admission defaults full-width estimate to rowHeight and measurement to true', () => {
    for (const rowHeight of [26, 13.5]) {
        const common = {
            rowHeight,
            rowSelection: false,
            cellSelection: false,
            getFullWidth: (): boolean => true,
            fullWidthRenderer: (): never => {
                throw new Error('normalization must not mount');
            },
        };
        const normalized = normalizeGridOptions(options(common));
        assert.equal(normalized.fullWidthHeight, rowHeight);
        assert.equal(normalized.fullWidthMeasureHeight, true);
        assert.equal(
            normalizeGridOptions(options({ ...common, fullWidthHeight: { measureHeight: false } }))
                .fullWidthMeasureHeight,
            false,
        );
    }
});

for (const [name, source] of [
    ['grouped', { rowGrouping: { columns: ['id'] } }],
    [
        'path',
        { treeData: { getDataPath: (row: { id: string }): readonly string[] => ['root', row.id] } },
    ],
    ['nested', { treeData: { getChildren: (): undefined => undefined } }],
    [
        'direct',
        {
            rowData: undefined,
            rowSource: {
                getRowCount: (): never => {
                    throw new Error('must not read source');
                },
                getRow: (): never => {
                    throw new Error('must not read source');
                },
            },
        },
    ],
    [
        'infinite',
        {
            rowData: undefined,
            rowModelType: 'infinite',
            datasource: {
                getRows: (): never => {
                    throw new Error('must not fetch');
                },
            },
        },
    ],
    [
        'serverSide',
        {
            rowData: undefined,
            rowModelType: 'serverSide',
            datasource: {
                getRows: (): never => {
                    throw new Error('must not fetch');
                },
            },
        },
    ],
    [
        'viewport',
        {
            rowData: undefined,
            rowModelType: 'viewport',
            viewportDatasource: {
                connect: (): never => {
                    throw new Error('must not connect');
                },
            },
        },
    ],
    [
        'server-grouped',
        {
            rowData: undefined,
            rowModelType: 'serverSide',
            rowGrouping: { columns: ['id'] },
            datasource: {
                getRows: (): never => {
                    throw new Error('must not fetch');
                },
            },
        },
    ],
] as const) {
    test(`WP3 admission normalizes ${name} full-width rows without consumer callbacks`, () => {
        let calls = 0;
        const normalized = normalizeGridOptions(
            options({
                ...source,
                getRowId: (row: { id: string }): string => {
                    calls++;
                    return row.id;
                },
                rowSelection: false,
                cellSelection: false,
                getFullWidth: (): boolean => {
                    calls++;
                    return true;
                },
                fullWidthRenderer: (): never => {
                    calls++;
                    throw new Error('must not mount');
                },
            }),
        );
        assert.equal(normalized.fullWidthMeasureHeight, true);
        assert.equal(calls, 0);
    });
}

test('WP3 non-client full-width rows require stable identity, not generated coordinates', () => {
    for (const generateRowId of [undefined, 'index', 'uuid'])
        assert.throws(
            () =>
                normalizeGridOptions(
                    options({
                        rowData: undefined,
                        rowSource: {
                            getRowCount: (): number => 100,
                            getRow: (index: number): { id: string } => ({ id: String(index) }),
                        },
                        rowSelection: false,
                        cellSelection: false,
                        generateRowId,
                        getFullWidth: (): boolean => true,
                        fullWidthRenderer: (): never => {
                            throw new Error('must not mount');
                        },
                    }),
                ),
            /stable.*identity|do not support UUID generation/i,
        );
});

test('malformed future runtime limits reject rather than being ignored', () => {
    for (const pivotColumnLimit of [null, 0, -1, 1.5, 4097, Infinity, NaN])
        assert.throws(
            () => normalizeGridOptions(options({ pivotColumnLimit })),
            /pivotColumnLimit/,
        );
    for (const minBodyHeight of [null, 0, -1, Infinity, NaN])
        assert.throws(() => normalizeGridOptions(options({ minBodyHeight })), /minBodyHeight/);
});

test('unsafe overscan and explicit null dimensions reject', () => {
    for (const extra of [
        { rowOverscan: Number.MAX_SAFE_INTEGER + 1 },
        { rowOverscan: Number.MAX_SAFE_INTEGER },
        { columnOverscan: Number.MAX_SAFE_INTEGER + 1 },
        { rowHeight: null },
        { rowOverscan: null },
        { columnOverscan: null },
        { minCenterWidth: null },
        { rowHeightBounds: { minHeight: null } },
        {
            detail: {
                isMaster: (): boolean => true,
                renderer: (): never => {
                    throw new Error();
                },
                estimatedHeight: null,
            },
            getRowId: (): string => 'a',
        },
    ])
        assert.throws(() => normalizeGridOptions(options(extra)));
});

test('client hierarchy height and full-width normalization invoke no callbacks', () => {
    let calls = 0;
    const getHeight = (): number => {
        calls++;
        return 26;
    };
    for (const hierarchy of [
        { rowGrouping: { columns: ['id'] } },
        { treeData: { getDataPath: (): string[] => ['a'] } },
    ]) {
        assert.doesNotThrow(() =>
            normalizeGridOptions(options({ ...hierarchy, variableRowHeights: { getHeight } })),
        );
        assert.doesNotThrow(() =>
            normalizeGridOptions(
                options({
                    ...hierarchy,
                    variableRowHeights: { getHeight },
                    getFullWidth: (): boolean => true,
                    fullWidthRenderer: (): never => {
                        throw new Error('must not mount');
                    },
                }),
            ),
        );
    }
    assert.equal(calls, 0);
});

test('configured advanced bounds retain the 8px floor without restricting uniform heights', () => {
    assert.equal(normalizeGridOptions(options({ rowHeight: 0.25 })).rowHeight, 0.25);
    assert.throws(
        () =>
            normalizeGridOptions(
                options({ variableRowHeights: {}, rowHeightBounds: { minHeight: 7 } }),
            ),
        /rowHeightBounds/,
    );
    assert.throws(
        () => normalizeGridOptions(options({ variableRowHeights: {}, rowHeight: 7 })),
        /rowHeightBounds/,
    );
});

test('viewport rejects unsafe capacity arithmetic before returning an allocation request', () => {
    assert.throws(() => new ViewportModel(26, Number.MAX_SAFE_INTEGER + 1));
    const viewport = new ViewportModel(Number.MIN_VALUE);
    viewport.update({ width: 1, height: 1, scrollLeft: 0, scrollTop: 0 });
    assert.throws(() => viewport.getRequiredRowCapacity(), /capacity/);
});

function poolHost(): { host: HTMLElement; allocations: () => number } {
    let count = 0;
    const doc = {
        createElement: (): object => {
            count++;
            return { ownerDocument: doc, style: {}, appendChild: (): void => {} };
        },
        createDocumentFragment: (): object => {
            count++;
            return { appendChild: (): void => {} };
        },
    };
    return {
        host: { ownerDocument: doc, appendChild: (): void => {} } as unknown as HTMLElement,
        allocations: (): number => count,
    };
}

test('pooled cells clean only error and busy attributes they may have bound', () => {
    const pool = new RowPool();
    const { host } = poolHost();
    pool.ensureCapacity(host, 1, 1);
    const row = pool.acquireRow();
    const cell = pool.acquireCell(row, 0);
    const removed: string[] = [];
    cell.element.removeAttribute = (name): void => {
        removed.push(name);
    };
    pool.releaseCell(row, 0);
    assert.ok(!removed.includes('aria-invalid') && !removed.includes('aria-busy'));
    assert.ok(!Object.prototype.hasOwnProperty.call(cell, 'rangeTop'));
    const reused = pool.acquireCell(row, 0);
    reused.asyncStatus = 'loading';
    reused.errorIdentity = 'formatter failed';
    reused.rangeTop = 'some gradient';
    pool.releaseCell(row, 0);
    assert.ok(removed.includes('aria-invalid') && removed.includes('aria-busy'));
    assert.equal(reused.rangeTop, undefined);
});

test('advanced pool ceilings reject before any DOM resource or pool metadata changes', () => {
    for (const [rows, cells, content, detail] of [
        [4097, 0, false, false],
        [1024, 257, false, false],
        [2049, 0, true, false],
        [1366, 0, true, true],
    ] as const) {
        const pool = Reflect.construct(RowPool, [false, false, false, true]) as RowPool;
        const { host, allocations } = poolHost();
        assert.throws(
            () =>
                pool.ensureCapacity(
                    host,
                    rows,
                    cells,
                    undefined,
                    true,
                    content ? host : undefined,
                    detail ? 'active' : false,
                ),
            /layout.*limit/i,
        );
        assert.equal(allocations(), 0);
        assert.equal(pool.getRowCapacity(), 0);
        assert.equal(pool.getCellCapacityPerRow(), 0);
    }
});

test('advanced pool checks retained high water capacities before growing either axis', () => {
    const pool = Reflect.construct(RowPool, [false, false, false, true]) as RowPool;
    const { host, allocations } = poolHost();
    pool.ensureCapacity(host, 1024, 256);
    const before = allocations();
    assert.throws(() => pool.ensureCapacity(host, 1, 257), /layout.*limit/i);
    assert.throws(() => pool.ensureCapacity(host, 1025, 1), /layout.*limit/i);
    assert.equal(allocations(), before);
    assert.equal(pool.getRowCapacity(), 1024);
    assert.equal(pool.getAllocatedCellCount(), 262144);
});

test('legacy pools do not acquire advanced ceilings', () => {
    const pool = new RowPool();
    const { host } = poolHost();
    pool.ensureCapacity(host, 4097, 0);
    assert.equal(pool.getRowCapacity(), 4097);
});

test('remote row spans reject before reading the datasource or renderer', () => {
    for (const rowModelType of ['infinite', 'viewport', 'serverSide'] as const) {
        let reads = 0;
        const input = options({
            rowData: undefined,
            rowModelType,
            cellSpans: [
                {
                    spanId: 'remote',
                    anchor: { row: { rowId: 'a' }, colId: 'id' },
                    rows: [{ rowId: 'a' }, { rowId: 'b' }],
                    colIds: ['id'],
                },
            ],
        });
        Object.defineProperty(input, 'datasource', {
            get: (): never => {
                reads++;
                throw new Error('resource acquired');
            },
        });
        assert.throws(() => normalizeGridOptions(input), /Remote row spans/);
        assert.equal(reads, 0);
    }
});

test('missing content renderer and unstable nonclient detail reject without invoking callbacks', () => {
    let calls = 0;
    const callback = (): never => {
        calls++;
        throw new Error('callback invoked');
    };
    for (const extra of [
        { getFullWidth: callback },
        { detail: { isMaster: callback } },
        {
            rowData: undefined,
            rowSource: {
                getRowCount: (): number => 10,
                getRow: (): { id: string } => ({ id: 'a' }),
            },
            detail: { isMaster: callback, renderer: callback },
        },
    ])
        assert.throws(() => normalizeGridOptions(options(extra)), /renderer|stable identity/i);
    assert.equal(calls, 0);
});

test('WP4 client detail admits epoch identity, selection and editing with measured defaults', () => {
    let calls = 0;
    const callback = (): never => {
        calls++;
        throw new Error('callback invoked');
    };
    for (const extra of [
        {},
        { generateRowId: 'index' },
        {
            getRowId: (row: { id: string }): string => row.id,
            rowSelection: { mode: 'multiple' },
            cellSelection: { mode: 'range' },
            columnDefs: [{ key: 'id', isEditable: true }],
        },
    ]) {
        const normalized = normalizeGridOptions(
            options({ ...extra, detail: { isMaster: callback, renderer: callback } }),
        );
        assert.equal(normalized.detail?.measureHeight, true);
        assert.equal(normalized.detail?.estimatedHeight, 200);
    }
    assert.equal(calls, 0);
});

test('allocation rejection in prepared commands preserves columns, data, versions and events', () => {
    const columns = new ColumnModel<{ id: string }>(
        Array.from({ length: 257 }, (_, index) => ({
            key: 'id',
            colId: `c${index}`,
            isVisible: index !== 256,
        })),
    );
    const pool = new RowPool(false, false, false, true);
    const events: string[] = [];
    let publications = 0;
    const service = new GridEventService();
    for (const type of ['stateChanged', 'columnStateChanged', 'modelUpdated'] as const)
        service.addEventListener(type, () => {
            events.push(type);
        });
    const pipeline = new GridCommandPipeline({
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        rowModel: new ClientSideRowModel([{ id: 'a' }]),
        rowIdentity: { kind: 'generated', strategy: 'index' },
        valueService: new ValueService<{ id: string }>(),
        eventService: service,
        hooks: {
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            preparePresentation: (candidate): (() => void) => {
                pool.assertCanEnsureCapacity(
                    rowPoolCapacity(8184, 8, 0),
                    cellPoolCapacity(candidate.layout, 100000, 0),
                );
                return (): void => {
                    publications++;
                };
            },
        },
    });
    pipeline.initialize();
    events.length = 0;
    const before = {
        state: pipeline.getState(),
        versions: pipeline.getVersions(),
        layout: columns.getLayoutSnapshot(),
        rows: pipeline.getRowModel(),
        publications,
    };
    assert.throws(() => pipeline.setColumnVisibility('c256', true, 'api'), /layout.*limit/i);
    assert.deepEqual(pipeline.getState(), before.state);
    assert.deepEqual(pipeline.getVersions(), before.versions);
    assert.equal(columns.getLayoutSnapshot(), before.layout);
    assert.equal(pipeline.getRowModel(), before.rows);
    assert.equal(publications, before.publications);
    assert.deepEqual(events, []);
    assert.throws(
        () =>
            pipeline.applyColumnStatePatch(
                { version: 1, columns: [{ colId: 'pivot:orphan', width: 50 }] },
                'stateRestore',
            ),
        /Unknown column/,
    );
    assert.deepEqual(pipeline.getState(), before.state);
    assert.equal(columns.getLayoutSnapshot(), before.layout);
    for (const address of [
        { rowId: 'a', kind: 'pivotResult', key: {} },
        { displayIndex: 0, rowId: 'a' },
        { kind: 'pivotResult', key: {} },
    ])
        assert.throws(() => pipeline.resolveRowAddress(address as unknown as RowAddress));
    assert.equal(pipeline.resolveRowAddress({ rowId: 'generated:orphan:0' }), undefined);
    assert.deepEqual(pipeline.getVersions(), before.versions);
    assert.deepEqual(events, []);
    pipeline.destroy();
});
