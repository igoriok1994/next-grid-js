import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridDetailFeature } from '../../grid/modules/GridFeatures.ts';
import { DetailCommands } from '../../grid/commands/DetailCommands.ts';
import { GridDetailController } from '../../grid/GridDetailController.ts';
import { GridDetailGeometryController } from '../../grid/GridDetailGeometryController.ts';
import { GridDetailRowsController } from '../../grid/GridDetailRowsController.ts';
import { DetailContentLifecycle } from '../../rendering/DetailContentLifecycle.ts';

const DETAIL: GridDetailFeature = Object.freeze({
    DetailCommands,
    DetailContentLifecycle,
    GridDetailController,
    GridDetailGeometryController,
    GridDetailRowsController,
});

const FEATURES = Object.freeze({ detail: DETAIL });

/** Detail rows: the `detail` option, `setDetailExpanded` and nested content under a master row. */
export const DetailModule: GridModule = defineGridModule(
    'detail',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'detail', features: FEATURES }),
);
