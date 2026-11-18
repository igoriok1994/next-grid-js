import type {
    CellMutationResult,
    CellValueChange,
    ClipboardCopyOptions,
    ClipboardOptions,
    GridEventSource,
} from '../types.ts';
import type { ColumnModel } from '../model/ColumnModel.ts';
import { RowIdentityError } from '../model/RowIdentityModel.ts';
import { GridValueError, type ValueService } from '../model/ValueService.ts';
import type { GridCommandPipeline, GridCommandVersions } from './GridCommandPipeline.ts';
import {
    prepareClipboardTargets,
    preparePasteChanges,
    normalizeSpanWriteChanges,
    type ClipboardTargetContext,
    type ClipboardTargets,
} from '../data/clipboard/ClipboardTargets.ts';
import { decodeTsv, encodeTsv } from '../data/clipboard/TsvCodec.ts';

interface Options<T extends object> {
    readonly root: HTMLElement;
    readonly config: Readonly<Required<ClipboardOptions>>;
    readonly commands: GridCommandPipeline<T>;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
}
interface Packet {
    readonly targets: Readonly<ClipboardTargets>;
    readonly epoch: string;
    readonly versions: Readonly<GridCommandVersions>;
    readonly clear?: readonly Readonly<CellValueChange>[];
}
interface CopyPacket extends Packet {
    readonly kind: 'body';
    readonly text: string;
}
interface RegionCopyPacket {
    readonly kind: 'region';
    readonly text: string;
}
const PINNED_READONLY: Readonly<CellMutationResult> = Object.freeze({
    status: 'readonly',
    index: 0,
    message: 'Pinned rows are read-only',
});
type Source = Extract<GridEventSource, 'api' | 'ui'>;
type ClipboardOperation = 'clipboardRead' | 'clipboardWrite' | 'clipboardData';

/** Optional native IO boundary; logical targets and all writes retain their existing owners. */
export class GridClipboardController<T extends object> {
    private options: Options<T> | null;
    private composing = false;

    constructor(options: Options<T>) {
        this.options = options;
        for (const type of ['copy', 'cut', 'paste'] as const)
            options.root.addEventListener(type, this.onTransfer);
        options.root.addEventListener('compositionstart', this.onCompositionStart);
        options.root.addEventListener('compositionend', this.onCompositionEnd);
        options.root.addEventListener('focusout', this.onCompositionEnd);
    }

    getText(options?: Readonly<ClipboardCopyOptions>): string | null {
        return this.copyPacket(options, 'api')?.text ?? null;
    }

    async copy(options?: Readonly<ClipboardCopyOptions>): Promise<string | null> {
        const text = this.getText(options);
        if (text === null) return null;
        await this.write(text);
        return text;
    }

    async cut(
        options?: Readonly<ClipboardCopyOptions>,
    ): Promise<Readonly<CellMutationResult> | null> {
        if (this.isRegionFocus()) return PINNED_READONLY;
        const packet = this.copyPacket(options, 'api', true);
        if (!packet) return null;
        if (packet.kind === 'region') return PINNED_READONLY;
        await this.write(packet.text);
        return this.current(packet)
            ? this.clear(packet, 'cut')
            : Object.freeze({ status: 'stale' });
    }

    pasteText(text: string): Readonly<CellMutationResult> | null {
        if (this.isRegionFocus()) return PINNED_READONLY;
        const packet = this.snapshot('api');
        return packet ? this.pastePacket(packet, text, 'api') : null;
    }

    async paste(): Promise<Readonly<CellMutationResult> | null> {
        if (this.isRegionFocus()) return PINNED_READONLY;
        const packet = this.snapshot('api');
        if (!packet) return null;
        const text = await this.read();
        return this.current(packet)
            ? this.pastePacket(packet, text, 'api')
            : Object.freeze({ status: 'stale' });
    }

