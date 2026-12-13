export const EMPTY_COLUMN_CLASS_TOKENS: readonly string[] = Object.freeze([]);

export function normalizeColumnClassTokens(
    value: string | readonly string[] | null | undefined,
    reserved?: ReadonlySet<string>,
): readonly string[] {
    if (value === undefined || value === null) return EMPTY_COLUMN_CLASS_TOKENS;
    const classes = new Set<string>();
    for (const entry of typeof value === 'string' ? [value] : value) {
        for (const token of entry.split(/\s+/)) {
            if (
                token &&
                !token.startsWith('grid-') &&
                !token.startsWith('next-grid-') &&
                !reserved?.has(token)
            )
                classes.add(token);
        }
    }
    return classes.size ? Object.freeze([...classes]) : EMPTY_COLUMN_CLASS_TOKENS;
}
