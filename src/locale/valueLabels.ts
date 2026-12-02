import { DEFAULT_GRID_TEXT, type GridText } from './GridText.ts';

/**
 * Labels that the grid shows as cell values or column names: total rows, blank pivot keys and
 * generated columns. Resolved once per grid and carried by the hierarchy runtime and the pivot
 * configuration, so formatted values, exports and copied text use the grid's language.
 */
export interface GridValueLabels {
    readonly grandTotal: string;
    readonly groupTotal: (label: string) => string;
    readonly blank: string;
    readonly pivotRowTotal: string;
    readonly pivotTotalsGroup: string;
    readonly groupColumn: string;
    readonly rowSelectionColumn: string;
}

export function createValueLabels(text: GridText): Readonly<GridValueLabels> {
    return Object.freeze({
        grandTotal: text.get('valueGrandTotal'),
        groupTotal: (label: string): string => text.get('valueGroupTotal', { label }),
        blank: text.get('valueBlank'),
        pivotRowTotal: text.get('pivotRowTotal'),
        pivotTotalsGroup: text.get('pivotTotalsGroup'),
        groupColumn: text.get('columnGroup'),
        rowSelectionColumn: text.get('columnRowSelection'),
    });
}

/** The English labels, for code paths that run without a grid. */
export const DEFAULT_VALUE_LABELS: Readonly<GridValueLabels> = createValueLabels(DEFAULT_GRID_TEXT);
