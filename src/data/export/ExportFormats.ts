/** A column of an export table: its stable id and the header text. */
export interface ExportColumn {
    readonly colId: string;
    readonly name: string;
}

/**
 * One exported cell. `value` is what the format writes (formatted text or the raw value);
 * `raw` is the underlying value, which decides whether CSV formula neutralization applies.
 */
export interface ExportCell {
    readonly value: unknown;
    readonly raw: unknown;
}

export interface CsvFormatOptions {
    /** One character other than a quote, CR or LF. Defaults to a comma. */
    readonly separator: string;
    /** Prefix text that starts with `=`, `+`, `-`, `@`, tab or CR with `'`. */
    readonly neutralizeFormulas: boolean;
    /** Start the file with a UTF-8 byte order mark so Excel reads non-ASCII text. */
    readonly bom: boolean;
}

export const DEFAULT_CSV_OPTIONS: Readonly<CsvFormatOptions> = Object.freeze({
    separator: ',',
    neutralizeFormulas: true,
    bom: true,
});

const BOM = '\uFEFF';

/** Numbers, dates and booleans are never neutralized; text and lists of text are. */
function isTextual(raw: unknown): boolean {
    return (
        raw !== null &&
        raw !== undefined &&
        typeof raw !== 'number' &&
        typeof raw !== 'bigint' &&
        typeof raw !== 'boolean' &&
        !(raw instanceof Date)
    );
}
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Text of a value for the text formats. Dates use ISO 8601; null and undefined are empty; a list,
 * such as the keys of a group path, joins its items with ` / `.
 */
export function exportText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.map((item) => exportText(item)).join(' / ');
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
    return String(value);
}

export function assertCsvSeparator(separator: unknown): asserts separator is string {
    if (
        typeof separator !== 'string' ||
        [...separator].length !== 1 ||
        separator === '"' ||
        separator === '\r' ||
        separator === '\n'
    )
        throw new RangeError('CSV separator must be one character other than a quote or newline');
}

/** CSV with RFC 4180 quoting and CRLF records. The header is the first record. */
export class CsvWriter {
    private readonly options: Readonly<CsvFormatOptions>;
    private readonly parts: string[] = [];

    constructor(columns: readonly Readonly<ExportColumn>[], options: Readonly<CsvFormatOptions>) {
        assertCsvSeparator(options.separator);
        this.options = options;
        this.parts.push(
            (options.bom ? BOM : '') +
                columns.map((column) => this.field(column.name, false)).join(options.separator),
        );
    }

    row(cells: readonly Readonly<ExportCell>[]): void {
        this.parts.push(
            cells
                .map((cell) =>
                    this.field(
                        exportText(cell.value),
                        this.options.neutralizeFormulas && isTextual(cell.raw),
                    ),
                )
                .join(this.options.separator),
        );
    }

    finish(): string {
        return this.parts.join('\r\n') + '\r\n';
    }

    private field(text: string, neutralize: boolean): string {
        if (neutralize && FORMULA_START.test(text)) text = `'${text}`;
        return text.includes(this.options.separator) ||
            text.includes('"') ||
            text.includes('\r') ||
            text.includes('\n')
            ? `"${text.replaceAll('"', '""')}"`
            : text;
    }
}

/** A JSON array of objects keyed by column id. Values keep their JSON types. */
export class JsonWriter {
    private readonly columns: readonly Readonly<ExportColumn>[];
    private readonly records: Record<string, unknown>[] = [];

    constructor(columns: readonly Readonly<ExportColumn>[]) {
        this.columns = columns;
    }

    row(cells: readonly Readonly<ExportCell>[]): void {
        const record: Record<string, unknown> = {};
        // Defined, not assigned, so a column id such as `__proto__` stays an own field.
        this.columns.forEach((column, index) => {
            Object.defineProperty(record, column.colId, {
                value: jsonValue(cells[index].value),
                enumerable: true,
                writable: true,
                configurable: true,
            });
        });
        this.records.push(record);
    }

    finish(): string {
        return JSON.stringify(this.records, null, 2) + '\n';
    }
}

function jsonValue(value: unknown): unknown {
    if (value === undefined) return null;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (typeof value === 'function' || typeof value === 'symbol') return String(value);
    return value;
}

/** A GitHub-flavored Markdown table. Pipes and backslashes are escaped; line breaks become `<br>`. */
export class MarkdownWriter {
    private readonly parts: string[] = [];

    constructor(columns: readonly Readonly<ExportColumn>[]) {
        this.parts.push(line(columns.map((column) => markdownText(column.name))));
        this.parts.push(line(columns.map(() => '---')));
    }

    row(cells: readonly Readonly<ExportCell>[]): void {
        this.parts.push(line(cells.map((cell) => markdownText(exportText(cell.value)))));
    }

    finish(): string {
        return this.parts.join('\n') + '\n';
    }
}

function line(fields: readonly string[]): string {
    return `| ${fields.join(' | ')} |`;
}

function markdownText(text: string): string {
    return text
        .replaceAll('\\', '\\\\')
        .replaceAll('|', '\\|')
        .replace(/\r\n|\r|\n/g, '<br>');
}

export type ExportWriter = CsvWriter | JsonWriter | MarkdownWriter;
