import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePinnedRowBudget } from '../src/model/PinnedRowModel.ts';
import { FooterInteractionController } from '../src/grid/FooterInteractionController.ts';

test('WP5 vertical recovery reserves only the additional footer delta', () => {
    const input = {
        availableLane: 300,
        topHeight: 100,
        bottomHeight: 150,
        minBodyHeight: 80,
        recoveryHeight: 30,
        measurable: true,
    };
    assert.throws(() => resolvePinnedRowBudget({ ...input, intent: 'command' }), /vertical budget/);
    assert.deepEqual(resolvePinnedRowBudget({ ...input, intent: 'external' }), {
        topClip: 76,
        bottomClip: 114,
        bodyHeight: 80,
        recoveryHeight: 30,
        recoveryVisible: true,
        pinBudgetExceeded: true,
    });
    const fractional = resolvePinnedRowBudget({
        ...input,
        availableLane: 250,
        minBodyHeight: 37.5,
        intent: 'external',
    });
    assert.equal(fractional.bodyHeight, 37.5);
    assert.equal(fractional.topClip + fractional.bottomClip, 182.5);
    assert.equal(
        fractional.topClip +
            fractional.bottomClip +
            fractional.bodyHeight +
            fractional.recoveryHeight,
        250,
    );
    assert.doesNotThrow(() =>
        resolvePinnedRowBudget({ ...input, intent: 'command', previousTotal: 251 }),
    );
    assert.throws(
        () => resolvePinnedRowBudget({ ...input, intent: 'command', previousTotal: 250 }),
        /vertical budget/,
    );
});

test('WP5 hidden, empty and tiny hosts retain API recovery without visible claims', () => {
    const input = {
        availableLane: 0,
        topHeight: 100,
        bottomHeight: 50,
        minBodyHeight: 80,
        recoveryHeight: 30,
        measurable: false,
        intent: 'command' as const,
    };
    const hidden = resolvePinnedRowBudget(input);
    assert.equal(hidden.recoveryVisible, false);
    assert.equal(hidden.pinBudgetExceeded, false);
    const zero = resolvePinnedRowBudget({ ...input, measurable: true, intent: 'external' });
    assert.equal(zero.recoveryVisible, false);
    assert.equal(zero.pinBudgetExceeded, true);
    assert.equal(zero.topClip + zero.bottomClip + zero.bodyHeight, 0);
    const tiny = resolvePinnedRowBudget({
        ...input,
        availableLane: 17.5,
        measurable: true,
        intent: 'external',
    });
    assert.equal(tiny.recoveryHeight, 17.5);
    assert.equal(tiny.bodyHeight, 0);
    const empty = resolvePinnedRowBudget({
        ...input,
        availableLane: 17.5,
        topHeight: 0,
        bottomHeight: 0,
        measurable: true,
    });
    assert.equal(empty.bodyHeight, 17.5);
    assert.equal(empty.pinBudgetExceeded, false);
});

test('WP5 recovery can share an existing footer with zero additional height', () => {
    const result = resolvePinnedRowBudget({
        availableLane: 100,
        topHeight: 100,
        bottomHeight: 100,
        minBodyHeight: 80,
        recoveryHeight: 0,
        recoveryAvailable: true,
        measurable: true,
        intent: 'external',
    });
    assert.equal(result.recoveryVisible, true);
    assert.equal(result.recoveryHeight, 0);
    assert.equal(result.topClip + result.bottomClip + result.bodyHeight, 100);
});

test('WP5 footer dispatch keeps row and column recovery distinct and releases listeners', () => {
    const listeners = new Map<string, (event: MouseEvent) => void>();
    const row = { hidden: false, disabled: false };
    const column = { hidden: false, disabled: false };
    let cleared = 0,
        unpinned = 0,
        pagination = 0;
    const root = {
        addEventListener: (name: string, listener: (event: MouseEvent) => void): void => {
            listeners.set(name, listener);
        },
        removeEventListener: (name: string): void => {
            listeners.delete(name);
        },
        contains: (node: unknown): boolean => node === row || node === column,
    };
    const controller = new FooterInteractionController({
        root: root as unknown as HTMLElement,
        getPaginationState: (): import('../src/types').PaginationState => ({
            enabled: false,
            page: 0,
            pageSize: 50,
        }),
        getTotalRowCount: (): number => 1,
        onCommand: (): void => {
            pagination++;
        },
        onUnpinAll: (): void => {
            unpinned++;
        },
        onClearPinnedRows: (): void => {
            cleared++;
        },
    });
    const click = (selector: string, match: object): void =>
        listeners.get('click')!({
            target: {
                closest: (query: string): object | null => (query === selector ? match : null),
            },
        } as unknown as MouseEvent);
    click('.grid-rows-clear-pinned', row);
    assert.deepEqual([cleared, unpinned, pagination], [1, 0, 0]);
    click('.grid-columns-unpin-all', column);
    assert.deepEqual([cleared, unpinned, pagination], [1, 1, 0]);
    row.hidden = true;
    click('.grid-rows-clear-pinned', row);
    assert.equal(cleared, 1);
    controller.destroy();
    controller.destroy();
    assert.equal(listeners.size, 0);
});
