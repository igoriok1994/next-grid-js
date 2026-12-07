import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridPivotFeature } from '../../grid/modules/GridFeatures.ts';
import { GridPivotCommands } from '../../grid/commands/GridPivotCommands.ts';
import { PivotCommands } from '../../grid/commands/PivotCommands.ts';
import { ServerPivotCommands } from '../../grid/commands/ServerPivotCommands.ts';

const PIVOT: GridPivotFeature = Object.freeze({
    GridPivotCommands,
    PivotCommands,
    ServerPivotCommands,
});

const FEATURES = Object.freeze({ pivot: PIVOT });

/** Client and server pivot: the `pivot` option, `setPivot` and the pivot result interaction. */
export const PivotModule: GridModule = defineGridModule(
    'pivot',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'pivot', features: FEATURES }),
);
