import type {
    CellMutationResult,
    CellValueChange,
    ClipboardCopyOptions,
    ClipboardOptions,
    FocusPosition,
    GridEventSource,
} from '../../types.ts';
import type { BodyMenuTarget } from '../../types/menus.ts';
import { isAsyncRowModel } from '../../model/AsyncRowModel.ts';
import type { ColumnModel } from '../../model/ColumnModel.ts';
import { RowIdentityError } from '../../model/RowIdentityModel.ts';
import { GridValueError, type ValueService } from '../../model/ValueService.ts';
import type { GridCommandPipeline, GridCommandVersions } from '../../grid/GridCommandPipeline.ts';
import {
    prepareClipboardTargets,
    preparePasteChanges,
    normalizeSpanWriteChanges,
    type ClipboardTargetContext,
    type ClipboardTargets,
} from '../../data/clipboard/ClipboardTargets.ts';
import { decodeTsv, encodeTsv } from '../../data/clipboard/TsvCodec.ts';
import type { ClipboardFeedback } from './GridClipboardFeedback.ts';

interface Options<T extends object> {
    readonly root: HTMLElement;
    readonly config: Readonly<Required<ClipboardOptions>>;
    readonly commands: GridCommandPipeline<T>;
    readonly columns: ColumnModel<T>;
    readonly values: ValueService<T>;
    /** Receives completed keyboard and menu operations; API calls give no feedback. */
    readonly feedback?: (feedback: Readonly<ClipboardFeedback>) => void;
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
    /** Copied cells; 0 when a pivot copy does not count them. */
    readonly count: number;
}
const PINNED_READONLY: Readonly<CellMutationResult> = Object.freeze({
    status: 'readonly',
    index: 0,
    message: 'Pinned rows are read-only',
});
type Source = Extract<GridEventSource, 'api' | 'ui'>;

/** A copy from the body menu: the frozen menu target instead of the focus and selection. */
export interface ClipboardMenuCopy {
    readonly target: Readonly<BodyMenuTarget>;
    /** Inside the selection the copy covers the selection, as Ctrl+C does. */
    readonly isInSelection: boolean;
    /** Whole rows: the target row, or the selected rows when it is one of them. */
    readonly rows: boolean;
    /** A first line of the copied column names. */
    readonly headers: boolean;
}

