/**
 * Features that live inside the row pipeline and that a module provides to the core. The core
 * imports their types only: it reaches their code through the classes a module hands over, so a
 * grid without the module carries none of it. Each slot is resolved once at construction.
 */
import type { DetailCommands } from '../commands/DetailCommands';
import type { GridDetailController } from '../GridDetailController';
import type { GridDetailGeometryController } from '../GridDetailGeometryController';
import type { GridDetailRowsController } from '../GridDetailRowsController';
import type { DetailContentLifecycle } from '../../rendering/DetailContentLifecycle';
import type { RowContentLifecycle } from '../../rendering/RowContentLifecycle';
import type { GridPivotCommands } from '../commands/GridPivotCommands';
import type { PivotCommands } from '../commands/PivotCommands';
import type { ServerPivotCommands } from '../commands/ServerPivotCommands';
import type { DatasourceCommands } from '../commands/DatasourceCommands';
import type { createRemoteRowModel } from '../GridRemoteRowModels';
import type { GridRemoteHierarchyHeightController } from '../GridRemoteHierarchyHeightController';

/** Detail rows: expansion state, geometry, commands and nested content. */
export interface GridDetailFeature {
    readonly DetailCommands: typeof DetailCommands;
    readonly DetailContentLifecycle: typeof DetailContentLifecycle;
    readonly GridDetailController: typeof GridDetailController;
    readonly GridDetailGeometryController: typeof GridDetailGeometryController;
    readonly GridDetailRowsController: typeof GridDetailRowsController;
}

/** Full-width rows: the renderer lifecycle of their content. */
export interface GridFullWidthFeature {
    readonly RowContentLifecycle: typeof RowContentLifecycle;
}

/** Client and server pivot: transitions, result interaction and presentation. */
export interface GridPivotFeature {
    readonly GridPivotCommands: typeof GridPivotCommands;
    readonly PivotCommands: typeof PivotCommands;
    readonly ServerPivotCommands: typeof ServerPivotCommands;
}

/** Infinite, server-side and viewport rows: their row models and datasource commands. */
export interface GridRemoteFeature {
    readonly createRowModel: typeof createRemoteRowModel;
    readonly DatasourceCommands: typeof DatasourceCommands;
    readonly GridRemoteHierarchyHeightController: typeof GridRemoteHierarchyHeightController;
}

export interface GridFeatures {
    readonly detail?: GridDetailFeature;
    readonly fullWidth?: GridFullWidthFeature;
    readonly pivot?: GridPivotFeature;
    readonly remote?: GridRemoteFeature;
}
