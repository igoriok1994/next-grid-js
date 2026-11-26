import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    commandBudget,
    cpuCases,
    memoryBudgetMiB,
    memoryCases,
    renderBudget,
} from './fixtures/phase8Workloads.ts';

test('CPU budgets match the approved per-case ceilings', () => {
    const raised = new Map<string, [number, number]>([
        ['V/sort', [125, 8]],
        ['V/rebuild', [92, 8]],
        ['V/filter', [70, 8]],
        ['F/remount', [16, 15]],
        ['F/dispose', [16, 22]],
        ['P/totals-move', [22, 8]],
        ['Q/build', [250, 16]],
        ['Q/filter', [250, 8]],
        ['Q/transaction', [325, 8]],
        ['Q256/build', [300, 12]],
        ['Q256/filter', [300, 8]],
        ['Q256/transaction', [325, 8]],
        ['XQ/enter', [210, 28]],
        ['X/restore', [140, 8]],
        ['D/remount', [16, 27]],
        ['D/async-measure', [16, 14]],
        ['N/remount', [100, 44]],
        ['Q-server/accept', [100, 40]],
        ['Q-server/query', [100, 35]],
        ['Q256-server/accept', [100, 55]],
        ['Q256-server/query', [100, 53]],
        ['S/suppress', [103, 8]],
        ['S/restore', [65, 8]],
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

test('advanced Memory B budgets match the owner-approved per-case ceilings', () => {
    const parent = { retainedJS: 16, settledPrivate: 32, observedTransient: 64 };
    const caseBudgets = new Map([
        ['V/rebuild', { retainedJS: 16, settledPrivate: 54, observedTransient: 87 }],
        ['S/restore', { retainedJS: 16, settledPrivate: 80, observedTransient: 112 }],
        ['N/remount', { retainedJS: 32, settledPrivate: 64, observedTransient: 128 }],
    ]);
    for (const id of [...memoryCases, 'V/reset64', 'S/suppress']) {
        assert.deepEqual(memoryBudgetMiB(id), caseBudgets.get(id) ?? parent, id);
    }
});