function cellText(value: unknown): string {
    return value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
}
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

    /**
     * Whether a menu copy has every row and cell it needs. Body targets are resolved without
     * reading values, within `maxCells`, and nothing is reported.
     */
    canCopyTarget(request: Readonly<ClipboardMenuCopy>): boolean {
        const options = this.options;
        if (!options) return false;
        try {
            return options.commands.runValueProcessing(() => {
                const { target } = request;
                if (options.commands.getPivotView()) {
                    if (request.rows || request.headers) return false;
                    if (!request.isInSelection && target.kind !== 'pivotResult') return false;
                    return this.copyPacket(undefined, 'ui', false, request, false) !== null;
                }
                if (target.kind === 'region')
                    return options.commands.getPinnedRegionRank(target.row) !== undefined;
                if (target.kind !== 'cell') return false;
                const context = this.menuContext(request);
                const targets =
                    context && prepareClipboardTargets(context, options.config.maxCells, true);
                if (!targets) return false;
                // A remote row can have a source slot before its block loads. Async stores are
                // read without callbacks; a direct row source is read lazily when the item runs.
                const rows = options.commands.getRowModel();
                return (
                    !isAsyncRowModel(rows) ||
                    targets.cells.every(
                        (cell) =>
                            cell.sourceIndex === undefined ||
                            rows.getSourceRow(cell.sourceIndex) !== undefined,
                    )
                );
            });
        } catch {
            return false;
        }
    }

    /**
     * Copies the menu target. The clipboard write starts synchronously, inside the activation
     * that ran the item, as Safari requires.
     */
    copyTarget(request: Readonly<ClipboardMenuCopy>): Promise<string | null> {
        let packet: CopyPacket | RegionCopyPacket | null;
        try {
            packet = this.copyPacket(undefined, 'ui', false, request);
        } catch (error) {
            this.nativeError('clipboardData', error);
            return Promise.resolve(null);
        }
        if (!packet) return Promise.resolve(null);
        const copied = packet;
        // The write reports its own failure as a clipboardWrite error.
        return this.write(copied.text, 'ui').then(
            () => {
                // The rows may have changed while the browser wrote the text; the copied display
                // indices would then address other rows, so only the count is announced.
                if (copied.kind === 'body' && !this.current(copied))
                    this.notify({ kind: 'copy', cells: [], count: copied.targets.cells.length });
                else this.notifyCopy(copied, 'copy');
                return copied.text;
            },
            () => {
                // The failure is reported as a clipboardWrite error; the hint tells the user
                // that the keyboard shortcut still works.
                this.notify({ kind: 'writeBlocked' });
                return null;
            },
        );
    }

    /** Paste needs an editable data cell on a source row, outside pivot and pinned rows. */
    canPasteTarget(target: Readonly<BodyMenuTarget>, isInSelection: boolean): boolean {
        const options = this.options;
        if (!options || options.commands.getPivotView() || target.kind !== 'cell') return false;
        try {
            return options.commands.runValueProcessing(() => {
                const context = this.pasteContext(target, isInSelection);
                const targets = prepareClipboardTargets(context, options.config.maxCells);
                return (
                    targets !== null &&
                    targets.cells.some((cell) => this.isPasteEditable(cell.colId, cell.sourceIndex))
                );
            });
        } catch {
            return false;
        }
    }

    /**
     * Pastes at the menu target: into the selection when the target is inside it, otherwise
     * starting at the target cell. Targets are frozen before the read; when they change while the
     * browser reads the clipboard, the result is stale and nothing is written. Failures are
     * reported as grid errors and resolve to null.
     */
    async pasteTarget(
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): Promise<Readonly<CellMutationResult> | null> {
        if (!this.options || this.options.commands.getPivotView() || target.kind !== 'cell')
            return null;
        try {
            const packet = this.snapshot('ui', this.pasteContext(target, isInSelection));
            if (!packet) return null;
            let text: string;
            try {
                text = await this.read('ui');
            } catch {
                // A refused or failed read is reported as a clipboardRead error; the hint tells
                // the user that the keyboard shortcut still works.
                this.notify({ kind: 'readBlocked' });
                return null;
            }
            if (!this.options || !this.current(packet)) {
                this.notify({ kind: 'stale' });
                return Object.freeze({ status: 'stale' });
            }
            const result = this.pastePacket(packet, text, 'ui');
            this.feedback(result);
            this.notifyPaste(result);
            return result;
        } catch (error) {
            this.nativeError('clipboardData', error);
            return null;
        }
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

    /** The current context with the selection replaced by one focused cell. */
    private cellContext(target: Readonly<FocusPosition>): ClipboardTargetContext {
        return { ...this.context(), ranges: [], focus: target };
    }

    private pasteContext(
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): ClipboardTargetContext {
        return isInSelection ? this.context() : this.cellContext(target);
    }

    /** Body cell copies only; pivot and pinned targets have their own branches. */
    private menuContext(request: Readonly<ClipboardMenuCopy>): ClipboardTargetContext | null {
        const { target } = request;
        if (target.kind !== 'cell') return null;
        const context = this.context();
        if (!request.rows) return request.isInSelection ? context : this.cellContext(target);
        const own = target.node
            ? context.hierarchy?.getDisplayIndex(target.node.key)
            : target.displayIndex;
        if (own === undefined) return null;
        const commands = this.options!.commands;
        const selection = commands.getSelectionModel();
        const sourceIndex = context.getSourceIndex(own);
        const identity = commands.getHierarchyView()?.getIdentity() ?? commands.getIdentityModel();
        const rowId = sourceIndex === undefined ? undefined : identity.getRowId(sourceIndex);
        if (
            !request.isInSelection ||
            !selection ||
            rowId === undefined ||
            !selection.isRowSelected(rowId)
        )
            return { ...context, rows: [own] };
        const entries = selection.getRowEntries();
        if (entries.length > this.options!.config.maxCells / context.columns.length)
            throw new RangeError('Clipboard cell limit exceeded');
        const remote = isAsyncRowModel(commands.getRowModel());
        const rows: number[] = [];
        for (const entry of entries) {
            const index = context.getDisplayIndexById(entry.rowId);
            // A filtered-out client row is not displayed; an unloaded remote row is missing.
            if (index !== undefined) rows.push(index);
            else if (remote) throw new Error('Clipboard row unavailable');
        }
        return { ...context, rows };
    }

    private snapshot(source: Source, override?: ClipboardTargetContext): Packet | null {
        return this.query(() => {
            const context = override ?? this.context();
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
        request?: Readonly<ClipboardMenuCopy>,
        query = true,
    ): CopyPacket | RegionCopyPacket | null {
        const work = (): CopyPacket | RegionCopyPacket | null => {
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
            const menuTarget = request && !request.isInSelection ? request.target : undefined;
            if (options.commands.getPivotView()) {
                if (request && (request.rows || request.headers)) return null;
                if (menuTarget && menuTarget.kind !== 'pivotResult') return null;
                const text = options.commands.getPivotClipboardText(
                    raw,
                    options.config.maxCells,
                    options.config.maxTextLength,
                    menuTarget,
                );
                return text === null ? null : Object.freeze({ kind: 'region', text, count: 0 });
            }
            const focus = request ? request.target : options.commands.getFocusPosition();
            if (focus?.kind === 'region') {
                if (options.commands.getPinnedRegionRank(focus.row) === undefined) return null;
                const colIds = request?.rows ? this.context().columns : [focus.colId];
                const values = colIds.map((colId) =>
                    cellText(options.commands.getPinnedCellValue(focus.row, colId, raw)),
                );
                return Object.freeze({
                    kind: 'region',
                    count: colIds.length,
                    text: encodeTsv(
                        request?.headers ? [this.headerNames(colIds), values] : [values],
                        options.config.maxCells,
                        options.config.maxTextLength,
                    ),
                });
            }
            const context = request ? this.menuContext(request) : this.context();
            if (!context) return null;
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
                        text = cellText(value);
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
            if (request?.headers) matrix.unshift(this.headerNames(targets.columns));
            return Object.freeze({
                kind: 'body',
                targets,
                clear,
                epoch: context.dataEpoch,
                versions: options.commands.getVersions(),
                text: encodeTsv(matrix, options.config.maxCells, options.config.maxTextLength),
            });
        };
        return query ? this.query(work, source) : work();
    }

    private headerNames(colIds: readonly string[]): string[] {
        return colIds.map((colId) => this.options!.columns.getColumnById(colId)?.name ?? colId);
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

    private async write(text: string, source: Source = 'api'): Promise<void> {
        try {
            const clipboard = this.options?.root.ownerDocument.defaultView?.navigator.clipboard;
            if (!clipboard?.writeText) throw new Error('Clipboard write is unavailable');
            await clipboard.writeText(text);
        } catch (error) {
            this.options?.commands.emitClipboardError('clipboardWrite', error, source);
            throw error;
        }
    }

    private async read(source: Source = 'api'): Promise<string> {
        try {
            const clipboard = this.options?.root.ownerDocument.defaultView?.navigator.clipboard;
            if (!clipboard?.readText) throw new Error('Clipboard read is unavailable');
            const text = await clipboard.readText();
            if (typeof text !== 'string') throw new TypeError('Clipboard read must return text');
            return text;
        } catch (error) {
            this.options?.commands.emitClipboardError('clipboardRead', error, source);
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

    private notify(feedback: Readonly<ClipboardFeedback>): void {
        const sink = this.options?.feedback;
        if (!sink) return;
        try {
            sink(feedback);
        } catch {
            // Feedback is presentation only; it never fails the operation that produced it.
        }
    }

    /**
     * Whether a paste could write this cell: a data column on a loaded source row whose
     * `isEditable`, a boolean or a callback for the row, allows it.
     */
    private isPasteEditable(colId: string, sourceIndex: number | undefined): boolean {
        const commands = this.options!.commands;
        const column = this.options!.columns.getColumnById(colId);
        if (sourceIndex === undefined || column === undefined || column.kind !== undefined)
            return false;
        const isEditable = column.isEditable;
        if (typeof isEditable !== 'function') return isEditable;
        const hierarchy = commands.getHierarchyView();
        const data =
            hierarchy?.getSourceRow(sourceIndex) ??
            commands.getRowModel().getSourceRow(sourceIndex);
        if (data === undefined) return false;
        const identity = hierarchy?.getIdentity() ?? commands.getIdentityModel();
        const rowId = identity.getRowId(sourceIndex, data);
        if (rowId === undefined) return false;
        const editable = isEditable(
            Object.freeze({
                data,
                colId,
                sourceIndex,
                rowId,
                dataEpoch: identity.getDataEpoch(),
                origin: 'paste' as const,
            }),
        );
        return editable === true;
    }

    private notifyCopy(packet: CopyPacket | RegionCopyPacket, kind: 'copy' | 'cut'): void {
        if (packet.kind === 'region') {
            this.notify({ kind, cells: [], count: packet.count });
            return;
        }
        const cells = packet.targets.cells.map((cell) => ({
            displayIndex: cell.displayIndex,
            colId: cell.colId,
        }));
        this.notify({ kind, cells, count: cells.length });
    }

    /** The cut or copied body cells by row ID, for feedback after the rows may have moved. */
    private rowMarks(packet: CopyPacket): readonly Readonly<{ rowId: string; colId: string }>[] {
        const commands = this.options!.commands;
        const identity = commands.getHierarchyView()?.getIdentity() ?? commands.getIdentityModel();
        const marks: { rowId: string; colId: string }[] = [];
        for (const cell of packet.targets.cells) {
            const rowId =
                cell.sourceIndex === undefined ? undefined : identity.getRowId(cell.sourceIndex);
            if (rowId !== undefined) marks.push({ rowId, colId: cell.colId });
        }
        return marks;
    }

    /** Marks the cells' current positions; a row now filtered out or off the page is skipped. */
    private notifyMarks(
        kind: 'cut',
        marks: readonly Readonly<{ rowId: string; colId: string }>[],
        count: number,
    ): void {
        if (!this.options) return;
        const context = this.context();
        const cells: { displayIndex: number; colId: string }[] = [];
        for (const mark of marks) {
            const displayIndex = context.getDisplayIndexById(mark.rowId);
            if (displayIndex !== undefined) cells.push({ displayIndex, colId: mark.colId });
        }
        this.notify({ kind, cells, count });
    }

    private notifyPaste(result: Readonly<CellMutationResult>): void {
        if (result.status === 'stale') this.notify({ kind: 'stale' });
        else if ('changes' in result) {
            if (!this.options) return;
            const context = this.context();
            const cells: { displayIndex: number; colId: string }[] = [];
            for (const change of result.changes) {
                const displayIndex = context.getDisplayIndexById(change.rowId);
                if (displayIndex !== undefined) cells.push({ displayIndex, colId: change.colId });
            }
            this.notify({ kind: 'paste', cells, count: result.changes.length });
        } else this.notify({ kind: 'rejected', message: result.message });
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
                this.notifyPaste(PINNED_READONLY);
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
                const result = this.pastePacket(packet, text, 'ui');
                this.feedback(result);
                this.notifyPaste(result);
            } else {
                const packet = this.copyPacket(undefined, 'ui', event.type === 'cut');
                if (!packet) return;
                operation = 'clipboardWrite';
                data.setData('text/plain', packet.text);
                operation = 'clipboardData';
                event.preventDefault();
                if (event.type === 'cut' && packet.kind === 'body') {
                    // Clearing can re-sort or re-filter the rows, so the cut cells are found again
                    // by row ID afterwards rather than by their display index before the clear.
                    const marks = this.rowMarks(packet);
                    const result = this.clear(packet, 'cut');
                    this.feedback(result);
                    if (result.status === 'applied' || result.status === 'unchanged')
                        this.notifyMarks('cut', marks, packet.targets.cells.length);
                } else this.notifyCopy(packet, 'copy');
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
