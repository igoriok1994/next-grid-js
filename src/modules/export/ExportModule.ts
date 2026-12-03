import type { GridModule } from '../../types/modules.ts';
import type {
    DataExportCsvOptions,
    DataExportFileName,
    DataExportFormat,
    DataExportRequest,
    DataExportResult,
} from '../../types/export.ts';
import type { GridOptions } from '../../types/options.ts';
import {
    defineGridModule,
    type GridFooterPart,
    type GridModuleInstallContext,
    type GridModuleInstance,
    type GridModuleServices,
} from '../../grid/modules/GridModules.ts';
import type { MenuEntryItem } from '../../grid/MenuItems.ts';
import type { GridText } from '../../locale/GridText.ts';
import type { GridLocaleKey } from '../../locale/GridLocaleText.ts';
import { GridDataExport } from './GridDataExport.ts';
import { downloadExportResult } from './ExportDownload.ts';

/** `dataExport` after validation. */
export interface NormalizedDataExportOptions {
    readonly formats: readonly DataExportFormat[];
    readonly values?: 'formatted' | 'raw';
    readonly csv?: Readonly<DataExportCsvOptions>;
    readonly fileName?: DataExportFileName;
}

const EXPORT_FORMATS: readonly DataExportFormat[] = ['csv', 'xlsx', 'json', 'markdown'];

const FORMAT_KEYS = {
    csv: 'exportFormatCsv',
    json: 'exportFormatJson',
    markdown: 'exportFormatMarkdown',
    xlsx: 'exportFormatExcel',
} as const satisfies Readonly<Record<DataExportFormat, GridLocaleKey>>;

const MENU_IDS: readonly string[] = Object.freeze(
    EXPORT_FORMATS.map((format) => `export-${format}`),
);

