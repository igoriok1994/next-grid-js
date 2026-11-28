import { expect, test } from '@playwright/test';
import type { GridCommandPipeline } from '../../src/grid/GridCommandPipeline';
import type { RowPool } from '../../src/rendering/RowPool';
import type { HeaderRenderer } from '../../src/rendering/HeaderRenderer';
import type { GroupHeaderRenderer } from '../../src/rendering/GroupHeaderRenderer';

for (const lazy of [false, true]) {
    for (const direction of ['ltr', 'rtl'] as const) {
        test(`mixed column stress preserves processing, recycling and cleanup (${lazy ? 'lazy million' : '100k client'} x 1000, ${direction})`, async ({
            page,
        }, testInfo) => {
            await page.goto('/pinned-grid.html');
            const pageErrors: string[] = [];
            page.on('pageerror', (error) => pageErrors.push(error.message));
            expect(
                await page.evaluate(
                    ({ lazy, direction }) =>
                        window.nextGridPinnedFixture.create({
                            lazy,
                            direction,
                            rows: 100_000,
                            columns: 1000,
                            instrument: true,
                            groups: true,
                            pinned: true,
                        }),
                    { lazy, direction },
                ),
            ).toBeNull();
            const result = await page.evaluate(
                async ({ lazy, direction }) => {
                    const f = window.nextGridPinnedFixture;
                    const settle = async (): Promise<void> => {
                        for (let frame = 0; frame < 3; frame++)
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => resolve()),
                            );
                    };
                    const pipeline = Reflect.get(f.grid, 'commandPipeline') as GridCommandPipeline<{
                        index: number;
                        value: number;
                    }>;
                    if (!lazy)
                        f.grid.applyState({
                            version: 1,
                            filters: {
                                c1: { type: 'number', operator: 'lessThanOrEqual', value: 50_000 },
                            },
                            sort: [{ colId: 'c0', direction: 'asc' }],
                        });
                    await settle();
                    const model = pipeline.getRowModel();
                    const mapping = Reflect.get(model, 'displayMapping') as
                        | Uint32Array
                        | null
                        | undefined;
                    const mappingParity = lazy
                        ? mapping == null
                        : mapping?.length === 50_000 &&
                          mapping.every((source, display) => source === 99_999 - display);
                    const identity = lazy || model.getRow(0) === f.rows?.[99_999];
                    const versions = pipeline.getVersions();
                    f.clear();
                    f.grid.setColumnWidth('c500', 110);
                    const offscreenCommandReads = f.getterCalls;
                    await settle();
                    const retainedContentWrites = f.frames.reduce(
                        (total, frame) => total + frame.writes.cellContent,
                        0,
                    );
                    f.clear();
                    const started = performance.now();
                    f.grid.applyColumnStatePatch({
                        version: 1,
                        columns: [
                            { colId: 'c0', width: 90 },
                            { colId: 'c4', isVisible: false },
                            { colId: 'c5', pinned: 'start' },
                            { colId: 'c998', pinned: 'end' },
                        ],
                    });
                    f.grid.moveColumn('c3', 6);
                    f.grid.setColumnFlex('c6', 1);
                    const layoutDurationMs = performance.now() - started;
                    const layoutCommandReads = f.getterCalls;
                    const events = [...f.trace];
                    const sources = [...f.sources];
                    const acceptedMapping = Reflect.get(model, 'displayMapping') === mapping;
                    const after = pipeline.getVersions();
                    await settle();
                    const saved = f.grid.getColumnState();
                    const framesBeforeNoOp = f.frames.length;
                    const eventsBeforeNoOp = f.trace.length;
                    const versionsBeforeNoOp = pipeline.getVersions();
                    f.grid.applyColumnState(saved);
                    f.grid.applyColumnStatePatch({ version: 1, columns: [] });
                    await settle();
                    const noOp =
                        f.frames.length === framesBeforeNoOp &&
                        f.trace.length === eventsBeforeNoOp &&
                        JSON.stringify(pipeline.getVersions()) ===
                            JSON.stringify(versionsBeforeNoOp);
                    const baseline = f.frames.at(-1)!.dom;
                    const nodes = Array.from(
                        document.querySelectorAll(
                            '.grid-row, .grid-cell, .grid-header-cell, .grid-header-group-cell',
                        ),
                    );
                    const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
                    const create = document.createElement;
                    let allocations = 0;
                    let nodesReused = true;
                    let countsStable = true;
                    let geometry = true;
                    let reachability = false;
                    let parity = true;
                    const tracking = function (
                        this: Document,
                        ...args: Parameters<Document['createElement']>
                    ): ReturnType<Document['createElement']> {
                        allocations++;
                        return create.apply(this, args);
                    };
                    document.createElement = tracking as Document['createElement'];
                    try {
                        for (const ratio of [0, 0.5, 1, 0.5, 0]) {
                            viewport.scrollTop =
                                ratio * (viewport.scrollHeight - viewport.clientHeight);
                            viewport.scrollLeft =
                                (direction === 'rtl' ? 1 - ratio : ratio) *
                                (viewport.scrollWidth - viewport.clientWidth);
                            viewport.dispatchEvent(new Event('scroll'));
                            await settle();
                            const diagnostic = f.frames.at(-1)!;
                            const dom = diagnostic.dom;
                            countsStable &&=
                                dom.allocatedRows === baseline.allocatedRows &&
                                dom.allocatedCells === baseline.allocatedCells &&
                                dom.allocatedHeaders === baseline.allocatedHeaders &&
                                dom.allocatedHeaderGroups === baseline.allocatedHeaderGroups;
                            nodesReused &&= nodes.every((node) => node.isConnected);
                            const row = document.querySelector<HTMLElement>(
                                '.grid-body-center-content .grid-row[data-row-index]',
                            )!;
                            const display = Number(row.dataset.rowIndex);
                            const source = lazy ? display : 99_999 - display;
                            const header = document.querySelector<HTMLElement>(
                                '.grid-header-viewport .grid-header-cell[data-column-id]',
                            )!;
                            const colId = header.dataset.columnId!;
                            const cell = row.querySelector<HTMLElement>(
                                `[data-column-id="${colId}"]`,
                            )!;
                            geometry &&=
                                Math.abs(
                                    header.getBoundingClientRect().left -
                                        cell.getBoundingClientRect().left,
                                ) <= 1 &&
                                Math.abs(
                                    header.getBoundingClientRect().right -
                                        cell.getBoundingClientRect().right,
                                ) <= 1;
                            for (const id of ['c0', 'c5', 'c998', 'c999']) {
                                const pinnedCell = document.querySelector<HTMLElement>(
                                    `.grid-row[data-row-index="${display}"] [data-column-id="${id}"]`,
                                )!;
                                parity &&= pinnedCell.textContent === `${source}:${id}`;
                            }
                            parity &&= cell.textContent === `${source}:${colId}`;
                            if (ratio === 1)
                                reachability =
                                    document.querySelector(
                                        `.grid-body-center-content [data-row-index="${lazy ? 999_999 : 49_999}"]`,
                                    ) !== null &&
                                    document.querySelector(
                                        '.grid-header-viewport [data-column-id="c997"]',
                                    ) !== null;
                        }
                    } finally {
                        document.createElement = create;
                    }
                    const rowFragments = document.querySelectorAll('.grid-row').length;
                    const durations = f.frames
                        .map((frame) => frame.renderDurationMs)
                        .sort((a, b) => a - b);
                    const sourceReads = f.sourceCalls;
                    const sourceOrder =
                        lazy ||
                        f.rows!.every(
                            (row, index) => row.index === index && row.value === 100_000 - index,
                        );
                    const mappingBytes = mapping?.byteLength ?? 0;
                    const pools = {
                        rows: Reflect.get(f.grid, 'rowPool') as RowPool,
                        headers: Reflect.get(f.grid, 'headerRenderer') as HeaderRenderer<{
                            index: number;
                            value: number;
                        }>,
                        groups: Reflect.get(f.grid, 'groupHeaderRenderer') as GroupHeaderRenderer,
                    };
                    f.grid.destroy();
                    const framesAtDestroy = f.frames.length;
                    const eventsAtDestroy = f.trace.length;
                    viewport.dispatchEvent(new Event('scroll'));
                    await settle();
                    const released = pipeline.getRowModel();
                    return {
                        mappingParity,
                        identity,
                        acceptedMapping,
                        sourceOrder,
                        offscreenCommandReads,
                        retainedContentWrites,
                        layoutCommandReads,
                        processingVersionsPreserved:
                            versions.processingVersion === after.processingVersion &&
                            versions.modelVersion === after.modelVersion,
                        events,
                        sources,
                        noOp,
                        allocations,
                        nodesReused,
                        countsStable,
                        geometry,
                        reachability,
                        parity,
                        mappingBytes,
                        sourceReads,
                        baseline,
                        rowFragments,
                        layoutDurationMs,
                        frameSamples: durations.length,
                        renderP50Ms: durations[Math.ceil(durations.length * 0.5) - 1],
                        renderP95Ms: durations[Math.ceil(durations.length * 0.95) - 1],
                        cleanup:
                            document.querySelectorAll('.grid-container').length === 0 &&
                            released.getSourceRowCount() === 0 &&
                            pools.rows.getRowCapacity() === 0 &&
                            pools.rows.getAllocatedCellCount() === 0 &&
                            pools.headers.getCapacity() === 0 &&
                            pools.groups.getCapacity() === 0 &&
                            f.frames.length === framesAtDestroy &&
                            f.trace.length === eventsAtDestroy,
                    };
                },
                { lazy, direction },
            );
            await testInfo.attach('phase-3-mixed-stress.json', {
                body: JSON.stringify(
                    {
                        browser: await page.evaluate(() => navigator.userAgent),
                        viewport: page.viewportSize(),
                        lazy,
                        direction,
                        ...result,
                    },
                    null,
                    2,
                ),
                contentType: 'application/json',
            });
            expect(result).toMatchObject({
                mappingParity: true,
                identity: true,
                acceptedMapping: true,
                sourceOrder: true,
                offscreenCommandReads: 0,
                retainedContentWrites: 0,
                layoutCommandReads: 0,
                processingVersionsPreserved: true,
                noOp: true,
                allocations: 0,
                nodesReused: true,
                countsStable: true,
                geometry: true,
                reachability: true,
                parity: true,
                cleanup: true,
            });
            expect(result.events).toEqual([
                'column',
                'state',
                'column',
                'state',
                'column',
                'state',
            ]);
            expect(result.sources).toEqual(['api', 'api', 'api']);
            expect(result.mappingBytes).toBe(lazy ? 0 : 200_000);
            expect(result.baseline.allocatedHeaders).toBeLessThan(100);
            expect(result.rowFragments).toBeLessThanOrEqual(result.baseline.allocatedRows * 3);
            expect(result.baseline.allocatedHeaderGroups).toBeLessThanOrEqual(
                result.baseline.allocatedHeaders * 3,
            );
            expect(result.baseline.allocatedCells).toBeLessThanOrEqual(
                result.baseline.allocatedRows * result.baseline.allocatedHeaders,
            );
            if (lazy) expect(result.sourceReads).toBeLessThan(5000);
            expect(
                [result.layoutDurationMs, result.renderP50Ms, result.renderP95Ms].every(
                    Number.isFinite,
                ),
            ).toBe(true);
            expect(pageErrors).toEqual([]);
        });
    }
}
