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
import type { GridSpanCommands, resolveSpanRow } from '../commands/GridSpanCommands';
import type { SpanCellBinding } from '../../rendering/SpanCellBinding';
import type {
    prepareGridHierarchy,
    prepareGridHierarchyExpansion,
    prepareGridHierarchyPinnedTotals,
} from '../commands/ClientHierarchyCommands';
import type { prepareClientHierarchyHeightReset } from '../../data/hierarchy/ClientHierarchy';
import type {
    prepareTreeInput,
    prepareTreeRefresh,
    prepareTreeReplay,
    prepareTreeTransaction,
    prepareTreeTransactions,
} from '../../data/hierarchy/TreeIngestion';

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

/** Client grouping and tree data: hierarchy builds, expansion, pinned totals and tree ingestion. */
export interface GridGroupingFeature {
    readonly prepareGridHierarchy: typeof prepareGridHierarchy;
    readonly prepareGridHierarchyExpansion: typeof prepareGridHierarchyExpansion;
    readonly prepareGridHierarchyPinnedTotals: typeof prepareGridHierarchyPinnedTotals;
    readonly prepareClientHierarchyHeightReset: typeof prepareClientHierarchyHeightReset;
    readonly prepareTreeInput: typeof prepareTreeInput;
    readonly prepareTreeRefresh: typeof prepareTreeRefresh;
    readonly prepareTreeReplay: typeof prepareTreeReplay;
    readonly prepareTreeTransaction: typeof prepareTreeTransaction;
    readonly prepareTreeTransactions: typeof prepareTreeTransactions;
}

/** Cell spans: the span owner, its row resolver and the renderer binding of spanned cells. */
export interface GridSpansFeature {
    readonly GridSpanCommands: typeof GridSpanCommands;
    readonly resolveSpanRow: typeof resolveSpanRow;
    readonly SpanCellBinding: typeof SpanCellBinding;
}

export interface GridFeatures {
    readonly spans?: GridSpansFeature;
    readonly grouping?: GridGroupingFeature;
    readonly detail?: GridDetailFeature;
    readonly fullWidth?: GridFullWidthFeature;
    readonly pivot?: GridPivotFeature;
    readonly remote?: GridRemoteFeature;
}
