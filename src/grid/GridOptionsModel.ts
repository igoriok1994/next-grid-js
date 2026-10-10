import type {
    BaseColumnDef,
    ColumnDef,
    ColumnGroupDef,
    ColumnMenuOptions,
    GridDiagnosticsOptions,
    GridOptions,
    RowSource,
} from '../types';

const DEFAULT_ROW_HEIGHT = 26;
const DEFAULT_ROW_OVERSCAN = 8;
const DEFAULT_COLUMN_OVERSCAN = 2;

type RowIdGetter<T extends object> = (row: T, index: number) => string;

interface NormalizedGridOptionsBase<T extends object> {
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    defaultColDef?: Readonly<BaseColumnDef<T>>;
    columnGroups?: readonly ColumnGroupDef[];
    columnMenu: false | Readonly<ColumnMenuOptions<T>>;
    rowHeight: number;
    rowOverscan: number;
    columnOverscan: number;
    direction: 'ltr' | 'rtl';
    minCenterWidth: number;
    getRowId?: RowIdGetter<T>;
    diagnostics?: GridDiagnosticsOptions;
}

type NormalizedClientGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'client';
    rowData: readonly T[];
};

type NormalizedDirectGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'direct';
    rowSource: RowSource<T>;
};

export type NormalizedGridOptions<T extends object> =
    | NormalizedClientGridOptions<T>
    | NormalizedDirectGridOptions<T>;

export function normalizeGridOptions<T extends object>(
    options: GridOptions<T>,
): NormalizedGridOptions<T> {
    assertOptionsRecord(options);
    if (!isHtmlElement(options.container)) {
        throw new Error('Grid options container must be an HTMLElement');
    }
    if (!Array.isArray(options.columnDefs)) {
        throw new Error('Grid options columnDefs must be an array');
    }
    if (options.columnGroups !== undefined && !Array.isArray(options.columnGroups))
        throw new Error('Grid options columnGroups must be an array');
    let columnMenu: false | Readonly<ColumnMenuOptions<T>>;
    if (options.columnMenu === false) columnMenu = false;
    else {
        const menu = options.columnMenu === undefined ? {} : options.columnMenu;
        if (
            typeof menu !== 'object' ||
            menu === null ||
            Array.isArray(menu) ||
            Object.keys(menu).some((key) => key !== 'getItems') ||
            (menu.getItems !== undefined && typeof menu.getItems !== 'function')
        )
            throw new Error(
                'Grid columnMenu must be false or an options record with an optional getItems callback',
            );
        columnMenu = Object.freeze({ ...menu });
    }

    const hasRowData = options.rowData !== undefined;
    const hasRowSource = options.rowSource !== undefined;

    if (hasRowData && hasRowSource) {
        throw new Error('Grid options cannot contain both rowData and rowSource');
    }

    const rowHeight = options.rowHeight ?? DEFAULT_ROW_HEIGHT;
    assertPositiveNumber(rowHeight, 'rowHeight');

    const rowOverscan = options.rowOverscan ?? DEFAULT_ROW_OVERSCAN;
    const columnOverscan = options.columnOverscan ?? DEFAULT_COLUMN_OVERSCAN;
    assertNonNegativeInteger(rowOverscan, 'rowOverscan');
    assertNonNegativeInteger(columnOverscan, 'columnOverscan');
    const direction = options.direction ?? 'ltr';
    if (direction !== 'ltr' && direction !== 'rtl')
        throw new Error('Grid direction must be ltr or rtl');
    const minCenterWidth = options.minCenterWidth ?? 80;
    if (!Number.isFinite(minCenterWidth) || minCenterWidth < 0)
        throw new Error('Grid minCenterWidth must be finite and nonnegative');

    const common: NormalizedGridOptionsBase<T> = {
        container: options.container,
        columnDefs: options.columnDefs,
        defaultColDef: options.defaultColDef,
        columnGroups: options.columnGroups,
        columnMenu,
        rowHeight,
        rowOverscan,
        columnOverscan,
        direction,
        minCenterWidth,
        getRowId: options.getRowId,
        diagnostics: options.diagnostics,
    };

    return hasRowSource
        ? { ...common, rowMode: 'direct', rowSource: options.rowSource }
        : { ...common, rowMode: 'client', rowData: options.rowData ?? [] };
}

function assertOptionsRecord(value: unknown): asserts value is Record<PropertyKey, unknown> {
    if (typeof value !== 'object' || value === null) {
        throw new Error('Grid options must be an object');
    }
}

function isHtmlElement(value: unknown): value is HTMLElement {
    if (typeof value !== 'object' || value === null) return false;
    const ownerDocument = (value as { readonly ownerDocument?: Document | null }).ownerDocument;
    const owningWindow = ownerDocument?.defaultView;
    const elementConstructor = owningWindow?.HTMLElement;
    return typeof elementConstructor === 'function' && value instanceof elementConstructor;
}

function assertPositiveNumber(value: number, name: string): void {
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${name} must be a positive number`);
    }
}

function assertNonNegativeInteger(value: number, name: string): void {
    if (!Number.isInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative integer`);
    }
}
