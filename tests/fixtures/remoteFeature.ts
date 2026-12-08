// The remote row model classes the remote module hands to the grid, for tests that build the
// pipeline, row models or height controller directly.
import type { GridRemoteFeature } from '../../src/grid/modules/GridFeatures.ts';
import { createRemoteRowModel } from '../../src/grid/GridRemoteRowModels.ts';
import { DatasourceCommands } from '../../src/grid/commands/DatasourceCommands.ts';
import { GridRemoteHierarchyHeightController } from '../../src/grid/GridRemoteHierarchyHeightController.ts';

export const REMOTE_FEATURE: GridRemoteFeature = Object.freeze({
    createRowModel: createRemoteRowModel,
    DatasourceCommands,
    GridRemoteHierarchyHeightController,
});