    delete(): Readonly<CellMutationResult> | null {
        if (this.isRegionFocus()) return PINNED_READONLY;
        const packet = this.snapshot('api');
        return packet ? this.clear(packet, 'delete') : null;
    }

    handleKey(event: KeyboardEvent): boolean {
        if (
            (event.key !== 'Delete' && event.key !== 'Backspace') ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey ||
            !this.canHandle(event)
        )
            return false;
        try {
            if (this.isRegionFocus()) {
                this.feedback(PINNED_READONLY);
                return true;
            }
            const packet = this.snapshot('ui');
            if (!packet) return false;
            this.feedback(this.clear(packet, 'delete'));
        } catch (error) {
            this.nativeError('clipboardData', error);
        }
        return true;
    }

    destroy(): void {
        const options = this.options;
        if (!options) return;
        for (const type of ['copy', 'cut', 'paste'] as const)
            options.root.removeEventListener(type, this.onTransfer);
        options.root.removeEventListener('compositionstart', this.onCompositionStart);
        options.root.removeEventListener('compositionend', this.onCompositionEnd);
        options.root.removeEventListener('focusout', this.onCompositionEnd);
        this.options = null;
        this.composing = false;
    }

    private isRegionFocus(): boolean {
        return (
            (this.options?.commands.getPivotView() !== null && this.options !== null) ||
            this.options?.commands.getFocusPosition()?.kind === 'region'
        );
    }

    private context(): ClipboardTargetContext {
        return this.options!.commands.getClipboardContext();
    }

    private snapshot(source: Source): Packet | null {
        return this.query(() => {
            const context = this.context();
            const targets = prepareClipboardTargets(context, this.options!.config.maxCells);
            return targets
                ? Object.freeze({
                      targets,
                      epoch: context.dataEpoch,
                      versions: this.options!.commands.getVersions(),
                  })
                : null;
        }, source);
    }