export function normalizeDataExport(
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

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * A 16px decorative icon drawn with the button's text color: a sheet with a grid for an Excel
 * export, and a download arrow otherwise.
 */
function createExportIcon(doc: Document, spreadsheet: boolean): SVGSVGElement {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute(
        'class',
        spreadsheet ? 'grid-export-icon grid-export-icon-sheet' : 'grid-export-icon',
    );
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const paths = spreadsheet
        ? ['M2.5 2.5h11v11h-11z', 'M2.5 6h11M2.5 9.5h11M6.5 2.5v11']
        : ['M8 2v8', 'M4.5 7 8 10.5 11.5 7', 'M3 13.5h10'];
    for (const d of paths) {
        const path = doc.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        svg.appendChild(path);
    }
    return svg;
}

/** The footer Export control: a format list and a button, or one button for one format. */
function createFooterGroup(
    doc: Document,
    formats: readonly DataExportFormat[],
    loaded: boolean,
    text: GridText,
): { group: HTMLElement; button: HTMLButtonElement } {
    const formatLabel = (format: DataExportFormat): string => text.get(FORMAT_KEYS[format]);
    const group = doc.createElement('span');
    group.className = 'grid-export';
    // One format needs no list: the button names it and carries it.
    const single = formats.length === 1 ? formats[0] : undefined;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'grid-export-button';
    const label = doc.createElement('span');
    label.textContent =
        single === undefined
            ? text.get(loaded ? 'exportLoadedRowsButton' : 'exportButton')
            : text.get(loaded ? 'exportLoadedRowsFormatButton' : 'exportFormatButton', {
                  format: formatLabel(single),
              });
    button.append(createExportIcon(doc, single === 'xlsx'), label);
    if (single === undefined) {
        const select = doc.createElement('select');
        select.className = 'grid-export-format';
        select.setAttribute('aria-label', text.get('exportFormatList'));
        for (const format of formats) {
            const option = doc.createElement('option');
            option.value = format;
            option.textContent = formatLabel(format);
            select.appendChild(option);
        }
        group.append(select, button);
    } else {
        button.dataset.exportFormat = single;
        group.append(button);
    }
    return { group, button };
}

function setBusy(button: HTMLButtonElement, busy: boolean): void {
    if (button.disabled !== busy) button.disabled = busy;
    if (busy) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
}

/**
 * The export of a grid instance: `exportData`/`downloadExport`, the footer Export control and the
 * `export-*` body menu items, all from the same `dataExport` options.
 */
class ExportInstance<T extends object> implements GridModuleInstance<T> {
    readonly moduleName = 'export';
    readonly footer?: (document: Document) => GridFooterPart;
    readonly bodyMenu;
    readonly api;
    private readonly config: Readonly<NormalizedDataExportOptions> | false;
    private readonly loaded: boolean;
    private services: GridModuleServices<T> | null = null;
    private exporter: GridDataExport<T> | null = null;
    private busy = false;
    /** Buttons of the live footer and of measurement copies that still exist. */
    private readonly buttons = new Set<HTMLButtonElement>();

    private readonly text: GridText;

    constructor(options: Readonly<GridOptions<T>>, text: GridText) {
        this.text = text;
        const config = normalizeDataExport(options.dataExport);
        this.config = config;
        this.loaded = options.rowModelType !== undefined;
        if (config)
            this.footer = (document): GridFooterPart =>
                this.createFooterPart(document, config.formats);
        this.bodyMenu = Object.freeze({
            ids: MENU_IDS,
            defaultIds: Object.freeze(
                config ? config.formats.map((format) => `export-${format}`) : [],
            ),
            createItem: (id: string): MenuEntryItem<'bodyMenuAction'> => this.createMenuItem(id),
        });
        this.api = Object.freeze({
            exportData: (
                request: Readonly<DataExportRequest>,
            ): Promise<Readonly<DataExportResult>> => this.exportData(request),
            downloadExport: async (
                request: Readonly<DataExportRequest>,
            ): Promise<Readonly<DataExportResult>> => {
                // Read before the wait: a grid destroyed after the export finished still
                // downloads its result.
                const document = this.services?.document;
                const result = await this.exportData(request);
                downloadExportResult(document!, result);
                return result;
            },
        });
    }

    connect(services: GridModuleServices<T>): void {
        this.services = services;
        this.exporter = new GridDataExport({
            commands: services.commands,
            columns: services.columns,
            values: services.values,
            document: services.document,
        });
    }

    destroy(): void {
        this.exporter?.destroy();
        this.exporter = null;
        this.services = null;
        this.buttons.clear();
    }

    private exportData(request: Readonly<DataExportRequest>): Promise<Readonly<DataExportResult>> {
        if (!this.exporter) return Promise.reject(new Error('Cannot use a destroyed grid'));
        try {
            return this.exporter.export(request);
        } catch (error) {
            return Promise.reject(error);
        }
    }

    private createFooterPart(
        document: Document,
        formats: readonly DataExportFormat[],
    ): GridFooterPart {
        const { group, button } = createFooterGroup(document, formats, this.loaded, this.text);
        setBusy(button, this.busy);
        this.buttons.add(button);
        return {
            element: group,
            handleClick: (target: Element): boolean => {
                if (!button.contains(target)) return false;
                if (button.disabled) return true;
                const select = group.querySelector<HTMLSelectElement>('.grid-export-format');
                const format = (select?.value ?? button.dataset.exportFormat) as
                    | DataExportFormat
                    | undefined;
                if (format) this.runUiExport(format);
                return true;
            },
            destroy: (): void => {
                this.buttons.delete(button);
            },
        };
    }

    private createMenuItem(id: string): MenuEntryItem<'bodyMenuAction'> {
        const format = id.slice('export-'.length) as DataExportFormat;
        return Object.freeze({
            kind: 'item',
            key: id,
            name: this.text.get(this.loaded ? 'exportLoadedRowsMenuItem' : 'exportMenuItem', {
                format: this.text.get(FORMAT_KEYS[format]),
            }),
            isDisabled: this.busy || this.services?.commands.getPivotView() != null,
            operation: 'bodyMenuAction',
            run: (): void => this.runUiExport(format),
            ignoresTarget: true,
        });
    }

    private setBusy(busy: boolean): void {
        this.busy = busy;
        for (const button of this.buttons) setBusy(button, busy);
    }

    /**
     * The footer Export button and the body menu export items: one export at a time with the
     * footer options, failures reported as grid errors.
     */
    private runUiExport(format: DataExportFormat): void {
        const services = this.services;
        if (this.busy || !services) return;
        const options: Partial<NormalizedDataExportOptions> = this.config || {};
        this.setBusy(true);
        this.api
            .downloadExport({
                format,
                ...(options.values === undefined ? {} : { values: options.values }),
                ...(options.csv === undefined ? {} : { csv: options.csv }),
                ...(options.fileName === undefined ? {} : { fileName: options.fileName }),
            })
            .catch((error: unknown) => {
                if (!(error instanceof DOMException && error.name === 'AbortError'))
                    services.commands.emitExportError(error);
            })
            .finally(() => this.setBusy(false));
    }
}

/** Data export to CSV, Excel, JSON and Markdown, with the footer control and body menu items. */
export const ExportModule: GridModule = defineGridModule(
    'export',
    <T extends object>(
        options: Readonly<GridOptions<T>>,
        context: Readonly<GridModuleInstallContext>,
    ) => new ExportInstance<T>(options, context.text),
);
