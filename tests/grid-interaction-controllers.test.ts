import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    HeaderInteractionController,
    type HeaderSortCommand,
} from '../src/grid/HeaderInteractionController.ts';
import {
    FooterInteractionController,
    type FooterPaginationCommand,
} from '../src/grid/FooterInteractionController.ts';
import type { PaginationState, SortModel } from '../src/types.ts';

class FakeRoot {
    private readonly listeners = new Map<string, Set<EventListener>>();
    private readonly members = new Set<unknown>();

    addEventListener(type: string, listener: EventListener): void {
        let listeners = this.listeners.get(type);
        if (!listeners) {
            listeners = new Set();
            this.listeners.set(type, listeners);
        }
        listeners.add(listener);
    }

    removeEventListener(type: string, listener: EventListener): void {
        this.listeners.get(type)?.delete(listener);
    }

    contains(target: Node | null): boolean {
        return this.members.has(target);
    }

    include(target: unknown): void {
        this.members.add(target);
    }

    emit(type: string, event: object): void {
        for (const listener of this.listeners.get(type) ?? []) {
            listener(event as Event);
        }
    }

    listenerCount(type: string): number {
        return this.listeners.get(type)?.size ?? 0;
    }
}

interface FakeTargetOptions {
    readonly selector: string;
    readonly dataset?: Record<string, string>;
    readonly disabled?: boolean;
    readonly value?: string;
    readonly tagName?: string;
    readonly classes?: readonly string[];
}

function createTarget(options: FakeTargetOptions): object {
    const target = {
        dataset: options.dataset ?? {},
        disabled: options.disabled ?? false,
        value: options.value ?? '',
        tagName: options.tagName ?? 'DIV',
        classList: {
            contains: (className: string): boolean => options.classes?.includes(className) ?? false,
        },
        closest: (selector: string): object | null =>
            selector === options.selector ? target : null,
    };
    return target;
}

describe('HeaderInteractionController', () => {
    test('validates delegated targets and emits typed normal and additive sort commands', () => {
        const root = new FakeRoot();
        const commands: HeaderSortCommand[] = [];
        const sortable = createTarget({
            selector: '.grid-header-cell',
            dataset: { columnId: 'score' },
        });
        root.include(sortable);
        const controller = new HeaderInteractionController({
            root: root as unknown as HTMLElement,
            isClientSide: (): boolean => true,
            getColumn: (colId): { colId: string; isSortable: boolean } | undefined => colId === 'score'
                ? { colId: 'score', isSortable: true }
                : undefined,
            getSortModel: (): SortModel => [{ colId: 'name', direction: 'asc' }],
            onCommand: (command): void => { commands.push(command); },
        });

        root.emit('click', { target: sortable, shiftKey: false });
        root.emit('click', { target: sortable, shiftKey: true });
        root.emit('click', {
            target: createTarget({
                selector: '.grid-header-cell',
                dataset: { columnId: 'score' },
            }),
            shiftKey: false,
        });
        root.emit('click', { target: {}, shiftKey: false });

        assert.deepEqual(commands, [
            {
                type: 'setSort',
                sort: [{ colId: 'score', direction: 'asc' }],
            },
            {
                type: 'setSort',
                sort: [
                    { colId: 'name', direction: 'asc' },
                    { colId: 'score', direction: 'asc' },
                ],
            },
        ]);
        controller.destroy();
    });

    test('ignores disabled modes and removes its listener on idempotent destroy', () => {
        const root = new FakeRoot();
        const commands: HeaderSortCommand[] = [];
        const cell = createTarget({
            selector: '.grid-header-cell',
            dataset: { columnId: 'score' },
        });
        root.include(cell);
        const controller = new HeaderInteractionController({
            root: root as unknown as HTMLElement,
            isClientSide: (): boolean => false,
            getColumn: (): { colId: string; isSortable: boolean } => ({
                colId: 'score',
                isSortable: true,
            }),
            getSortModel: (): SortModel => [],
            onCommand: (command): void => { commands.push(command); },
        });

        assert.equal(root.listenerCount('click'), 1);
        root.emit('click', { target: cell, shiftKey: false });
        controller.destroy();
        controller.destroy();
        assert.equal(root.listenerCount('click'), 0);
        root.emit('click', { target: cell, shiftKey: false });
        assert.deepEqual(commands, []);
    });
});

describe('FooterInteractionController', () => {
    test('emits bounded pagination actions and validates disabled and foreign buttons', () => {
        const root = new FakeRoot();
        const commands: FooterPaginationCommand[] = [];
        const next = createTarget({
            selector: '[data-pagination-action]',
            dataset: { paginationAction: 'next' },
        });
        const last = createTarget({
            selector: '[data-pagination-action]',
            dataset: { paginationAction: 'last' },
        });
        const disabled = createTarget({
            selector: '[data-pagination-action]',
            dataset: { paginationAction: 'previous' },
            disabled: true,
        });
        root.include(next);
        root.include(last);
        root.include(disabled);
        const controller = new FooterInteractionController({
            root: root as unknown as HTMLElement,
            getPaginationState: (): Readonly<PaginationState> => ({
                enabled: true,
                page: 1,
                pageSize: 10,
            }),
            getTotalRowCount: (): number => 25,
            onCommand: (command): void => { commands.push(command); },
        });

        root.emit('click', { target: next });
        root.emit('click', { target: last });
        root.emit('click', { target: disabled });
        root.emit('click', {
            target: createTarget({
                selector: '[data-pagination-action]',
                dataset: { paginationAction: 'first' },
            }),
        });

        assert.deepEqual(commands, [
            { type: 'setPagination', pagination: { enabled: true, page: 2, pageSize: 10 } },
            { type: 'setPagination', pagination: { enabled: true, page: 2, pageSize: 10 } },
        ]);
        controller.destroy();
    });

    test('emits page-size changes and tears down both delegated listeners', () => {
        const root = new FakeRoot();
        const commands: FooterPaginationCommand[] = [];
        const select = createTarget({
            selector: 'unused',
            value: '50',
            tagName: 'SELECT',
            classes: ['grid-pagination-page-size'],
        });
        const foreignControl = createTarget({
            selector: 'unused',
            value: '75',
            classes: ['grid-pagination-page-size'],
        });
        root.include(select);
        root.include(foreignControl);
        const controller = new FooterInteractionController({
            root: root as unknown as HTMLElement,
            getPaginationState: (): Readonly<PaginationState> => ({
                enabled: true,
                page: 3,
                pageSize: 10,
            }),
            getTotalRowCount: (): number => 100,
            onCommand: (command): void => { commands.push(command); },
        });

        root.emit('change', { target: select });
        root.emit('change', { target: foreignControl });
        assert.deepEqual(commands, [{
            type: 'setPagination',
            pagination: { enabled: true, page: 0, pageSize: 50 },
        }]);
        assert.equal(root.listenerCount('click'), 1);
        assert.equal(root.listenerCount('change'), 1);

        controller.destroy();
        controller.destroy();
        assert.equal(root.listenerCount('click'), 0);
        assert.equal(root.listenerCount('change'), 0);
        root.emit('change', { target: select });
        assert.equal(commands.length, 1);
    });
});

