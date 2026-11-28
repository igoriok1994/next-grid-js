import { Grid } from '../../../src';
import type {
    ColumnDef,
    GridEventMap,
    GridEventType,
    GridRenderDiagnostics,
    SortModel,
} from '../../../src';
import { ColumnModel } from '../../../src/model/ColumnModel';
import { HeaderRenderer } from '../../../src/rendering/HeaderRenderer';
import { ClientSideRowModel } from '../../../src/model/RowModel';
import { RowPool } from '../../../src/rendering/RowPool';
import { RowRenderer } from '../../../src/rendering/RowRenderer';
import { ValueService } from '../../../src/model/ValueService';
import '../../../src/styles/grid.scss';
import { createPhase2Rows } from '../../fixtures/phase2Rows';
import type { Phase2Row } from '../../fixtures/phase2Rows';

import { createPhase2StressColumns, createPhase2StressRows } from '../../fixtures/phase2Stress';
import type { Phase2StressRow } from '../../fixtures/phase2Stress';
import type { GridCommandPipeline } from '../../../src/grid/GridCommandPipeline';

interface TestRow {
    index: number;
}

interface SortTestRow {
    index: number;
    group: string;
    score: number | null;
}

interface FilterTestRow {
    index: number;
    group: string;
    score: unknown;
    label: string;
}

interface CheckResult {
    name: string;
    passed: boolean;
    details: Record<string, number | string | boolean>;
}

function getDocumentElement(selector: string): HTMLElement {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Verification DOM is incomplete: ${selector}`);
    return element;
}

const resultsElement = getDocumentElement('#results');
const fixture = getDocumentElement('#fixture');

const results: CheckResult[] = [];

function check(
    name: string,
    passed: boolean,
    details: Record<string, number | string | boolean>,
): void {
    results.push({ name, passed, details });
}

function nextFrame(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function settle(): Promise<void> {
    await nextFrame();
    await nextFrame();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await nextFrame();
}

function createHost(width: number, height: number): HTMLElement {
    const host = document.createElement('div');
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    fixture.appendChild(host);
    return host;
}

function getRequiredElement<T extends Element>(root: ParentNode, selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing verification element: ${selector}`);
    return element;
}

function getNumericDataValues(root: ParentNode, selector: string, attribute: string): number[] {
    return Array.from(root.querySelectorAll<HTMLElement>(selector), (element) =>
        Number(element.dataset[attribute]),
    ).sort((left, right) => left - right);
}

function isContiguous(values: number[]): boolean {
    return values.every((value, index) => index === 0 || value === values[index - 1] + 1);
}

function getLastDiagnostic(diagnostics: readonly GridRenderDiagnostics[]): GridRenderDiagnostics {
    const value = diagnostics[diagnostics.length - 1];
    if (!value) throw new Error('Expected at least one diagnostics frame');
    return value;
}

function hasNoWrites(diagnostics: GridRenderDiagnostics): boolean {
    return Object.values(diagnostics.writes).every((count) => count === 0);
}

function verifyRowPoolOwnership(): void {
    const container = document.createElement('div');
    fixture.appendChild(container);
    const pool = new RowPool();
    pool.ensureCapacity(container, 2, 2);

    const row = pool.acquireRow();
    row.displayIndex = 4;
    const cell = pool.acquireCell(row, 7);
    cell.element.className = 'grid-cell dirty';
    cell.element.style.color = 'red';
    cell.element.textContent = 'stale';

    let duplicateBindingBlocked = false;
    try {
        pool.acquireCell(row, 7);
    } catch {
        duplicateBindingBlocked = true;
    }

    pool.releaseRow(row);
    let inactiveBindingBlocked = false;
    try {
        pool.acquireCell(row, 8);
    } catch {
        inactiveBindingBlocked = true;
    }

    const recycledRow = pool.acquireRow();
    recycledRow.displayIndex = 5;
    const recycledCell = pool.acquireCell(recycledRow, 8);
    const stateWasReset =
        recycledRow === row &&
        recycledCell === cell &&
        recycledCell.element.className === 'grid-cell' &&
        recycledCell.element.style.color === '' &&
        recycledCell.element.textContent === '' &&
        recycledCell.displayIndex === -1 &&
        recycledCell.rowModelVersion === -1 &&
        recycledCell.dataVersion === -1 &&
        recycledCell.mappingVersion === -1 &&
        recycledCell.valueVersion === -1;

    check(
        'RowPool enforces ownership and resets recycled slots',
        duplicateBindingBlocked &&
            inactiveBindingBlocked &&
            stateWasReset &&
            pool.getRowCapacity() === 2 &&
            pool.getCellCapacityPerRow() === 2 &&
            pool.getAllocatedCellCount() === 4 &&
            pool.getActiveRowCount() === 1 &&
            pool.getActiveCellCount() === 1,
        {
            duplicateBindingBlocked,
            inactiveBindingBlocked,
            stateWasReset,
            allocatedRows: pool.getRowCapacity(),
            allocatedCells: pool.getAllocatedCellCount(),
            activeRows: pool.getActiveRowCount(),
            activeCells: pool.getActiveCellCount(),
        },
    );

    pool.releaseRow(recycledRow);
    pool.destroy();
    check('RowPool destroy removes owned DOM', container.childElementCount === 0, {
        remainingChildren: container.childElementCount,
    });
    container.remove();
}

function verifyHeaderPoolOwnership(): void {
    const headerRow = document.createElement('div');
    fixture.appendChild(headerRow);
    const model = new ColumnModel<Record<string, unknown>>(
        Array.from({ length: 4 }, (_, index) => ({
            key: `column${index}`,
            name: `Column ${index}`,
            width: 80,
            isSortable: true,
        })),
    );
    const renderer = new HeaderRenderer(model, headerRow);
    renderer.ensureCapacity(3);
    renderer.render({ first: 0, last: 2 }, [{ colId: 'column0', direction: 'asc' }]);

    const sortedZero = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="0"]');
    const retainedOne = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="1"]');
    const retainedTwo = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="2"]');
    const sortedStateBound =
        sortedZero.dataset.sortDirection === 'asc' && sortedZero.dataset.sortPriority === '1';
    const repeatedWrites = renderer.render({ first: 0, last: 2 }, [
        { colId: 'column0', direction: 'asc' },
    ]).bindingWrites;
    const shiftedWrites = renderer.render({ first: 1, last: 3 }, []).bindingWrites;
    const recycledThree = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="3"]');

    check(
        'Header pool preserves bindings and resets recycled sort state',
        sortedStateBound &&
            repeatedWrites === 0 &&
            shiftedWrites === 2 &&
            renderer.getCapacity() === 3 &&
            renderer.getActiveCellCount() === 3 &&
            headerRow.querySelector('[data-column-index="1"]') === retainedOne &&
            headerRow.querySelector('[data-column-index="2"]') === retainedTwo &&
            recycledThree === sortedZero &&
            recycledThree.dataset.sortDirection === undefined &&
            recycledThree.dataset.sortPriority === undefined &&
            recycledThree.getAttribute('aria-sort') === null,
        {
            sortedStateBound,
            repeatedWrites,
            shiftedWrites,
            capacity: renderer.getCapacity(),
            activeHeaders: renderer.getActiveCellCount(),
        },
    );

    renderer.destroy();
    check('HeaderRenderer destroy removes owned DOM', headerRow.childElementCount === 0, {
        remainingChildren: headerRow.childElementCount,
    });
    headerRow.remove();
}

async function verifyLargeGrid(): Promise<void> {
    const host = createHost(900, 500);
    const diagnostics: GridRenderDiagnostics[] = [];
    const columns = Array.from({ length: 1_000 }, (_, columnIndex) => ({
        key: 'index' as const,
        colId: `column-${columnIndex}`,
        name: `Column ${columnIndex}`,
        width: 80 + (columnIndex % 5) * 20,
        valueGetter: ({ data }: { data: TestRow }): string => `${data.index}:${columnIndex}`,
    }));
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: columns,
        rowSource: {
            getRowCount: (): number => 1_000_000,
            getRow: (index: number): TestRow => ({ index }),
            getRowId: (row: TestRow): string => String(row.index),
        },
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
    });

    await settle();

    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const headerViewport = getRequiredElement<HTMLElement>(host, '.grid-header-viewport');
    const initialRows = host.querySelectorAll('.grid-row').length;
    const initialCells = host.querySelectorAll('.grid-cell').length;
    const initialHeaders = host.querySelectorAll('.grid-header-cell').length;
    const maximumExpectedRows = Math.ceil(viewport.clientHeight / 26) + 17;
    const allocationBaseline = getLastDiagnostic(diagnostics).dom;

    check(
        'DOM is bounded by viewport',
        initialRows <= maximumExpectedRows &&
            initialHeaders < columns.length &&
            initialCells < initialRows * columns.length,
        {
            initialRows,
            initialCells,
            initialHeaders,
            totalColumns: columns.length,
            maximumExpectedRows,
        },
    );

    check(
        'Initial range contains the first row',
        host.querySelector('[data-row-index="0"]') !== null,
        { firstRowFound: host.querySelector('[data-row-index="0"]') !== null },
    );

    const frameBeforeStableRender = getLastDiagnostic(diagnostics).frame;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    const stableRender = getLastDiagnostic(diagnostics);
    check(
        'Unchanged frame performs no dirty writes or allocations',
        stableRender.frame === frameBeforeStableRender &&
            hasNoWrites(stableRender) &&
            stableRender.dom.allocatedRows === allocationBaseline.allocatedRows &&
            stableRender.dom.allocatedCells === allocationBaseline.allocatedCells &&
            stableRender.dom.allocatedHeaders === allocationBaseline.allocatedHeaders,
        {
            frameBefore: frameBeforeStableRender,
            frameAfter: stableRender.frame,
            writes: JSON.stringify(stableRender.writes),
            allocatedRows: stableRender.dom.allocatedRows,
            allocatedCells: stableRender.dom.allocatedCells,
            allocatedHeaders: stableRender.dom.allocatedHeaders,
        },
    );

    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    const middleRows = getNumericDataValues(host, '.grid-row[data-row-index]', 'rowIndex');
    const middleHeaders = getNumericDataValues(
        host,
        '.grid-header-cell[data-column-index]',
        'columnIndex',
    );
    const firstMiddleRow = getRequiredElement<HTMLElement>(host, '.grid-row[data-row-index]');
    const middleCells = getNumericDataValues(
        firstMiddleRow,
        '.grid-cell[data-column-index]',
        'columnIndex',
    );
    check(
        'Middle logical range is contiguous and column bindings agree',
        middleRows.length > 0 &&
            isContiguous(middleRows) &&
            middleRows[0] < 500_000 &&
            middleRows[middleRows.length - 1] >= 500_000 &&
            JSON.stringify(middleHeaders) === JSON.stringify(middleCells),
        {
            firstRow: middleRows[0] ?? -1,
            lastRow: middleRows[middleRows.length - 1] ?? -1,
            firstColumn: middleHeaders[0] ?? -1,
            lastColumn: middleHeaders[middleHeaders.length - 1] ?? -1,
            contiguous: isContiguous(middleRows),
        },
    );

    viewport.scrollTop = viewport.scrollHeight;
    viewport.scrollLeft = viewport.scrollWidth;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    const finalRow = host.querySelector<HTMLElement>('[data-row-index="999999"]');
    const finalHeader = getRequiredElement<HTMLElement>(
        host,
        '.grid-header-cell[data-column-index="999"]',
    );
    const finalCell = getRequiredElement<HTMLElement>(
        host,
        '.grid-row[data-row-index] .grid-cell[data-column-index="999"]',
    );
    const scrolledRows = host.querySelectorAll('.grid-row').length;
    const scrolledCells = host.querySelectorAll('.grid-cell').length;
    const scrolledHeaders = host.querySelectorAll('.grid-header-cell').length;
    const scrolledDiagnostics = getLastDiagnostic(diagnostics);

    check('Compressed scroll reaches final row', finalRow !== null, {
        finalRowFound: finalRow !== null,
        scrollTop: viewport.scrollTop,
        scrollHeight: viewport.scrollHeight,
    });
    check(
        'Header remains aligned at the horizontal limit',
        finalHeader.getBoundingClientRect().right === finalCell.getBoundingClientRect().right,
        {
            bodyScrollLeft: viewport.scrollLeft,
            cellRight: finalCell.getBoundingClientRect().right,
            headerRight: finalHeader.getBoundingClientRect().right,
            headerScrollLeft: headerViewport.scrollLeft,
        },
    );
    check(
        'Steady-state diagonal scroll allocates no DOM',
        initialRows === scrolledRows &&
            initialCells === scrolledCells &&
            initialHeaders === scrolledHeaders &&
            scrolledDiagnostics.dom.allocatedRows === allocationBaseline.allocatedRows &&
            scrolledDiagnostics.dom.allocatedCells === allocationBaseline.allocatedCells &&
            scrolledDiagnostics.dom.allocatedHeaders === allocationBaseline.allocatedHeaders,
        {
            initialRows,
            scrolledRows,
            initialCells,
            scrolledCells,
            initialHeaders,
            scrolledHeaders,
            allocatedRows: scrolledDiagnostics.dom.allocatedRows,
            allocatedCells: scrolledDiagnostics.dom.allocatedCells,
            allocatedHeaders: scrolledDiagnostics.dom.allocatedHeaders,
        },
    );

    viewport.scrollTop = 0;
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    check(
        'Reverse scroll restores the first row without allocation',
        host.querySelector('[data-row-index="0"]') !== null &&
            host.querySelectorAll('.grid-row').length === initialRows &&
            host.querySelectorAll('.grid-cell').length === initialCells,
        {
            firstRowFound: host.querySelector('[data-row-index="0"]') !== null,
            rows: host.querySelectorAll('.grid-row').length,
            cells: host.querySelectorAll('.grid-cell').length,
        },
    );

    viewport.scrollTop = viewport.scrollHeight;
    viewport.scrollLeft = viewport.scrollWidth;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    host.style.width = '600px';
    host.style.height = '700px';
    await settle();

    const resizedRows = host.querySelectorAll('.grid-row').length;
    const resizedCells = host.querySelectorAll('.grid-cell').length;
    const resizedLastRow = host.querySelector<HTMLElement>('[data-row-index="999999"]');
    check(
        'Resize expands row capacity and preserves logical position',
        resizedRows >= initialRows && resizedLastRow !== null,
        {
            initialRows,
            resizedRows,
            initialCells,
            resizedCells,
            finalRowFound: resizedLastRow !== null,
        },
    );

    grid.destroy();
    check('Destroy clears owned DOM', host.childElementCount === 0, {
        remainingChildren: host.childElementCount,
    });
    host.remove();
}

