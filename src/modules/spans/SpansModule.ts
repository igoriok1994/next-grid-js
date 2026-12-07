import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridSpansFeature } from '../../grid/modules/GridFeatures.ts';
import { GridSpanCommands, resolveSpanRow } from '../../grid/commands/GridSpanCommands.ts';
import { SpanCellBinding } from '../../rendering/SpanCellBinding.ts';

const SPANS: GridSpansFeature = Object.freeze({
    GridSpanCommands,
    resolveSpanRow,
    SpanCellBinding,
});

const FEATURES = Object.freeze({ spans: SPANS });

/** Row and column cell spans declared through `cellSpans` and `setCellSpans`. */
export const SpansModule: GridModule = defineGridModule(
    'spans',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'spans', features: FEATURES }),
);
