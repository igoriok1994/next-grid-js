import type {
    BaseColumnDef,
    ColumnDef,
    ColumnGroupDef,
    ColumnMenuOptions,
    GridDiagnosticsOptions,
    GridOptions,
    RowSource,
    RowSelectionOptions,
    CellSelectionOptions,
    ClipboardOptions,
    HistoryOptions,
    FillOptions,
    HierarchyOptions,
} from '../types';
import type { NormalizedRowIdentity } from '../model/RowIdentityModel.ts';
import { normalizeHistoryOptions } from '../model/UndoRedoModel.ts';
import { normalizeFillOptions } from '../data/client/CellFill.ts';
import type {
    RemoteDatasource,
    ViewportDatasource,
    ViewportDataOptions,
    RemoteRowCount,
} from '../data/remote/RemoteTypes';
import {
    normalizeRemoteOptions,
    normalizeViewportOptions,
    assertRemoteDatasource,
    assertViewportDatasource,
    type NormalizedRemoteOptions,
} from '../data/remote/RemoteValidation.ts';

import type { RowHeightOptions, RowHeightBounds } from '../types/layout';
import { PinnedRowModel } from '../model/PinnedRowModel.ts';
import { snapshotCellSpans } from '../model/SpanIndex.ts';
import { normalizePinnedTotals } from '../data/hierarchy/PinnedTotalsProjection.ts';
import {
    normalizePivotRuntime,
    snapshotPivotOptions,
    type PivotRuntime,
} from './GridPivotState.ts';
const DEFAULT_ROW_HEIGHT = 26;
const DEFAULT_ROW_OVERSCAN = 8;
const DEFAULT_COLUMN_OVERSCAN = 2;

type RowIdGetter<T extends object> = (row: T, index: number) => string;

interface NormalizedGridOptionsBase<T extends object> {
    readonly cellSpans?: GridOptions<T>['cellSpans'];
    readonly pivot: false | Readonly<import('../types').PivotOptions>;
    readonly pivotRuntime: Readonly<PivotRuntime<T>>;
    container: HTMLElement;
    columnDefs: readonly ColumnDef<T>[];
    defaultColDef?: Readonly<BaseColumnDef<T>>;
    columnGroups?: readonly ColumnGroupDef[];
    columnMenu: false | Readonly<ColumnMenuOptions<T>>;
    bodyMenu: false | Readonly<import('../types').BodyMenuOptions<T>>;
    dataExport: false | Readonly<NormalizedDataExportOptions>;
    rowHeight: number;
    detail?: GridOptions<T>['detail'];
    variableRowHeights: false | Readonly<RowHeightOptions<T>>;
    rowHeightBounds: Readonly<Required<RowHeightBounds>>;
    getFullWidth?: GridOptions<T>['getFullWidth'];
    fullWidthRenderer?: GridOptions<T>['fullWidthRenderer'];
    fullWidthHeight: number;
    fullWidthMeasureHeight: boolean;
    rowOverscan: number;
    columnOverscan: number;
    direction: 'ltr' | 'rtl';
    minCenterWidth: number;
    minBodyHeight: number;
    pinnedRows?: GridOptions<T>['pinnedRows'];
    pinnedTotals: false | Readonly<import('../types/layout').PinnedTotalsOptions>;
    getRowId?: RowIdGetter<T>;
    rowIdentity: Readonly<NormalizedRowIdentity<T>> | null;
    rowSelection: false | Readonly<RowSelectionOptions>;
    cellSelection: false | Readonly<CellSelectionOptions>;
    clipboard: false | Readonly<Required<ClipboardOptions>>;
    history: false | Readonly<Required<HistoryOptions>>;
    fill: false | Readonly<Required<FillOptions>>;
    ariaLabel?: string;
    ariaLabelledBy?: string;
    diagnostics?: GridDiagnosticsOptions;
    hierarchy?: Readonly<HierarchyOptions<T>>;
}

type NormalizedClientGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'client';
    rowData: readonly T[];
};

type NormalizedDirectGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'direct';
    rowSource: RowSource<T>;
};

type NormalizedRemoteGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'infinite' | 'serverSide';
    datasource: RemoteDatasource<T>;
    remoteOptions: NormalizedRemoteOptions;
};
type NormalizedViewportGridOptions<T extends object> = NormalizedGridOptionsBase<T> & {
    rowMode: 'viewport';
    viewportDatasource: ViewportDatasource<T>;
    viewportOptions: Readonly<ViewportDataOptions & { initialRowCount: Readonly<RemoteRowCount> }>;
};

export type NormalizedGridOptions<T extends object> =
    | NormalizedClientGridOptions<T>
    | NormalizedDirectGridOptions<T>
    | NormalizedRemoteGridOptions<T>
    | NormalizedViewportGridOptions<T>;

export function normalizeGridOptions<T extends object>(
    options: GridOptions<T>,
): NormalizedGridOptions<T> {
    assertOptionsRecord(options);
    assertInstalledLayoutOptions(options);
    const cellSpans =
        options.cellSpans === undefined ? undefined : snapshotCellSpans(options.cellSpans);
    if (options.rowModelType !== undefined && cellSpans?.some(({ rows }) => rows.length > 1))
        throw new Error(
            'Remote row spans are unsupported; multi-row spans require local real rows',
        );
    if (
        options.pivot !== undefined &&
        options.pivot !== false &&
        (options.rowSource !== undefined ||
            (options.rowModelType !== undefined && options.rowModelType !== 'serverSide') ||
            options.treeData !== undefined)
    )
        throw new Error(
            'Pivot requires client or serverSide rows and is incompatible with treeData',
        );
    const pivot = snapshotPivotOptions(options.pivot);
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
            Object.keys(menu).some((key) => key !== 'getItems' && key !== 'getMenuItems') ||
            (menu.getItems !== undefined && typeof menu.getItems !== 'function') ||
            (menu.getMenuItems !== undefined && typeof menu.getMenuItems !== 'function')
        )
            throw new Error(
                'Grid columnMenu must be false or an options record with an optional getItems or getMenuItems callback',
            );
        if (menu.getItems !== undefined && menu.getMenuItems !== undefined)
            throw new Error(
                'Grid columnMenu accepts getItems or getMenuItems, not both: getItems appends to the built-in items, getMenuItems returns the complete list',
            );
        columnMenu = Object.freeze({ ...menu });
    }

    let bodyMenu: false | Readonly<import('../types').BodyMenuOptions<T>>;
    if (options.bodyMenu === false) bodyMenu = false;
    else {
        const menu = options.bodyMenu === undefined ? {} : options.bodyMenu;
        if (
            typeof menu !== 'object' ||
            menu === null ||
            Array.isArray(menu) ||
            Object.keys(menu).some((key) => key !== 'getMenuItems') ||
            (menu.getMenuItems !== undefined && typeof menu.getMenuItems !== 'function')
        )
            throw new Error(
                'Grid bodyMenu must be false or an options record with an optional getMenuItems callback',
            );
        bodyMenu = Object.freeze({ ...menu });
    }

    const hasRowData = options.rowData !== undefined;
    const hasRowSource = options.rowSource !== undefined;
    const rowModelType = options.rowModelType;
    if (
        rowModelType !== undefined &&
        rowModelType !== 'infinite' &&
        rowModelType !== 'serverSide' &&
        rowModelType !== 'viewport'
    )
        throw new TypeError('Unknown rowModelType');
    if (rowModelType !== undefined && (hasRowData || hasRowSource))
        throw new TypeError('Remote rowModelType cannot combine synchronous data options');
    if (rowModelType !== undefined && options.history !== undefined && options.history !== false)
        throw new TypeError('Remote models do not support local history');
    if (rowModelType !== undefined && options.fill !== undefined && options.fill !== false)
        throw new TypeError('Remote models do not support local fill');
    if (rowModelType === 'infinite' || rowModelType === 'serverSide') {
        assertRemoteDatasource<T>(options.datasource);
        if (options.viewportDatasource !== undefined || options.viewportOptions !== undefined)
            throw new TypeError('Remote datasource cannot combine viewport data options');
    } else if (rowModelType === 'viewport') {
        assertViewportDatasource<T>(options.viewportDatasource);
        if (options.datasource !== undefined || options.remoteOptions !== undefined)
            throw new TypeError('Viewport datasource cannot combine remoteOptions');
    } else if (
        options.datasource !== undefined ||
        options.viewportDatasource !== undefined ||
        options.remoteOptions !== undefined ||
        options.viewportOptions !== undefined
    )
        throw new TypeError('Datasource data options require explicit rowModelType');

    if (hasRowData && hasRowSource) {
        throw new Error('Grid options cannot contain both rowData and rowSource');
    }

    const rowSelection = normalizeRowSelection(options.rowSelection);
    const cellSelection = normalizeCellSelection(options.cellSelection);
    const rowIdentity = normalizeIdentity(options);
    if ((rowSelection !== false || cellSelection !== false) && rowIdentity === null)
        throw new Error('Grid selection requires an explicit row identity strategy');
    for (const name of ['ariaLabel', 'ariaLabelledBy'] as const) {
        const value = options[name];
        if (value !== undefined && (typeof value !== 'string' || value.trim().length === 0))
            throw new Error(`Grid ${name} must be a non-empty string`);
    }
    if (options.ariaLabel !== undefined && options.ariaLabelledBy !== undefined)
        throw new Error('Grid ariaLabel and ariaLabelledBy cannot both be supplied');

    const rowHeight = options.rowHeight === undefined ? DEFAULT_ROW_HEIGHT : options.rowHeight;
    assertPositiveNumber(rowHeight, 'rowHeight');
    const heights = options.variableRowHeights === undefined ? false : options.variableRowHeights;
    if (options.detail !== undefined) {
        const detail = options.detail;
        if (
            !detail ||
            typeof detail !== 'object' ||
            Array.isArray(detail) ||
            Object.keys(detail).some(
                (key) =>
                    !['isMaster', 'renderer', 'estimatedHeight', 'measureHeight'].includes(key),
            ) ||
            (detail.measureHeight !== undefined && typeof detail.measureHeight !== 'boolean') ||
            typeof detail.isMaster !== 'function' ||
            typeof detail.renderer !== 'function'
        )
            throw new Error('Detail requires isMaster and renderer callbacks');
        if (
            (!hasRowData || rowModelType) &&
            (!rowIdentity || (rowIdentity.kind !== 'key' && rowIdentity.kind !== 'getter'))
        )
            throw new Error('Detail source rows require stable identity');
    }
    if (
        options.fullWidthHeight !== undefined &&
        (!options.fullWidthHeight ||
            typeof options.fullWidthHeight !== 'object' ||
            Array.isArray(options.fullWidthHeight) ||
            Object.keys(options.fullWidthHeight).some(
                (key) => key !== 'estimatedHeight' && key !== 'measureHeight',
            ) ||
            (options.fullWidthHeight.measureHeight !== undefined &&
                typeof options.fullWidthHeight.measureHeight !== 'boolean'))
    )
        throw new Error('fullWidthHeight must contain an estimate and a boolean measurement flag');
    const fullWidth = options.getFullWidth !== undefined;
    if (
        fullWidth &&
        (typeof options.getFullWidth !== 'function' ||
            typeof options.fullWidthRenderer !== 'function')
    )
        throw new Error('Full-width rows require getFullWidth and fullWidthRenderer callbacks');
    if (
        !fullWidth &&
        (options.fullWidthRenderer !== undefined || options.fullWidthHeight !== undefined)
    )
        throw new Error('Full-width renderer/height require getFullWidth');
    if (
        fullWidth &&
        (!hasRowData || rowModelType) &&
        (!rowIdentity || (rowIdentity.kind !== 'key' && rowIdentity.kind !== 'getter'))
    )
        throw new Error('Full-width source rows require stable identity');
    const fullWidthHeight =
        options.fullWidthHeight?.estimatedHeight === undefined
            ? rowHeight
            : options.fullWidthHeight.estimatedHeight;
    if (
        options.rowHeightBounds !== undefined &&
        (!options.rowHeightBounds ||
            typeof options.rowHeightBounds !== 'object' ||
            Array.isArray(options.rowHeightBounds) ||
            Object.keys(options.rowHeightBounds).some(
                (key) => key !== 'minHeight' && key !== 'maxHeight',
            ))
    )
        throw new Error('rowHeightBounds must be a bounds record');
    const bounds = Object.freeze({
        minHeight:
            options.rowHeightBounds?.minHeight === undefined
                ? 8
                : options.rowHeightBounds.minHeight,
        maxHeight:
            options.rowHeightBounds?.maxHeight === undefined
                ? 100_000
                : options.rowHeightBounds.maxHeight,
    });
    if (
        !Number.isFinite(bounds.minHeight) ||
        !Number.isFinite(bounds.maxHeight) ||
        bounds.minHeight < 8 ||
        bounds.maxHeight < bounds.minHeight
    )
        throw new Error('Invalid rowHeightBounds');
    if (heights !== false) {
        if (
            !heights ||
            typeof heights !== 'object' ||
            Array.isArray(heights) ||
            Object.keys(heights).some((key) => key !== 'getHeight') ||
            (heights.getHeight !== undefined && typeof heights.getHeight !== 'function')
        )
            throw new Error('variableRowHeights must be false or row height options');
        if (rowHeight < bounds.minHeight || rowHeight > bounds.maxHeight)
            throw new Error('rowHeight is outside rowHeightBounds');
    }
    if (
        fullWidth &&
        (!Number.isFinite(fullWidthHeight) ||
            fullWidthHeight < bounds.minHeight ||
            fullWidthHeight > bounds.maxHeight ||
            rowHeight < bounds.minHeight ||
            rowHeight > bounds.maxHeight)
    )
        throw new Error('Full-width height is outside rowHeightBounds');

    const rowOverscan =
        options.rowOverscan === undefined ? DEFAULT_ROW_OVERSCAN : options.rowOverscan;
    const columnOverscan =
        options.columnOverscan === undefined ? DEFAULT_COLUMN_OVERSCAN : options.columnOverscan;
    assertNonNegativeInteger(rowOverscan, 'rowOverscan');
    assertNonNegativeInteger(columnOverscan, 'columnOverscan');
    const direction = options.direction ?? 'ltr';
    if (direction !== 'ltr' && direction !== 'rtl')
        throw new Error('Grid direction must be ltr or rtl');
    const minCenterWidth = options.minCenterWidth === undefined ? 80 : options.minCenterWidth;
    if (!Number.isFinite(minCenterWidth) || minCenterWidth < 0)
        throw new Error('Grid minCenterWidth must be finite and nonnegative');

    if (options.detail) {
        const height =
            options.detail.estimatedHeight === undefined ? 200 : options.detail.estimatedHeight;
        if (
            !Number.isFinite(height) ||
            height < bounds.minHeight ||
            height > bounds.maxHeight ||
            rowHeight < bounds.minHeight ||
            rowHeight > bounds.maxHeight
        )
            throw new Error('Detail height is outside rowHeightBounds');
    }
    let pinnedRows: GridOptions<T>['pinnedRows'];
    if (options.pinnedRows !== undefined) {
        const value = options.pinnedRows;
        if (
            !value ||
            typeof value !== 'object' ||
            Array.isArray(value) ||
            (Object.getPrototypeOf(value) !== Object.prototype &&
                Object.getPrototypeOf(value) !== null) ||
            Reflect.ownKeys(value).some(
                (key) =>
                    typeof key !== 'string' ||
                    !['top', 'bottom'].includes(key) ||
                    !('value' in Object.getOwnPropertyDescriptor(value, key)!),
            )
        )
            throw new Error('pinnedRows must contain only top/bottom supplied collections');
        const model = new PinnedRowModel<T>(rowHeight, bounds);
        try {
            const prepared = model.prepareSnapshot(
                value.top === undefined ? [] : value.top,
                value.bottom === undefined ? [] : value.bottom,
            );
            pinnedRows = Object.freeze({
                top: prepared?.top.rows ?? model.getRows('top'),
                bottom: prepared?.bottom.rows ?? model.getRows('bottom'),
            });
        } finally {
            model.destroy();
        }
    }
    const common: NormalizedGridOptionsBase<T> = {
        cellSpans,
        pivot,
        pivotRuntime: normalizePivotRuntime<T>(options as unknown as Record<string, unknown>),
        pinnedRows,
        pinnedTotals:
            options.pinnedTotals === undefined
                ? false
                : normalizePinnedTotals(options.pinnedTotals),
        minBodyHeight: options.minBodyHeight ?? 80,
        detail: options.detail
            ? Object.freeze({
                  ...options.detail,
                  estimatedHeight: options.detail.estimatedHeight ?? 200,
                  measureHeight: options.detail.measureHeight !== false,
              })
            : undefined,
        container: options.container,
        columnDefs: options.columnDefs,
        defaultColDef: options.defaultColDef,
        columnGroups: options.columnGroups,
        columnMenu,
        bodyMenu,
        dataExport: normalizeDataExport(options.dataExport),
        rowHeight,
        variableRowHeights: heights === false ? false : Object.freeze({ ...heights }),
        rowHeightBounds: bounds,
        getFullWidth: options.getFullWidth,
        fullWidthRenderer: options.fullWidthRenderer,
        fullWidthHeight,
        fullWidthMeasureHeight: fullWidth && options.fullWidthHeight?.measureHeight !== false,
        rowOverscan,
        columnOverscan,
        direction,
        minCenterWidth,
        getRowId: options.getRowId,
        rowIdentity,
        rowSelection,
        cellSelection,
        clipboard: normalizeClipboard(options.clipboard),
        history: normalizeHistoryOptions(options.history),
        fill: normalizeFillOptions(options.fill),
        ariaLabel: options.ariaLabel,
        ariaLabelledBy: options.ariaLabelledBy,
        diagnostics: options.diagnostics,
        hierarchy: gridHierarchyOptions(options),
    };

    if (rowModelType === 'infinite' || rowModelType === 'serverSide')
        return {
            ...common,
            rowMode: rowModelType,
            datasource: options.datasource,
            remoteOptions: normalizeRemoteOptions(options.remoteOptions),
        };
    if (rowModelType === 'viewport')
        return {
            ...common,
            rowMode: 'viewport',
            viewportDatasource: options.viewportDatasource,
            viewportOptions: normalizeViewportOptions(options.viewportOptions),
        };
    return hasRowSource
        ? { ...common, rowMode: 'direct', rowSource: options.rowSource }
        : { ...common, rowMode: 'client', rowData: options.rowData ?? [] };
}