async function verifyCombinedClientStress(): Promise<void> {
    const host = createHost(900, 500);
    const rows = createPhase2StressRows();
    const diagnostics: GridRenderDiagnostics[] = [];
    const events: string[] = [];
    const grid = new Grid<Phase2StressRow>({
        container: host,
        columnDefs: createPhase2StressColumns(),
        rowData: rows,
        getRowId: (row): string => String(row.index),
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
    });
    await settle();
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const allocations = getLastDiagnostic(diagnostics).dom;
    const originalNodes = Array.from(
        host.querySelectorAll('.grid-row, .grid-cell, .grid-header-cell'),
    );
    for (const type of [
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
    ] as const) {
        grid.addEventListener(type, (event) => {
            events.push(event.type);
        });
    }
    const commandStarted = performance.now();
    grid.applyState({
        version: 1,
        filters: { 'column-1': { type: 'text', operator: 'equals', value: 'keep' } },
        quickFilter: 'keep',
        sort: [
            { colId: 'column-2', direction: 'desc' },
            { colId: 'column-0', direction: 'asc' },
        ],
    });
    const processingDuration = performance.now() - commandStarted;
    const expected = rows
        .filter((row) => row.group === 'keep')
        .sort((left, right) => right.score - left.score || left.index - right.index);
    const pipeline = Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<Phase2StressRow>;
    const model = pipeline.getRowModel();
    if (!(model instanceof ClientSideRowModel)) throw new Error('Expected a client stress model');
    const mapping = Reflect.get(model, 'displayMapping') as Uint32Array;
    const mappingParity =
        mapping.length === expected.length &&
        mapping.every((sourceIndex, displayIndex) => sourceIndex === expected[displayIndex].index);
    await settle();
    let rangesCorrect = true;
    let geometryCorrect = true;
    let nodesReused = true;
    for (const ratio of [0, 0.25, 0.5, 1, 0.5, 0.25, 0]) {
        viewport.scrollTop = ratio * (viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollLeft = ratio * (viewport.scrollWidth - viewport.clientWidth);
        viewport.dispatchEvent(new Event('scroll'));
        await settle();
        const frame = getLastDiagnostic(diagnostics);
        const activeRows = getNumericDataValues(host, '.grid-row[data-row-index]', 'rowIndex');
        rangesCorrect &&=
            isContiguous(activeRows) &&
            activeRows.length > 0 &&
            activeRows[0] === frame.rowRange.first &&
            activeRows.at(-1) === frame.rowRange.last;
        for (const row of host.querySelectorAll<HTMLElement>('.grid-row[data-row-index]')) {
            const data = expected[Number(row.dataset.rowIndex)];
            for (const cell of row.querySelectorAll<HTMLElement>('.grid-cell[data-column-index]')) {
                const column = Number(cell.dataset.columnIndex);
                rangesCorrect &&=
                    cell.textContent ===
                    String(column === 1 ? data.group : column === 2 ? data.score : data.index);
            }
        }
        const visibleColumns = getNumericDataValues(
            host,
            '.grid-header-cell[data-column-index]',
            'columnIndex',
        );
        const firstRow = getRequiredElement<HTMLElement>(host, '.grid-row[data-row-index]');
        rangesCorrect &&=
            JSON.stringify(visibleColumns) ===
            JSON.stringify(
                getNumericDataValues(firstRow, '.grid-cell[data-column-index]', 'columnIndex'),
            );
        const column = visibleColumns.at(-1);
        const header = getRequiredElement<HTMLElement>(
            host,
            `.grid-header-cell[data-column-index="${column}"]`,
        );
        const cell = getRequiredElement<HTMLElement>(
            firstRow,
            `.grid-cell[data-column-index="${column}"]`,
        );
        geometryCorrect &&=
            Math.abs(header.getBoundingClientRect().right - cell.getBoundingClientRect().right) < 1;
        if (ratio === 1)
            rangesCorrect &&= activeRows.at(-1) === expected.length - 1 && column === 999;
        nodesReused &&=
            originalNodes.every((node) => host.contains(node)) &&
            frame.dom.allocatedRows === allocations.allocatedRows &&
            frame.dom.allocatedCells === allocations.allocatedCells &&
            frame.dom.allocatedHeaders === allocations.allocatedHeaders;
    }
    check(
        'Combined 100k client rows and 1000 columns preserve processing and bounded recycling',
        mappingParity &&
            rangesCorrect &&
            geometryCorrect &&
            nodesReused &&
            allocations.allocatedCells ===
                allocations.allocatedRows * allocations.allocatedHeaders &&
            allocations.allocatedHeaders < 1_000,
        {
            mappingParity,
            rangesCorrect,
            geometryCorrect,
            nodesReused,
            matchedRows: expected.length,
            mappingBytes: mapping.byteLength,
            allocatedRows: allocations.allocatedRows,
            allocatedCells: allocations.allocatedCells,
            allocatedHeaders: allocations.allocatedHeaders,
            processingDurationMs: processingDuration,
            events: events.join(','),
        },
    );

    const saved = grid.getState();
    events.length = 0;
    grid.setPaginationState({ enabled: true, page: 199, pageSize: 250 });
    await settle();
    const pageFirst = getRequiredElement<HTMLElement>(
        host,
        '.grid-row[data-row-index="0"] .grid-cell[data-column-index="0"]',
    ).textContent;
    const pageEvents = events.join(',');
    const retainedMapping = Reflect.get(model, 'displayMapping') === mapping;
    grid.applyState(JSON.parse(JSON.stringify(saved)) as typeof saved);
    await settle();
    const restored = JSON.stringify(grid.getState()) === JSON.stringify(saved);
    const eventsBeforeNoOp = events.length;
    const framesBeforeNoOp = diagnostics.length;
    grid.applyState(saved);
    await settle();
    check(
        'Combined client stress preserves pagination, state round-trip, and unchanged-command no-op',
        pageFirst === String(expected[49_750].index) &&
            retainedMapping &&
            restored &&
            pageEvents === 'paginationChanged,stateChanged,modelUpdated' &&
            events.length === eventsBeforeNoOp &&
            diagnostics.length === framesBeforeNoOp,
        {
            pageFirst: pageFirst ?? '',
            retainedMapping,
            restored,
            pageEvents,
            noOpEvents: events.length - eventsBeforeNoOp,
            noOpFrames: diagnostics.length - framesBeforeNoOp,
        },
    );
    const durations = diagnostics.map((frame) => frame.renderDurationMs).sort((a, b) => a - b);
    const percentile = (fraction: number): number =>
        durations[Math.ceil(durations.length * fraction) - 1];
    check(
        'Combined stress records render percentiles',
        durations.length > 0 && durations.every(Number.isFinite),
        {
            frameSamples: durations.length,
            renderP50Ms: percentile(0.5),
            renderP95Ms: percentile(0.95),
            viewportWidth: viewport.clientWidth,
            viewportHeight: viewport.clientHeight,
        },
    );
    grid.destroy();
    const framesAtDestroy = diagnostics.length;
    const eventsAtDestroy = events.length;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    const destroyedModel = pipeline.getRowModel();
    const processingReleased =
        destroyedModel.getSourceRowCount() === 0 &&
        destroyedModel instanceof ClientSideRowModel &&
        Reflect.get(destroyedModel, 'displayMapping') === null &&
        (Reflect.get(destroyedModel, 'mappingValidationBits') as Uint8Array).byteLength === 0;
    const rendererReleased =
        Reflect.get(Reflect.get(grid, 'rowRenderer'), 'activeRowModel') === null;
    check(
        'Combined processed client stress destroy prevents late frames and events',
        host.childElementCount === 0 &&
            processingReleased &&
            rendererReleased &&
            diagnostics.length === framesAtDestroy &&
            events.length === eventsAtDestroy,
        {
            remainingChildren: host.childElementCount,
            processingReleased,
            rendererReleased,
            lateFrames: diagnostics.length - framesAtDestroy,
            lateEvents: events.length - eventsAtDestroy,
        },
    );
    host.remove();
}

async function verifyMaterializedRows(): Promise<void> {
    const host = createHost(400, 240);
    const rowData = Array.from({ length: 100_000 }, (_, index) => ({ index }));
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', width: 120 }],
        rowData,
    });

    await settle();

    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    viewport.scrollTop = viewport.scrollHeight;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    const finalRow = host.querySelector<HTMLElement>('[data-row-index="99999"]');
    const finalCell = finalRow?.querySelector<HTMLElement>('[data-column-index="0"]');
    check(
        'Materialized 100,000-row source reaches its final row',
        finalRow !== null && finalCell?.textContent === '99999',
        {
            finalRowFound: finalRow !== null,
            finalCellValue: finalCell?.textContent ?? '',
            scrollTop: viewport.scrollTop,
            scrollHeight: viewport.scrollHeight,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyDeepScrollDataShrink(): Promise<void> {
    const host = createHost(400, 240);
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', width: 120 }],
        rowData: Array.from({ length: 10_000 }, (_, index) => ({ index })),
    });
    await settle();

    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const bodyContent = getRequiredElement<HTMLElement>(host, '.grid-body-content');
    viewport.scrollTop = viewport.scrollHeight;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    grid.setRowData([{ index: 0 }, { index: 1 }]);
    await nextFrame();

    const renderedRows = Array.from(
        host.querySelectorAll<HTMLElement>('.grid-row[data-row-index]'),
    ).sort((left, right) => Number(left.dataset.rowIndex) - Number(right.dataset.rowIndex));
    const renderedIndices = renderedRows.map((row) => Number(row.dataset.rowIndex));
    const transforms = renderedRows.map((row) => row.style.transform);
    const passed =
        viewport.scrollTop === 0 &&
        bodyContent.style.height === '52px' &&
        renderedIndices.join(',') === '0,1' &&
        transforms[0]?.includes('translateY(0px)') === true &&
        transforms[1]?.includes('translateY(26px)') === true;

    check('Deep-scroll data shrink clamps and renders in one frame', passed, {
        scrollTop: viewport.scrollTop,
        canvasHeight: bodyContent.style.height,
        renderedIndices: renderedIndices.join(','),
        transforms: transforms.join(','),
    });

    grid.destroy();
    host.remove();
}

