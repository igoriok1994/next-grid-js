import { DEFAULT_GRID_TEXT } from '../locale/GridText.ts';
export type OverlayKind = 'error' | 'loading' | 'processing' | 'empty' | 'noMatch' | 'hidden';

type VisibleOverlayKind = Exclude<OverlayKind, 'hidden'>;

export type OverlayMessages = Readonly<Partial<Record<VisibleOverlayKind, string>>>;

export interface OverlayInput {
    readonly sourceRowCount: number | null;
    readonly totalRowCount: number | null;
    readonly rowCount: number | null;
    readonly error?: boolean;
    readonly loading?: boolean;
    readonly processing?: boolean;
    readonly filtered?: boolean;
    readonly messages?: OverlayMessages;
}

export type OverlayState =
    | Readonly<{ readonly kind: 'hidden' }>
    | Readonly<{
          readonly kind: VisibleOverlayKind;
          readonly message: string;
      }>;

const DEFAULT_MESSAGES: Readonly<Record<VisibleOverlayKind, string>> = Object.freeze({
    error: DEFAULT_GRID_TEXT.get('overlayError'),
    loading: DEFAULT_GRID_TEXT.get('overlayLoading'),
    processing: DEFAULT_GRID_TEXT.get('overlayProcessing'),
    empty: DEFAULT_GRID_TEXT.get('overlayEmpty'),
    noMatch: DEFAULT_GRID_TEXT.get('overlayNoMatch'),
});

export function resolveOverlayState(input: Readonly<OverlayInput>): OverlayState {
    assertCount(input.sourceRowCount, 'source row count');
    assertCount(input.totalRowCount, 'total row count');
    assertCount(input.rowCount, 'row count');
    if (
        input.totalRowCount !== null &&
        input.sourceRowCount !== null &&
        input.totalRowCount > input.sourceRowCount
    ) {
        throw new Error('Overlay total row count must not exceed source row count');
    }
    if (
        input.rowCount !== null &&
        input.totalRowCount !== null &&
        input.rowCount > input.totalRowCount
    ) {
        throw new Error('Overlay row count must not exceed total row count');
    }

    if (input.error) return visibleState('error', input.messages);
    if (input.loading) return visibleState('loading', input.messages);
    if (input.processing) return visibleState('processing', input.messages);
    if (input.sourceRowCount === 0)
        return visibleState(input.filtered ? 'noMatch' : 'empty', input.messages);
    if (input.totalRowCount === 0) return visibleState('noMatch', input.messages);
    return Object.freeze({ kind: 'hidden' });
}

function visibleState(
    kind: VisibleOverlayKind,
    messages: OverlayMessages | undefined,
): OverlayState {
    return Object.freeze({
        kind,
        message: messages?.[kind] ?? DEFAULT_MESSAGES[kind],
    });
}

function assertCount(value: number | null, name: string): void {
    if (value === null) return;
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Overlay ${name} must be a non-negative safe integer`);
    }
}