function gridHierarchyOptions<T extends object>(
    options: GridOptions<T>,
): Readonly<HierarchyOptions<T>> | undefined {
    const {
        rowGrouping,
        treeData,
        valueColumns,
        aggregateFunctions,
        aggregationScope,
        groupTotals,
        grandTotal,
        defaultExpandedDepth,
        aggregateFormatter,
    } = options;
    if (rowGrouping === undefined && treeData === undefined) {
        if (
            [
                valueColumns,
                aggregateFunctions,
                aggregationScope,
                groupTotals,
                grandTotal,
                defaultExpandedDepth,
                aggregateFormatter,
            ].some((value) => value !== undefined)
        )
            throw new Error('Hierarchy aggregation requires grouping or treeData');
        return undefined;
    }
    if (rowGrouping !== undefined && treeData !== undefined)
        throw new Error('Hierarchy grouping and treeData are mutually exclusive');
    if (
        (options.rowModelType !== undefined && options.rowModelType !== 'serverSide') ||
        options.rowSource !== undefined
    )
        throw new Error('Hierarchy requires owned client or serverSide rows');
    const base = {
        valueColumns,
        aggregateFunctions,
        aggregationScope,
        groupTotals,
        grandTotal,
        defaultExpandedDepth,
        aggregateFormatter,
    };
    return rowGrouping !== undefined ? { ...base, rowGrouping } : { ...base, treeData: treeData! };
}

