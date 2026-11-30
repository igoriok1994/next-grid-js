import { createZip, type Deflate, browserDeflate } from './Zip.ts';
import { exportText, type ExportCell, type ExportColumn } from './ExportFormats.ts';

/** Excel's sheet limits, the header row included. */
export const XLSX_MAX_ROWS = 1_048_576;
export const XLSX_MAX_COLUMNS = 16_384;
export const XLSX_MAX_CELL_TEXT = 32_767;

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_RELATIONSHIPS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** Style indexes in `styles.xml`. */
const DATE_STYLE = 1;
const HEADER_STYLE = 2;
const MS_PER_DAY = 86_400_000;
/** Excel serial day 25569 is 1970-01-01. Earlier serials suffer the 1900 leap-year bug. */
const UNIX_EPOCH_SERIAL = 25_569;
const FIRST_SAFE_DATE = Date.UTC(1900, 2, 1);
/** Characters of the `yyyy-mm-dd hh:mm:ss` date format. */
const DATE_WIDTH = 19;
const MIN_COLUMN_WIDTH = 8;
const MAX_COLUMN_WIDTH = 60;

/**
 * A column width that fits its widest value, within a readable range. Excel measures widths in
 * digit widths; letters such as capitals are wider, hence the extra tenth and the padding.
 */
function columnWidth(characters: number): number {
    return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.ceil(characters * 1.1) + 2));
}

/** A1-style column name: A, B, ..., Z, AA, AB, ... */
export function columnName(index: number): string {
    let name = '';
    for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26))
        name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
    return name;
}

/**
 * Text safe for XML 1.0: control characters other than tab and line breaks, unpaired
 * surrogates and U+FFFE/U+FFFF are removed; markup characters are escaped.
 */
export function xmlText(text: string): string {
    return text
        .replace(
            // Matching control characters is the purpose: XML 1.0 does not allow them.
            // eslint-disable-next-line no-control-regex
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
            '',
        )
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}

function textCell(reference: string, text: string, style?: number): string {
    if (text.length > XLSX_MAX_CELL_TEXT)
        throw new RangeError(
            `Excel cell ${reference} exceeds ${XLSX_MAX_CELL_TEXT} characters of text`,
        );
    const space = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : '';
    const styleAttribute = style === undefined ? '' : ` s="${style}"`;
    return `<c r="${reference}" t="inlineStr"${styleAttribute}><is><t${space}>${xmlText(text)}</t></is></c>`;
}

/**
 * One cell. Finite numbers, booleans and dates from 1900-03-01 on are written typed from their
 * raw value, so Excel can calculate with them; everything else is text, as the export shows it.
 */
function cell(reference: string, value: Readonly<ExportCell>): { xml: string; width: number } {
    const raw = value.raw;
    if (typeof raw === 'number' && Number.isFinite(raw))
        return { xml: `<c r="${reference}"><v>${raw}</v></c>`, width: String(raw).length };
    if (typeof raw === 'boolean')
        // Excel shows booleans in its own language, for example "ИСТИНА" or "FALSCH".
        return { xml: `<c r="${reference}" t="b"><v>${raw ? 1 : 0}</v></c>`, width: 7 };
    if (raw instanceof Date && !Number.isNaN(raw.getTime()) && raw.getTime() >= FIRST_SAFE_DATE)
        return {
            xml: `<c r="${reference}" s="${DATE_STYLE}"><v>${raw.getTime() / MS_PER_DAY + UNIX_EPOCH_SERIAL}</v></c>`,
            width: DATE_WIDTH,
        };
    const text = exportText(value.value);
    return text === ''
        ? { xml: '', width: 0 }
        : { xml: textCell(reference, text), width: textWidth(text) };
}

/** The longest line, in characters; Excel column widths count characters too. */
function textWidth(text: string): number {
    let longest = 0;
    for (const line of text.split(/\r\n|\r|\n/)) longest = Math.max(longest, line.length);
    return longest;
}