async function verifyRepeatedLifecycle(): Promise<void> {
    const originalResizeObserver = window.ResizeObserver;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const originalCancelAnimationFrame = window.cancelAnimationFrame;
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    const originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    const observers: Array<{ disconnected: boolean }> = [];
    let scrollListenersAdded = 0;
    let scrollListenersRemoved = 0;
    let footerClickListenersAdded = 0;
    let footerClickListenersRemoved = 0;
    let footerChangeListenersAdded = 0;
    let footerChangeListenersRemoved = 0;
    let headerClickListenersAdded = 0;
    let headerClickListenersRemoved = 0;
    let menuClickListenersAdded = 0;
    let menuClickListenersRemoved = 0;
    let menuKeyListenersAdded = 0;
    let menuKeyListenersRemoved = 0;
    let menuDocumentListenersAdded = 0;
    let menuDocumentListenersRemoved = 0;
    const activeMenuDocumentListeners = new Set<EventListenerOrEventListenerObject>();
    let releasedSurfaceCycles = 0;
    let animationFramesRequested = 0;
    let animationFramesCancelled = 0;
    let diagnosticFrames = 0;
    let cleanCycles = 0;
    let activeSurfaceCycles = 0;
    let processedCycles = 0;
    let releasedProcessingCycles = 0;

    class TrackingResizeObserver implements ResizeObserver {
        disconnected = false;

        constructor(callback: ResizeObserverCallback) {
            void callback;
            observers.push(this);
        }

        observe(target: Element, options?: ResizeObserverOptions): void {
            void target;
            void options;
        }

        unobserve(target: Element): void {
            void target;
        }

        disconnect(): void {
            this.disconnected = true;
        }
    }

    try {
        window.ResizeObserver = TrackingResizeObserver;
        window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
            animationFramesRequested++;
            return originalRequestAnimationFrame(callback);
        };
        window.cancelAnimationFrame = (handle: number): void => {
            animationFramesCancelled++;
            originalCancelAnimationFrame(handle);
        };
        EventTarget.prototype.addEventListener = function (
            type: string,
            callback: EventListenerOrEventListenerObject | null,
            options?: boolean | AddEventListenerOptions,
        ): void {
            if (
                type === 'scroll' &&
                this instanceof HTMLElement &&
                this.classList.contains('grid-body-viewport')
            ) {
                scrollListenersAdded++;
            }
            if (this instanceof HTMLElement && this.classList.contains('grid-footer')) {
                if (type === 'click') footerClickListenersAdded++;
                if (type === 'change') footerChangeListenersAdded++;
            }
            if (
                type === 'click' &&
                this instanceof HTMLElement &&
                this.classList.contains('grid-header')
            )
                headerClickListenersAdded++;
            if (this instanceof HTMLElement && this.classList.contains('grid-column-menu')) {
                if (type === 'click') menuClickListenersAdded++;
                if (type === 'keydown') menuKeyListenersAdded++;
            }
            if (
                this === document &&
                type === 'pointerdown' &&
                options === true &&
                callback &&
                !activeMenuDocumentListeners.has(callback)
            ) {
                activeMenuDocumentListeners.add(callback);
                menuDocumentListenersAdded++;
            }
            originalAddEventListener.call(this, type, callback, options);
        };
        EventTarget.prototype.removeEventListener = function (
            type: string,
            callback: EventListenerOrEventListenerObject | null,
            options?: boolean | EventListenerOptions,
        ): void {
            if (
                type === 'scroll' &&
                this instanceof HTMLElement &&
                this.classList.contains('grid-body-viewport')
            ) {
                scrollListenersRemoved++;
            }
            if (this instanceof HTMLElement && this.classList.contains('grid-footer')) {
                if (type === 'click') footerClickListenersRemoved++;
                if (type === 'change') footerChangeListenersRemoved++;
            }
            if (
                type === 'click' &&
                this instanceof HTMLElement &&
                this.classList.contains('grid-header')
            )
                headerClickListenersRemoved++;
            if (this instanceof HTMLElement && this.classList.contains('grid-column-menu')) {
                if (type === 'click') menuClickListenersRemoved++;
                if (type === 'keydown') menuKeyListenersRemoved++;
            }
            if (
                this === document &&
                type === 'pointerdown' &&
                options === true &&
                callback &&
                activeMenuDocumentListeners.delete(callback)
            )
                menuDocumentListenersRemoved++;
            originalRemoveEventListener.call(this, type, callback, options);
        };

        for (let cycle = 0; cycle < 10; cycle++) {
            const host = createHost(320, 180);
            const grid = new Grid<TestRow>({
                container: host,
                columnDefs: [
                    {
                        key: 'index',
                        width: 80,
                        cellDataType: 'number',
                        isSortable: true,
                        pinned: 'start',
                    },
                    { key: 'index', colId: 'center', width: 100 },
                    { key: 'index', colId: 'end', width: 80, pinned: 'end' },
                ],
                columnGroups: [
                    {
                        groupId: 'lifecycle',
                        name: 'Lifecycle',
                        children: ['index', 'center', 'end'],
                    },
                ],
                rowData: [],
                initialState: {
                    version: 1,
                    sort: [{ colId: 'index', direction: 'desc' }],
                    pagination: { enabled: true, page: 0, pageSize: 25 },
                },
                diagnostics: {
                    onFrame: (): void => {
                        diagnosticFrames++;
                    },
                },
            });
            const footerWrapper = getRequiredElement<HTMLElement>(host, '.grid-footer-wrapper');
            const overlayWrapper = getRequiredElement<HTMLElement>(host, '.grid-overlay-wrapper');
            if (!footerWrapper.hidden && overlayWrapper.dataset.overlayState === 'empty') {
                activeSurfaceCycles++;
            }
            grid.setRowData(Array.from({ length: 100 }, (_, index) => ({ index })));
            const pipeline = Reflect.get(grid, 'commandPipeline') as GridCommandPipeline<TestRow>;
            const accepted = pipeline.getRowModel();
            const mapping = Reflect.get(accepted, 'displayMapping') as Uint32Array | null;
            if (mapping?.byteLength === 400 && accepted.getSourceRowCount() === 100) {
                processedCycles++;
            }
            const menu = getRequiredElement<HTMLElement>(host, '.grid-column-menu');
            getRequiredElement<HTMLButtonElement>(
                host,
                '.grid-header-cell[data-column-id="index"] .grid-column-menu-trigger',
            ).click();
            const menuWasOpen = !menu.hidden;
            grid.destroy();
            grid.destroy();
            const released = pipeline.getRowModel();
            if (
                released instanceof ClientSideRowModel &&
                released.getSourceRowCount() === 0 &&
                Reflect.get(released, 'displayMapping') === null &&
                (Reflect.get(released, 'mappingValidationBits') as Uint8Array).byteLength === 0 &&
                Reflect.get(Reflect.get(grid, 'rowRenderer'), 'activeRowModel') === null
            ) {
                releasedProcessingCycles++;
            }
            const rowPool = Reflect.get(grid, 'rowPool') as RowPool;
            const header = Reflect.get(grid, 'headerRenderer') as HeaderRenderer<TestRow>;
            const groupHeader = Reflect.get(grid, 'groupHeaderRenderer') as {
                getCapacity(): number;
            };
            if (
                menuWasOpen &&
                !menu.isConnected &&
                menu.textContent === '' &&
                menu.getAttribute('aria-label') === null &&
                rowPool.getRowCapacity() === 0 &&
                rowPool.getAllocatedCellCount() === 0 &&
                header.getCapacity() === 0 &&
                groupHeader.getCapacity() === 0
            )
                releasedSurfaceCycles++;
            if (host.childElementCount === 0) cleanCycles++;
            host.remove();
        }
    } finally {
        window.ResizeObserver = originalResizeObserver;
        window.requestAnimationFrame = originalRequestAnimationFrame;
        window.cancelAnimationFrame = originalCancelAnimationFrame;
        EventTarget.prototype.addEventListener = originalAddEventListener;
        EventTarget.prototype.removeEventListener = originalRemoveEventListener;
    }

    const framesAtDestroy = diagnosticFrames;
    await nextFrame();
    await nextFrame();

    check(
        'Repeated destroy releases DOM, observers, listeners, and pending frames',
        cleanCycles === 10 &&
            processedCycles === 10 &&
            releasedProcessingCycles === 10 &&
            activeSurfaceCycles === 10 &&
            observers.length === 10 &&
            observers.every((observer) => observer.disconnected) &&
            scrollListenersAdded === 10 &&
            scrollListenersRemoved === 10 &&
            footerClickListenersAdded === 10 &&
            footerClickListenersRemoved === 10 &&
            footerChangeListenersAdded === 10 &&
            footerChangeListenersRemoved === 10 &&
            headerClickListenersAdded === 20 &&
            headerClickListenersRemoved === 20 &&
            menuClickListenersAdded === 10 &&
            menuClickListenersRemoved === 10 &&
            menuKeyListenersAdded === 10 &&
            menuKeyListenersRemoved === 10 &&
            menuDocumentListenersAdded === 10 &&
            menuDocumentListenersRemoved === 10 &&
            activeMenuDocumentListeners.size === 0 &&
            releasedSurfaceCycles === 10 &&
            animationFramesRequested === 10 &&
            animationFramesCancelled === 10 &&
            diagnosticFrames === framesAtDestroy,
        {
            cleanCycles,
            processedCycles,
            releasedProcessingCycles,
            activeSurfaceCycles,
            observers: observers.length,
            disconnectedObservers: observers.filter((observer) => observer.disconnected).length,
            scrollListenersAdded,
            scrollListenersRemoved,
            footerClickListenersAdded,
            footerClickListenersRemoved,
            footerChangeListenersAdded,
            footerChangeListenersRemoved,
            headerClickListenersAdded,
            headerClickListenersRemoved,
            menuClickListenersAdded,
            menuClickListenersRemoved,
            menuKeyListenersAdded,
            menuKeyListenersRemoved,
            menuDocumentListenersAdded,
            menuDocumentListenersRemoved,
            activeMenuDocumentListeners: activeMenuDocumentListeners.size,
            releasedSurfaceCycles,
            animationFramesRequested,
            animationFramesCancelled,
            framesAtDestroy,
            framesAfterSettling: diagnosticFrames,
        },
    );
}

