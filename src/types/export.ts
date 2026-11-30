/** Data export: CSV, JSON and Markdown from the grid's rows, independent of what is rendered. */

export type DataExportFormat = 'csv' | 'json' | 'markdown';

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

export interface DataExportRequest {
    readonly format: DataExportFormat;
    /** Defaults to `filtered` for client sources and `loaded` for remote ones. */
    readonly rows?: DataExportRows;
    /**
     * `formatted` writes what the cells show; `raw` writes the underlying values. Defaults to
     * `raw` for JSON and `formatted` for the other formats.
     */
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<DataExportCsvOptions>;
    /**
     * The download name, without directories. The format's extension is added when missing.
     * Defaults to `export`.
     */
    readonly fileName?: string;
    /** Cancels the export; the promise then rejects with an `AbortError`. */
    readonly signal?: AbortSignal;
}

export interface DataExportResult {
    readonly format: DataExportFormat;
    readonly rows: DataExportRows;
    readonly rowCount: number;
    readonly columnCount: number;
    readonly text: string;
    readonly mimeType: string;
    readonly fileName: string;
}

/** The footer Export control. Without it, `exportData` and `downloadExport` still work. */
export interface DataExportOptions {
    /** Formats offered in the footer, in this order. Defaults to CSV, JSON and Markdown. */
    readonly formats?: readonly DataExportFormat[];
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<DataExportCsvOptions>;
    /** The download name; the format's extension is added when missing. Defaults to `export`. */
    readonly fileName?: string;
}
