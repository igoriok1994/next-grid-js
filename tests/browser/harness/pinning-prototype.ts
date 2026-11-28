const ROW_COUNT = 1_000;
const COLUMN_COUNT = 100;
const FIRST_CENTER_COLUMN = 1;
const LAST_CENTER_COLUMN = COLUMN_COUNT - 2;
const ROW_HEIGHT = 32;
const HEADER_HEIGHT = 36;
const CENTER_COLUMN_WIDTH = 120;
const LEFT_WIDTH = 140;
const RIGHT_WIDTH = 160;
const ROW_OVERSCAN = 2;
const COLUMN_OVERSCAN = 2;

interface PrototypeSnapshot {
    rowElementCount: number;
    maxRowElementCount: number;
    centerCellCount: number;
    maxCenterCellCount: number;
    firstVisibleRow: number;
    lastVisibleRow: number;
    firstVisibleCenterColumn: number;
    lastVisibleCenterColumn: number;
    lastRowIndex: number;
    lastCenterColumnIndex: number;
    leftDelta: number;
    rightDelta: number;
    headerLeftDelta: number;
    headerRightDelta: number;
    headerTopDelta: number;
    scrollTop: number;
    scrollLeft: number;
    maxScrollTop: number;
    maxScrollLeft: number;
}

interface PrototypeApi {
    getSnapshot(): PrototypeSnapshot;
    scrollToEnd(): Promise<PrototypeSnapshot>;
}

declare global {
    interface Window {
        nextGridPinningPrototype: PrototypeApi;
    }
}

const viewport = document.querySelector<HTMLElement>('#prototype');
const ready = document.querySelector<HTMLElement>('[data-testid="prototype-ready"]');

if (!viewport || !ready) {
    throw new Error('Pinning prototype root is missing.');
}

const centerColumnCount = LAST_CENTER_COLUMN - FIRST_CENTER_COLUMN + 1;
const virtualWidth = LEFT_WIDTH + centerColumnCount * CENTER_COLUMN_WIDTH + RIGHT_WIDTH;
const virtualHeight = HEADER_HEIGHT + ROW_COUNT * ROW_HEIGHT;
const rowPoolSize = Math.ceil(viewport.clientHeight / ROW_HEIGHT) + ROW_OVERSCAN * 2;
const visibleColumnCapacity = Math.ceil(viewport.clientWidth / CENTER_COLUMN_WIDTH) + COLUMN_OVERSCAN * 2;

const content = document.createElement('div');
content.className = 'prototype-content';
content.style.width = `${virtualWidth}px`;
content.style.height = `${virtualHeight}px`;
viewport.append(content);

const createCell = (className: string): HTMLDivElement => {
    const cell = document.createElement('div');
    cell.className = `prototype-cell ${className}`;
    return cell;
};

const header = document.createElement('div');
header.className = 'prototype-header';
const headerLeft = createCell('prototype-pinned-left');
headerLeft.textContent = 'Pinned left';
const headerRight = createCell('prototype-pinned-right');
headerRight.textContent = 'Pinned right';
header.append(headerLeft, headerRight);
content.append(header);

const rows: HTMLDivElement[] = [];
for (let index = 0; index < rowPoolSize; index += 1) {
    const row = document.createElement('div');
    row.className = 'prototype-row';
    const left = createCell('prototype-pinned-left');
    const right = createCell('prototype-pinned-right');
    row.append(left, right);
    content.append(row);
    rows.push(row);
}

const bindCenterCells = (
    owner: HTMLElement,
    rowIndex: number | null,
    firstColumn: number,
    lastColumn: number,
): void => {
    owner.querySelectorAll('.prototype-cell-center').forEach((cell) => cell.remove());

    for (let columnIndex = firstColumn; columnIndex <= lastColumn; columnIndex += 1) {
        const cell = createCell('prototype-cell-center');
        cell.dataset.columnIndex = String(columnIndex);
        if (rowIndex !== null) {
            cell.dataset.rowIndex = String(rowIndex);
        }
        cell.style.left = `${LEFT_WIDTH + (columnIndex - FIRST_CENTER_COLUMN) * CENTER_COLUMN_WIDTH}px`;
        cell.textContent = rowIndex === null ? `Column ${columnIndex}` : `R${rowIndex} C${columnIndex}`;
        owner.append(cell);
    }
};

const getCenterRange = (): { first: number; last: number } => {
    const centerOffset = Math.max(0, viewport.scrollLeft - LEFT_WIDTH);
    const first = Math.max(
        FIRST_CENTER_COLUMN,
        FIRST_CENTER_COLUMN + Math.floor(centerOffset / CENTER_COLUMN_WIDTH) - COLUMN_OVERSCAN,
    );
    const last = Math.min(LAST_CENTER_COLUMN, first + visibleColumnCapacity - 1);
    return { first, last };
};