async function verifyCustomRowHeight(): Promise<void> {
    const host = createHost(400, 300);
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', width: 120 }],
        rowSource: {
            getRowCount: (): number => 100,
            getRow: (index: number): TestRow => ({ index }),
        },
        rowHeight: 38,
    });

    await settle();

    const first = getRequiredElement<HTMLElement>(host, '[data-row-index="0"]');
    const second = getRequiredElement<HTMLElement>(host, '[data-row-index="1"]');
    const root = getRequiredElement<HTMLElement>(host, '.grid-container');
    check(
        'Custom row height has one JS and CSS geometry',
        first.style.transform.includes('translateY(0px)') &&
            second.style.transform.includes('translateY(38px)') &&
            getComputedStyle(root).getPropertyValue('--next-grid-row-height').trim() === '38px',
        {
            firstTransform: first.style.transform,
            secondTransform: second.style.transform,
            cssRowHeight: getComputedStyle(root).getPropertyValue('--next-grid-row-height').trim(),
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyDataUpdates(): Promise<void> {
    const host = createHost(400, 220);
    const lazyState: { row: TestRow | undefined } = { row: undefined };
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', width: 120 }],
        rowSource: {
            getRowCount: (): number => 1,
            getRow: (): TestRow | undefined => lazyState.row,
        },
    });

    await settle();
    const cell = getRequiredElement<HTMLElement>(host, '.grid-cell[data-column-index="0"]');
    const initiallyEmpty = cell.textContent === '';
    lazyState.row = { index: 42 };
    grid.refreshRows();
    await settle();
    const refreshedValue = cell.textContent ?? '';

    grid.setRowData([{ index: 7 }, { index: 8 }]);
    await settle();
    const replacedValues = Array.from(
        host.querySelectorAll<HTMLElement>('.grid-cell[data-column-index="0"]'),
        (element) => element.textContent ?? '',
    );

    check(
        'Data APIs invalidate bindings without recreating the grid',
        initiallyEmpty &&
            refreshedValue === '42' &&
            replacedValues.includes('7') &&
            replacedValues.includes('8'),
        {
            initiallyEmpty,
            refreshedValue,
            containsSeven: replacedValues.includes('7'),
            containsEight: replacedValues.includes('8'),
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyPublicStateAndEvents(): Promise<void> {
    const host = createHost(400, 220);
    const eventOrder: string[] = [];
    const transactionVersions: number[] = [];
    const eventSources: string[] = [];
    let stateCallbackCount = 0;
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [
            {
                key: 'index',
                colId: 'raw',
                width: 120,
                isSortable: true,
                isFilterable: true,
            },
            {
                key: 'index',
                colId: 'display',
                name: 'Display index',
                width: 140,
                isSortable: true,
                formatter: ({ value }): string => `#${String(value)}`,
            },
        ],
        rowData: [],
        onStateChanged: (): void => {
            stateCallbackCount++;
        },
    });

    grid.addEventListener('sortChanged', (event) => {
        eventOrder.push(event.type);
        transactionVersions.push(event.transactionVersion);
    });
    grid.addEventListener('filterChanged', (event) => {
        eventOrder.push(event.type);
        transactionVersions.push(event.transactionVersion);
    });
    grid.addEventListener('paginationChanged', (event) => {
        eventOrder.push(event.type);
        transactionVersions.push(event.transactionVersion);
    });
    grid.addEventListener('stateChanged', (event) => {
        eventOrder.push(event.type);
        transactionVersions.push(event.transactionVersion);
        eventSources.push(event.source);
    });
    grid.addEventListener('modelUpdated', (event) => {
        eventOrder.push(event.type);
        transactionVersions.push(event.transactionVersion);
    });

    grid.applyState({
        version: 1,
        sort: [{ colId: 'display', direction: 'desc' }],
        filters: {
            raw: { type: 'number', operator: 'greaterThan', value: 10 },
        },
        quickFilter: 'row',
        pagination: { enabled: true, page: 0, pageSize: 25 },
    });
    const appliedState = grid.getState();
    const detachedState = grid.getState();
    const stateBeforeInvalid = JSON.stringify(appliedState);
    let invalidStateBlocked = false;
    try {
        grid.applyState({
            version: 1,
            sort: [{ colId: 'missing', direction: 'asc' }],
        });
    } catch {
        invalidStateBlocked = true;
    }

    const firstEventOrder = eventOrder.slice(0, 5).join(',');
    const firstTransactionIsAtomic = new Set(transactionVersions.slice(0, 5)).size === 1;
    const invalidStateWasAtomic = JSON.stringify(grid.getState()) === stateBeforeInvalid;

    grid.setRowSource({
        getRowCount: (): number => 0,
        getRow: (): TestRow | undefined => undefined,
    });
    const directState = grid.getState();
    let directClientStateBlocked = false;
    try {
        grid.setSortModel([{ colId: 'raw', direction: 'asc' }]);
    } catch {
        directClientStateBlocked = true;
    }

    grid.destroy();
    const eventCountAtDestroy = eventOrder.length;
    let destroyedApiBlocked = false;
    try {
        grid.getState();
    } catch {
        destroyedApiBlocked = true;
    }

    check(
        'Public state round-trips atomically and events follow lifecycle rules',
        appliedState.sort[0]?.colId === 'display' &&
            appliedState.quickFilter === 'row' &&
            appliedState.pagination.pageSize === 25 &&
            Object.isFrozen(appliedState) &&
            Object.isFrozen(appliedState.sort) &&
            Object.isFrozen(appliedState.filters.raw) &&
            appliedState !== detachedState &&
            firstEventOrder ===
                'sortChanged,filterChanged,paginationChanged,stateChanged,modelUpdated' &&
            firstTransactionIsAtomic &&
            eventSources[0] === 'stateRestore' &&
            stateCallbackCount === 2 &&
            invalidStateBlocked &&
            invalidStateWasAtomic &&
            directState.sort.length === 0 &&
            Object.keys(directState.filters).length === 0 &&
            directState.quickFilter === '' &&
            !directState.pagination.enabled &&
            directClientStateBlocked &&
            destroyedApiBlocked &&
            eventOrder.length === eventCountAtDestroy,
        {
            firstEventOrder,
            firstTransactionIsAtomic,
            stateSource: eventSources[0] ?? '',
            stateCallbackCount,
            invalidStateBlocked,
            invalidStateWasAtomic,
            directClientStateBlocked,
            destroyedApiBlocked,
        },
    );

    host.remove();
}

function verifyEventMutationReentrancy(): void {
    const host = createHost(400, 220);
    const eventOrder: string[] = [];
    const transactionVersions: number[] = [];
    let nestedMutationMessage = '';
    let firstAggregateSize = 0;
    let destroyAggregateSize = 0;
    let trailingListenerCalls = 0;
    let laterCommandSucceeded = false;
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [
            {
                key: 'index',
                width: 120,
                cellDataType: 'number',
                isSortable: true,
                isFilterable: true,
            },
        ],
        rowData: [{ index: 2 }, { index: 1 }],
    });

    const recordEvent = (event: GridEventMap[GridEventType]): void => {
        eventOrder.push(`${event.type}:${event.transactionVersion}`);
        transactionVersions.push(event.transactionVersion);
    };
    const reenter = (event: GridEventMap['sortChanged']): void => {
        recordEvent(event);
        try {
            grid.setQuickFilter('nested');
        } catch (error) {
            nestedMutationMessage = error instanceof Error ? error.message : String(error);
            throw error;
        }
    };
    grid.addEventListener('sortChanged', reenter);
    grid.addEventListener('filterChanged', recordEvent);
    grid.addEventListener('stateChanged', recordEvent);
    grid.addEventListener('modelUpdated', recordEvent);

    try {
        grid.setSortModel([{ colId: 'index', direction: 'asc' }]);
    } catch (error) {
        if (error instanceof AggregateError) firstAggregateSize = error.errors.length;
    }
    grid.removeEventListener('sortChanged', reenter);

    const destroyFromListener = (): void => grid.destroy();
    const throwFromListener = (): never => {
        throw new Error('listener exploded');
    };
    const trailingListener = (): void => {
        trailingListenerCalls++;
    };
    grid.addEventListener('modelUpdated', destroyFromListener);
    grid.addEventListener('modelUpdated', throwFromListener);
    grid.addEventListener('modelUpdated', trailingListener);

    try {
        grid.setQuickFilter('after-dispatch');
    } catch (error) {
        if (error instanceof AggregateError) destroyAggregateSize = error.errors.length;
    }

    let gridUsable = true;
    try {
        grid.getState();
    } catch {
        gridUsable = false;
    }
    if (gridUsable) {
        grid.removeEventListener('modelUpdated', destroyFromListener);
        grid.removeEventListener('modelUpdated', throwFromListener);
        grid.removeEventListener('modelUpdated', trailingListener);
        try {
            grid.setQuickFilter('later');
            laterCommandSucceeded = grid.getState().quickFilter === 'later';
        } catch {
            laterCommandSucceeded = false;
        }
    }

    const versionsMonotonic = transactionVersions.every(
        (version, index) => index === 0 || version >= transactionVersions[index - 1],
    );
    const firstBatch = eventOrder.slice(0, 3).join(',');
    check(
        'Event dispatch rejects reentrant mutations and preserves transaction order',
        nestedMutationMessage.includes('Cannot mutate grid during event dispatch') &&
            firstAggregateSize === 1 &&
            firstBatch === 'sortChanged:1,stateChanged:1,modelUpdated:1' &&
            versionsMonotonic &&
            destroyAggregateSize === 2 &&
            trailingListenerCalls === 1 &&
            gridUsable &&
            laterCommandSucceeded,
        {
            nestedMutationMessage,
            firstAggregateSize,
            firstBatch,
            versionsMonotonic,
            destroyAggregateSize,
            trailingListenerCalls,
            gridUsable,
            laterCommandSucceeded,
        },
    );

    if (gridUsable) grid.destroy();
    host.remove();
}

async function verifyPhaseTwoBaseline(): Promise<void> {
    const host = createHost(520, 260);
    const diagnostics: GridRenderDiagnostics[] = [];
    const initialRows = createPhase2Rows(1_000);
    const grid = new Grid<Phase2Row>({
        container: host,
        columnDefs: [
            { key: 'id', width: 160 },
            { key: 'group', width: 100 },
            { key: 'score', width: 100 },
            { key: 'mixed', width: 120 },
        ],
        rowData: initialRows,
        getRowId: (row): string => row.id,
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
    });

    await settle();
    const initialFrame = getLastDiagnostic(diagnostics);
    const firstId = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] [data-column-index="0"]',
    ).textContent;
    const firstScore = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] [data-column-index="2"]',
    ).textContent;

    grid.setRowData(createPhase2Rows(1_000, 100_000));
    await settle();
    const replacedFrame = getLastDiagnostic(diagnostics);
    const replacedId = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] [data-column-index="0"]',
    ).textContent;

    check(
        'Phase 2 fixture rebinds deterministic data without growing pools',
        firstId === 'row-00000000' &&
            firstScore === '' &&
            replacedId === 'row-00100000' &&
            replacedFrame.writes.cellContent > 0 &&
            replacedFrame.dom.allocatedRows === initialFrame.dom.allocatedRows &&
            replacedFrame.dom.allocatedCells === initialFrame.dom.allocatedCells &&
            replacedFrame.dom.allocatedHeaders === initialFrame.dom.allocatedHeaders,
        {
            firstId: firstId ?? '',
            firstScore: firstScore ?? '',
            replacedId: replacedId ?? '',
            contentWrites: replacedFrame.writes.cellContent,
            initialRows: initialFrame.dom.allocatedRows,
            replacedRows: replacedFrame.dom.allocatedRows,
            initialCells: initialFrame.dom.allocatedCells,
            replacedCells: replacedFrame.dom.allocatedCells,
        },
    );

    grid.setRowData([]);
    await settle();
    const overlay = getRequiredElement<HTMLElement>(host, '.grid-overlay-wrapper');
    const emptyOverlayVisible = overlay.classList.contains('visible');
    const emptyOverlayText = overlay.textContent?.trim() ?? '';

    grid.setRowData(initialRows);
    await settle();
    check(
        'Phase 2 overlay baseline follows empty and populated data',
        emptyOverlayVisible &&
            emptyOverlayText === 'No rows to display' &&
            !overlay.classList.contains('visible'),
        {
            emptyOverlayVisible,
            emptyOverlayText,
            populatedOverlayVisible: overlay.classList.contains('visible'),
        },
    );

    grid.destroy();
    host.remove();
}

function verifyInitialValueErrorContainment(): void {
    const host = createHost(400, 220);
    const errors: string[] = [];
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [
            {
                key: 'index',
                colId: 'broken-display',
                formatter: (): never => {
                    throw new Error('formatter exploded');
                },
            },
            {
                key: 'index',
                colId: 'broken-value',
                valueGetter: (): never => {
                    throw new Error('getter exploded');
                },
            },
            { key: 'index', colId: 'healthy-display' },
        ],
        rowData: [{ index: 1 }],
        onError: (event): void => {
            errors.push(
                [event.operation ?? '', event.colId ?? '', event.sourceIndices?.[0] ?? -1].join(
                    ':',
                ),
            );
        },
    });
    const formatterCell = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] .grid-cell[data-column-index="0"]',
    );
    const getterCell = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] .grid-cell[data-column-index="1"]',
    );
    const healthyCell = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] .grid-cell[data-column-index="2"]',
    );

    check(
        'Initial value errors stay inside their cells while healthy bindings continue',
        errors.join(',') === 'formatter:broken-display:0,valueGetter:broken-value:0' &&
            formatterCell.textContent === '' &&
            formatterCell.classList.contains('grid-cell-error') &&
            formatterCell.getAttribute('aria-invalid') === 'true' &&
            !formatterCell.hasAttribute('title') &&
            getterCell.textContent === '' &&
            getterCell.classList.contains('grid-cell-error') &&
            getterCell.getAttribute('aria-invalid') === 'true' &&
            healthyCell.textContent === '1' &&
            !healthyCell.classList.contains('grid-cell-error'),
        {
            errors: errors.join(','),
            formatterError: formatterCell.classList.contains('grid-cell-error'),
            getterError: getterCell.classList.contains('grid-cell-error'),
            healthyContent: healthyCell.textContent ?? '',
        },
    );
    grid.destroy();
    host.remove();
}

function verifyRenderErrorListenerIsolation(): void {
    const host = createHost(500, 180);
    const delivered: string[] = [];
    let fail = false;
    const grid = new Grid<TestRow>({
        container: host,
        rowData: [{ index: 7 }],
        columnDefs: [0, 1, 2].map((index) => ({
            key: 'index',
            colId: `column-${index}`,
            width: 120,
            formatter: ({ value }): string => {
                if (fail && index < 2) throw new Error(`Failure ${index}`);
                return String(value);
            },
        })),
        onError: (event): void => {
            if (event.colId === 'column-0') throw new Error('Listener failed');
        },
    });
    grid.addEventListener('error', (event) => {
        delivered.push(event.colId ?? '');
    });
    fail = true;
    grid.refreshRows();
    const frameCoordinator = Reflect.get(grid, 'frameCoordinator') as object;
    const render = Reflect.get(frameCoordinator, 'renderFrame') as () => void;
    let aggregated = false;
    try {
        render.call(frameCoordinator);
    } catch (error) {
        aggregated = error instanceof AggregateError;
    }
    const afterFirstFrame = delivered.length;
    render.call(frameCoordinator);
    check(
        'Render error listener failures do not discard other cell errors',
        aggregated &&
            delivered.join(',') === 'column-0,column-1' &&
            delivered.length === afterFirstFrame &&
            host.querySelectorAll('.grid-cell-error').length === 2 &&
            getRequiredElement<HTMLElement>(host, '[data-column-index="2"].grid-cell')
                .textContent === '7',
        {
            aggregated,
            delivered: delivered.join(','),
            repeatedEvents: delivered.length - afterFirstFrame,
            errorCells: host.querySelectorAll('.grid-cell-error').length,
        },
    );
    grid.destroy();
    host.remove();
}

