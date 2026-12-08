import type {
    DataExportFileName,
    DataExportFileNameContext,
    DataExportFormat,
    DataExportRequest,
    DataExportResult,
    DataExportRows,
} from '../../types/export.ts';
import type { ColumnModel } from '../../model/ColumnModel.ts';
import type { NormalizedColumn } from '../../model/ColumnModel.ts';
import { RowIdentityError } from '../../model/RowIdentityModel.ts';
import { GridValueError, type ValueService } from '../../model/ValueService.ts';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import type { ClientHierarchy } from '../../data/hierarchy/ClientHierarchy';
import { isClientHierarchy } from '../../data/hierarchy/ClientHierarchyKind.ts';
import { decodeHierarchyKey } from '../../data/hierarchy/HierarchyKey.ts';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView.ts';
import type { GridCommandPipeline } from '../../grid/GridCommandPipeline.ts';
import type { XlsxWriter } from '../../data/export/XlsxWriter.ts';
import {
    CsvWriter,
    DEFAULT_CSV_OPTIONS,
    JsonWriter,
    MarkdownWriter,
    assertCsvSeparator,
    exportText,
    type ExportCell,
    type ExportColumn,
    type ExportWriter,
} from '../../data/export/ExportFormats.ts';

interface Options<T extends object> {
    readonly commands: GridCommandPipeline<T>;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
    readonly document: Document;
}

/** A row captured when the export starts. Auto column values are resolved at capture. */
interface CapturedRow<T> {
    readonly sourceIndex: number;
    /** Remote rows keep their data, because the store may evict the block while exporting. */
    readonly data?: T;
    readonly auto?: Readonly<{ raw: unknown; formatted: unknown }>;
}