let firstBoundRow = 0;
let lastBoundRow = -1;
let firstBoundColumn = FIRST_CENTER_COLUMN;
let lastBoundColumn = FIRST_CENTER_COLUMN;
let renderPending = false;

const render = (): void => {
    renderPending = false;
    const bodyScrollTop = Math.max(0, viewport.scrollTop - HEADER_HEIGHT);
    const firstRow = Math.max(0, Math.floor(bodyScrollTop / ROW_HEIGHT) - ROW_OVERSCAN);
    const centerRange = getCenterRange();

    firstBoundRow = ROW_COUNT;
    lastBoundRow = -1;
    firstBoundColumn = centerRange.first;
    lastBoundColumn = centerRange.last;

    bindCenterCells(header, null, centerRange.first, centerRange.last);

    rows.forEach((row, poolIndex) => {
        const rowIndex = firstRow + poolIndex;
        if (rowIndex >= ROW_COUNT) {
            row.hidden = true;
            row.removeAttribute('data-row-index');
            return;
        }

        row.hidden = false;
        row.dataset.rowIndex = String(rowIndex);
        row.style.transform = `translateY(${HEADER_HEIGHT + rowIndex * ROW_HEIGHT}px)`;

        const left = row.querySelector<HTMLElement>('.prototype-pinned-left');
        const right = row.querySelector<HTMLElement>('.prototype-pinned-right');
        if (!left || !right) {
            throw new Error('Prototype row lost a pinned cell.');
        }

        left.dataset.rowIndex = String(rowIndex);
        right.dataset.rowIndex = String(rowIndex);
        left.textContent = `Row ${rowIndex}`;
        right.textContent = `Pinned ${rowIndex}`;
        bindCenterCells(row, rowIndex, centerRange.first, centerRange.last);

        firstBoundRow = Math.min(firstBoundRow, rowIndex);
        lastBoundRow = Math.max(lastBoundRow, rowIndex);
    });
};

const scheduleRender = (): void => {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(render);
};

viewport.addEventListener('scroll', scheduleRender, { passive: true });
render();
ready.textContent = 'ready';

const delta = (actual: number, expected: number): number => Math.round((actual - expected) * 100) / 100;

const getSnapshot = (): PrototypeSnapshot => {
    const firstVisibleRowElement = rows.find((row) => !row.hidden);
    const viewportRect = viewport.getBoundingClientRect();
    const contentLeft = viewportRect.left + viewport.clientLeft;
    const contentTop = viewportRect.top + viewport.clientTop;
    const contentRight = contentLeft + viewport.clientWidth;
    const left = firstVisibleRowElement?.querySelector<HTMLElement>('.prototype-pinned-left');
    const right = firstVisibleRowElement?.querySelector<HTMLElement>('.prototype-pinned-right');

    if (!left || !right) {
        throw new Error('Prototype has no visible row to measure.');
    }

    return {
        rowElementCount: rows.filter((row) => !row.hidden).length,
        maxRowElementCount: rowPoolSize,
        centerCellCount: content.querySelectorAll('.prototype-row:not([hidden]) .prototype-cell-center').length,
        maxCenterCellCount: rowPoolSize * visibleColumnCapacity,
        firstVisibleRow: firstBoundRow,
        lastVisibleRow: lastBoundRow,
        firstVisibleCenterColumn: firstBoundColumn,
        lastVisibleCenterColumn: lastBoundColumn,
        lastRowIndex: ROW_COUNT - 1,
        lastCenterColumnIndex: LAST_CENTER_COLUMN,
        leftDelta: delta(left.getBoundingClientRect().left, contentLeft),
        rightDelta: delta(right.getBoundingClientRect().right, contentRight),
        headerLeftDelta: delta(headerLeft.getBoundingClientRect().left, contentLeft),
        headerRightDelta: delta(headerRight.getBoundingClientRect().right, contentRight),
        headerTopDelta: delta(header.getBoundingClientRect().top, contentTop),
        scrollTop: viewport.scrollTop,
        scrollLeft: viewport.scrollLeft,
        maxScrollTop: viewport.scrollHeight - viewport.clientHeight,
        maxScrollLeft: viewport.scrollWidth - viewport.clientWidth,
    };
};

window.nextGridPinningPrototype = {
    getSnapshot,
    async scrollToEnd(): Promise<PrototypeSnapshot> {
        viewport.scrollTo({
            top: viewport.scrollHeight,
            left: viewport.scrollWidth,
        });
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return getSnapshot();
    },
};

export {};

