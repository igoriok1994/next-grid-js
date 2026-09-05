import { Grid } from '../../src/core/Grid';
import '../../src/styles/grid.scss';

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

async function verifyLargeGrid(): Promise<void> {
    const host = createHost(900, 500);
    const columns = Array.from({ length: 1_000 }, (_, columnIndex) => ({
        field: 'index' as const,
        headerName: `Column ${columnIndex}`,
        width: 80 + (columnIndex % 5) * 20,
        valueGetter: (row: TestRow): string => `${row.index}:${columnIndex}`,
    }));
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: columns,
        rowSource: {
            getRowCount: (): number => 1_000_000,
            getRow: (index: number): TestRow => ({ index }),
            getRowId: (row: TestRow): string => String(row.index),
        },
    });

    await settle();

    const viewport = getRequiredElement<HTMLElement>(host, '.grid-body-viewport');
    const headerViewport = getRequiredElement<HTMLElement>(host, '.grid-header-viewport');
    const initialRows = host.querySelectorAll('.grid-row').length;
    const initialCells = host.querySelectorAll('.grid-cell').length;
    const initialHeaders = host.querySelectorAll('.grid-header-cell').length;
    const maximumExpectedRows = Math.ceil(viewport.clientHeight / 40) + 17;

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

    check('Initial range contains the first row',
        host.querySelector('[data-row-index="0"]') !== null,
        { firstRowFound: host.querySelector('[data-row-index="0"]') !== null },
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
    const firstMiddleRow = getRequiredElement<HTMLElement>(
        host,
        '.grid-row[data-row-index]',
    );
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
            initialHeaders === scrolledHeaders,
        { initialRows, scrolledRows, initialCells, scrolledCells, initialHeaders, scrolledHeaders },
    );

    viewport.scrollTop = 0;
    viewport.scrollLeft = 0;
    viewport.dispatchEvent(new Event('scroll'));
    await settle();
    check('Reverse scroll restores the first row without allocation',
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
    check('Resize expands row capacity and preserves logical position',
        resizedRows >= initialRows && resizedLastRow !== null,
        { initialRows, resizedRows, initialCells, resizedCells, finalRowFound: resizedLastRow !== null },
    );

    grid.destroy();
    check('Destroy clears owned DOM', host.childElementCount === 0, {
        remainingChildren: host.childElementCount,
    });
    host.remove();
}

async function verifyRepeatedLifecycle(): Promise<void> {
    let cleanCycles = 0;
    for (let cycle = 0; cycle < 10; cycle++) {
        const host = createHost(320, 180);
        const grid = new Grid<TestRow>({
            container: host,
            columnDefs: [{ field: 'index', width: 100 }],
            rowData: [{ index: cycle }],
        });
        await nextFrame();
        grid.destroy();
        await nextFrame();
        if (host.childElementCount === 0) cleanCycles++;
        host.remove();
    }

    check('Repeated create and destroy cycles release owned DOM', cleanCycles === 10, {
        cleanCycles,
        totalCycles: 10,
    });
}

async function verifyCustomRowHeight(): Promise<void> {
    const host = createHost(400, 300);
    const grid = new Grid<TestRow>({
        container: host,
        columnDefs: [{ field: 'index', width: 120 }],
        rowSource: {
            getRowCount: (): number => 100,
            getRow: (index: number): TestRow => ({ index }),
        },
        rowHeight: 26,
    });

    await settle();

    const first = getRequiredElement<HTMLElement>(host, '[data-row-index="0"]');
    const second = getRequiredElement<HTMLElement>(host, '[data-row-index="1"]');
    const root = getRequiredElement<HTMLElement>(host, '.grid-container');
    check(
        'Custom row height has one JS and CSS geometry',
        first.style.transform.includes('translateY(0px)') &&
            second.style.transform.includes('translateY(26px)') &&
            getComputedStyle(root).getPropertyValue('--next-grid-row-height').trim() === '26px',
        {
            firstTransform: first.style.transform,
            secondTransform: second.style.transform,
            cssRowHeight: getComputedStyle(root)
                .getPropertyValue('--next-grid-row-height')
                .trim(),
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
        columnDefs: [{ field: 'index', width: 120 }],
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
        initiallyEmpty && refreshedValue === '42' && replacedValues.includes('7') && replacedValues.includes('8'),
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

async function run(): Promise<void> {
    try {
        await verifyLargeGrid();
        await verifyCustomRowHeight();
        await verifyDataUpdates();
        await verifyRepeatedLifecycle();
    } catch (error) {
        check('Verification runtime', false, {
            error: error instanceof Error ? error.message : String(error),
        });
    }

    const passed = results.every((result) => result.passed);
    resultsElement.textContent = JSON.stringify({ passed, results }, null, 2);
    document.title = passed ? 'PASS - NextGrid Phase 1' : 'FAIL - NextGrid Phase 1';
}

void run();
