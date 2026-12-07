import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridRemoteFeature } from '../../grid/modules/GridFeatures.ts';
import { createRemoteRowModel } from '../../grid/GridRemoteRowModels.ts';
import { DatasourceCommands } from '../../grid/commands/DatasourceCommands.ts';
import { GridRemoteHierarchyHeightController } from '../../grid/GridRemoteHierarchyHeightController.ts';

const REMOTE: GridRemoteFeature = Object.freeze({
    createRowModel: createRemoteRowModel,
    DatasourceCommands,
    GridRemoteHierarchyHeightController,
});

const FEATURES = Object.freeze({ remote: REMOTE });

/** Infinite, server-side and viewport rows with their datasources, including server grouping. */
export const RemoteModule: GridModule = defineGridModule(
    'remote',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'remote', features: FEATURES }),
);
