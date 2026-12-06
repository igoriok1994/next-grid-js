import type { GridModule } from '../../types/modules.ts';
import type { GridOptions } from '../../types/options.ts';
import type { DataExportRequest, DataExportResult } from '../../types/export.ts';
import type { BodyMenuTarget } from '../../types/menus.ts';
import type { CellMutationResult, ClipboardCopyOptions } from '../../types.ts';
import type { ColumnModel } from '../../model/ColumnModel.ts';
import type { ValueService } from '../../model/ValueService.ts';
import type { GridCommandPipeline } from '../GridCommandPipeline.ts';
import type { MenuEntryItem } from '../MenuItems.ts';
import { assertModuleOptions } from './ModuleRequirements.ts';
import type { GridText } from '../../locale/GridText.ts';
import type { GridFeatures } from './GridFeatures.ts';

/**
 * The internal module mechanism. A module validates its options and returns its
 * contributions once, while the grid is constructed; the grid stores them in fixed fields and
 * never looks a module up by name afterwards.
 */

/** A footer control owned by a module. The live footer and its measurement copy each get one. */
export interface GridFooterPart {
    readonly element: HTMLElement;
    /** Handles a click inside the live footer; true when the click was the part's. */
    handleClick(target: Element): boolean;
    destroy(): void;
}

export type GridFooterPartFactory = (document: Document) => GridFooterPart;

export interface GridBodyMenuContribution {
    /** Built-in ids the module owns. */
    readonly ids: readonly string[];
    /** The module's items in the default body menu, in order. */
    readonly defaultIds: readonly string[];
    createItem(
        id: string,
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): MenuEntryItem<'bodyMenuAction'>;
}

export interface GridModuleApi {
    exportData?(request: Readonly<DataExportRequest>): Promise<Readonly<DataExportResult>>;
    downloadExport?(request: Readonly<DataExportRequest>): Promise<Readonly<DataExportResult>>;
}

/** The clipboard methods of the public API, implemented by the clipboard module. */
export interface GridClipboardApi {
    getText(options?: Readonly<ClipboardCopyOptions>): string | null;
    copy(options?: Readonly<ClipboardCopyOptions>): Promise<string | null>;
    cut(options?: Readonly<ClipboardCopyOptions>): Promise<Readonly<CellMutationResult> | null>;
    pasteText(text: string): Readonly<CellMutationResult> | null;
    paste(): Promise<Readonly<CellMutationResult> | null>;
    delete(): Readonly<CellMutationResult> | null;
}

/** Core services a module receives once the command pipeline exists. */
export interface GridModuleServices<T extends object> {
    readonly commands: GridCommandPipeline<T>;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
    readonly document: Document;
    /** Remote row models export and copy their loaded rows only. */
    readonly loaded: boolean;
    /** The grid's container and its focusable root, which receives native clipboard events. */
    readonly container: HTMLElement;
    readonly root: HTMLElement;
    /** Schedules a grid frame; `afterRender` runs at its end. */
    requestFrame(): void;
}

export interface GridModuleInstance<T extends object> {
    readonly moduleName: string;
    readonly footer?: GridFooterPartFactory;
    readonly bodyMenu?: GridBodyMenuContribution;
    readonly api?: GridModuleApi;
    /** Row pipeline features the module provides; read once while the grid is constructed. */
    readonly features?: Readonly<GridFeatures>;
    /** The clipboard API once connected; null while the feature is off. */
    readonly clipboard?: GridClipboardApi | null;
    connect?(services: GridModuleServices<T>): void;
    /** A grid-control key after editing and focus handling; true when the module handled it. */
    handleKey?(event: KeyboardEvent): boolean;
    /** Runs at the end of each grid frame. */
    afterRender?(): void;
    destroy?(): void;
}

/** What a module receives with the options at install time. */
export interface GridModuleInstallContext {
    /** The grid's UI and ARIA texts. */
    readonly text: GridText;
}

type Install = <T extends object>(
    options: Readonly<GridOptions<T>>,
    context: Readonly<GridModuleInstallContext>,
) => GridModuleInstance<T>;

const installers = new WeakMap<GridModule, Install>();
const installedByGrid = new WeakMap<object, readonly string[]>();

/** Creates a module. Only modules created here are accepted in `modules`. */
export function defineGridModule(moduleName: string, install: Install): GridModule {
    const module: GridModule = Object.freeze({ moduleName });
    installers.set(module, install);
    return module;
}

/** The static field through which a subclass, such as the root `Grid`, adds modules. */
export const DEFAULT_GRID_MODULES: unique symbol = Symbol('next-grid-js default modules');

export interface GridModuleDefaults {
    readonly [DEFAULT_GRID_MODULES]?: readonly GridModule[];
}

/**
 * Validates the module list and installs each module once, defaults first. Throws before any DOM
 * exists when a module rejects its options or an option needs a module that is missing.
 */
export function installGridModules<T extends object>(
    owner: object,
    constructor: GridModuleDefaults,
    options: Readonly<GridOptions<T>>,
    context: Readonly<GridModuleInstallContext>,
): readonly GridModuleInstance<T>[] {
    const requested = options.modules;
    if (requested !== undefined && !Array.isArray(requested))
        throw new TypeError('Grid modules must be an array of modules');
    const unique: GridModule[] = [];
    for (const module of [...(constructor[DEFAULT_GRID_MODULES] ?? []), ...(requested ?? [])]) {
        if (!installers.has(module))
            throw new TypeError('Grid modules must be modules from next-grid-js');
        if (!unique.includes(module)) unique.push(module);
    }
    const instances = unique.map((module) => installers.get(module)!(options, context));
    assertModuleOptions(
        options as unknown as Readonly<Record<string, unknown>>,
        new Set(instances.map((instance) => instance.moduleName)),
    );
    installedByGrid.set(owner, Object.freeze(instances.map((instance) => instance.moduleName)));
    return Object.freeze(instances);
}

/** The installed module names of a grid, for tests and diagnostics. */
export function installedModuleNames(grid: object): readonly string[] {
    return installedByGrid.get(grid) ?? [];
}
