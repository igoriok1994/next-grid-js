import { Grid as CoreGrid } from './Grid.ts';
import { DEFAULT_GRID_MODULES } from './modules/GridModules.ts';
import type { GridModule } from '../types/modules.ts';
import { ClipboardModule } from '../modules/clipboard/ClipboardModule.ts';
import { ExportModule } from '../modules/export/ExportModule.ts';
import { DetailModule } from '../modules/detail/DetailModule.ts';
import { FullWidthModule } from '../modules/full-width/FullWidthModule.ts';
import { GroupingModule } from '../modules/grouping/GroupingModule.ts';
import { PivotModule } from '../modules/pivot/PivotModule.ts';
import { RemoteModule } from '../modules/remote/RemoteModule.ts';
import { SpansModule } from '../modules/spans/SpansModule.ts';

/**
 * The grid of `next-grid-js`: the core grid with every module. It adds modules only; behavior,
 * API and DOM are the core's. Subclasses inherit the modules.
 */
export class Grid<T extends object> extends CoreGrid<T> {
    static readonly [DEFAULT_GRID_MODULES]: readonly GridModule[] = Object.freeze([
        DetailModule,
        FullWidthModule,
        GroupingModule,
        PivotModule,
        RemoteModule,
        SpansModule,
        ClipboardModule,
        ExportModule,
    ]);
}