export interface NormalizedDataExportOptions {
    readonly formats: readonly import('../types').DataExportFormat[];
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<import('../types').DataExportCsvOptions>;
    readonly fileName?: import('../types').DataExportFileName;
}

const EXPORT_FORMATS: readonly import('../types').DataExportFormat[] = [
    'csv',
    'xlsx',
    'json',
    'markdown',
];

function normalizeDataExport(
    input: GridOptions<object>['dataExport'],
): false | Readonly<NormalizedDataExportOptions> {
    if (input === undefined || input === false) return false;
    const keys = ['formats', 'values', 'csv', 'fileName'];
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !keys.includes(key))
    )
        throw new TypeError(`Grid dataExport must be false or a record of ${keys.join(', ')}`);
    const formats =
        typeof input.formats === 'string' ? [input.formats] : (input.formats ?? EXPORT_FORMATS);
    if (
        !Array.isArray(formats) ||
        formats.length === 0 ||
        new Set(formats).size !== formats.length ||
        formats.some((format) => !EXPORT_FORMATS.includes(format))
    )
        throw new RangeError(
            'Grid dataExport formats must be distinct csv, xlsx, json or markdown',
        );
    if (input.values !== undefined && input.values !== 'formatted' && input.values !== 'raw')
        throw new RangeError('Grid dataExport values must be formatted or raw');
    if (
        input.fileName !== undefined &&
        typeof input.fileName !== 'string' &&
        typeof input.fileName !== 'function'
    )
        throw new TypeError('Grid dataExport fileName must be a string or a function');
    if (input.csv !== undefined && (input.csv === null || typeof input.csv !== 'object'))
        throw new TypeError('Grid dataExport csv must be an options record');
    return Object.freeze({
        formats: Object.freeze([...formats]),
        ...(input.values === undefined ? {} : { values: input.values }),
        ...(input.csv === undefined ? {} : { csv: Object.freeze({ ...input.csv }) }),
        ...(input.fileName === undefined ? {} : { fileName: input.fileName }),
    });
}