const FORMATS: Readonly<Record<DataExportFormat, { extension: string; mimeType: string }>> = {
    csv: { extension: 'csv', mimeType: 'text/csv;charset=utf-8' },
    json: { extension: 'json', mimeType: 'application/json;charset=utf-8' },
    markdown: { extension: 'md', mimeType: 'text/markdown;charset=utf-8' },
    xlsx: {
        extension: 'xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
};
const ROWS: readonly DataExportRows[] = ['filtered', 'page', 'selected', 'loaded'];
const REQUEST_KEYS = ['format', 'rows', 'values', 'csv', 'fileName', 'signal'];
const CSV_KEYS = ['separator', 'neutralizeFormulas', 'bom'];
/** Rows read before the export yields to the browser, unless the time budget ends first. */
const CHUNK_ROWS = 2000;
const CHUNK_MS = 12;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `YYYY-MM-DD-HHmm` in local time; no colons, which Windows file names cannot contain. */
export function exportTimestamp(date: Date): string {
    const pad = (value: number): string => String(value).padStart(2, '0');
    return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-` +
        `${pad(date.getHours())}${pad(date.getMinutes())}`
    );
}

/**
 * A download name: the given string, the result of the given function, or `export` with the
 * start time; without directories, and with the format's extension when it is missing.
 */
export function exportFileName(
    name: DataExportFileName | undefined,
    context: Readonly<DataExportFileNameContext>,
): string {
    const extension = FORMATS[context.format].extension;
    const fallback = `export-${exportTimestamp(context.date)}`;
    const built: unknown = typeof name === 'function' ? name(Object.freeze({ ...context })) : name;
    if (built !== undefined && typeof built !== 'string')
        throw new TypeError('Export file name function must return a string');
    const base = (built ?? fallback).replace(/[\\/]/g, '_').trim() || fallback;
    return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
}

export function exportMimeType(format: DataExportFormat): string {
    return FORMATS[format].mimeType;
}

/** Joins the levels of a group path in the text formats. */
export const GROUP_PATH_SEPARATOR = ' / ';

/**
 * The group column of a grouped leaf row: the labels of its groups from the top level down,
 * because the grid shows them only on group rows, which an export leaves out. The raw value is
 * the list of group keys. Tree rows and other rows return undefined and keep their own label.
 */
function groupPath<T extends object>(
    hierarchy: HierarchyAddressView<T>,
    sourceIndex: number,
): Readonly<{ raw: unknown; formatted: unknown }> | undefined {
    const key = hierarchy.getSourceNodeKey(sourceIndex);
    if (key?.mode !== 'group' || key.kind !== 'data') return undefined;
    const values = key.path.map((segment) => decodeHierarchyKey(segment));
    return Object.freeze({
        raw: Object.freeze(values),
        formatted: values.map((value) => exportText(value)).join(GROUP_PATH_SEPARATOR),
    });
}

/**
 * Exports grid rows as CSV, JSON or Markdown. Rows are captured when the export starts and read
 * through the value pipeline in chunks between frames, so a large export never blocks the page
 * for long. The rendered DOM is never read.
 */
export class GridDataExport<T extends object> {
    private options: Options<T> | null;

    constructor(options: Options<T>) {
        this.options = options;
    }

    destroy(): void {
        this.options = null;
    }

    async export(request: Readonly<DataExportRequest>): Promise<Readonly<DataExportResult>> {
        const options = this.require();
        const normalized = this.normalize(request);
        normalized.signal?.throwIfAborted();
        const commands = options.commands;
        commands.assertCanMutate();
        if (commands.getPivotView()) throw new Error('Export is not available in pivot mode');
        const remote = isAsyncRowModel(commands.getRowModel());
        const rows = normalized.rows ?? (remote ? 'loaded' : 'filtered');
        if (remote !== (rows === 'loaded'))
            throw new RangeError(
                remote
                    ? 'Remote sources export only their loaded rows'
                    : 'Loaded rows are a scope of remote sources only',
            );
        const raw =
            (normalized.values ?? (normalized.format === 'json' ? 'raw' : 'formatted')) === 'raw';
        // The name is built before any row is read, so a failing name function costs nothing.
        const fileName = exportFileName(normalized.fileName, {
            format: normalized.format,
            rows,
            date: new Date(),
        });
        const columns = this.columns();
        // In-memory rows keep their data objects, so rows replaced or moved while the export waits
        // are still written as they were at the start. A row source is read lazily, chunk by
        // chunk, so its rows are never all read at once; it stops instead when the data changes.
        const model = commands.getRowModel();
        const snapshot = model instanceof ClientSideRowModel;
        const captured = commands.runValueProcessing(() => {
            const scoped = this.capture(rows);
            return snapshot ? this.withData(scoped) : scoped;
        });
        const stamp = this.dataStamp();
        const exportColumns: Readonly<ExportColumn>[] = columns.map((column) => ({
            colId: column.colId,
            name: column.name,
        }));
        // The Excel writer is loaded only when an Excel export runs.
        const writer: ExportWriter | XlsxWriter =
            normalized.format === 'xlsx'
                ? new (await import('../../data/export/XlsxWriter.ts')).XlsxWriter(exportColumns)
                : normalized.format === 'csv'
                  ? new CsvWriter(exportColumns, { ...DEFAULT_CSV_OPTIONS, ...normalized.csv })
                  : normalized.format === 'json'
                    ? new JsonWriter(exportColumns)
                    : new MarkdownWriter(exportColumns);
        this.checkpoint(normalized.signal, stamp);
        const hierarchy = commands.getHierarchyView();
        const view = this.options!.document.defaultView;
        let index = 0;
        while (index < captured.length) {
            const started = Date.now();
            const end = Math.min(captured.length, index + CHUNK_ROWS);
            this.read(() => {
                while (index < end && Date.now() - started < CHUNK_MS) {
                    const row = captured[index++];
                    const data =
                        row.data ??
                        hierarchy?.getSourceRow(row.sourceIndex) ??
                        model.getSourceRow(row.sourceIndex);
                    if (data === undefined)
                        throw new Error(`Export row ${row.sourceIndex} is unavailable`);
                    writer.row(columns.map((column) => this.cell(column, row, data, raw)));
                }
            });
            if (index < captured.length) {
                await new Promise<void>((resolve) => {
                    if (view) view.setTimeout(resolve, 0);
                    else setTimeout(resolve, 0);
                });
                this.checkpoint(normalized.signal, stamp);
            }
        }
        const base = {
            rows,
            rowCount: captured.length,
            columnCount: columns.length,
            mimeType: FORMATS[normalized.format].mimeType,
            fileName,
        };
        if (normalized.format === 'xlsx') {
            const bytes = await (writer as XlsxWriter).finish();
            this.checkpoint(normalized.signal, stamp);
            return Object.freeze({ ...base, format: 'xlsx', bytes });
        }
        return Object.freeze({
            ...base,
            format: normalized.format as Exclude<DataExportFormat, 'xlsx'>,
            text: (writer as ExportWriter).finish(),
        });
    }

    /**
     * After each wait: a cancelled export rejects with the signal's reason, and a destroyed grid
     * or, for rows read lazily, changed data rejects with an error.
     */
    private checkpoint(signal: AbortSignal | undefined, stamp: string | null): void {
        signal?.throwIfAborted();
        if (!this.options) throw new Error('The grid was destroyed during the export');
        if (stamp !== null && stamp !== this.dataStamp())
            throw new Error('The rows changed during the export');
    }

    /** The data epoch and version of a source read lazily; null when rows are captured. */
    private dataStamp(): string | null {
        const commands = this.options!.commands;
        const model = commands.getRowModel();
        if (model instanceof ClientSideRowModel || isAsyncRowModel(model)) return null;
        return `${commands.getIdentityModel().getDataEpoch()}:${model.getDataVersion()}`;
    }

    /** Fills in the data of in-memory rows captured by source index. */
    private withData(
        rows: readonly Readonly<CapturedRow<T>>[],
    ): Readonly<CapturedRow<T> & { data: T }>[] {
        const commands = this.options!.commands;
        const model = commands.getRowModel();
        const hierarchy = commands.getHierarchyView();
        return rows.map((row) => {
            if (row.data !== undefined) return row as Readonly<CapturedRow<T> & { data: T }>;
            const data =
                hierarchy?.getSourceRow(row.sourceIndex) ?? model.getSourceRow(row.sourceIndex);
            if (data === undefined) throw new Error(`Export row ${row.sourceIndex} is unavailable`);
            return { ...row, data };
        });
    }

    private require(): Options<T> {
        if (!this.options) throw new Error('Cannot use a destroyed grid');
        return this.options;
    }

    private normalize(request: Readonly<DataExportRequest>): Readonly<DataExportRequest> {
        if (!isRecord(request) || Object.keys(request).some((key) => !REQUEST_KEYS.includes(key)))
            throw new TypeError(`Export request accepts ${REQUEST_KEYS.join(', ')}`);
        if (!Object.prototype.hasOwnProperty.call(FORMATS, request.format as string))
            throw new RangeError('Export format must be csv, json, markdown or xlsx');
        if (request.rows !== undefined && !ROWS.includes(request.rows))
            throw new RangeError(`Export rows must be ${ROWS.join(', ')}`);
        if (
            request.values !== undefined &&
            request.values !== 'formatted' &&
            request.values !== 'raw'
        )
            throw new RangeError('Export values must be formatted or raw');
        if (
            request.fileName !== undefined &&
            typeof request.fileName !== 'string' &&
            typeof request.fileName !== 'function'
        )
            throw new TypeError('Export file name must be a string or a function');
        const signal = request.signal;
        if (
            signal !== undefined &&
            (!isRecord(signal) || typeof (signal as AbortSignal).throwIfAborted !== 'function')
        )
            throw new TypeError('Export signal must be an AbortSignal');
        const csv = request.csv;
        if (csv !== undefined) {
            if (!isRecord(csv) || Object.keys(csv).some((key) => !CSV_KEYS.includes(key)))
                throw new TypeError(`CSV export options accept ${CSV_KEYS.join(', ')}`);
            if (csv.separator !== undefined) assertCsvSeparator(csv.separator);
            for (const key of ['neutralizeFormulas', 'bom'] as const)
                if (csv[key] !== undefined && typeof csv[key] !== 'boolean')
                    throw new TypeError(`CSV export option ${key} must be a boolean`);
        }
        return request;
    }

    /** Visible columns in display order, without the selection column. */
    private columns(): readonly Readonly<NormalizedColumn<T>>[] {
        const layout = this.options!.columns.getLayoutSnapshot();
        return [...layout.start.columns, ...layout.center.columns, ...layout.end.columns]
            .filter((column) => column.kind !== 'selection')
            .map((column) => this.options!.columns.getColumnById(column.colId)!)
            .filter((column) => column !== undefined);
    }

    private cell(
        column: Readonly<NormalizedColumn<T>>,
        row: Readonly<CapturedRow<T>>,
        data: T,
        raw: boolean,
    ): Readonly<ExportCell> {
        if (column.kind === 'hierarchy') {
            const auto = row.auto ?? { raw: '', formatted: '' };
            return { value: raw ? auto.raw : auto.formatted, raw: auto.raw };
        }
        const values = this.options!.values;
        const value = values.getValue(column, data, row.sourceIndex);
        return {
            value: raw ? value : values.formatValue(column, data, row.sourceIndex),
            raw: value,
        };
    }

    /** Runs one chunk of value reads and reports value errors as the clipboard does. */
    private read(work: () => void): void {
        const commands = this.require().commands;
        try {
            commands.runValueProcessing(work);
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                commands.emitValueError(error, 'api');
            throw error;
        }
    }

    private capture(scope: DataExportRows): readonly Readonly<CapturedRow<T>>[] {
        const commands = this.options!.commands;
        const model = commands.getRowModel();
        const hierarchy = commands.getHierarchyView();
        if (scope === 'loaded') {
            // Every cached row counts, including rows under collapsed groups.
            const loaded = hierarchy
                ? hierarchy.getEligibleSourceIndices()
                : isAsyncRowModel(model)
                  ? model.getLoadedSourceIndices()
                  : null;
            if (!loaded) return [];
            return Array.from(loaded)
                .sort((left, right) => left - right)
                .flatMap((sourceIndex) => {
                    const data =
                        hierarchy?.getSourceRow(sourceIndex) ?? model.getSourceRow(sourceIndex);
                    if (data === undefined) return [];
                    const auto = hierarchy ? groupPath(hierarchy, sourceIndex) : undefined;
                    return [{ sourceIndex, data, ...(auto ? { auto } : {}) }];
                });
        }
        if (scope === 'page') return this.captureDisplayed();
        let rows: Readonly<CapturedRow<T>>[];
        if (isClientHierarchy(hierarchy)) rows = this.captureHierarchy(hierarchy);
        else if (hierarchy) rows = this.captureDisplayed();
        else if (model instanceof ClientSideRowModel) {
            rows = [];
            for (let rank = 0; rank < model.getTotalRowCount(); rank++) {
                const sourceIndex = model.getProcessedSourceIndex(rank);
                if (sourceIndex !== undefined) rows.push({ sourceIndex });
            }
        } else {
            rows = [];
            for (let index = 0; index < model.getTotalRowCount(); index++) {
                const sourceIndex = model.getSourceIndex(index);
                if (sourceIndex !== undefined) rows.push({ sourceIndex });
            }
        }
        if (scope !== 'selected') return rows;
        const selection = commands.getSelectionModel();
        if (!selection) return [];
        const identity = hierarchy?.getIdentity() ?? commands.getIdentityModel();
        return rows.filter((row) => {
            const id = identity.getRowId(row.sourceIndex);
            return id !== undefined && selection.isRowSelected(id);
        });
    }

    /** The data rows of the current page. */
    private captureDisplayed(): Readonly<CapturedRow<T>>[] {
        const commands = this.options!.commands;
        const model = commands.getRowModel();
        const hierarchy = commands.getHierarchyView();
        const rows: Readonly<CapturedRow<T>>[] = [];
        const count = hierarchy ? hierarchy.getCounts().pageNodes : model.getDisplayedRowCount();
        for (let index = 0; index < count; index++) {
            const sourceIndex = hierarchy
                ? hierarchy.getSourceIndex(index)
                : model.getSourceIndex(index);
            if (sourceIndex === undefined) continue;
            const auto = hierarchy
                ? (groupPath(hierarchy, sourceIndex) ?? {
                      raw: hierarchy.getHierarchyCellValue(
                          index,
                          hierarchy.getAutoColumnId(),
                          true,
                      ),
                      formatted: hierarchy.getHierarchyCellValue(
                          index,
                          hierarchy.getAutoColumnId(),
                          false,
                      ),
                  })
                : undefined;
            rows.push({ sourceIndex, ...(auto ? { auto } : {}) });
        }
        return rows;
    }

    /**
     * Every data row of a client hierarchy in hierarchy order, whether its branch is expanded or
     * not. Group and total rows are left out; tree parents that carry data are kept.
     */
    private captureHierarchy(hierarchy: ClientHierarchy<T>): Readonly<CapturedRow<T>>[] {
        const context = hierarchy.getBuildContext();
        const rows: Readonly<CapturedRow<T>>[] = [];
        const stack: number[] = [...(context.visibleChildren.get(0) ?? [])].reverse();
        while (stack.length) {
            const handle = stack.pop()!;
            const leaf = context.leaves.get(handle);
            if (leaf) {
                rows.push({
                    sourceIndex: leaf.sourceIndex,
                    auto: groupPath(hierarchy, leaf.sourceIndex) ?? { raw: '', formatted: '' },
                });
                continue;
            }
            const group = context.groups.get(handle);
            if (!group) continue;
            if (group.sourceIndex !== undefined)
                rows.push({
                    sourceIndex: group.sourceIndex,
                    auto: { raw: group.keyValue, formatted: group.label },
                });
            const children = context.visibleChildren.get(handle);
            if (children) for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        }
        return rows;
    }
}