function verifyFormatterFailureClearsAndRecoversCell(): void {
    const bodyContent = document.createElement('div');
    fixture.appendChild(bodyContent);
    let shouldFail = false;
    const columnModel = new ColumnModel<TestRow>([
        {
            key: 'index',
            formatter: ({ value }): string => {
                if (shouldFail) throw new Error('formatter exploded');
                return `#${String(value)}`;
            },
        },
    ]);
    const rowModel = new ClientSideRowModel<TestRow>([{ index: 7 }]);
    const pool = new RowPool();
    pool.ensureCapacity(bodyContent, 1, 1);
    const renderer = new RowRenderer(
        pool,
        columnModel,
        new ValueService<TestRow>(),
        bodyContent,
        28,
    );
    const rowRange = { first: 0, last: 0 };
    const columnRange = { first: 0, last: 0 };
    const verticalScroll = { logicalScrollTop: 0, physicalScrollTop: 0 };

    renderer.render(rowModel, rowRange, columnRange, verticalScroll);
    const cell = getRequiredElement<HTMLElement>(bodyContent, '.grid-cell');
    const contentBeforeFailure = cell.textContent ?? '';
    shouldFail = true;
    rowModel.invalidate();
    const failed = renderer.render(rowModel, rowRange, columnRange, verticalScroll);
    shouldFail = false;
    rowModel.invalidate();
    const recovered = renderer.render(rowModel, rowRange, columnRange, verticalScroll);

    check(
        'Formatter failure clears stale content and a later bind recovers the cell',
        contentBeforeFailure === '#7' &&
            failed.errors.length === 1 &&
            failed.errors[0]?.message.includes('formatter exploded') === true &&
            recovered.errors.length === 0 &&
            cell.textContent === '#7' &&
            !cell.classList.contains('grid-cell-error') &&
            !cell.hasAttribute('aria-invalid'),
        {
            contentBeforeFailure,
            failedErrors: failed.errors.length,
            recoveredErrors: recovered.errors.length,
            contentAfterRecovery: cell.textContent ?? '',
            errorClassAfterRecovery: cell.classList.contains('grid-cell-error'),
        },
    );

    renderer.destroy();
    pool.destroy();
    bodyContent.remove();
}

function verifyDestroyPreservesHostContent(): void {
    const host = createHost(400, 220);
    const preservedElement = document.createElement('div');
    preservedElement.dataset.testOwner = 'application';
    host.appendChild(preservedElement);

    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index' }],
        rowData: [{ index: 1 }],
    });
    grid.destroy();

    check(
        'Destroy removes only grid-owned DOM',
        host.childElementCount === 1 &&
            host.firstElementChild === preservedElement &&
            host.querySelector('.grid-container') === null,
        {
            remainingChildren: host.childElementCount,
            preserved: host.contains(preservedElement),
        },
    );
    host.remove();
}

async function verifyScheduledValueErrorsAreContained(): Promise<void> {
    const host = createHost(400, 220);
    let shouldFail = false;
    let errorCount = 0;
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [
            {
                key: 'index',
                formatter: ({ value }): string => {
                    if (shouldFail) throw new Error('scheduled formatter exploded');
                    return `#${String(value)}`;
                },
            },
        ],
        rowData: [{ index: 7 }],
        onError: (): void => {
            errorCount++;
        },
    });
    await settle();
    const cell = getRequiredElement<HTMLElement>(
        host,
        '[data-row-index="0"] .grid-cell[data-column-index="0"]',
    );

    shouldFail = true;
    grid.refreshRows();
    await settle();
    const failedContent = cell.textContent ?? '';
    const failedClass = cell.classList.contains('grid-cell-error');
    const failedAria = cell.getAttribute('aria-invalid') ?? '';
    const failedStyle = getComputedStyle(cell);
    const errorBackground = failedStyle.backgroundColor;
    const errorOutlineStyle = failedStyle.outlineStyle;
    host.classList.add('next-grid-theme-dark');
    const darkErrorBackground = getComputedStyle(cell).backgroundColor;

    host.querySelector('.grid-body-viewport')?.dispatchEvent(new Event('scroll'));
    await settle();
    const deduplicatedCount = errorCount;

    shouldFail = false;
    grid.refreshRows();
    await settle();
    const recoveredContent = cell.textContent ?? '';
    const recoveredClass = cell.classList.contains('grid-cell-error');

    shouldFail = true;
    grid.refreshRows();
    await settle();

    check(
        'Scheduled value errors clear, deduplicate, recover, and report future failures',
        failedContent === '' &&
            failedClass &&
            failedAria === 'true' &&
            errorBackground !== 'rgba(0, 0, 0, 0)' &&
            darkErrorBackground !== errorBackground &&
            errorOutlineStyle !== 'none' &&
            deduplicatedCount === 1 &&
            recoveredContent === '#7' &&
            !recoveredClass &&
            errorCount === 2 &&
            cell.textContent === '' &&
            cell.classList.contains('grid-cell-error'),
        {
            errorCount,
            deduplicatedCount,
            failedContent,
            failedClass,
            failedAria,
            errorBackground,
            darkErrorBackground,
            errorOutlineStyle,
            recoveredContent,
            recoveredClass,
        },
    );

    grid.destroy();
    host.remove();
}

function getDisplayedSourceOrder(host: ParentNode): string {
    return Array.from(host.querySelectorAll<HTMLElement>('.grid-row[data-row-index]'))
        .sort((left, right) => Number(left.dataset.rowIndex) - Number(right.dataset.rowIndex))
        .map((row) => row.dataset.sourceIndex ?? '')
        .join(',');
}

function createSortRows(): readonly SortTestRow[] {
    return [
        { index: 0, group: 'b', score: 2 },
        { index: 1, group: 'a', score: 2 },
        { index: 2, group: 'a', score: 1 },
        { index: 3, group: 'b', score: null },
        { index: 4, group: 'a', score: 2 },
    ];
}

function createSortColumns(): readonly ColumnDef<SortTestRow>[] {
    return [
        { key: 'index', width: 90 },
        { key: 'group', width: 110, cellDataType: 'text', isSortable: true },
        { key: 'score', width: 110, cellDataType: 'number', isSortable: true },
    ] as const;
}

async function verifyApiSorting(): Promise<void> {
    const host = createHost(360, 100);
    const diagnostics: GridRenderDiagnostics[] = [];
    const eventOrder: string[] = [];
    const eventSources: string[] = [];
    const grid = new Grid<SortTestRow>({
        container: host,
        columnDefs: createSortColumns(),
        rowData: createSortRows(),
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
        onSortChanged: (event): void => {
            eventOrder.push(event.type);
            eventSources.push(event.source);
        },
        onStateChanged: (event): void => {
            eventOrder.push(event.type);
        },
        onModelUpdated: (event): void => {
            eventOrder.push(event.type);
        },
    });
    await settle();
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const initialRows = host.querySelectorAll('.grid-row').length;
    const initialCells = host.querySelectorAll('.grid-cell').length;
    viewport.scrollTop = 52;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    grid.setSortModel([{ colId: 'score', direction: 'asc' }]);
    await settle();
    const apiOrder = getDisplayedSourceOrder(host);
    const scoreHeader = getRequiredElement<HTMLElement>(
        host,
        '.grid-header-cell[data-column-index="2"]',
    );
    const eventCount = eventOrder.length;
    const frameBeforeRepeatedSort = getLastDiagnostic(diagnostics).frame;
    const domBeforeRepeatedSort = host.innerHTML;

    grid.setSortModel([{ colId: 'score', direction: 'asc' }]);
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    const repeatedFrame = getLastDiagnostic(diagnostics);

    check(
        'API sorting commits one stable mapping and deterministic events',
        apiOrder === '2,0,1,4,3' &&
            grid.getSortModel()[0]?.colId === 'score' &&
            scoreHeader.dataset.sortDirection === 'asc' &&
            scoreHeader.dataset.sortPriority === '1' &&
            eventOrder.slice(0, 3).join(',') === 'sortChanged,stateChanged,modelUpdated' &&
            eventSources[0] === 'api' &&
            eventOrder.length === eventCount &&
            viewport.scrollTop === 0 &&
            repeatedFrame.frame === frameBeforeRepeatedSort &&
            host.innerHTML === domBeforeRepeatedSort &&
            host.querySelectorAll('.grid-row').length === initialRows &&
            host.querySelectorAll('.grid-cell').length === initialCells,
        {
            apiOrder,
            eventOrder: eventOrder.join(','),
            eventSource: eventSources[0] ?? '',
            repeatedWrites: JSON.stringify(repeatedFrame.writes),
            repeatedFrameScheduled: repeatedFrame.frame !== frameBeforeRepeatedSort,
            repeatedDomUnchanged: host.innerHTML === domBeforeRepeatedSort,
            scrollTop: viewport.scrollTop,
            rows: initialRows,
            cells: initialCells,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifySortFailureIsAtomic(): Promise<void> {
    const host = createHost(360, 140);
    let errorCount = 0;
    const errorSources: string[] = [];
    let modelUpdateCount = 0;
    let failureMode: 'throw' | 'reenter' = 'throw';
    const grid = new Grid<SortTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 90 },
            {
                key: 'score',
                width: 110,
                cellDataType: 'number',
                isSortable: true,
                comparator: (): number => {
                    if (failureMode === 'reenter') {
                        grid.setQuickFilter('nested mutation');
                        return 0;
                    }
                    throw new Error('comparator exploded');
                },
            },
        ],
        rowData: createSortRows(),
        onError: (event): void => {
            errorCount++;
            errorSources.push(event.source);
        },
        onModelUpdated: (): void => {
            modelUpdateCount++;
        },
    });
    await settle();
    const beforeOrder = getDisplayedSourceOrder(host);
    let thrownMessage = '';

    try {
        grid.setSortModel([{ colId: 'score', direction: 'asc' }]);
    } catch (error) {
        thrownMessage = error instanceof Error ? error.message : String(error);
    }
    await settle();

    const scoreHeader = getRequiredElement<HTMLElement>(
        host,
        '.grid-header-cell[data-column-index="1"]',
    );
    scoreHeader.click();
    await settle();

    failureMode = 'reenter';
    let reentrantMessage = '';
    try {
        grid.setSortModel([{ colId: 'score', direction: 'asc' }]);
    } catch (error) {
        reentrantMessage = error instanceof Error ? error.message : String(error);
    }
    await settle();

    check(
        'Sort callback failures stay contained and leave state and mapping unchanged',
        beforeOrder === '0,1,2,3,4' &&
            getDisplayedSourceOrder(host) === beforeOrder &&
            grid.getSortModel().length === 0 &&
            grid.getState().quickFilter === '' &&
            errorCount === 3 &&
            errorSources.join(',') === 'api,ui,api' &&
            modelUpdateCount === 0 &&
            thrownMessage.includes('comparator exploded') &&
            reentrantMessage.includes('Cannot mutate grid during value processing'),
        {
            beforeOrder,
            afterOrder: getDisplayedSourceOrder(host),
            sortCount: grid.getSortModel().length,
            errorCount,
            errorSources: errorSources.join(','),
            modelUpdateCount,
            thrownMessage,
            reentrantMessage,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyHeaderSorting(): Promise<void> {
    const host = createHost(360, 140);
    const sortSources: string[] = [];
    const grid = new Grid<SortTestRow>({
        container: host,
        columnDefs: createSortColumns(),
        rowData: createSortRows(),
        onSortChanged: (event): void => {
            sortSources.push(event.source);
        },
    });
    await settle();
    const initialRows = host.querySelectorAll('.grid-row').length;
    const initialCells = host.querySelectorAll('.grid-cell').length;
    const groupHeader = getRequiredElement<HTMLElement>(
        host,
        '.grid-header-cell[data-column-index="1"]',
    );
    const scoreHeader = getRequiredElement<HTMLElement>(
        host,
        '.grid-header-cell[data-column-index="2"]',
    );

    scoreHeader.click();
    await settle();
    const singleOrder = getDisplayedSourceOrder(host);

    groupHeader.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await settle();
    const multiOrder = getDisplayedSourceOrder(host);
    const multiModel: SortModel = grid.getSortModel();
    const multiStateBound =
        scoreHeader.dataset.sortDirection === 'asc' &&
        scoreHeader.dataset.sortPriority === '1' &&
        groupHeader.dataset.sortDirection === 'asc' &&
        groupHeader.dataset.sortPriority === '2';

    groupHeader.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await settle();
    const descendingDirection = grid.getSortModel()[1]?.direction ?? '';
    groupHeader.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await settle();

    check(
        'Delegated header sorting matches API order and Shift-click priority',
        singleOrder === '2,0,1,4,3' &&
            multiOrder === '2,1,4,0,3' &&
            multiModel.map((item) => item.colId).join(',') === 'score,group' &&
            multiStateBound &&
            descendingDirection === 'desc' &&
            grid
                .getSortModel()
                .map((item) => item.colId)
                .join(',') === 'score' &&
            sortSources.every((source) => source === 'ui') &&
            sortSources.length === 4 &&
            host.querySelectorAll('.grid-row').length === initialRows &&
            host.querySelectorAll('.grid-cell').length === initialCells,
        {
            singleOrder,
            multiOrder,
            multiColumns: multiModel.map((item) => item.colId).join(','),
            multiStateBound,
            descendingDirection,
            finalColumns: grid
                .getSortModel()
                .map((item) => item.colId)
                .join(','),
            sortSources: sortSources.join(','),
            rows: initialRows,
            cells: initialCells,
        },
    );

    grid.destroy();
    host.remove();
}

function verifyDisplayMappingRendering(): void {
    const bodyContent = document.createElement('div');
    fixture.appendChild(bodyContent);
    const rows: TestRow[] = [{ index: 0 }, { index: 1 }, { index: 2 }];
    const rowModel = new ClientSideRowModel(rows);
    const pool = new RowPool();
    pool.ensureCapacity(bodyContent, 3, 1);
    const renderer = new RowRenderer(
        pool,
        new ColumnModel<TestRow>([{ key: 'index' }]),
        new ValueService<TestRow>(),
        bodyContent,
        28,
    );
    const columnRange = { first: 0, last: 0 };
    const verticalScroll = { logicalScrollTop: 0, physicalScrollTop: 0 };

    renderer.render(
        rowModel,
        { first: 0, last: rowModel.getDisplayedRowCount() - 1 },
        columnRange,
        verticalScroll,
    );
    const allocatedRows = Array.from(bodyContent.querySelectorAll('.grid-row'));

    rowModel.commitDisplayView(
        {
            mapping: Uint32Array.of(2, 0),
            totalRowCount: 2,
            windowStart: 0,
            windowLength: 2,
        },
        1,
    );
    const mappedStats = renderer.render(
        rowModel,
        { first: 0, last: rowModel.getDisplayedRowCount() - 1 },
        columnRange,
        verticalScroll,
    );
    const displayedRows = Array.from(
        bodyContent.querySelectorAll<HTMLElement>('.grid-row[style*="display: block"]'),
    ).sort((left, right) => Number(left.dataset.rowIndex) - Number(right.dataset.rowIndex));
    const displayedValues = displayedRows.map(
        (row) => row.querySelector<HTMLElement>('.grid-cell')?.textContent ?? '',
    );
    const sourceIndices = displayedRows.map((row) => row.dataset.sourceIndex ?? '');
    const mappedContentWrites = mappedStats.cellContentWrites;
    const repeatedStats = renderer.render(
        rowModel,
        { first: 0, last: rowModel.getDisplayedRowCount() - 1 },
        columnRange,
        verticalScroll,
    );

    check(
        'Display mapping reorders rows without growing or rewriting the retained pool',
        displayedValues.join(',') === '2,0' &&
            sourceIndices.join(',') === '2,0' &&
            mappedContentWrites === 2 &&
            repeatedStats.cellContentWrites === 0 &&
            pool.getRowCapacity() === 3 &&
            allocatedRows.every((row) => bodyContent.contains(row)),
        {
            displayedValues: displayedValues.join(','),
            sourceIndices: sourceIndices.join(','),
            mappedContentWrites,
            repeatedContentWrites: repeatedStats.cellContentWrites,
            rowCapacity: pool.getRowCapacity(),
        },
    );

    renderer.destroy();
    pool.destroy();
    bodyContent.remove();
}

async function verifyAtomicRowModelSwitching(): Promise<void> {
    const host = createHost(400, 220);
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', isSortable: true }],
        rowData: [{ index: 1 }],
    });
    grid.setSortModel([{ colId: 'index', direction: 'asc' }]);

    let invalidSourceBlocked = false;
    try {
        grid.setRowSource({
            getRowCount: (): number => -1,
            getRow: (): undefined => undefined,
        });
    } catch {
        invalidSourceBlocked = true;
    }
    await settle();
    const valueAfterFailure =
        getRequiredElement<HTMLElement>(host, '[data-row-index="0"] .grid-cell').textContent ?? '';
    const sortAfterFailure = grid.getSortModel();

    grid.setRowSource({
        getRowCount: (): number => 1,
        getRow: (): TestRow => ({ index: 2 }),
    });
    await settle();
    const valueAfterSwitch =
        getRequiredElement<HTMLElement>(host, '[data-row-index="0"] .grid-cell').textContent ?? '';

    check(
        'Row-model switches validate before changing mode, state, or rendered data',
        invalidSourceBlocked &&
            valueAfterFailure === '1' &&
            sortAfterFailure[0]?.direction === 'asc' &&
            valueAfterSwitch === '2' &&
            grid.getSortModel().length === 0,
        {
            invalidSourceBlocked,
            valueAfterFailure,
            sortAfterFailure: sortAfterFailure[0]?.direction ?? '',
            valueAfterSwitch,
            sortCountAfterSwitch: grid.getSortModel().length,
        },
    );

    grid.destroy();
    host.remove();
}

