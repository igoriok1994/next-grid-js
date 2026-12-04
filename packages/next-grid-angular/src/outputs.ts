import type { GRID_PROPS } from './binding.js';

type EventProp = Extract<(typeof GRID_PROPS)[number], `on${string}`>;

/**
 * Outputs and the event props they stand for. Angular outputs drop the `on` prefix; the grid's
 * `error` event is `gridError`, because an output named like a DOM event would also receive that
 * DOM event from the host element.
 */
export const OUTPUT_PROPS = {
    sortChanged: 'onSortChanged',
    columnStateChanged: 'onColumnStateChanged',
    filterChanged: 'onFilterChanged',
    paginationChanged: 'onPaginationChanged',
    stateChanged: 'onStateChanged',
    modelUpdated: 'onModelUpdated',
    processingChanged: 'onProcessingChanged',
    focusChanged: 'onFocusChanged',
    selectionChanged: 'onSelectionChanged',
    gridError: 'onError',
    datasourceChanged: 'onDatasourceChanged',
    hierarchyChanged: 'onHierarchyChanged',
    pivotChanged: 'onPivotChanged',
    pinnedRowsChanged: 'onPinnedRowsChanged',
    cellSpansChanged: 'onCellSpansChanged',
} as const satisfies Readonly<Record<string, EventProp>>;
