/**
 * Data export: CSV, JSON, Markdown and Excel from the grid's rows, independent of what is
 * rendered.
 */

export type DataExportFormat = 'csv' | 'json' | 'markdown' | 'xlsx';

/**
 * Which rows an export reads.
 *
 * - `filtered`: every row that passes the filters, in sort order, across all pages (client).
 * - `page`: the rows of the current page (client).
 * - `selected`: the selected rows among `filtered`, in the same order (client).
 * - `loaded`: the rows a remote source has loaded; the only scope of remote sources.
 *
 * Grouped data exports leaf rows only; tree data also exports parent rows that carry data.
 * Pinned rows, totals and pivot results are not exported.
 */
export type DataExportRows = 'filtered' | 'page' | 'selected' | 'loaded';

export interface DataExportCsvOptions {
    /** One character other than a quote or newline. Defaults to a comma. */
    readonly separator?: string;
    /**
     * Prefixes text that starts with `=`, `+`, `-`, `@`, tab or CR with `'`, so a spreadsheet does
     * not run it as a formula. Numbers and dates are never changed. Defaults to true.
     */
    readonly neutralizeFormulas?: boolean;
    /** Starts the file with a UTF-8 byte order mark. Defaults to true. */
    readonly bom?: boolean;
}

/** What a file name function receives. */
export interface DataExportFileNameContext {
    readonly format: DataExportFormat;
    readonly rows: DataExportRows;
    /** When the export started. */
    readonly date: Date;
}

/**
 * A download name: a fixed string, or a function that builds one for each export. Directories
 * are removed and the format's extension is added when missing. Without one the name is
 * `export-YYYY-MM-DD-HHmm` in local time, for example `export-2026-12-01-1430.csv`.
 */
export type DataExportFileName =
    | string
    | ((context: Readonly<DataExportFileNameContext>) => string);

export interface DataExportRequest {
    readonly format: DataExportFormat;
    /** Defaults to `filtered` for client sources and `loaded` for remote ones. */
    readonly rows?: DataExportRows;
    /**
     * `formatted` writes what the cells show; `raw` writes the underlying values. Defaults to
     * `raw` for JSON and `formatted` for the other formats. Excel writes numbers, booleans and
     * dates as typed cells from their raw value either way, so a spreadsheet can calculate.
     */
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<DataExportCsvOptions>;
    /**
     * The download name. Defaults to `export` with the start date and time. The `dataExport`
     * option's `fileName` applies only to the footer and menu exports, not to this request.
     */
    readonly fileName?: DataExportFileName;
    /** Cancels the export; the promise then rejects with an `AbortError`. */
    readonly signal?: AbortSignal;
}

interface DataExportResultBase {
    readonly rows: DataExportRows;
    readonly rowCount: number;
    readonly columnCount: number;
    readonly mimeType: string;
    readonly fileName: string;
}

/** CSV, JSON or Markdown as text. */
export interface DataExportTextResult extends DataExportResultBase {
    readonly format: Exclude<DataExportFormat, 'xlsx'>;
    readonly text: string;
}

/** An Excel workbook as the bytes of an `.xlsx` file. */
export interface DataExportExcelResult extends DataExportResultBase {
    readonly format: 'xlsx';
    readonly bytes: Uint8Array;
}

export type DataExportResult = DataExportTextResult | DataExportExcelResult;

/** The result type of a request for `F`: bytes for Excel, text otherwise. */
export type DataExportResultFor<F extends DataExportFormat> = F extends 'xlsx'
    ? DataExportExcelResult
    : DataExportTextResult;

/** The footer Export control. Without it, `exportData` and `downloadExport` still work. */
export interface DataExportOptions {
    /**
     * Formats offered in the footer and the body menu, in this order. One format, given alone or
     * as a one-item list, shows a single button such as "Export CSV" without a format list.
     * Defaults to CSV, Excel, JSON and Markdown.
     */
    readonly formats?: DataExportFormat | readonly DataExportFormat[];
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<DataExportCsvOptions>;
    /**
     * The download name of the footer and menu exports. Defaults to `export` with the start
     * date and time. `exportData` and `downloadExport` requests take their own `fileName`.
     */
    readonly fileName?: DataExportFileName;
}
