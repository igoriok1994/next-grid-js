import type { GridModule } from '../../types/modules.ts';
import { defineGridModule, type GridModuleInstance } from '../../grid/modules/GridModules.ts';
import type { GridGroupingFeature } from '../../grid/modules/GridFeatures.ts';
import {
    prepareGridHierarchy,
    prepareGridHierarchyExpansion,
    prepareGridHierarchyPinnedTotals,
} from '../../grid/commands/ClientHierarchyCommands.ts';
import { prepareClientHierarchyHeightReset } from '../../data/hierarchy/ClientHierarchy.ts';
import {
    prepareTreeInput,
    prepareTreeRefresh,
    prepareTreeReplay,
    prepareTreeTransaction,
    prepareTreeTransactions,
} from '../../data/hierarchy/TreeIngestion.ts';

const GROUPING: GridGroupingFeature = Object.freeze({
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

const FEATURES = Object.freeze({ grouping: GROUPING });

/** Client row grouping and tree data with aggregation and pinned totals. */
export const GroupingModule: GridModule = defineGridModule(
    'grouping',
    <T extends object>(): GridModuleInstance<T> =>
        Object.freeze({ moduleName: 'grouping', features: FEATURES }),
);