function createFilterRows(count: number): readonly FilterTestRow[] {
    return Array.from({ length: count }, (_, index) => ({
        index,
        group: index % 2 === 0 ? 'alpha' : 'beta',
        score: index * 10,
        label: index === 17 || index === 18 ? `Blue ${index}` : `Red ${index}`,
    }));
}

async function verifyFilteringPipelineAndEvents(): Promise<void> {
    const host = createHost(540, 150);
    const diagnostics: GridRenderDiagnostics[] = [];
    const events: string[] = [];
    const rowCounts: number[] = [];
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 150, cellDataType: 'number', isFilterable: true },
            { key: 'group', width: 150, cellDataType: 'text', isFilterable: true },
            {
                key: 'score',
                width: 170,
                cellDataType: 'number',
                isFilterable: true,
                isSortable: true,
            },
            { key: 'label', width: 180, cellDataType: 'text', isFilterable: true },
        ],
        rowData: createFilterRows(20),
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
        onFilterChanged: (event): void => {
            events.push(event.type);
        },
        onSortChanged: (event): void => {
            events.push(event.type);
        },
        onStateChanged: (event): void => {
            events.push(event.type);
        },
        onModelUpdated: (event): void => {
            events.push(event.type);
            rowCounts.push(event.rowCount);
        },
    });
    await settle();

    const initialFrame = getLastDiagnostic(diagnostics);
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    viewport.scrollTop = 168;
    viewport.scrollLeft = 70;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    grid.setFilterModel({
        score: { type: 'number', operator: 'greaterThanOrEqual', value: 170 },
    });
    await settle();
    const filterOrder = getDisplayedSourceOrder(host);
    const scrollAfterFilter = `${viewport.scrollTop},${viewport.scrollLeft}`;

    grid.setQuickFilter('  BLUE  ');
    await settle();
    const quickOrder = getDisplayedSourceOrder(host);

    grid.setSortModel([{ colId: 'score', direction: 'desc' }]);
    await settle();
    const sortedOrder = getDisplayedSourceOrder(host);
    const state = grid.getState();
    const finalFrame = getLastDiagnostic(diagnostics);

    check(
        'Filtering API composes column, quick, and sort stages atomically',
        filterOrder === '17,18,19' &&
            quickOrder === '17,18' &&
            sortedOrder === '18,17' &&
            events.join(',') ===
                'filterChanged,stateChanged,modelUpdated,' +
                    'filterChanged,stateChanged,modelUpdated,' +
                    'sortChanged,stateChanged,modelUpdated' &&
            rowCounts.join(',') === '3,2,2' &&
            state.quickFilter === 'BLUE' &&
            state.sort[0]?.direction === 'desc' &&
            Object.isFrozen(state) &&
            Object.isFrozen(state.filters) &&
            Object.isFrozen(state.filters.score) &&
            JSON.parse(JSON.stringify(state)).filters.score.value === 170 &&
            scrollAfterFilter === '0,70' &&
            finalFrame.dom.allocatedRows === initialFrame.dom.allocatedRows &&
            finalFrame.dom.allocatedCells === initialFrame.dom.allocatedCells,
        {
            filterOrder,
            quickOrder,
            sortedOrder,
            events: events.join(','),
            rowCounts: rowCounts.join(','),
            quickFilter: state.quickFilter,
            scrollAfterFilter,
            initialRows: initialFrame.dom.allocatedRows,
            finalRows: finalFrame.dom.allocatedRows,
            initialCells: initialFrame.dom.allocatedCells,
            finalCells: finalFrame.dom.allocatedCells,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyFilteringDataLifecycle(): Promise<void> {
    const host = createHost(500, 140);
    let threshold = 10;
    const rowCounts: number[] = [];
    const rows = (count: number): readonly FilterTestRow[] =>
        Array.from({ length: count }, (_, index) => ({
            index,
            group: 'group',
            score: index,
            label: `Row ${index}`,
        }));
    const activeFilter = {
        score: { type: 'number' as const, operator: 'greaterThan' as const, value: 0 },
    };
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 150 },
            {
                key: 'score',
                width: 170,
                cellDataType: 'number',
                isFilterable: true,
                isSortable: true,
                filterPredicate: ({ value }): boolean => Number(value) > threshold,
            },
            { key: 'label', width: 300 },
        ],
        rowData: rows(40),
        initialState: {
            version: 1,
            filters: activeFilter,
            sort: [{ colId: 'score', direction: 'desc' }],
        },
        onModelUpdated: (event): void => {
            rowCounts.push(event.rowCount);
        },
    });
    await settle();
    const initialFirst = getDisplayedSourceOrder(host).split(',')[0] ?? '';

    grid.setRowData(rows(50));
    await settle();
    const replacedFirst = getDisplayedSourceOrder(host).split(',')[0] ?? '';

    grid.setFilterModel({});
    await settle();
    const clearedFirst = getDisplayedSourceOrder(host).split(',')[0] ?? '';

    grid.setFilterModel(activeFilter);
    await settle();
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    viewport.scrollTop = 112;
    viewport.scrollLeft = 50;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    const countBeforeExternalChange = rowCounts.at(-1) ?? -1;

    threshold = 30;
    const countWithoutRefresh = rowCounts.at(-1) ?? -1;
    grid.refreshRows();
    await settle();
    const countAfterRefresh = rowCounts.at(-1) ?? -1;

    check(
        'Filtering reapplies on initial state, row replacement, clear, and refresh',
        initialFirst === '39' &&
            replacedFirst === '49' &&
            clearedFirst === '49' &&
            rowCounts.slice(0, 3).join(',') === '39,50,39' &&
            countBeforeExternalChange === 39 &&
            countWithoutRefresh === 39 &&
            countAfterRefresh === 19 &&
            viewport.scrollTop === 112 &&
            viewport.scrollLeft === 50,
        {
            initialFirst,
            replacedFirst,
            clearedFirst,
            rowCounts: rowCounts.join(','),
            countBeforeExternalChange,
            countWithoutRefresh,
            countAfterRefresh,
            scrollTop: viewport.scrollTop,
            scrollLeft: viewport.scrollLeft,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyApiPagination(): Promise<void> {
    const host = createHost(360, 150);
    const diagnostics: GridRenderDiagnostics[] = [];
    const events: string[] = [];
    const modelCounts: string[] = [];
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 180, cellDataType: 'number' },
            { key: 'group', width: 180, cellDataType: 'text', isFilterable: true },
            {
                key: 'score',
                width: 180,
                cellDataType: 'number',
                isSortable: true,
            },
        ],
        rowData: createFilterRows(12),
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
        onSortChanged: (event): void => {
            events.push(event.type);
        },
        onFilterChanged: (event): void => {
            events.push(event.type);
        },
        onPaginationChanged: (event): void => {
            events.push(event.type);
        },
        onStateChanged: (event): void => {
            events.push(event.type);
        },
        onModelUpdated: (event): void => {
            events.push(event.type);
            modelCounts.push(`${event.rowCount}:${event.totalRowCount}`);
        },
    });
    await settle();
    const initialFrame = getLastDiagnostic(diagnostics);

    grid.applyState({
        version: 1,
        filters: {
            group: { type: 'text', operator: 'equals', value: 'alpha' },
        },
        sort: [{ colId: 'score', direction: 'desc' }],
        pagination: { enabled: true, page: 1, pageSize: 2 },
    });
    await settle();

    const state = grid.getState();
    const finalFrame = getLastDiagnostic(diagnostics);
    const footer = getRequiredElement<HTMLElement>(host, '.grid-footer');
    const pageLabel = getRequiredElement<HTMLElement>(footer, '.grid-pagination-page');
    const rangeLabel = getRequiredElement<HTMLElement>(footer, '.grid-pagination-range');

    check(
        'API pagination projects filtered and sorted rows through one retained view',
        getDisplayedSourceOrder(host) === '6,4' &&
            state.pagination.page === 1 &&
            pageLabel.textContent === 'Page 2 of 3' &&
            rangeLabel.textContent === 'Rows 3-4 of 6' &&
            events.join(',') ===
                'sortChanged,filterChanged,paginationChanged,stateChanged,modelUpdated' &&
            modelCounts.join(',') === '2:6' &&
            host.querySelectorAll('.grid-row').length === initialFrame.dom.allocatedRows &&
            host.querySelectorAll('.grid-cell').length === initialFrame.dom.allocatedCells &&
            finalFrame.dom.allocatedRows === initialFrame.dom.allocatedRows &&
            finalFrame.dom.allocatedCells === initialFrame.dom.allocatedCells &&
            getRequiredElement<HTMLElement>(host, '.grid-body-content').style.height === '52px',
        {
            sourceOrder: getDisplayedSourceOrder(host),
            page: state.pagination.page,
            pageLabel: pageLabel.textContent ?? '',
            rangeLabel: rangeLabel.textContent ?? '',
            events: events.join(','),
            modelCounts: modelCounts.join(','),
            initialRows: initialFrame.dom.allocatedRows,
            finalRows: finalFrame.dom.allocatedRows,
            canvasHeight: getRequiredElement<HTMLElement>(host, '.grid-body-content').style.height,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyPaginationFooter(): Promise<void> {
    const host = createHost(320, 110);
    const eventLog: string[] = [];
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ key: 'index', width: 360 }],
        rowData: Array.from({ length: 9 }, (_, index) => ({ index })),
        initialState: {
            version: 1,
            pagination: { enabled: true, page: 1, pageSize: 3 },
        },
        onPaginationChanged: (event): void => {
            eventLog.push(`${event.type}:${event.source}:${event.transactionVersion}`);
        },
        onStateChanged: (event): void => {
            eventLog.push(`${event.type}:${event.source}:${event.transactionVersion}`);
        },
        onModelUpdated: (event): void => {
            eventLog.push(`${event.type}:${event.source}:${event.transactionVersion}`);
        },
    });
    await settle();

    const footer = getRequiredElement<HTMLElement>(host, '.grid-footer');
    const footerWrapper = getRequiredElement<HTMLElement>(host, '.grid-footer-wrapper');
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const first = getRequiredElement<HTMLButtonElement>(footer, '[data-pagination-action="first"]');
    const previous = getRequiredElement<HTMLButtonElement>(
        footer,
        '[data-pagination-action="previous"]',
    );
    const next = getRequiredElement<HTMLButtonElement>(footer, '[data-pagination-action="next"]');
    const last = getRequiredElement<HTMLButtonElement>(footer, '[data-pagination-action="last"]');
    const pageSize = getRequiredElement<HTMLSelectElement>(footer, '.grid-pagination-page-size');
    const initialOptions = Array.from(pageSize.options, (option) => option.value).join(',');
    const hostRect = host.getBoundingClientRect();
    const footerRect = footer.getBoundingClientRect();
    const footerFitsHost =
        footerWrapper.scrollWidth <= footerWrapper.clientWidth &&
        footer.scrollWidth <= footer.clientWidth &&
        footerRect.left >= hostRect.left &&
        footerRect.right <= hostRect.right;
    const footerMutations: MutationRecord[] = [];
    const footerObserver = new MutationObserver((records) => footerMutations.push(...records));
    footerObserver.observe(footerWrapper, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
    });
    grid.refreshRows();
    await settle();
    footerObserver.disconnect();
    eventLog.length = 0;

    viewport.scrollTop = 30;
    viewport.scrollLeft = 40;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    first.click();
    await settle();
    const afterFirst = `${grid.getPaginationState().page}:${viewport.scrollTop}:${viewport.scrollLeft}`;
    const eventsAfterFirst = eventLog.length;
    previous.click();
    await settle();
    const disabledWasNoOp = eventLog.length === eventsAfterFirst;

    last.click();
    await settle();
    const lastBoundary = grid.getPaginationState().page === 2 && next.disabled && last.disabled;
    previous.click();
    await settle();
    next.click();
    await settle();

    pageSize.value = '25';
    pageSize.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const pageLabel = getRequiredElement<HTMLElement>(footer, '.grid-pagination-page');
    const rangeLabel = getRequiredElement<HTMLElement>(footer, '.grid-pagination-range');
    const transactionGroups = eventLog.reduce<Record<string, number>>((groups, item) => {
        const transaction = item.split(':')[2] ?? '';
        groups[transaction] = (groups[transaction] ?? 0) + 1;
        return groups;
    }, {});
    const eventOrderIsStable = Object.keys(transactionGroups).every(
        (transaction) =>
            eventLog
                .filter((item) => item.endsWith(`:${transaction}`))
                .map((item) => item.split(':')[0])
                .join(',') === 'paginationChanged,stateChanged,modelUpdated',
    );

    check(
        'Pagination footer delegates navigation and page-size changes atomically',
        initialOptions === '3,25,50,100,250' &&
            footerFitsHost &&
            footerMutations.length === 0 &&
            afterFirst === '0:0:40' &&
            first.disabled &&
            previous.disabled &&
            disabledWasNoOp &&
            lastBoundary &&
            grid.getPaginationState().page === 0 &&
            grid.getPaginationState().pageSize === 25 &&
            pageLabel.textContent === 'Page 1 of 1' &&
            rangeLabel.textContent === 'Rows 1-9 of 9' &&
            Object.values(transactionGroups).every((count) => count === 3) &&
            eventOrderIsStable &&
            eventLog.every((item) => item.includes(':ui:')),
        {
            initialOptions,
            footerFitsHost,
            footerMutations: footerMutations.length,
            footerClientWidth: footer.clientWidth,
            footerScrollWidth: footer.scrollWidth,
            afterFirst,
            disabledWasNoOp,
            lastBoundary,
            finalPage: grid.getPaginationState().page,
            finalPageSize: grid.getPaginationState().pageSize,
            pageLabel: pageLabel.textContent ?? '',
            rangeLabel: rangeLabel.textContent ?? '',
            events: eventLog.join(','),
            atomicTransactions: Object.values(transactionGroups).every((count) => count === 3),
            eventOrderIsStable,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyPaginationClampAndModes(): Promise<void> {
    const host = createHost(360, 140);
    const diagnostics: GridRenderDiagnostics[] = [];
    const events: string[] = [];
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 180 },
            { key: 'group', width: 180, cellDataType: 'text', isFilterable: true },
            {
                key: 'score',
                width: 180,
                cellDataType: 'number',
                isSortable: true,
                isFilterable: true,
            },
        ],
        rowData: createFilterRows(30),
        initialState: {
            version: 1,
            pagination: { enabled: true, page: 2, pageSize: 10 },
        },
        diagnostics: {
            onFrame: (frame): void => {
                diagnostics.push(frame);
            },
        },
        onFilterChanged: (event): void => {
            events.push(event.type);
        },
        onSortChanged: (event): void => {
            events.push(event.type);
        },
        onPaginationChanged: (event): void => {
            events.push(event.type);
        },
        onStateChanged: (event): void => {
            events.push(event.type);
        },
        onModelUpdated: (event): void => {
            events.push(`${event.type}:${event.rowCount}:${event.totalRowCount}`);
        },
    });
    await settle();
    const initialPool = getLastDiagnostic(diagnostics).dom;
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    viewport.scrollTop = 100;
    viewport.scrollLeft = 60;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();

    grid.setFilterModel({
        group: { type: 'text', operator: 'equals', value: 'alpha' },
    });
    await settle();
    const clampState = grid.getPaginationState();
    const clampScroll = `${viewport.scrollTop}:${viewport.scrollLeft}`;
    const clampEvents = events.splice(0).join(',');

    grid.setFilterModel({});
    await settle();
    const clearPage = grid.getPaginationState().page;
    grid.setSortModel([{ colId: 'score', direction: 'desc' }]);
    await settle();
    const sortPage = grid.getPaginationState().page;
    events.splice(0);

    grid.setPaginationState({ enabled: true, page: 2, pageSize: 10 });
    events.splice(0);
    grid.setRowData(createFilterRows(12));
    await settle();
    const dataClampEvents = events.splice(0).join(',');
    const dataClampPage = grid.getPaginationState().page;
    const canvasHeight = getRequiredElement<HTMLElement>(host, '.grid-body-content').style.height;

    const eventCountBeforeNoOp = events.length;
    const frameCountBeforeNoOp = diagnostics.length;
    const scrollBeforeNoOp = `${viewport.scrollTop}:${viewport.scrollLeft}`;
    grid.setPaginationState({ enabled: true, page: 99, pageSize: 10 });
    await settle();
    const noOpPreserved =
        events.length === eventCountBeforeNoOp &&
        diagnostics.length === frameCountBeforeNoOp &&
        `${viewport.scrollTop}:${viewport.scrollLeft}` === scrollBeforeNoOp;

    grid.setFilterModel({
        score: { type: 'number', operator: 'greaterThan', value: 999 },
    });
    await settle();
    const footer = getRequiredElement<HTMLElement>(host, '.grid-footer');
    const emptyState =
        grid.getPaginationState().page === 0 &&
        getRequiredElement<HTMLElement>(footer, '.grid-pagination-page').textContent ===
            'Page 1 of 1' &&
        getRequiredElement<HTMLElement>(footer, '.grid-pagination-range').textContent === '0 rows';

    grid.setRowSource({
        getRowCount: (): number => 1,
        getRow: (): FilterTestRow => ({
            index: 7,
            group: 'direct',
            score: 7,
            label: 'direct',
        }),
    });
    await settle();
    const directState = grid.getState();
    const directEventCount = events.length;
    let directPaginationRejected = false;
    try {
        grid.setPaginationState({ enabled: true, page: 0, pageSize: 25 });
    } catch {
        directPaginationRejected = true;
    }
    await settle();
    const finalPool = getLastDiagnostic(diagnostics).dom;
    // Hiding/wrapping the footer resizes the viewport; capacity follows its largest height.
    const maximumRowCapacity =
        Math.ceil(Math.max(...diagnostics.map((frame) => frame.viewport.height)) / 26) + 17;

    check(
        'Pagination clamps atomically and preserves no-op and direct-mode invariants',
        clampState.page === 1 &&
            clampScroll === '0:60' &&
            clampEvents === 'filterChanged,paginationChanged,stateChanged,modelUpdated:5:15' &&
            clearPage === 1 &&
            sortPage === 1 &&
            dataClampPage === 1 &&
            dataClampEvents === 'paginationChanged,stateChanged,modelUpdated:2:12' &&
            canvasHeight === '52px' &&
            noOpPreserved &&
            emptyState &&
            !directState.pagination.enabled &&
            directState.pagination.page === 0 &&
            directState.pagination.pageSize === 100 &&
            directPaginationRejected &&
            events.length === directEventCount &&
            finalPool.allocatedRows <= maximumRowCapacity &&
            finalPool.allocatedCells <= maximumRowCapacity * 3,
        {
            clampPage: clampState.page,
            clampScroll,
            clampEvents,
            clearPage,
            sortPage,
            dataClampPage,
            dataClampEvents,
            canvasHeight,
            noOpPreserved,
            emptyState,
            directPaginationEnabled: directState.pagination.enabled,
            directPaginationRejected,
            initialRows: initialPool.allocatedRows,
            finalRows: finalPool.allocatedRows,
            maximumRowCapacity,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyFilterFailuresAreAtomic(): Promise<void> {
    const host = createHost(480, 140);
    type FailureMode =
        | 'idle'
        | 'predicateThrow'
        | 'predicateNonBoolean'
        | 'valueGetter'
        | 'formatter'
        | 'quickText'
        | 'incompatible'
        | 'setFilterModel'
        | 'setQuickFilter'
        | 'refreshRows'
        | 'destroy';
    let mode: FailureMode = 'idle';
    let errorCount = 0;
    let mutationEventCount = 0;
    const errorOperations: string[] = [];
    const errorVersions: string[] = [];
    const rows = createFilterRows(30);
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 140 },
            {
                key: 'score',
                width: 170,
                cellDataType: 'number',
                isFilterable: true,
                valueGetter: ({ data }): unknown => {
                    if (mode === 'valueGetter') throw new Error('value getter failed');
                    if (mode === 'incompatible') return 'not a number';
                    return data.score;
                },
                formatter: ({ value }): string => {
                    if (mode === 'formatter') throw new Error('formatter failed');
                    return String(value);
                },
                quickFilterTextGetter: ({ formattedValue }): string => {
                    if (mode === 'quickText') throw new Error('quick text failed');
                    return formattedValue;
                },
                filterPredicate: (): boolean => {
                    if (mode === 'predicateThrow') throw new Error('predicate failed');
                    if (mode === 'predicateNonBoolean') {
                        return 'invalid' as unknown as boolean;
                    }
                    if (mode === 'setFilterModel') grid.setFilterModel({});
                    if (mode === 'setQuickFilter') grid.setQuickFilter('nested');
                    if (mode === 'refreshRows') grid.refreshRows();
                    if (mode === 'destroy') grid.destroy();
                    return true;
                },
            },
            { key: 'label', width: 260 },
        ],
        rowData: rows,
        onError: (event): void => {
            errorCount++;
            errorOperations.push(event.operation ?? '');
            errorVersions.push(`${event.transactionVersion}:${event.modelVersion}`);
        },
        onFilterChanged: (): void => {
            mutationEventCount++;
        },
        onStateChanged: (): void => {
            mutationEventCount++;
        },
        onModelUpdated: (): void => {
            mutationEventCount++;
        },
    });
    await settle();
    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    viewport.scrollTop = 140;
    viewport.scrollLeft = 30;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    const expectedState = JSON.stringify(grid.getState());
    const expectedOrder = getDisplayedSourceOrder(host);
    const expectedScroll = `${viewport.scrollTop},${viewport.scrollLeft}`;
    const failures: FailureMode[] = [
        'predicateThrow',
        'predicateNonBoolean',
        'valueGetter',
        'formatter',
        'quickText',
        'incompatible',
        'setFilterModel',
        'setQuickFilter',
        'refreshRows',
        'destroy',
    ];
    let allRejectedAtomically = true;

    for (const [index, failureMode] of failures.entries()) {
        mode = failureMode;
        let threw = false;
        try {
            if (
                failureMode === 'valueGetter' ||
                failureMode === 'formatter' ||
                failureMode === 'quickText' ||
                failureMode === 'incompatible'
            ) {
                grid.setQuickFilter(`failure-${index}`);
            } else {
                grid.setFilterModel({
                    score: { type: 'number', operator: 'greaterThan', value: 10 },
                });
            }
        } catch {
            threw = true;
        }
        await settle();
        allRejectedAtomically =
            allRejectedAtomically &&
            threw &&
            errorCount === index + 1 &&
            mutationEventCount === 0 &&
            JSON.stringify(grid.getState()) === expectedState &&
            getDisplayedSourceOrder(host) === expectedOrder &&
            `${viewport.scrollTop},${viewport.scrollLeft}` === expectedScroll;
    }
    mode = 'idle';

    check(
        'Filter callback, type, and reentrancy failures are fully atomic',
        allRejectedAtomically &&
            errorOperations.every((operation) => operation === 'filter') &&
            errorVersions.every((version) => version === '0:0'),
        {
            allRejectedAtomically,
            errorCount,
            mutationEventCount,
            errorOperations: errorOperations.join(','),
            errorVersions: errorVersions.join(','),
            statePreserved: JSON.stringify(grid.getState()) === expectedState,
            orderPreserved: getDisplayedSourceOrder(host) === expectedOrder,
            scrollPreserved: `${viewport.scrollTop},${viewport.scrollLeft}` === expectedScroll,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyFilterOverlaysAndDirectMode(): Promise<void> {
    const host = createHost(420, 150);
    let modelUpdateCount = 0;
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 120 },
            {
                key: 'score',
                width: 140,
                cellDataType: 'number',
                isFilterable: true,
            },
            { key: 'label', width: 200, cellDataType: 'text', isFilterable: false },
        ],
        rowData: [],
        onModelUpdated: (): void => {
            modelUpdateCount++;
        },
    });
    await settle();
    const overlay = getRequiredElement<HTMLElement>(host, '.grid-overlay-wrapper');
    const emptyText = overlay.textContent?.trim() ?? '';

    grid.setRowData([
        { index: 0, group: 'a', score: 1, label: 'one' },
        { index: 1, group: 'b', score: 2, label: 'two' },
    ]);
    grid.setFilterModel({
        score: { type: 'number', operator: 'greaterThan', value: 100 },
    });
    await settle();
    const noMatchText = overlay.textContent?.trim() ?? '';
    const noMatchVisible = overlay.classList.contains('visible');

    grid.setFilterModel({});
    await settle();
    const clearHidesOverlay = !overlay.classList.contains('visible');
    const validationEvents = modelUpdateCount;
    let nonFilterableRejected = false;
    let incompatibleRejected = false;
    try {
        grid.setFilterModel({
            label: { type: 'text', operator: 'contains', value: 'one' },
        });
    } catch {
        nonFilterableRejected = true;
    }
    try {
        grid.setFilterModel({
            score: { type: 'text', operator: 'contains', value: '1' },
        });
    } catch {
        incompatibleRejected = true;
    }

    grid.setRowSource({
        getRowCount: (): number => 1,
        getRow: (): FilterTestRow => ({
            index: 7,
            group: 'direct',
            score: 7,
            label: 'direct',
        }),
    });
    await settle();
    const eventsBeforeDirectFailures = modelUpdateCount;
    const stateBeforeDirectFailures = JSON.stringify(grid.getState());
    let directFilterRejected = false;
    let directQuickRejected = false;
    try {
        grid.setFilterModel({
            score: { type: 'number', operator: 'equals', value: 7 },
        });
    } catch {
        directFilterRejected = true;
    }
    try {
        grid.setQuickFilter('direct');
    } catch {
        directQuickRejected = true;
    }
    await settle();

    check(
        'Filter overlays distinguish source emptiness and reject direct-mode state',
        emptyText === 'No rows to display' &&
            noMatchText === 'No matching rows' &&
            noMatchVisible &&
            clearHidesOverlay &&
            nonFilterableRejected &&
            incompatibleRejected &&
            modelUpdateCount === eventsBeforeDirectFailures &&
            validationEvents === 3 &&
            directFilterRejected &&
            directQuickRejected &&
            JSON.stringify(grid.getState()) === stateBeforeDirectFailures &&
            getDisplayedSourceOrder(host) === '0',
        {
            emptyText,
            noMatchText,
            noMatchVisible,
            clearHidesOverlay,
            nonFilterableRejected,
            incompatibleRejected,
            validationEvents,
            eventsBeforeDirectFailures,
            finalModelUpdateCount: modelUpdateCount,
            directFilterRejected,
            directQuickRejected,
            directStatePreserved: JSON.stringify(grid.getState()) === stateBeforeDirectFailures,
        },
    );

    grid.destroy();
    host.remove();
}

