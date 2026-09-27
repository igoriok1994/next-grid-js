import { Grid } from '../../src';
import type { GridRenderDiagnostics } from '../../src';
import { ColumnModel } from '../../src/core/ColumnModel';
import { HeaderRenderer } from '../../src/core/HeaderRenderer';
import { ArrayRowSource, RowModel } from '../../src/core/RowModel';
import { RowPool } from '../../src/core/RowPool';
import { RowRenderer } from '../../src/core/RowRenderer';
import { ValueService } from '../../src/core/ValueService';
import '../../src/styles/grid.scss';
import { createPhase2Rows } from '../fixtures/phase2Rows';
import type { Phase2Row } from '../fixtures/phase2Rows';

interface TestRow extends Record<string, unknown> {
    index: number;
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
    row.rowIndex = 4;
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
    recycledRow.rowIndex = 5;
    const recycledCell = pool.acquireCell(recycledRow, 8);
    const stateWasReset =
        recycledRow === row &&
        recycledCell === cell &&
        recycledCell.element.className === 'grid-cell' &&
        recycledCell.element.style.color === '' &&
        recycledCell.element.textContent === '' &&
        recycledCell.rowIndex === -1 &&
        recycledCell.dataVersion === -1 &&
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
        })),
    );
    const renderer = new HeaderRenderer(model, headerRow);
    renderer.ensureCapacity(3);
    renderer.render({ first: 0, last: 2 });

    const retainedOne = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="1"]');
    const retainedTwo = getRequiredElement<HTMLElement>(headerRow, '[data-column-index="2"]');
    const repeatedWrites = renderer.render({ first: 0, last: 2 }).bindingWrites;
    const shiftedWrites = renderer.render({ first: 1, last: 3 }).bindingWrites;

    check(
        'Header pool preserves retained bindings and reuses bounded slots',
        repeatedWrites === 0 &&
            shiftedWrites === 2 &&
            renderer.getCapacity() === 3 &&
            renderer.getActiveCellCount() === 3 &&
            headerRow.querySelector('[data-column-index="1"]') === retainedOne &&
            headerRow.querySelector('[data-column-index="2"]') === retainedTwo &&
            headerRow.querySelector('[data-column-index="3"]') !== null,
        {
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
        stableRender.frame > frameBeforeStableRender &&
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

async function verifyRepeatedLifecycle(): Promise<void> {
    const originalResizeObserver = window.ResizeObserver;
    const originalRequestAnimationFrame = window.requestAnimationFrame;
    const originalCancelAnimationFrame = window.cancelAnimationFrame;
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    const originalRemoveEventListener = EventTarget.prototype.removeEventListener;
    const observers: Array<{ disconnected: boolean }> = [];
    let scrollListenersAdded = 0;
    let scrollListenersRemoved = 0;
    let animationFramesRequested = 0;
    let animationFramesCancelled = 0;
    let diagnosticFrames = 0;
    let cleanCycles = 0;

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
            originalRemoveEventListener.call(this, type, callback, options);
        };

        for (let cycle = 0; cycle < 10; cycle++) {
            const host = createHost(320, 180);
            const grid = new Grid<TestRow>({
                container: host,
                columnDefs: [{ key: 'index', width: 100 }],
                rowData: [{ index: cycle }],
                diagnostics: {
                    onFrame: (): void => {
                        diagnosticFrames++;
                    },
                },
            });
            grid.destroy();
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
            observers.length === 10 &&
            observers.every((observer) => observer.disconnected) &&
            scrollListenersAdded === 10 &&
            scrollListenersRemoved === 10 &&
            animationFramesRequested === 10 &&
            animationFramesCancelled === 10 &&
            diagnosticFrames === framesAtDestroy,
        {
            cleanCycles,
            observers: observers.length,
            disconnectedObservers: observers.filter((observer) => observer.disconnected).length,
            scrollListenersAdded,
            scrollListenersRemoved,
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
            { key: 'index', colId: 'raw', width: 120 },
            {
                key: 'index',
                colId: 'display',
                name: 'Display index',
                width: 140,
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

function verifyValueErrorLifecycle(): void {
    const host = createHost(400, 220);
    let errorOperation = '';
    let errorColumn = '';
    let errorSourceIndex = -1;
    let thrownMessage = '';

    try {
        new Grid<TestRow>({
            container: host,
            columnDefs: [{
                key: 'index',
                colId: 'broken-display',
                formatter: (): never => {
                    throw new Error('formatter exploded');
                },
            }],
            rowData: [{ index: 1 }],
            onError: (event): void => {
                errorOperation = event.operation ?? '';
                errorColumn = event.colId ?? '';
                errorSourceIndex = event.sourceIndices?.[0] ?? -1;
            },
        });
    } catch (error) {
        thrownMessage = error instanceof Error ? error.message : String(error);
    }

    check(
        'Value callback errors emit context and clean failed construction',
        errorOperation === 'formatter' &&
            errorColumn === 'broken-display' &&
            errorSourceIndex === 0 &&
            thrownMessage.includes('formatter exploded') &&
            host.childElementCount === 0,
        {
            errorOperation,
            errorColumn,
            errorSourceIndex,
            thrownMessage,
            remainingChildren: host.childElementCount,
        },
    );
    host.remove();
}

function verifyFormatterFailurePreservesContent(): void {
    const bodyContent = document.createElement('div');
    fixture.appendChild(bodyContent);
    let shouldFail = false;
    const columnModel = new ColumnModel<TestRow>([{
        key: 'index',
        formatter: ({ value }): string => {
            if (shouldFail) throw new Error('formatter exploded');
            return `#${String(value)}`;
        },
    }]);
    const rowModel = new RowModel(new ArrayRowSource<TestRow>([{ index: 7 }]));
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
    let errorMessage = '';
    try {
        renderer.render(rowModel, rowRange, columnRange, verticalScroll);
    } catch (error) {
        errorMessage = error instanceof Error ? error.message : String(error);
    }

    check(
        'Formatter failure preserves the last committed cell content',
        contentBeforeFailure === '#7' &&
            cell.textContent === '#7' &&
            errorMessage.includes('formatter exploded'),
        {
            contentBeforeFailure,
            contentAfterFailure: cell.textContent ?? '',
            errorMessage,
        },
    );

    renderer.destroy();
    pool.destroy();
    bodyContent.remove();
}

async function run(): Promise<void> {
    try {
        verifyRowPoolOwnership();
        verifyHeaderPoolOwnership();
        await verifyLargeGrid();
        await verifyMaterializedRows();
        await verifyCustomRowHeight();
        await verifyDataUpdates();
        await verifyPublicStateAndEvents();
        verifyValueErrorLifecycle();
        verifyFormatterFailurePreservesContent();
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