/**
 * A single-sheet workbook. The header row is bold and frozen; dates use a date format. There are
 * no other styles, formulas or shared strings, so the package stays small and predictable.
 */
export class XlsxWriter {
    private readonly parts: string[] = [];
    private readonly columnCount: number;
    /** The widest value of each column, header included, in characters. */
    private readonly widths: number[];
    private rowCount = 1;

    constructor(columns: readonly Readonly<ExportColumn>[]) {
        if (columns.length > XLSX_MAX_COLUMNS)
            throw new RangeError(`Excel sheets hold at most ${XLSX_MAX_COLUMNS} columns`);
        this.columnCount = columns.length;
        // Bold header text is a little wider than regular text.
        this.widths = columns.map((column) => textWidth(column.name) + 1);
        this.parts.push(
            `<row r="1">${columns
                .map((column, index) =>
                    textCell(`${columnName(index)}1`, column.name, HEADER_STYLE),
                )
                .join('')}</row>`,
        );
    }

    row(cells: readonly Readonly<ExportCell>[]): void {
        if (this.rowCount >= XLSX_MAX_ROWS)
            throw new RangeError(`Excel sheets hold at most ${XLSX_MAX_ROWS - 1} data rows`);
        const number = ++this.rowCount;
        let xml = '';
        for (let index = 0; index < this.columnCount; index++) {
            const written = cell(`${columnName(index)}${number}`, cells[index]);
            xml += written.xml;
            if (written.width > this.widths[index]) this.widths[index] = written.width;
        }
        this.parts.push(`<row r="${number}">${xml}</row>`);
    }

    async finish(deflate: Deflate | null = browserDeflate): Promise<Uint8Array> {
        const encoder = new TextEncoder();
        const file = (name: string, xml: string): { name: string; data: Uint8Array } => ({
            name,
            data: encoder.encode(XML_HEADER + xml),
        });
        const lastCell = `${columnName(Math.max(0, this.columnCount - 1))}${this.rowCount}`;
        return createZip(
            [
                file(
                    '[Content_Types].xml',
                    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
                        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
                        '<Default Extension="xml" ContentType="application/xml"/>' +
                        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
                        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
                        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
                        '</Types>',
                ),
                file(
                    '_rels/.rels',
                    `<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">` +
                        `<Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="xl/workbook.xml"/>` +
                        '</Relationships>',
                ),
                file(
                    'xl/workbook.xml',
                    `<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}">` +
                        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
                ),
                file(
                    'xl/_rels/workbook.xml.rels',
                    `<Relationships xmlns="${PACKAGE_RELATIONSHIPS}">` +
                        `<Relationship Id="rId1" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet1.xml"/>` +
                        `<Relationship Id="rId2" Type="${RELATIONSHIPS}/styles" Target="styles.xml"/>` +
                        '</Relationships>',
                ),
                file(
                    'xl/styles.xml',
                    `<styleSheet xmlns="${MAIN}">` +
                        '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>' +
                        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
                        '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
                        '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
                        '<fill><patternFill patternType="gray125"/></fill></fills>' +
                        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
                        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
                        '<cellXfs count="3">' +
                        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
                        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
                        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
                        '</cellXfs>' +
                        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
                        '</styleSheet>',
                ),
                file(
                    'xl/worksheets/sheet1.xml',
                    `<worksheet xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}">` +
                        `<dimension ref="A1:${lastCell}"/>` +
                        '<sheetViews><sheetView workbookViewId="0">' +
                        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
                        '</sheetView></sheetViews>' +
                        (this.columnCount > 0
                            ? `<cols>${this.widths
                                  .map(
                                      (width, index) =>
                                          `<col min="${index + 1}" max="${index + 1}" width="${columnWidth(width)}" customWidth="1"/>`,
                                  )
                                  .join('')}</cols>`
                            : '') +
                        `<sheetData>${this.parts.join('')}</sheetData></worksheet>`,
                ),
            ],
            deflate,
        );
    }
}
