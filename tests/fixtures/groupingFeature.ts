// The client grouping and tree commands the grouping module hands to the grid, for tests that
// build the pipeline directly.
import type { GridGroupingFeature } from '../../src/grid/modules/GridFeatures.ts';
import {
    prepareGridHierarchy,
    prepareGridHierarchyExpansion,
    prepareGridHierarchyPinnedTotals,
} from '../../src/grid/commands/ClientHierarchyCommands.ts';
import { prepareClientHierarchyHeightReset } from '../../src/data/hierarchy/ClientHierarchy.ts';
import {
    prepareTreeInput,
    prepareTreeRefresh,
    prepareTreeReplay,
    prepareTreeTransaction,
    prepareTreeTransactions,
} from '../../src/data/hierarchy/TreeIngestion.ts';

export const GROUPING_FEATURE: GridGroupingFeature = Object.freeze({
    prepareGridHierarchy,
    prepareGridHierarchyExpansion,
    prepareGridHierarchyPinnedTotals,
    prepareClientHierarchyHeightReset,
    prepareTreeInput,
    prepareTreeRefresh,
    prepareTreeReplay,
    prepareTreeTransaction,
    prepareTreeTransactions,
});