async function verifyOverlayRendererLifecycle(): Promise<void> {
    const host = createHost(420, 150);
    const grid = new Grid<FilterTestRow>({
        container: host,
        columnDefs: [
            { key: 'index', width: 120 },
            { key: 'group', width: 140, cellDataType: 'text', isFilterable: true },
        ],
        rowData: [],
        initialState: {
            version: 1,
            pagination: { enabled: true, page: 0, pageSize: 2 },
        },
    });
    await settle();

    const wrapper = getRequiredElement<HTMLElement>(host, '.grid-overlay-wrapper');
    const noRows = getRequiredElement<HTMLElement>(host, '.grid-overlay-no-rows');
    const loading = getRequiredElement<HTMLElement>(host, '.grid-overlay-loading');
    const emptyState =
        wrapper.classList.contains('visible') &&
        wrapper.dataset.overlayState === 'empty' &&
        noRows.textContent === 'No rows to display' &&
        noRows.getAttribute('role') === 'status' &&
        noRows.getAttribute('aria-live') === 'polite' &&
        loading.textContent === '' &&
        !loading.hasAttribute('role') &&
        !loading.hasAttribute('aria-live');

    grid.setRowData([
        { index: 0, group: 'alpha', score: 0, label: 'Zero' },
        { index: 1, group: 'beta', score: 1, label: 'One' },
        { index: 2, group: 'alpha', score: 2, label: 'Two' },
    ]);
    grid.setFilterModel({
        group: { type: 'text', operator: 'equals', value: 'missing' },
    });
    await settle();
    const noMatchState =
        wrapper.classList.contains('visible') &&
        wrapper.dataset.overlayState === 'noMatch' &&
        noRows.textContent === 'No matching rows' &&
        loading.textContent === '';

    grid.setFilterModel({});
    grid.setPaginationState({ enabled: true, page: 1, pageSize: 2 });
    await settle();
    const hiddenOnShortPage =
        getDisplayedSourceOrder(host) === '2' &&
        !wrapper.classList.contains('visible') &&
        wrapper.dataset.overlayState === 'hidden' &&
        noRows.textContent === '' &&
        loading.textContent === '' &&
        !noRows.hasAttribute('role') &&
        !noRows.hasAttribute('aria-live');

    check(
        'Overlay renderer binds semantic state and clears inactive slots',
        emptyState && noMatchState && hiddenOnShortPage,
        {
            emptyState,
            noMatchState,
            hiddenOnShortPage,
            finalOverlayState: wrapper.dataset.overlayState ?? '',
            finalSourceOrder: getDisplayedSourceOrder(host),
            noRowsText: noRows.textContent ?? '',
            loadingText: loading.textContent ?? '',
        },
    );

    grid.destroy();
    host.remove();
}

