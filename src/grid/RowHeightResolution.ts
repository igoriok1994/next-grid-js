import type { GridDensity } from '../types';
import type { RowHeightBounds } from '../types/layout';

const DEFAULT_ROW_HEIGHT = 26;
/** The body row height of `density: 'compact'`, matching its CSS token. */
const COMPACT_ROW_HEIGHT = 22;

export function assertPositiveNumber(value: number, name: string): void {
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${name} must be a positive number`);
    }
}

/**
 * Resolves the body row height. An explicit value wins, then the stylesheet token, then the
 * density constant. A token outside the bounds is unusable rather than an error: a stylesheet
 * must not make construction throw.
 */
export function resolveRowHeight(input: {
    explicit: number | null;
    token: number | null;
    density: GridDensity;
    bounds: Readonly<Required<RowHeightBounds>>;
}): number {
    const { explicit, token, density, bounds } = input;
    const rowHeight =
        explicit !== null
            ? explicit
            : token !== null && token >= bounds.minHeight && token <= bounds.maxHeight
              ? token
              : density === 'compact'
                ? COMPACT_ROW_HEIGHT
                : DEFAULT_ROW_HEIGHT;
    assertPositiveNumber(rowHeight, 'rowHeight');
    return rowHeight;
}

/** The estimated height of a full-width row: its own estimate, else the body row height. */
export function defaultFullWidthHeight(rowHeight: number, explicit: number | undefined): number {
    return explicit === undefined ? rowHeight : explicit;
}

/** Throws when a height that a feature in use depends on falls outside the bounds. */
export function assertRowHeightInBounds(
    rowHeight: number,
    features: {
        variable: boolean;
        fullWidth: boolean;
        fullWidthHeight: number;
        detailHeight: number | null;
    },
    bounds: Readonly<Required<RowHeightBounds>>,
): void {
    const outside = (value: number): boolean =>
        !Number.isFinite(value) || value < bounds.minHeight || value > bounds.maxHeight;
    const rowOutside = rowHeight < bounds.minHeight || rowHeight > bounds.maxHeight;
    if (features.variable && rowOutside) throw new Error('rowHeight is outside rowHeightBounds');
    if (features.fullWidth && (outside(features.fullWidthHeight) || rowOutside))
        throw new Error('Full-width height is outside rowHeightBounds');
    if (features.detailHeight !== null && (outside(features.detailHeight) || rowOutside))
        throw new Error('Detail height is outside rowHeightBounds');
}