function normalizeClipboard(
    input: GridOptions<object>['clipboard'],
): false | Readonly<Required<ClipboardOptions>> {
    if (input === undefined || input === false) return false;
    if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        Reflect.ownKeys(input).some(
            (key) => key !== 'copyMode' && key !== 'maxCells' && key !== 'maxTextLength',
        )
    )
        throw new TypeError('Grid clipboard must be false or a clipboard options record');
    const copyMode = input.copyMode === undefined ? 'formatted' : input.copyMode;
    const maxCells = input.maxCells === undefined ? 10_000 : input.maxCells;
    const maxTextLength = input.maxTextLength === undefined ? 1_048_576 : input.maxTextLength;
    if (
        (copyMode !== 'formatted' && copyMode !== 'raw') ||
        !Number.isSafeInteger(maxCells) ||
        maxCells < 1 ||
        maxCells > 10_000 ||
        !Number.isSafeInteger(maxTextLength) ||
        maxTextLength < 1 ||
        maxTextLength > 4_194_304
    )
        throw new RangeError('Invalid grid clipboard mode or limit');
    return Object.freeze({ copyMode, maxCells, maxTextLength });
}

function normalizeIdentity<T extends object>(
    options: GridOptions<T>,
): Readonly<NormalizedRowIdentity<T>> | null {
    const strategies = [options.getRowId, options.rowKey, options.generateRowId].filter(
        (value) => value !== undefined,
    );
    if (strategies.length > 1)
        throw new Error('Grid row identity strategies are mutually exclusive');
    if (options.getRowId !== undefined) {
        if (typeof options.getRowId !== 'function')
            throw new Error('Grid getRowId must be a function');
        return Object.freeze({ kind: 'getter', getRowId: options.getRowId, sourceProvided: false });
    }
    if (options.rowKey !== undefined) {
        const keys = typeof options.rowKey === 'string' ? [options.rowKey] : options.rowKey;
        if (
            !Array.isArray(keys) ||
            keys.length === 0 ||
            keys.some((key: unknown) => typeof key !== 'string' || key.trim().length === 0) ||
            new Set(keys).size !== keys.length
        )
            throw new Error('Grid rowKey must contain non-empty, unique field names');
        return Object.freeze({ kind: 'key', keys: Object.freeze([...keys]) });
    }
    if (options.generateRowId !== undefined) {
        if (options.generateRowId !== 'uuid' && options.generateRowId !== 'index')
            throw new Error('Grid generateRowId must be uuid or index');
        if (
            (options.rowSource !== undefined || options.rowModelType !== undefined) &&
            options.generateRowId === 'uuid'
        )
            throw new Error(
                'Grid direct sources do not support UUID generation; use index identity',
            );
        return Object.freeze({ kind: 'generated', strategy: options.generateRowId });
    }
    const source = options.rowSource;
    if (source?.getRowId !== undefined) {
        if (typeof source.getRowId !== 'function')
            throw new Error('RowSource getRowId must be a function');
        return Object.freeze({
            kind: 'getter',
            getRowId: (row: T, index: number): string => source.getRowId!(row, index),
            sourceProvided: true,
        });
    }
    return null;
}

