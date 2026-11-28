import { expect, test } from '@playwright/test';
import type { GridCommandPipeline } from '../../src/grid/GridCommandPipeline';
import type { ColumnModel } from '../../src/model/ColumnModel';
import type { RowIdentityModel } from '../../src/model/RowIdentityModel';
import type { SelectionModel } from '../../src/model/SelectionModel';
import type { RowPool } from '../../src/rendering/RowPool';

for (const lazy of [false, true])
    for (const direction of ['ltr', 'rtl'] as const)
        for (const rowHeight of [28, 47.5])
            test(`interaction stress ${lazy ? 'direct million' : 'client 100k'} x 1000 ${direction} height=${rowHeight}`, async ({
                page,
                browserName,
            }, info) => {
                const errors: string[] = [];
                page.on('pageerror', (error) => errors.push(error.message));
                await page.goto('/interaction-grid.html');
                await page.waitForFunction(
                    () => window.nextGridInteractionFixture?.stats.frames.length > 1,
                );
                const result = await page.evaluate(
                    async ({ lazy, direction, rowHeight }) => {
                        const f = window.nextGridInteractionFixture;
                        const count = lazy ? 1_000_000 : 100_000;
                        const settle = async (): Promise<void> => {
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                            );
                        };
                        const started = performance.now();
                        f.create({
                            rows: count,
                            columns: 1000,
                            lazy,
                            direction,
                            rowHeight,
                            pinned: true,
                            groups: true,
                            rowSelection: {
                                mode: 'multiple',
                                showCheckbox: true,
                                checkboxPlacement: 'selectionColumn',
                            },
                            cellSelection: { mode: 'range' },
                        });
                        const constructionMs = performance.now() - started;
                        if (!lazy)
                            f.grid.applyState({
                                version: 1,
                                filters: {
                                    c1: {
                                        type: 'number',
                                        operator: 'lessThanOrEqual',
                                        value: 50_000,
                                    },
                                },
                                sort: [{ colId: 'c0', direction: 'asc' }],
                            });
                        await settle();
                        const pipeline = Reflect.get(
                            f.grid,
                            'commandPipeline',
                        ) as GridCommandPipeline<{ id: number; value: number }>;
                        const model = pipeline.getRowModel();
                        const columns = Reflect.get(f.grid, 'columnModel') as ColumnModel<{
                            id: number;
                            value: number;
                        }>;
                        const selectionModel = Reflect.get(
                            pipeline,
                            'selectionModel',
                        ) as SelectionModel;
                        const identity = Reflect.get(
                            pipeline,
                            'identityModel',
                        ) as RowIdentityModel<{ id: number; value: number }>;
                        const pool = Reflect.get(f.grid, 'rowPool') as RowPool;
                        const mapping = Reflect.get(model, 'displayMapping') as
                            | Uint32Array
                            | null
                            | undefined;
                        const displayed = model.getDisplayedRowCount();
                        const mappingParity = lazy
                            ? mapping == null
                            : mapping !== null &&
                              mapping !== undefined &&
                              mapping.length === 50_000 &&
                              mapping.every((source, display) => source === 99_999 - display);
                        f.grid.ensureCellVisible(
                            { row: { displayIndex: 0 }, colId: 'c1' },
                            'start',
                        );
                        await settle();
                        const versions = pipeline.getVersions();
                        const beforeNavigation = {
                            ids: f.stats.ids,
                            values: f.stats.values,
                            reads: f.stats.reads,
                        };
                        const navigationStart = performance.now();
                        let navigationAccepted = 0;
                        for (let command = 0; command < 1000; command++) {
                            if (
                                f.grid.setFocusedCell(
                                    {
                                        row: { displayIndex: command % 5 },
                                        colId: `c${1 + (command % 3)}`,
                                    },
                                    { focusDom: false, ensureVisible: false },
                                )
                            )
                                navigationAccepted++;
                        }
                        const navigation1000Ms = performance.now() - navigationStart;
                        const synchronousNavigation = {
                            ids: f.stats.ids - beforeNavigation.ids,
                            values: f.stats.values - beforeNavigation.values,
                            reads: f.stats.reads - beforeNavigation.reads,
                        };
                        await settle();
                        const navigationFrameValues = f.stats.values - beforeNavigation.values;
                        f.grid.setRowSelected({ displayIndex: 0 }, true);
                        f.grid.setRowSelected({ displayIndex: 1 }, true);
                        const rangeStart = performance.now();
                        const rangeAccepted = f.grid.setCellRange(
                            { row: { displayIndex: 0 }, colId: 'c0' },
                            { row: { displayIndex: displayed - 1 }, colId: 'c999' },
                        );
                        const rangeCommitMs = performance.now() - rangeStart;
                        const selected = f.grid.getSelectionState();
                        const exportStart = performance.now();
                        let cachedExports = true;
                        for (let exported = 0; exported < 1000; exported++)
                            cachedExports &&= f.grid.getSelectionState() === selected;
                        const cachedExport1000Ms = performance.now() - exportStart;
                        const payloadBytes = new TextEncoder().encode(
                            JSON.stringify(selected),
                        ).byteLength;
                        const compiled = Reflect.get(selectionModel, 'ranges') as readonly {
                            columns: ReadonlySet<string>;
                            rows: ReadonlySet<string> | null;
                        }[];
                        const cohort = selected.ranges[0].rows;
                        const representation = {
                            ranges: selected.ranges.length,
                            columns: selected.ranges[0].colIds.length,
                            rowIds: cohort.kind === 'ids' ? cohort.rowIds.length : null,
                            intervals: cohort.kind === 'sourceIntervals' ? cohort.intervals : null,
                            compiledRows: compiled[0].rows?.size ?? 0,
                            compiledColumns: compiled[0].columns.size,
                            payloadBytes,
                        };
                        await settle();
                        const viewport = document.querySelector<HTMLElement>(
                            '#grid .grid-body-viewport',
                        )!;
                        const root = document.querySelector<HTMLElement>('#grid [role="grid"]')!;
                        const slots = Reflect.get(pool, 'slots') as readonly {
                            element: HTMLElement;
                        }[];
                        const rowNodes = slots.map((slot) => slot.element);
                        const baseline = f.stats.frames.at(-1)!.dom;
                        const create = document.createElement;
                        let allocations = 0;
                        document.createElement = function (
                            this: Document,
                            ...args: Parameters<Document['createElement']>
                        ): ReturnType<Document['createElement']> {
                            allocations++;
                            return create.apply(this, args);
                        } as Document['createElement'];
                        let bounded = true;
                        let reused = true;
                        let geometry = true;
                        let activeDescendantValid = true;
                        const timings: number[] = [];
                        try {
                            for (const ratio of [0, 0.5, 1, 0.5, 0]) {
                                const target = Math.round(ratio * (displayed - 1));
                                const colId = ratio === 1 ? 'c998' : 'c1';
                                const begin = performance.now();
                                f.grid.setFocusedCell({ row: { displayIndex: target }, colId });
                                await settle();
                                timings.push(performance.now() - begin);
                                const diagnostic = f.stats.frames.at(-1)!;
                                bounded &&=
                                    diagnostic.dom.allocatedRows === baseline.allocatedRows &&
                                    diagnostic.dom.allocatedCells === baseline.allocatedCells &&
                                    diagnostic.dom.allocatedHeaders === baseline.allocatedHeaders;
                                const currentSlots = Reflect.get(pool, 'slots') as readonly {
                                    element: HTMLElement;
                                }[];
                                reused &&=
                                    currentSlots.length === rowNodes.length &&
                                    currentSlots.every(
                                        (slot, index) => slot.element === rowNodes[index],
                                    );
                                const header = root.querySelector<HTMLElement>(
                                    `.grid-header-cell[data-column-id="${colId}"]`,
                                )!;
                                const cell = root.querySelector<HTMLElement>(
                                    `.grid-row[data-row-index="${target}"] .grid-cell[data-column-id="${colId}"]`,
                                )!;
                                geometry &&=
                                    Boolean(header && cell) &&
                                    Math.abs(
                                        header.getBoundingClientRect().left -
                                            cell.getBoundingClientRect().left,
                                    ) <= 1;
                                const descendant = root.getAttribute('aria-activedescendant');
                                activeDescendantValid &&= Boolean(
                                    descendant &&
                                    document.getElementById(descendant) === cell &&
                                    cell.getAttribute('aria-selected') === 'true',
                                );
                            }
                        } finally {
                            document.createElement = create;
                        }
                        const after = pipeline.getVersions();
                        const stableProcessing =
                            Reflect.get(model, 'displayMapping') === mapping &&
                            after.processingVersion === versions.processingVersion &&
                            after.modelVersion === versions.modelVersion &&
                            after.layoutVersion === versions.layoutVersion;
                        const utility = columns.getSelectionColumn()!;
                        const utilityExcluded =
                            selected.ranges.every(
                                (range) => !range.colIds.includes(utility.colId),
                            ) &&
                            [
                                ...root.querySelectorAll<HTMLElement>(
                                    `[data-column-id="${utility.colId}"]`,
                                ),
                            ].every((cell) => !cell.classList.contains('grid-cell-selected'));
                        f.grid.clearSelection();
                        const restoreStart = performance.now();
                        f.grid.applySelectionState(selected);
                        const selectionRestoreMs = performance.now() - restoreStart;
                        const restored =
                            JSON.stringify(f.grid.getSelectionState()) === JSON.stringify(selected);
                        // Exact buffer/payload sizes are not estimates of V8 Map/Set/string retained heap.
                        const storage = {
                            mappingBytes: mapping?.byteLength ?? 0,
                            identityEntries: identity.getCacheSize(),
                            selectionPayloadBytes: payloadBytes,
                        };
                        f.grid.ensureRowVisible({ displayIndex: displayed - 1 });
                        f.grid.destroy();
                        const frameCount = f.stats.frames.length;
                        await settle();
                        const cleanup = {
                            framesStopped: frameCount === f.stats.frames.length,
                            rows: pool.getRowCapacity(),
                            cells: pool.getAllocatedCellCount(),
                            identities: identity.getCacheSize(),
                            selectedEntries: selectionModel.getRowEntries().length,
                            ranges: selectionModel.getSnapshot().ranges.length,
                            columns: columns.getColumnCount(),
                            utility: columns.getSelectionColumn(),
                            descendant: root.getAttribute('aria-activedescendant'),
                            ownership: viewport.getAttribute('aria-owns'),
                            ownedDom: document.querySelectorAll('#grid .grid-container').length,
                        };
                        return {
                            count,
                            displayed,
                            direction,
                            rowHeight,
                            mappingParity,
                            navigationAccepted,
                            synchronousNavigation,
                            navigationFrameValues,
                            rangeAccepted,
                            cachedExports,
                            representation,
                            bounded,
                            reused,
                            allocations,
                            geometry,
                            activeDescendantValid,
                            stableProcessing,
                            utilityExcluded,
                            restored,
                            baseline,
                            storage,
                            timings: {
                                constructionMs,
                                navigation1000Ms,
                                rangeCommitMs,
                                cachedExport1000Ms,
                                selectionRestoreMs,
                                ensureAndFrameMs: timings,
                            },
                            cleanup,
                        };
                    },
                    { lazy, direction, rowHeight },
                );
                await info.attach('interaction-stress-evidence', {
                    body: JSON.stringify(
                        {
                            browserName,
                            scope: 'correctness and initial operation diagnostics, not comparative benchmark acceptance',
                            ...result,
                        },
                        null,
                        2,
                    ),
                    contentType: 'application/json',
                });
                expect(result.mappingParity).toBe(true);
                expect(result.navigationAccepted).toBe(1000);
                expect(result.synchronousNavigation.ids).toBe(0);
                expect(result.synchronousNavigation.values).toBe(0);
                expect(result.synchronousNavigation.reads).toBeLessThan(5000);
                expect(result.navigationFrameValues).toBe(0);
                expect(result.rangeAccepted).toBe(true);
                expect(result.cachedExports).toBe(true);
                expect(result.representation.ranges).toBe(1);
                expect(result.representation.columns).toBe(1000);
                expect(result.representation.compiledColumns).toBe(1000);
                if (lazy) {
                    expect(result.representation.rowIds).toBeNull();
                    expect(result.representation.compiledRows).toBe(0);
                    expect(result.representation.intervals).toEqual([{ first: 0, last: 999_999 }]);
                    expect(result.representation.payloadBytes).toBeLessThan(40_000);
                } else {
                    expect(result.representation.rowIds).toBe(50_000);
                    expect(result.representation.compiledRows).toBe(50_000);
                    expect(result.representation.payloadBytes).toBeLessThan(850_000);
                }
                for (const flag of [
                    'bounded',
                    'reused',
                    'geometry',
                    'activeDescendantValid',
                    'stableProcessing',
                    'utilityExcluded',
                    'restored',
                ] as const)
                    expect(result[flag]).toBe(true);
                expect(result.allocations).toBe(0);
                expect(result.baseline.allocatedRows).toBeLessThan(64);
                expect(result.baseline.allocatedCells).toBeLessThan(2000);
                expect(result.cleanup).toEqual({
                    framesStopped: true,
                    rows: 0,
                    cells: 0,
                    identities: 0,
                    selectedEntries: 0,
                    ranges: 0,
                    columns: 0,
                    utility: null,
                    descendant: null,
                    ownership: null,
                    ownedDom: 0,
                });
                expect(errors).toEqual([]);
            });
