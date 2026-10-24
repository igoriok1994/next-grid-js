import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
    resolveOverlayState,
    type OverlayInput,
    type OverlayKind,
} from '../src/rendering/OverlayModel.ts';

function input(overrides: Partial<OverlayInput> = {}): OverlayInput {
    return {
        sourceRowCount: 10,
        totalRowCount: 10,
        rowCount: 10,
        ...overrides,
    };
}

describe('overlay state policy', () => {
    test('unknown remote leaf counts do not imply an empty source or compare display nodes to source slots', () => {
        assert.equal(
            resolveOverlayState(
                input({ sourceRowCount: null, totalRowCount: null, rowCount: null }),
            ).kind,
            'hidden',
        );
        assert.equal(
            resolveOverlayState(
                input({ sourceRowCount: null, totalRowCount: null, rowCount: null, loading: true }),
            ).kind,
            'loading',
        );
        assert.equal(
            resolveOverlayState(
                input({ sourceRowCount: null, totalRowCount: 0, rowCount: 0, filtered: true }),
            ).kind,
            'noMatch',
        );
        assert.equal(
            resolveOverlayState(input({ sourceRowCount: 0, totalRowCount: 0, rowCount: 0 })).kind,
            'empty',
        );
        assert.throws(
            () =>
                resolveOverlayState(
                    input({ sourceRowCount: null, totalRowCount: -1, rowCount: null }),
                ),
            /non-negative/,
        );
    });
    test('an empty remote filtered result is no-match, not an unfiltered empty source', () => {
        assert.equal(
            resolveOverlayState(
                input({ sourceRowCount: 0, totalRowCount: 0, rowCount: 0, filtered: true }),
            ).kind,
            'noMatch',
        );
    });

    test('resolves every precedence boundary deterministically', () => {
        const cases: readonly [OverlayKind, OverlayInput][] = [
            [
                'error',
                input({
                    error: true,
                    loading: true,
                    processing: true,
                    sourceRowCount: 0,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ],
            [
                'loading',
                input({
                    loading: true,
                    processing: true,
                    sourceRowCount: 0,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ],
            [
                'processing',
                input({
                    processing: true,
                    sourceRowCount: 0,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ],
            ['empty', input({ sourceRowCount: 0, totalRowCount: 0, rowCount: 0 })],
            ['noMatch', input({ totalRowCount: 0, rowCount: 0 })],
            ['hidden', input()],
        ];

        for (const [kind, overlayInput] of cases) {
            const state = resolveOverlayState(overlayInput);
            assert.equal(state.kind, kind);
            assert.ok(Object.isFrozen(state));
        }
    });

    test('uses stable defaults and accepts future custom messages', () => {
        assert.deepEqual(resolveOverlayState(input({ error: true })), {
            kind: 'error',
            message: 'Unable to display rows',
        });
        assert.deepEqual(resolveOverlayState(input({ loading: true })), {
            kind: 'loading',
            message: 'Loading rows',
        });
        assert.deepEqual(resolveOverlayState(input({ processing: true })), {
            kind: 'processing',
            message: 'Updating rows',
        });
        assert.deepEqual(
            resolveOverlayState(
                input({
                    sourceRowCount: 0,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ),
            {
                kind: 'empty',
                message: 'No rows to display',
            },
        );
        assert.deepEqual(resolveOverlayState(input({ totalRowCount: 0, rowCount: 0 })), {
            kind: 'noMatch',
            message: 'No matching rows',
        });

        const messages = {
            error: 'Custom error',
            loading: 'Custom loading',
            processing: 'Custom processing',
            empty: 'Custom empty',
            noMatch: 'Custom no match',
        } as const;
        for (const [kind, overlayInput] of [
            ['error', input({ error: true, messages })],
            ['loading', input({ loading: true, messages })],
            ['processing', input({ processing: true, messages })],
            ['empty', input({ sourceRowCount: 0, totalRowCount: 0, rowCount: 0, messages })],
            ['noMatch', input({ totalRowCount: 0, rowCount: 0, messages })],
        ] as const) {
            const state = resolveOverlayState(overlayInput);
            assert.equal(state.kind, kind);
            assert.equal(state.message, messages[kind]);
        }
    });

    test('distinguishes source emptiness and ignores the page-local row count', () => {
        assert.equal(
            resolveOverlayState(
                input({
                    sourceRowCount: 0,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ).kind,
            'empty',
        );
        assert.equal(
            resolveOverlayState(
                input({
                    sourceRowCount: 10,
                    totalRowCount: 0,
                    rowCount: 0,
                }),
            ).kind,
            'noMatch',
        );
        assert.equal(
            resolveOverlayState(
                input({
                    sourceRowCount: 10,
                    totalRowCount: 3,
                    rowCount: 0,
                }),
            ).kind,
            'hidden',
        );
        assert.equal(
            resolveOverlayState(
                input({
                    sourceRowCount: 10,
                    totalRowCount: 3,
                    rowCount: 1,
                }),
            ).kind,
            'hidden',
        );
    });

    test('rejects invalid count inputs', () => {
        for (const field of ['sourceRowCount', 'totalRowCount', 'rowCount'] as const) {
            assert.throws(
                () => resolveOverlayState(input({ [field]: -1 })),
                /non-negative safe integer/,
            );
        }
        assert.throws(
            () => resolveOverlayState(input({ sourceRowCount: 1, totalRowCount: 2 })),
            /total row count.*source row count/i,
        );
    });
});