function normalizeRowSelection(
    value: GridOptions<object>['rowSelection'],
): false | Readonly<RowSelectionOptions> {
    if (value === undefined || value === false) return false;
    assertSelectionRecord(value, 'rowSelection', [
        'mode',
        'selectOnRowClick',
        'showCheckbox',
        'checkboxPlacement',
        'checkboxColId',
        'checkboxPinned',
        'retainHiddenSelection',
    ]);
    if (value.mode !== 'single' && value.mode !== 'multiple')
        throw new Error('Grid rowSelection mode must be single or multiple');
    for (const key of ['selectOnRowClick', 'showCheckbox', 'retainHiddenSelection'] as const)
        if (value[key] !== undefined && typeof value[key] !== 'boolean')
            throw new Error(`Grid rowSelection ${key} must be boolean`);
    const placement = value.checkboxPlacement ?? 'column';
    if (placement !== 'column' && placement !== 'selectionColumn')
        throw new Error('Grid checkboxPlacement must be column or selectionColumn');
    if (
        value.checkboxColId !== undefined &&
        (placement !== 'column' ||
            typeof value.checkboxColId !== 'string' ||
            value.checkboxColId.trim().length === 0)
    )
        throw new Error(
            'Grid checkboxColId requires embedded selection placement and a non-empty ID',
        );
    if (
        value.checkboxPinned !== undefined &&
        (placement !== 'selectionColumn' ||
            (value.checkboxPinned !== 'start' && value.checkboxPinned !== 'end'))
    )
        throw new Error('Grid checkboxPinned requires selectionColumn placement and start or end');
    return Object.freeze({
        mode: value.mode,
        selectOnRowClick: value.selectOnRowClick ?? true,
        showCheckbox: value.showCheckbox ?? false,
        checkboxPlacement: placement,
        ...(value.checkboxColId === undefined ? {} : { checkboxColId: value.checkboxColId }),
        ...(placement === 'selectionColumn'
            ? { checkboxPinned: value.checkboxPinned ?? 'start' }
            : {}),
        retainHiddenSelection: value.retainHiddenSelection ?? false,
    });
}

