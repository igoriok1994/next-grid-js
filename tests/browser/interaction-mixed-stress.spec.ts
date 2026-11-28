import { expect, test } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { GridCommandPipeline } from '../../src/grid/GridCommandPipeline.ts';
import type { RowPool } from '../../src/rendering/RowPool.ts';
import type { RowRenderer } from '../../src/rendering/RowRenderer.ts';
import type {
    CellRendererInstance,
    CellRendererParams,
    CellValueChangeRecord,
    ColumnDef,
    GridRenderDiagnostics,
    GridOptions,
} from '../../src/types.ts';

interface Row {
    id: string;
    quantity: number;
    note: string | null;
}

for (const lazy of [false, true])
    for (const direction of ['ltr', 'rtl'] as const)
        for (const rowHeight of [34, 47.5])
            test(`phase5 mixed ${lazy ? 'direct million' : 'client 100k'} x1000 ${direction} height=${rowHeight}`, async ({
                page,
            }, info) => {
                const uncaught: string[] = [];
                page.on('pageerror', (error) => uncaught.push(error.message));
                await page.goto('/interaction-grid.html');
                await page.waitForFunction(
                    () => window.nextGridInteractionFixture?.stats.frames.length > 1,
                );
                const result = await page.evaluate(
                    async ({ lazy, direction, rowHeight }) => {
                        const fixture = window.nextGridInteractionFixture;
                        const Constructor = fixture.grid.constructor as typeof Grid;
                        fixture.grid.destroy();
                        const count = lazy ? 1_000_000 : 100_000;
                        const counters = {
                            reads: 0,
                            ids: 0,
                            getters: 0,
                            formats: 0,
                            created: 0,
                            destroyed: 0,
                            frames: 0,
                            modelEvents: 0,
                        };
                        const frames: Readonly<GridRenderDiagnostics>[] = [];
                        const errors: string[] = [];
                        const requests: (readonly Readonly<CellValueChangeRecord>[])[] = [];
                        const overrides = new Map<number, Row>();
                        const rowAt = (index: number): Row =>
                            overrides.get(index) ?? {
                                id: String(index),
                                quantity: index,
                                note: null,
                            };
                        const settle = (): Promise<void> =>
                            new Promise((resolve) =>
                                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                            );
                        const renderer = (
                            params: Readonly<CellRendererParams<Row>>,
                        ): CellRendererInstance<Row> => {
                            counters.created++;
                            const element = params.document.createElement('span');
                            element.className = 'phase5-stress-renderer';
                            element.textContent = params.formattedValue;
                            return {
                                element,
                                update: (next): boolean => {
                                    element.textContent = next.formattedValue;
                                    return true;
                                },
                                destroy: (): void => {
                                    counters.destroyed++;
                                },
                            };
                        };
                        const columns: ColumnDef<Row>[] = [
                            { key: 'id', width: 80, pinned: 'start' },
                            {
                                key: 'quantity',
                                width: 100,
                                cellDataType: 'number',
                                isEditable: true,
                                isSortable: true,
                                isFilterable: true,
                            },
                            { key: 'note', width: 130, cellDataType: 'text', isEditable: true },
                            ...Array.from({ length: 997 }, (_, offset): ColumnDef<Row> => {
                                const index = offset + 3;
                                return {
                                    colId: `metric-${index}`,
                                    width: 100,
                                    pinned: index === 999 ? 'end' : null,
                                    valueGetter: ({ data }): number => {
                                        counters.getters++;
                                        return data.quantity + index;
                                    },
                                    ...(index === 999 ? { cellRenderer: renderer } : {}),
                                };
                            }),
                        ];
                        const common = {
                            container: document.querySelector<HTMLElement>('#grid')!,
                            columnDefs: columns,
                            direction,
                            rowHeight,
                            getRowId: (row: Row): string => {
                                counters.ids++;
                                return row.id;
                            },
                            rowSelection: {
                                mode: 'multiple' as const,
                                showCheckbox: true,
                                checkboxPlacement: 'selectionColumn' as const,
                            },
                            cellSelection: { mode: 'range' as const },
                            history: {},
                            clipboard: {},
                            fill: {},
                            defaultColDef: {
                                formatter: ({ value }: { value: unknown }): string => {
                                    counters.formats++;
                                    return String(value ?? '');
                                },
                            },
                            columnGroups: [
                                {
                                    groupId: 'all',
                                    children: columns.map((column) => column.colId ?? column.key!),
                                },
                            ],
                            diagnostics: {
                                onFrame: (frame: Readonly<GridRenderDiagnostics>): void => {
                                    counters.frames++;
                                    frames.push(frame);
                                },
                            },
                            onError: (event): void => {
                                errors.push(event.message);
                            },
                            onModelUpdated: (): void => {
                                counters.modelEvents++;
                            },
                        } satisfies Partial<GridOptions<Row>>;
                        const grid = new Constructor<Row>(
                            lazy
                                ? {
                                      ...common,
                                      rowSource: {
                                          getRowCount: (): number => count,
                                          getRow: (index): Row => {
                                              counters.reads++;
                                              return rowAt(index);
                                          },
                                          getRowIndexById: (id): number | undefined =>
                                              /^(0|[1-9]\d*)$/.test(id) && Number(id) < count
                                                  ? Number(id)
                                                  : undefined,
                                      },
                                  }
                                : {
                                      ...common,
                                      rowData: Array.from({ length: count }, (_, index) =>
                                          rowAt(index),
                                      ),
                                  },
                        );
                        const pipeline = Reflect.get(
                            grid,
                            'commandPipeline',
                        ) as GridCommandPipeline<Row>;
                        const pool = Reflect.get(grid, 'rowPool') as RowPool;
                        const rowRenderer = Reflect.get(grid, 'rowRenderer') as RowRenderer<Row>;
                        const rendererRegistry = Reflect.get(
                            Reflect.get(rowRenderer, 'rendererLifecycle'),
                            'renderers',
                        ) as Map<object, object>;
                        if (!(rendererRegistry instanceof Map))
                            throw new Error('Missing renderer ownership registry');
                        grid.addEventListener('cellEditRequest', (event): void => {
                            requests.push(event.changes);
                        });
                        const ack = (): void => {
                            for (const batch of requests.splice(0))
                                for (const change of batch) {
                                    const row = rowAt(change.sourceIndex);
                                    overrides.set(change.sourceIndex, {
                                        ...row,
                                        [change.colId]: change.newValue,
                                    });
                                }
                            grid.refreshRows();
                        };
                        if (!lazy)
                            grid.applyState({
                                version: 1,
                                filters: {
                                    quantity: {
                                        type: 'number',
                                        operator: 'lessThan',
                                        value: 50_000,
                                    },
                                },
                                sort: [{ colId: 'quantity', direction: 'desc' }],
                            });
                        await settle();
                        const sourceValue = (index: number): number =>
                            pipeline.getRowModel().getSourceRow(index)!.quantity;
                        const timings: Record<string, number> = {};
                        let offscreenWrites = -1;
                        let ownedDataChecks: boolean | null = null;
                        let requestIsolation = true;
                        let asyncGrouped: boolean | null = null;
                        let structuralReplay: boolean | null = null;
                        const historyPeaks = { rowReferences: 0, cellRecords: 0, entries: 0 };
                        const sampleHistory = (): void => {
                            const snapshot = grid.getHistoryState();
                            historyPeaks.rowReferences = Math.max(
                                historyPeaks.rowReferences,
                                snapshot.retainedRows,
                            );
                            historyPeaks.cellRecords = Math.max(
                                historyPeaks.cellRecords,
                                snapshot.retainedCells,
                            );
                            historyPeaks.entries = Math.max(
                                historyPeaks.entries,
                                snapshot.undoCount + snapshot.redoCount,
                            );
                        };
                        if (!lazy) {
                            const frameStart = frames.length;
                            const start = performance.now();
                            const changed = grid.applyCellChanges([
                                {
                                    cell: { row: { rowId: '99999' }, colId: 'note' },
                                    newValue: 'offscreen',
                                },
                            ]);
                            timings.offscreenMutation = performance.now() - start;
                            await settle();
                            offscreenWrites = frames
                                .slice(frameStart)
                                .reduce((sum, frame) => sum + frame.writes.cellContent, 0);
                            ownedDataChecks =
                                changed.status === 'applied' &&
                                grid.getHistoryState().undoCount === 1;
                            sampleHistory();
                            grid.undo();
                            grid.clearHistory();
                        }
                        grid.setCellRange(
                            { row: { displayIndex: 0 }, colId: 'quantity' },
                            { row: { displayIndex: 2 }, colId: 'quantity' },
                        );
                        grid.setRowSelected({ displayIndex: 0 }, true);
                        const beforeFill = [0, 1, 2].map(
                            (display) => pipeline.getRowModel().getRow(display)!.quantity,
                        );
                        const fillStart = performance.now();
                        const filled = grid.fillCells(
                            {
                                start: { row: { displayIndex: 0 }, colId: 'quantity' },
                                end: { row: { displayIndex: 0 }, colId: 'quantity' },
                            },
                            {
                                start: { row: { displayIndex: 0 }, colId: 'quantity' },
                                end: { row: { displayIndex: 2 }, colId: 'quantity' },
                            },
                        );
                        timings.fill = performance.now() - fillStart;
                        if (lazy) {
                            requestIsolation &&=
                                filled?.status === 'requested' &&
                                [0, 1, 2].every(
                                    (index) => sourceValue(index) === beforeFill[index],
                                ) &&
                                requests.length === 1;
                            ack();
                            requestIsolation &&=
                                [0, 1, 2].every((index) => sourceValue(index) === beforeFill[0]) &&
                                grid.getHistoryState().undoCount === 0;
                        } else {
                            ownedDataChecks &&=
                                filled?.status === 'applied' &&
                                filled.changes.length === 2 &&
                                grid.getHistoryState().undoCount === 1;
                            sampleHistory();
                            grid.undo();
                            grid.clearHistory();
                        }
                        grid.setCellRange(
                            { row: { displayIndex: 0 }, colId: 'quantity' },
                            { row: { displayIndex: 2 }, colId: 'quantity' },
                        );
                        const beforePaste = [0, 1, 2].map(
                            (index) => pipeline.getRowModel().getRow(index)!.quantity,
                        );
                        const pasteStart = performance.now();
                        const pasted = grid.pasteFromText('10\n11\n12');
                        timings.paste = performance.now() - pasteStart;
                        if (lazy) {
                            requestIsolation &&=
                                pasted?.status === 'requested' &&
                                [0, 1, 2].every(
                                    (index) => sourceValue(index) === beforePaste[index],
                                ) &&
                                requests.length === 1;
                            ack();
                            requestIsolation &&= [0, 1, 2].every(
                                (index) => sourceValue(index) === 10 + index,
                            );
                        } else {
                            ownedDataChecks &&=
                                pasted?.status === 'applied' &&
                                grid.getHistoryState().undoCount === 1;
                            sampleHistory();
                            grid.undo();
                            grid.clearHistory();
                            const original = pipeline.getRowModel().getSourceRow(0)!;
                            const modelEvents = counters.modelEvents;
                            const first = grid.applyRowTransactionAsync({
                                update: [{ rowId: '0', data: { ...original, note: 'first' } }],
                            });
                            const second = grid.applyRowTransactionAsync({
                                update: [{ rowId: '0', data: { ...original, note: 'last' } }],
                            });
                            const flushStart = performance.now();
                            const flushed = await grid.flushAsyncTransactions();
                            timings.asyncFlush = performance.now() - flushStart;
                            const results = await Promise.all([first, second]);
                            asyncGrouped =
                                results[0] === results[1] &&
                                results[0] === flushed &&
                                flushed?.status === 'applied' &&
                                counters.modelEvents === modelEvents + 1 &&
                                grid.getHistoryState().undoCount === 1 &&
                                pipeline.getRowModel().getSourceRow(0)!.note === 'last';
                            sampleHistory();
                            grid.undo();
                            grid.clearHistory();
                            const epoch = pipeline.getIdentityModel().getDataEpoch();
                            const transaction = grid.applyRowTransaction({
                                add: [{ id: 'new', quantity: 25, note: 'added' }],
                                remove: ['99999'],
                            });
                            const addedCount = pipeline.getRowModel().getDisplayedRowCount();
                            sampleHistory();
                            const replay = grid.undo();
                            grid.clearHistory();
                            structuralReplay =
                                transaction.status === 'applied' &&
                                addedCount === 50_001 &&
                                replay.status === 'applied' &&
                                pipeline.getIdentityModel().getDataEpoch() === epoch &&
                                pipeline.getRowModel().getSourceRow(99_999)!.id === '99999';
                        }
                        await settle();
                        grid.ensureCellVisible({ row: { displayIndex: 0 }, colId: 'quantity' });
                        grid.startEditing({ row: { displayIndex: 0 }, colId: 'quantity' });
                        await settle();
                        const editorMounted =
                            document.querySelectorAll('.grid-editor').length === 1;
                        if (lazy) {
                            const previous = sourceValue(0);
                            const edited = grid.commitEditing('33');
                            requestIsolation &&=
                                edited?.status === 'requested' && sourceValue(0) === previous;
                            ack();
                            requestIsolation &&= sourceValue(0) === 33;
                        } else grid.cancelEditing();
                        await settle();
                        const rows = pipeline.getRowModel();
                        const displayed = rows.getDisplayedRowCount();
                        const mapping = Reflect.get(rows, 'displayMapping') as
                            | Uint32Array
                            | null
                            | undefined;
                        const mappingParity = lazy
                            ? mapping == null
                            : mapping instanceof Uint32Array &&
                              mapping.length === 50_000 &&
                              mapping.every((source, index) => source === 49_999 - index);
                        const versions = pipeline.getVersions();
                        const allocated = pool.getAllocatedCellCount();
                        const startCreated = counters.created;
                        let allocatedElements = 0;
                        const originalCreate = document.createElement;
                        const createElement = originalCreate.bind(document);
                        document.createElement = ((
                            name: string,
                            options?: ElementCreationOptions,
                        ): HTMLElement => {
                            allocatedElements++;
                            return createElement(name, options);
                        }) as typeof document.createElement;
                        try {
                            for (const ratio of [0.25, 0.75, 0.5, 0, 1]) {
                                grid.ensureCellVisible({
                                    row: { displayIndex: Math.floor((displayed - 1) * ratio) },
                                    colId: ratio === 0 ? 'quantity' : 'metric-998',
                                });
                                await settle();
                            }
                        } finally {
                            document.createElement = originalCreate;
                        }
                        const last = displayed - 1;
                        const expected = rows.getRow(last)!.quantity + 998;
                        const endpoint = document.querySelector<HTMLElement>(
                            `.grid-row[data-row-index="${last}"] [data-column-id="metric-998"]`,
                        );
                        const pinned = document.querySelector<HTMLElement>(
                            `.grid-row[data-row-index="${last}"] [data-column-id="metric-999"]`,
                        );
                        const geometry = Boolean(
                            endpoint &&
                            pinned &&
                            Math.abs(
                                endpoint.getBoundingClientRect().top -
                                    pinned.getBoundingClientRect().top,
                            ) <= 1,
                        );
                        const endpointRect = endpoint?.getBoundingClientRect();
                        const endpointHit = endpointRect
                            ? document.elementFromPoint(
                                  endpointRect.left + endpointRect.width / 2,
                                  endpointRect.top + endpointRect.height / 2,
                              )
                            : null;
                        const endpointVisible = Boolean(
                            endpoint && endpointHit && endpoint.contains(endpointHit),
                        );
                        const focus = grid.getFocusPosition();
                        const focusValid =
                            !focus ||
                            focus.kind === 'header' ||
                            (focus.kind === 'cell' &&
                                focus.displayIndex >= 0 &&
                                focus.displayIndex < displayed &&
                                rows.getRow(focus.displayIndex)?.id === focus.rowId);
                        const descendant = document
                            .querySelector('.grid-interaction-root')
                            ?.getAttribute('aria-activedescendant');
                        const activeDescendantValid =
                            !descendant || Boolean(document.getElementById(descendant));
                        const live = document.querySelectorAll('.phase5-stress-renderer').length;
                        const bounded =
                            allocated < 2000 &&
                            pool.getRowCapacity() < 64 &&
                            allocated === pool.getAllocatedCellCount() &&
                            live === counters.created - counters.destroyed;
                        const stableView =
                            rows === pipeline.getRowModel() &&
                            mapping === Reflect.get(rows, 'displayMapping') &&
                            JSON.stringify(versions) === JSON.stringify(pipeline.getVersions());
                        const history = grid.getHistoryState();
                        sampleHistory();
                        if (!lazy) requestIsolation = requests.length === 0;
                        const counts = { ...counters };
                        const framesBeforeDestroy = counters.frames;
                        const headerColumns = document
                            .querySelector('.grid-interaction-root')
                            ?.getAttribute('aria-colcount');
                        const endpointText = endpoint?.textContent;
                        grid.destroy();
                        await settle();
                        return {
                            lazy,
                            direction,
                            rowHeight,
                            count,
                            displayed,
                            ownedDataChecks,
                            requestIsolation,
                            asyncGrouped,
                            structuralReplay,
                            editorMounted,
                            offscreenWrites,
                            timings,
                            mappingParity,
                            mappingBytes: mapping?.byteLength ?? 0,
                            bounded,
                            stableView,
                            geometry,
                            endpointVisible,
                            focusValid,
                            activeDescendantValid,
                            endpointText,
                            expected,
                            headerColumns,
                            coreElementsCreated:
                                allocatedElements - (counts.created - startCreated),
                            consumerElementsCreated: counts.created - startCreated,
                            history,
                            historyPeaks,
                            counts,
                            finalCounts: { ...counters },
                            frames: frames.map((frame) => ({
                                duration: frame.renderDurationMs,
                                writes: frame.writes,
                                dom: frame.dom,
                            })),
                            errors,
                            cleanup: {
                                framesStopped: counters.frames === framesBeforeDestroy,
                                rows: pool.getRowCapacity(),
                                cells: pool.getAllocatedCellCount(),
                                activeRows: rowRenderer.getActiveRows().size,
                                renderers: rendererRegistry.size,
                                rendererOwnerReleased:
                                    Reflect.get(rowRenderer, 'rendererLifecycle') === null,
                                sourceRows: pipeline.getRowModel().getSourceRowCount(),
                                identities: Reflect.get(pipeline, 'identityModel'),
                                history: Reflect.get(pipeline, 'historyModel'),
                                queue: Reflect.get(grid, 'transactionQueue'),
                                editor: Reflect.get(grid, 'editController'),
                                clipboard: Reflect.get(grid, 'clipboardController'),
                                nodes: document.querySelectorAll('.grid-container').length,
                            },
                        };
                    },
                    { lazy, direction, rowHeight },
                );
                await info.attach('phase5-mixed-stress', {
                    body: JSON.stringify(result),
                    contentType: 'application/json',
                });
                for (const flag of [
                    'requestIsolation',
                    'editorMounted',
                    'mappingParity',
                    'bounded',
                    'stableView',
                    'geometry',
                    'endpointVisible',
                    'focusValid',
                    'activeDescendantValid',
                ] as const)
                    expect(result[flag], flag).toBe(true);
                expect(result.displayed).toBe(lazy ? 1_000_000 : 50_000);
                expect(result.mappingBytes).toBe(lazy ? 0 : 200_000);
                expect(result.headerColumns).toBe('1001');
                expect(result.endpointText).toBe(String(result.expected));
                expect(result.coreElementsCreated).toBe(0);
                expect(result.finalCounts.created).toBe(result.finalCounts.destroyed);
                expect(result.errors).toEqual([]);
                if (lazy) {
                    expect(result.counts.reads).toBeLessThan(5000);
                    expect([
                        result.ownedDataChecks,
                        result.asyncGrouped,
                        result.structuralReplay,
                    ]).toEqual([null, null, null]);
                    expect(result.historyPeaks).toEqual({
                        rowReferences: 0,
                        cellRecords: 0,
                        entries: 0,
                    });
                } else {
                    expect(result.offscreenWrites).toBe(0);
                    expect([
                        result.ownedDataChecks,
                        result.asyncGrouped,
                        result.structuralReplay,
                    ]).toEqual([true, true, true]);
                    expect(result.historyPeaks.rowReferences).toBe(6);
                    expect(result.historyPeaks.cellRecords).toBe(3);
                    expect(result.historyPeaks.entries).toBe(1);
                }
                expect(result.cleanup).toEqual({
                    framesStopped: true,
                    rows: 0,
                    cells: 0,
                    activeRows: 0,
                    renderers: 0,
                    rendererOwnerReleased: true,
                    sourceRows: 0,
                    identities: null,
                    history: null,
                    queue: null,
                    editor: null,
                    clipboard: null,
                    nodes: 0,
                });
                expect(uncaught).toEqual([]);
            });