    private copyPacket(
        input: Readonly<ClipboardCopyOptions> | undefined,
        source: Source,
        cutting = false,
    ): CopyPacket | RegionCopyPacket | null {
        return this.query(() => {
            const options = this.options!;
            if (
                input !== undefined &&
                (input === null ||
                    typeof input !== 'object' ||
                    Array.isArray(input) ||
                    Reflect.ownKeys(input).some((key) => key !== 'raw'))
            )
                throw new TypeError('Clipboard copy options only accept raw boolean');
            const requestedRaw = input?.raw;
            if (requestedRaw !== undefined && typeof requestedRaw !== 'boolean')
                throw new TypeError('Clipboard copy options only accept raw boolean');
            const raw = requestedRaw ?? options.config.copyMode === 'raw';
            if (options.commands.getPivotView()) {
                const text = options.commands.getPivotClipboardText(
                    raw,
                    options.config.maxCells,
                    options.config.maxTextLength,
                );
                return text === null ? null : Object.freeze({ kind: 'region', text });
            }
            const focus = options.commands.getFocusPosition();
            if (focus?.kind === 'region') {
                if (options.commands.getPinnedRegionRank(focus.row) === undefined) return null;
                const value = options.commands.getPinnedCellValue(focus.row, focus.colId, raw);
                const text =
                    value == null
                        ? ''
                        : value instanceof Date
                          ? value.toISOString()
                          : String(value);
                return Object.freeze({
                    kind: 'region',
                    text: encodeTsv(
                        [[text]],
                        options.config.maxCells,
                        options.config.maxTextLength,
                    ),
                });
            }
            const context = this.context();
            const selected = cutting
                ? prepareClipboardTargets(context, options.config.maxCells)
                : null;
            const clear = selected ? this.prepareClear(selected, context) : undefined;
            const targets = prepareClipboardTargets(context, options.config.maxCells, true);
            if (!targets) return null;
            let retainedLength =
                targets.rows.length * (targets.columns.length - 1) + (targets.rows.length - 1) * 2;
            if (retainedLength > options.config.maxTextLength)
                throw new RangeError('Clipboard text limit exceeded');
            const matrix = targets.rows.map(() =>
                new Array<string>(targets.columns.length).fill(''),
            );
            const rows = new Map<number, T>();
            for (const cell of targets.cells) {
                const span = context.spans?.getSpanForCell(cell.displayIndex, cell.colId);
                if (
                    span &&
                    (cell.colId !== span.anchor.colId || cell.displayIndex !== span.displayIndex)
                )
                    continue;
                let text: string;
                try {
                    if (
                        cell.sourceIndex === undefined ||
                        options.columns.getColumnById(cell.colId)?.kind === 'hierarchy'
                    ) {
                        const value = options.commands.getHierarchyCellValue(
                            cell.displayIndex,
                            cell.colId,
                            raw,
                        );
                        text = value == null ? '' : String(value);
                    } else {
                        let data = rows.get(cell.sourceIndex);
                        if (data === undefined) {
                            data = options.commands.getRowModel().getSourceRow(cell.sourceIndex);
                            if (data === undefined)
                                throw new Error('Clipboard row data unavailable');
                            rows.set(cell.sourceIndex, data);
                        }
                        const column = options.columns.getColumnById(cell.colId)!;
                        const value = raw
                            ? options.values.getValue(column, data, cell.sourceIndex)
                            : options.values.formatValue(column, data, cell.sourceIndex);
                        text =
                            value == null
                                ? ''
                                : value instanceof Date
                                  ? value.toISOString()
                                  : String(value);
                    }
                } catch (error) {
                    if (error instanceof GridValueError) throw error;
                    throw new GridValueError(
                        'clipboardRead',
                        cell.colId,
                        cell.sourceIndex === undefined ? [] : [cell.sourceIndex],
                        error instanceof Error ? error.message : String(error),
                        error,
                    );
                }
                retainedLength += text.length;
                if (retainedLength > options.config.maxTextLength)
                    throw new RangeError('Clipboard text limit exceeded');
                matrix[cell.row][cell.column] = text;
            }
            return Object.freeze({
                kind: 'body',
                targets,
                clear,
                epoch: context.dataEpoch,
                versions: options.commands.getVersions(),
                text: encodeTsv(matrix, options.config.maxCells, options.config.maxTextLength),
            });
        }, source);
    }

    private pastePacket(
        packet: Packet,
        text: string,
        source: Source,
    ): Readonly<CellMutationResult> {
        const options = this.options!;
        const changes = this.query(
            () =>
                preparePasteChanges(
                    packet.targets,
                    decodeTsv(text, options.config.maxCells, options.config.maxTextLength),
                    this.context(),
                    options.config.maxCells,
                ),
            source,
        );
        return options.commands.applyCellChanges(changes, {
            origin: 'paste',
            dataEpoch: packet.epoch,
            modelVersion: packet.versions.modelVersion,
        });
    }

    private clear(packet: Packet, origin: 'cut' | 'delete'): Readonly<CellMutationResult> {
        return this.options!.commands.applyCellChanges(
            packet.clear ?? this.prepareClear(packet.targets, this.context()),
            { origin, dataEpoch: packet.epoch, modelVersion: packet.versions.modelVersion },
        );
    }

    private prepareClear(
        targets: Readonly<ClipboardTargets>,
        context: ClipboardTargetContext,
    ): readonly Readonly<CellValueChange>[] {
        return normalizeSpanWriteChanges(
            targets.cells.map(
                (cell): Readonly<CellValueChange> => ({
                    cell: { row: { displayIndex: cell.displayIndex }, colId: cell.colId },
                    newValue: null,
                }),
            ),
            context.spans,
        );
    }

    private current(packet: Packet): boolean {
        const options = this.options;
        if (!options || options.commands.getIdentityModel().getDataEpoch() !== packet.epoch)
            return false;
        const versions = options.commands.getVersions();
        return (Object.keys(packet.versions) as (keyof GridCommandVersions)[]).every(
            (key) => versions[key] === packet.versions[key],
        );
    }