function normalizeCellSelection(
    value: GridOptions<object>['cellSelection'],
): false | Readonly<CellSelectionOptions> {
    if (value === undefined || value === false) return false;
    assertSelectionRecord(value, 'cellSelection', ['mode', 'maxRanges']);
    if (value.mode !== 'single' && value.mode !== 'range')
        throw new Error('Grid cellSelection mode must be single or range');
    const maxRanges = value.maxRanges ?? 64;
    if (!Number.isSafeInteger(maxRanges) || maxRanges < 1)
        throw new Error('Grid cellSelection maxRanges must be a positive safe integer');
    return Object.freeze({ mode: value.mode, maxRanges });
}

function assertSelectionRecord(
    value: unknown,
    name: string,
    keys: readonly string[],
): asserts value is Record<string, unknown> {
    if (
        typeof value !== 'object' ||
        value === null ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !keys.includes(key))
    )
        throw new Error(`Grid ${name} selection must be an options record with known keys`);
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
    if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(value * 2 + 1)) {
        throw new Error(`${name} must be a non-negative integer`);
    }
}

function assertInstalledLayoutOptions(options: Record<PropertyKey, unknown>): void {
    const limit = options.pivotColumnLimit;
    if (
        limit !== undefined &&
        (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 4096)
    )
        throw new Error('pivotColumnLimit must be a positive safe integer no greater than 4096');
    const body = options.minBodyHeight;
    if (body !== undefined && (typeof body !== 'number' || !Number.isFinite(body) || body <= 0))
        throw new Error('minBodyHeight must be finite and positive');
    for (const key of ['pinnedTopRows', 'pinnedBottomRows']) {
        if (options[key] !== undefined && options[key] !== false)
            throw new Error(`Grid ${key} capability is not installed`);
    }
}