test('phase5 repeated mixed teardown cancels queued data, active editors and renderer resources', async ({
    page,
}, info) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    const result = await page.evaluate(async () => {
        const fixture = window.nextGridInteractionFixture;
        const Constructor = fixture.grid.constructor as typeof Grid;
        fixture.grid.destroy();
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        const cycles = [];
        for (let index = 0; index < 5; index++) {
            let created = 0,
                destroyed = 0,
                frames = 0;
            const grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                rowData: Array.from({ length: 100 }, (_, row) => ({
                    id: String(row),
                    quantity: row,
                    note: null,
                })),
                getRowId: (row): string => row.id,
                rowSelection: {
                    mode: 'multiple',
                    showCheckbox: true,
                    checkboxPlacement: 'selectionColumn',
                },
                cellSelection: { mode: 'range' },
                history: {},
                fill: {},
                clipboard: {},
                diagnostics: {
                    onFrame: (): void => {
                        frames++;
                    },
                },
                columnDefs: [
                    { key: 'id', pinned: 'start' },
                    { key: 'quantity', isEditable: true, cellDataType: 'number' },
                    {
                        key: 'note',
                        pinned: 'end',
                        cellRenderer: (params): CellRendererInstance<Row> => {
                            created++;
                            const element = params.document.createElement('span');
                            return {
                                element,
                                destroy: (): void => {
                                    destroyed++;
                                },
                            };
                        },
                    },
                ],
            });
            await settle();
            grid.setCellRange(
                { row: { displayIndex: 0 }, colId: 'quantity' },
                { row: { displayIndex: 2 }, colId: 'quantity' },
            );
            grid.pasteFromText('3\n4\n5');
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'quantity' });
            await settle();
            const mounted = document.querySelectorAll('.grid-editor').length;
            const pending = grid.applyRowTransactionAsync({
                add: [{ id: 'pending', quantity: 1, note: null }],
            });
            const history = grid.getHistoryState();
            const before = frames;
            grid.destroy();
            const cancelled = await pending;
            await settle();
            cycles.push({
                mounted,
                history: history.undoCount,
                created,
                destroyed,
                cancelled,
                stopped: frames === before,
                nodes: document.querySelectorAll('.grid-container').length,
                queue: Reflect.get(grid, 'transactionQueue'),
                editor: Reflect.get(grid, 'editController'),
            });
        }
        return cycles;
    });
    await info.attach('phase5-lifecycle-cycles', {
        body: JSON.stringify(result),
        contentType: 'application/json',
    });
    for (const cycle of result) {
        expect(cycle.mounted).toBe(1);
        expect(cycle.history).toBe(1);
        expect(cycle.created).toBeGreaterThan(0);
        expect(cycle.created).toBe(cycle.destroyed);
        expect(cycle.cancelled).toMatchObject({ status: 'cancelled', reason: 'destroy' });
        expect(cycle.stopped).toBe(true);
        expect([cycle.nodes, cycle.queue, cycle.editor]).toEqual([0, null, null]);
    }
});