    private query<R>(work: () => R, source: Source): R {
        const commands = this.options!.commands;
        commands.assertCanMutate();
        try {
            return commands.runValueProcessing(work);
        } catch (error) {
            if (error instanceof GridValueError || error instanceof RowIdentityError)
                commands.emitValueError(error, source);
            throw error;
        }
    }

    private async write(text: string): Promise<void> {
        try {
            const clipboard = this.options?.root.ownerDocument.defaultView?.navigator.clipboard;
            if (!clipboard?.writeText) throw new Error('Clipboard write is unavailable');
            await clipboard.writeText(text);
        } catch (error) {
            this.options?.commands.emitClipboardError('clipboardWrite', error, 'api');
            throw error;
        }
    }

    private async read(): Promise<string> {
        try {
            const clipboard = this.options?.root.ownerDocument.defaultView?.navigator.clipboard;
            if (!clipboard?.readText) throw new Error('Clipboard read is unavailable');
            const text = await clipboard.readText();
            if (typeof text !== 'string') throw new TypeError('Clipboard read must return text');
            return text;
        } catch (error) {
            this.options?.commands.emitClipboardError('clipboardRead', error, 'api');
            throw error;
        }
    }

    private canHandle(event: Event): boolean {
        const root = this.options?.root;
        if (
            !root ||
            event.defaultPrevented ||
            this.composing ||
            root.ownerDocument.activeElement !== root
        )
            return false;
        const ElementClass = root.ownerDocument.defaultView?.Element;
        if (
            ElementClass &&
            event.target instanceof ElementClass &&
            event.target.closest(
                '.grid-editor,input,textarea,select,button,[contenteditable]:not([contenteditable="false"])',
            )
        )
            return false;
        return root.ownerDocument.defaultView?.getSelection()?.isCollapsed !== false;
    }

    private feedback(result: Readonly<CellMutationResult>): void {
        if (
            result.status === 'invalid' ||
            result.status === 'readonly' ||
            result.status === 'unavailable'
        )
            this.options!.commands.emitClipboardError(
                'clipboardData',
                new Error(result.message),
                'ui',
            );
    }

    private nativeError(operation: ClipboardOperation, error: unknown): void {
        if (error instanceof AggregateError) throw error;
        if (!(error instanceof GridValueError || error instanceof RowIdentityError))
            this.options?.commands.emitClipboardError(operation, error, 'ui');
    }

    private readonly onTransfer = (event: ClipboardEvent): void => {
        if (!this.canHandle(event)) return;
        let operation: ClipboardOperation = 'clipboardData';
        try {
            if (event.type !== 'copy' && this.isRegionFocus()) {
                event.preventDefault();
                this.feedback(PINNED_READONLY);
                return;
            }
            const data = event.clipboardData;
            if (!data) throw new Error('Native clipboard data unavailable');
            if (event.type === 'paste') {
                if (!Array.from(data.types).includes('text/plain')) return;
                const packet = this.snapshot('ui');
                if (!packet) return;
                operation = 'clipboardRead';
                const text = data.getData('text/plain');
                operation = 'clipboardData';
                event.preventDefault();
                this.feedback(this.pastePacket(packet, text, 'ui'));
            } else {
                const packet = this.copyPacket(undefined, 'ui', event.type === 'cut');
                if (!packet) return;
                operation = 'clipboardWrite';
                data.setData('text/plain', packet.text);
                operation = 'clipboardData';
                event.preventDefault();
                if (event.type === 'cut' && packet.kind === 'body')
                    this.feedback(this.clear(packet, 'cut'));
            }
        } catch (error) {
            this.nativeError(operation, error);
        }
    };
    private readonly onCompositionStart = (): void => {
        this.composing = true;
    };
    private readonly onCompositionEnd = (): void => {
        this.composing = false;
    };
}
