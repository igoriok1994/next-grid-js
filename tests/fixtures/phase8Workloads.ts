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

export function commandBudget(id: string): number | null {
    const [family, operation] = id.split('/');
    // Rejection cases are bounded like their family's other commands.
    if (operation === 'scroll') return null;
    if (family === 'V') return operation === 'reset64' ? 16 : 50;
    if (family === 'S') return 50;
    if (family === 'F' || family === 'D' || family === 'P') return 16;
    return 100;
}
