/**
 * What the core reports when a feature is used without its module. The table names reserved
 * options, API methods and body menu ids only; it imports no module code.
 */

/** The public names of the modules, as users import them. */
export type GridModuleExportName =
    | 'ClipboardModule'
    | 'DetailModule'
    | 'ExportModule'
    | 'FullWidthModule'
    | 'GroupingModule'
    | 'PivotModule'
    | 'RemoteModule'
    | 'SpansModule';

interface OptionRequirement {
    readonly module: GridModuleExportName;
    readonly moduleName: string;
    /** Whether a value turns the feature on. `false` and omission are always valid. */
    readonly isActive: (value: unknown) => boolean;
}

const isActive = (value: unknown): boolean => value !== undefined && value !== false;
const isDefined = (value: unknown): boolean => value !== undefined;
const pivotOption = (isOn: (value: unknown) => boolean): OptionRequirement => ({
    module: 'PivotModule',
    moduleName: 'pivot',
    isActive: isOn,
});

const OPTION_REQUIREMENTS: Readonly<Record<string, OptionRequirement>> = {
    clipboard: { module: 'ClipboardModule', moduleName: 'clipboard', isActive },
    dataExport: {
        module: 'ExportModule',
        moduleName: 'export',
        isActive,
    },
    detail: { module: 'DetailModule', moduleName: 'detail', isActive },
    getFullWidth: { module: 'FullWidthModule', moduleName: 'full-width', isActive },
    pivot: pivotOption(isActive),
    pivotColumnLimit: pivotOption(isDefined),
    pivotAggregateFunctions: pivotOption(isDefined),
    pivotKeyGetter: pivotOption(isDefined),
    pivotValueFormatter: pivotOption(isDefined),
    pivotGroupColumn: pivotOption(isDefined),
    rowModelType: { module: 'RemoteModule', moduleName: 'remote', isActive: isDefined },
    cellSpans: {
        module: 'SpansModule',
        moduleName: 'spans',
        // Only declarations need the module; other values reach the option's own validation.
        isActive: (value) => Array.isArray(value) && value.length > 0,
    },
};

/** API methods that a module implements; the core class keeps the public method. */
export type ModuleApiMethod =
    | 'exportData'
    | 'downloadExport'
    | 'getClipboardText'
    | 'copyToClipboard'
    | 'cutToClipboard'
    | 'pasteFromText'
    | 'pasteFromClipboard'
    | 'deleteSelectedCells';

const API_REQUIREMENTS: Readonly<Record<ModuleApiMethod, GridModuleExportName>> = {
    exportData: 'ExportModule',
    downloadExport: 'ExportModule',
    getClipboardText: 'ClipboardModule',
    copyToClipboard: 'ClipboardModule',
    cutToClipboard: 'ClipboardModule',
    pasteFromText: 'ClipboardModule',
    pasteFromClipboard: 'ClipboardModule',
    deleteSelectedCells: 'ClipboardModule',
};

const CLIPBOARD_MENU_IDS: ReadonlySet<string> = new Set([
    'copy',
    'copy-row',
    'copy-with-headers',
    'paste',
]);

/** Throws when an option of a missing module is active. */
export function assertModuleOptions(
    options: Readonly<Record<string, unknown>>,
    installed: ReadonlySet<string>,
): void {
    for (const [key, requirement] of Object.entries(OPTION_REQUIREMENTS)) {
        if (!installed.has(requirement.moduleName) && requirement.isActive(options[key]))
            throw new Error(`Grid option "${key}" requires ${requirement.module}`);
    }
}

export function missingApiError(method: ModuleApiMethod): Error {
    return new Error(`${method} requires ${API_REQUIREMENTS[method]}`);
}

const EXPORT_MENU_IDS: ReadonlySet<string> = new Set([
    'export-csv',
    'export-xlsx',
    'export-json',
    'export-markdown',
]);

/**
 * The module a reserved body menu id needs, or undefined for ids that are not reserved. Other
 * `export-*` ids are unknown built-ins, not a missing module.
 */
export function requiredMenuModule(id: string): GridModuleExportName | undefined {
    if (CLIPBOARD_MENU_IDS.has(id)) return 'ClipboardModule';
    return EXPORT_MENU_IDS.has(id) ? 'ExportModule' : undefined;
}
