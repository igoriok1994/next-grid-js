import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridFullWidthFeature } from '../../grid/modules/GridFeatures.ts';
import { RowContentLifecycle } from '../../rendering/RowContentLifecycle.ts';

const FULL_WIDTH: GridFullWidthFeature = Object.freeze({ RowContentLifecycle });

const FEATURES = Object.freeze({ fullWidth: FULL_WIDTH });

/** Full-width rows: the `getFullWidth` option and the content of rows that span every column. */
export const FullWidthModule: GridModule = defineGridModule(
    'full-width',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'full-width', features: FEATURES }),
);
