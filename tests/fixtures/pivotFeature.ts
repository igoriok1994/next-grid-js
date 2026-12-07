// The pivot classes the pivot module hands to the command pipeline, for tests that build the
// pipeline directly. The module entry itself imports files that only the browser suites load.
import type { GridPivotFeature } from '../../src/grid/modules/GridFeatures.ts';
import { GridPivotCommands } from '../../src/grid/commands/GridPivotCommands.ts';
import { PivotCommands } from '../../src/grid/commands/PivotCommands.ts';
import { ServerPivotCommands } from '../../src/grid/commands/ServerPivotCommands.ts';

export const PIVOT_FEATURE: GridPivotFeature = Object.freeze({
    GridPivotCommands,
    PivotCommands,
    ServerPivotCommands,
});
