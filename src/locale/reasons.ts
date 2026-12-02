import type { GridText } from './GridText.ts';

/** Errors of the built-in value parsers, by the type they expected. */
const PARSE_ERRORS: Readonly<Record<string, string>> = Object.freeze({
    'Expected text': 'text',
    'Expected a finite number': 'number',
    'Expected true or false': 'boolean',
    'Expected a valid Date': 'date',
});

/**
 * The text shown to the user for a refusal reason. The API returns the built-in reasons in
 * English as stable strings; this maps each one to its localized key. Other messages, such as a
 * column validator's, are shown as they are.
 */
export function localizeReason(text: GridText, message: string): string {
    switch (message) {
        case 'Cell row is unavailable':
            return text.get('reasonRowUnavailable');
        case 'Cell identity is unavailable':
            return text.get('reasonIdentityUnavailable');
        case 'Pinned rows are read-only':
            return text.get('reasonPinnedReadOnly');
        case 'Pivot results are read-only':
            return text.get('reasonPivotReadOnly');
        case 'Hierarchy utility cells are read-only':
            return text.get('reasonHierarchyUtilityReadOnly');
        case 'Fill source row data unavailable':
            return text.get('reasonFillSourceUnavailable');
    }
    if (/^Cell is read-only( \((disabled|setter)\))?$/.test(message))
        return text.get('reasonReadOnly');
    const expected = /^Expected a (.+) value or blank$/.exec(message);
    if (expected) return text.get('reasonExpectedValue', { type: expected[1] });
    // The built-in parsers of edited and pasted values (`cellDataType`).
    const parsed =
        PARSE_ERRORS[message] ??
        /^Expected a valid (date|dateTime) filter operand$/.exec(message)?.[1];
    if (parsed) return text.get('reasonExpectedValue', { type: parsed });
    return message;
}