function verifyCrossRealmContainer(): void {
    const iframe = document.createElement('iframe');
    fixture.appendChild(iframe);
    const frameDocument = iframe.contentDocument;
    if (!frameDocument) throw new Error('Expected same-origin iframe document');
    const container = frameDocument.createElement('div');
    // This is a realm-acceptance check; CSS and explicit host dimensions remain required.
    for (const stylesheet of document.querySelectorAll('style, link[rel="stylesheet"]'))
        frameDocument.head.appendChild(frameDocument.importNode(stylesheet, true));
    container.style.width = '280px';
    container.style.height = '140px';
    frameDocument.body.appendChild(container);

    const grid = new Grid<TestRow>({
        container,
        columnDefs: [{ key: 'index', width: 100 }],
        rowData: [{ index: 1 }],
    });
    const rootCreated = container.querySelector('.grid-container') !== null;
    grid.destroy();
    const cleanedUp = container.childElementCount === 0;

    check('Grid accepts a container from another same-origin realm', rootCreated && cleanedUp, {
        rootCreated,
        cleanedUp,
    });
    iframe.remove();
}

async function verifyComputedDefinitions(): Promise<void> {
    const host = createHost(400, 240);
    const grid = new Grid<TestRow>({
        container: host,
        defaultColDef: { width: 110, isSortable: true, isFilterable: true },
        columnDefs: [
            {
                colId: 'computed',
                cellDataType: 'number',
                valueGetter: ({ data }): number => data.index * 2,
            },
        ],
        rowData: [{ index: 3 }, { index: 1 }, { index: 2 }],
    });
    grid.setSortModel([{ colId: 'computed', direction: 'asc' }]);
    grid.setFilterModel({ computed: { type: 'number', operator: 'greaterThan', value: 2 } });
    await settle();
    const clientValues = Array.from(host.querySelectorAll<HTMLElement>('.grid-row[data-row-index]'))
        .sort((a, b) => Number(a.dataset.rowIndex) - Number(b.dataset.rowIndex))
        .map((row) => row.querySelector('.grid-cell[data-column-index]')?.textContent)
        .join(',');
    const header = host.querySelector<HTMLElement>('.grid-header-cell[data-column-index]');
    const defaultsApplied =
        header?.textContent?.includes('computed') === true && header.style.width === '110px';
    grid.destroy();
    const direct = new Grid<TestRow>({
        container: host,
        columnDefs: [{ colId: 'computed', valueGetter: ({ data }): number => data.index * 2 }],
        rowSource: { getRowCount: (): number => 1, getRow: (): TestRow => ({ index: 4 }) },
    });
    await settle();
    const directValue = host.querySelector('.grid-cell[data-column-index]')?.textContent;
    direct.destroy();
    let rejected = 0;
    for (const columns of [
        [{ colId: 'missing' }],
        [{ key: 'index', width: 20 }],
        [{ colId: 'computed', valueGetter: 42 }],
        [null],
    ]) {
        try {
            new Grid<TestRow>({
                container: host,
                columnDefs: columns as unknown as ColumnDef<TestRow>[],
                rowData: [],
            });
        } catch {
            if (host.querySelector('.grid-container') === null) rejected++;
        }
    }
    check(
        'Computed definitions, shared defaults and pre-DOM validation preserve client/direct behavior',
        clientValues === '4,6' && defaultsApplied && directValue === '8' && rejected === 4,
        { clientValues, defaultsApplied, directValue: directValue ?? '', rejected },
    );
    host.remove();
}

async function run(): Promise<void> {
    try {
        verifyRowPoolOwnership();
        verifyHeaderPoolOwnership();
        await verifyLargeGrid();
        await verifyMaterializedRows();
        await verifyCombinedClientStress();
        await verifyDeepScrollDataShrink();
        await verifyCustomRowHeight();
        await verifyDataUpdates();
        await verifyPublicStateAndEvents();
        verifyEventMutationReentrancy();
        verifyInitialValueErrorContainment();
        verifyRenderErrorListenerIsolation();
        verifyFormatterFailureClearsAndRecoversCell();
        verifyDestroyPreservesHostContent();
        await verifyScheduledValueErrorsAreContained();
        await verifyApiSorting();
        await verifySortFailureIsAtomic();
        await verifyHeaderSorting();
        verifyDisplayMappingRendering();
        await verifyAtomicRowModelSwitching();
        await verifyFilteringPipelineAndEvents();
        await verifyFilteringDataLifecycle();
        await verifyApiPagination();
        await verifyPaginationFooter();
        await verifyPaginationClampAndModes();
        await verifyFilterFailuresAreAtomic();
        await verifyFilterOverlaysAndDirectMode();
        await verifyOverlayRendererLifecycle();
        verifyCrossRealmContainer();
        await verifyComputedDefinitions();
        await verifyPhaseTwoBaseline();
        await verifyRepeatedLifecycle();
    } catch (error) {
        check('Verification runtime', false, {
            error: error instanceof Error ? error.message : String(error),
        });
    }

    const passed = results.every((result) => result.passed);
    resultsElement.textContent = JSON.stringify({ passed, results }, null, 2);
    document.title = passed ? 'PASS - NextGrid Regression' : 'FAIL - NextGrid Regression';
}

void run();
