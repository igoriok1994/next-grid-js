import type { GridModule } from '../../types/modules.ts';
import type { GridOptions } from '../../types/options.ts';
import type { ClipboardOptions } from '../../types/editing.ts';
import type { BodyMenuTarget } from '../../types/menus.ts';
import {
    defineGridModule,
    type GridModuleInstallContext,
    type GridModuleInstance,
    type GridModuleServices,
} from '../../grid/modules/GridModules.ts';
import type { MenuEntryItem } from '../../grid/MenuItems.ts';
import { GridClipboardController } from './GridClipboardController.ts';
import { GridClipboardFeedback } from './GridClipboardFeedback.ts';
import type { GridText } from '../../locale/GridText.ts';

/** The body menu built-ins of the clipboard. `copy-with-headers` is available by id only. */
const MENU_IDS: readonly string[] = Object.freeze([
    'copy',
    'copy-row',
    'copy-with-headers',
    'paste',
]);
const DEFAULT_MENU_IDS: readonly string[] = Object.freeze(['copy', 'copy-row', 'paste']);

export function normalizeClipboard(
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

/**
 * The clipboard of a grid instance: native copy/cut/paste, the clipboard keys, the copy and paste
 * body menu items, the clipboard API and its visual feedback, all from the `clipboard` option.
 * Logical targets and writes keep their core owners (the command pipeline and edit paths).
 */
class ClipboardInstance<T extends object> implements GridModuleInstance<T> {
    readonly moduleName = 'clipboard';
    readonly bodyMenu;
    clipboard: GridClipboardController<T> | null = null;
    private readonly config: Readonly<Required<ClipboardOptions>> | false;
    private feedback: GridClipboardFeedback | null = null;
    private readonly text: GridText;

    constructor(options: Readonly<GridOptions<T>>, text: GridText) {
        this.text = text;
        const config = normalizeClipboard(options.clipboard);
        this.config = config;
        this.bodyMenu = Object.freeze({
            ids: MENU_IDS,
            defaultIds: config ? DEFAULT_MENU_IDS : Object.freeze([]),
            createItem: (
                id: string,
                target: Readonly<BodyMenuTarget>,
                isInSelection: boolean,
            ): MenuEntryItem<'bodyMenuAction'> => this.createMenuItem(id, target, isInSelection),
        });
    }

    connect(services: GridModuleServices<T>): void {
        const config = this.config;
        if (!config) return;
        const feedback = new GridClipboardFeedback({
            container: services.container,
            root: services.root,
            getRowKey: (displayIndex): string | undefined =>
                services.commands.getCellGestureRowKey(displayIndex),
            requestFrame: services.requestFrame,
            text: this.text,
        });
        this.feedback = feedback;
        this.clipboard = new GridClipboardController({
            root: services.root,
            config,
            commands: services.commands,
            columns: services.columns,
            values: services.values,
            feedback: (event): void => feedback.show(event),
        });
    }

    handleKey(event: KeyboardEvent): boolean {
        return this.clipboard?.handleKey(event) ?? false;
    }

    afterRender(): void {
        this.feedback?.afterRender();
    }

    destroy(): void {
        this.clipboard?.destroy();
        this.clipboard = null;
        this.feedback?.destroy();
        this.feedback = null;
    }

    /**
     * A built-in entry. Availability is checked when the menu opens; the item runs the frozen
     * target, and its asynchronous clipboard work reports its own errors. With the feature off
     * an explicitly listed item is disabled.
     */
    private createMenuItem(
        id: string,
        target: Readonly<BodyMenuTarget>,
        isInSelection: boolean,
    ): MenuEntryItem<'bodyMenuAction'> {
        const clipboard = this.clipboard;
        const entry = (
            name: string,
            isAvailable: boolean,
            run: () => Promise<unknown>,
        ): MenuEntryItem<'bodyMenuAction'> =>
            Object.freeze({
                kind: 'item',
                key: id,
                name,
                isDisabled: !isAvailable,
                operation: 'bodyMenuAction',
                run: (): void => {
                    void run();
                },
            });
        if (id === 'paste')
            return entry(
                this.text.get('bodyMenuPaste'),
                clipboard?.canPasteTarget(target, isInSelection) ?? false,
                () => clipboard!.pasteTarget(target, isInSelection),
            );
        const rows = id === 'copy-row';
        const request = Object.freeze({
            target,
            isInSelection,
            rows,
            headers: id === 'copy-with-headers',
        });
        const name = this.text.get(
            id === 'copy-with-headers'
                ? 'bodyMenuCopyWithHeaders'
                : rows
                  ? 'bodyMenuCopyRow'
                  : isInSelection
                    ? 'bodyMenuCopySelection'
                    : 'bodyMenuCopyCell',
        );
        return entry(name, clipboard?.canCopyTarget(request) ?? false, () =>
            clipboard!.copyTarget(request),
        );
    }
}

/** Copy, cut, paste and delete through the system clipboard, with keys and body menu items. */
export const ClipboardModule: GridModule = defineGridModule(
    'clipboard',
    <T extends object>(
        options: Readonly<GridOptions<T>>,
        context: Readonly<GridModuleInstallContext>,
    ) => new ClipboardInstance<T>(options, context.text),
);
