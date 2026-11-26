// Stable IDs are shared by the browser, shell runner, and raw result files.
export const commands = {
    V: ['rebuild', 'filter', 'sort', 'reset64'],
    F: ['remount', 'dispose'],
    D: ['expand', 'collapse', 'remount', 'async-accept', 'async-measure'],
    P: ['replace', 'totals-copy', 'totals-move'],
    Q: ['build', 'filter', 'transaction', 'reject-edit'],
    Q256: ['build', 'filter', 'transaction', 'reject-edit'],
    'Q-server': ['accept', 'query'],
    'Q256-server': ['accept', 'query'],
    S: ['rebuild', 'suppress', 'restore', 'reject'],
    X: ['restore'],
    XQ: ['enter', 'exit'],
    N: ['remount', 'dispose'],
} as const;

export type Variant = keyof typeof commands;
export const memoryCases = [
    'V/rebuild',
    'F/remount',
    'D/async-measure',
    'P/totals-move',
    'Q256/build',
    'Q256-server/accept',
    'S/restore',
    'X/restore',
    'XQ/enter',
    'XQ/exit',
    'N/remount',
] as const;
export const variants = Object.keys(commands) as Variant[];
export const cpuCases = variants.flatMap((variant) => [
    ...commands[variant].map((operation) => `${variant}/${operation}`),
    `${variant}/scroll`,
]);

/** Owner-approved p95 C+A budgets in ms. */
export function commandBudget(id: string): number | null {
    const [family, operation] = id.split('/');
    if (operation === 'scroll') return null;
    if (family === 'V') {
        if (operation === 'sort') return 125;
        if (operation === 'rebuild') return 92;
        if (operation === 'filter') return 70;
        return operation === 'reset64' ? 16 : 50;
    }
    if (family === 'S') {
        if (operation === 'suppress') return 103;
        if (operation === 'restore') return 65;
        return 50;
    }
    if (id === 'P/totals-move') return 22;
    if (family === 'F' || family === 'D' || family === 'P') return 16;
    if (family === 'Q' || family === 'Q256') {
        if (operation === 'transaction') return 325;
        if (operation === 'build' || operation === 'filter') return family === 'Q' ? 250 : 300;
    }
    if (family === 'XQ' && operation === 'enter') return 210;
    if (family === 'X' && operation === 'restore') return 140;
    return 100;
}

/** Owner-approved p95 summed R ceilings in ms. */
export function renderBudget(id: string): number {
    const [family, operation] = id.split('/');
    if (family === 'F' && operation === 'remount') return 15;
    if (family === 'F' && operation === 'dispose') return 22;
    if (family === 'D' && operation === 'remount') return 27;
    if (family === 'D' && operation === 'async-measure') return 14;
    if (family === 'Q' && operation === 'build') return 16;
    if (family === 'Q256' && operation === 'build') return 12;
    if (family === 'N' && operation === 'remount') return 44;
    if (family === 'XQ' && operation === 'enter') return 28;
    if (family === 'Q-server') {
        if (operation === 'accept') return 40;
        return operation === 'query' ? 35 : 20;
    }
    if (family === 'Q256-server') {
        if (operation === 'accept') return 55;
        if (operation === 'query') return 53;
        return 24;
    }
    return 8;
}

export function memoryBudgetMiB(id: string): Readonly<{
    retainedJS: number;
    settledPrivate: number;
    observedTransient: number;
}> {
    if (id === 'V/rebuild') return { retainedJS: 16, settledPrivate: 54, observedTransient: 87 };
    if (id === 'S/restore') return { retainedJS: 16, settledPrivate: 80, observedTransient: 112 };
    return id.startsWith('N/')
        ? { retainedJS: 32, settledPrivate: 64, observedTransient: 128 }
        : { retainedJS: 16, settledPrivate: 32, observedTransient: 64 };
}
