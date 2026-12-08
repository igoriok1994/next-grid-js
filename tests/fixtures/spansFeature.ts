// The span owner, resolver and renderer binding the spans module hands to the grid, for tests that
// build the pipeline directly.
import type { GridSpansFeature } from '../../src/grid/modules/GridFeatures.ts';
import { GridSpanCommands, resolveSpanRow } from '../../src/grid/commands/GridSpanCommands.ts';
import { SpanCellBinding } from '../../src/rendering/SpanCellBinding.ts';

export const SPANS_FEATURE: GridSpansFeature = Object.freeze({
    GridSpanCommands,
    resolveSpanRow,
    SpanCellBinding,
});
