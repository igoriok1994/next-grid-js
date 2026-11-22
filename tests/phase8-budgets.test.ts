import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandBudget, cpuCases, renderBudget } from './fixtures/phase8Workloads.ts';

test('approved CPU budgets keep the original limits except the 2026-11-22 owner decision', () => {
    const raised = new Map<string, [number, number]>([
        ['V/sort', [125, 8]],
        ['V/rebuild', [70, 8]],
        ['Q/build', [250, 8]],
        ['Q/filter', [250, 8]],
        ['Q/transaction', [325, 8]],
        ['Q256/build', [300, 8]],
        ['Q256/filter', [300, 8]],
        ['Q256/transaction', [325, 8]],
        ['XQ/enter', [210, 28]],
        ['X/restore', [140, 8]],
        ['D/remount', [16, 14]],
        ['N/remount', [100, 28]],
        ['Q-server/accept', [100, 20]],
        ['Q-server/query', [100, 20]],
        ['Q256-server/accept', [100, 24]],
        ['Q256-server/query', [100, 24]],
    ]);
    for (const id of cpuCases) {
        const expected = raised.get(id);
        if (id.endsWith('/scroll')) {
            assert.equal(commandBudget(id), null, id);
            continue;
        }
        if (expected) {
            assert.deepEqual([commandBudget(id), renderBudget(id)], expected, id);
            continue;
        }
        const [family, operation] = id.split('/');
        const original =
            family === 'V'
                ? operation === 'reset64'
                    ? 16
                    : 50
                : family === 'S'
                  ? 50
                  : ['F', 'D', 'P'].includes(family)
                    ? 16
                    : 100;
        assert.deepEqual([commandBudget(id), renderBudget(id)], [original, 8], id);
    }
});
