import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { describe, test } from 'node:test';
import type { TestContext } from 'node:test';
import { createPhase2Rows } from './fixtures/phase2Rows.ts';
import type { Phase2Row } from './fixtures/phase2Rows.ts';

interface BaselineMeasurement {
    rowCount: number;
    matchedRows: number;
    p50Ms: number;
    p95Ms: number;
}

function compareNullableScore(left: Phase2Row, right: Phase2Row): number {
    const leftScore = left.score;
    const rightScore = right.score;
    const leftBlank = leftScore === null || leftScore === undefined;
    const rightBlank = rightScore === null || rightScore === undefined;

    if (leftBlank || rightBlank) {
        if (leftBlank !== rightBlank) return leftBlank ? 1 : -1;
    } else if (leftScore !== rightScore) {
        return leftScore - rightScore;
    }

    if (left.duplicateKey !== right.duplicateKey) {
        return left.duplicateKey - right.duplicateKey;
    }
    return left.sourceIndex - right.sourceIndex;
}

function runReferencePipeline(rows: readonly Phase2Row[]): Uint32Array {
    const indices = new Uint32Array(rows.length);
    let matchedRows = 0;

    for (let sourceIndex = 0; sourceIndex < rows.length; sourceIndex++) {
        const row = rows[sourceIndex];
        if (row.group === 'beta' || row.label.includes('042')) {
            indices[matchedRows++] = sourceIndex;
        }
    }

    const mapping = indices.slice(0, matchedRows);
    mapping.sort((leftIndex, rightIndex) =>
        compareNullableScore(rows[leftIndex], rows[rightIndex]),
    );
    return mapping;
}

function percentile(sortedValues: readonly number[], ratio: number): number {
    const index = Math.min(sortedValues.length - 1, Math.ceil(sortedValues.length * ratio) - 1);
    return sortedValues[index];
}

function measureReferencePipeline(rows: readonly Phase2Row[]): BaselineMeasurement {
    for (let warmup = 0; warmup < 3; warmup++) runReferencePipeline(rows);
    const durations: number[] = [];
    let matchedRows = 0;

    for (let sample = 0; sample < 21; sample++) {
        const startedAt = performance.now();
        matchedRows = runReferencePipeline(rows).length;
        durations.push(performance.now() - startedAt);
    }
    durations.sort((left, right) => left - right);

    return {
        rowCount: rows.length,
        matchedRows,
        p50Ms: percentile(durations, 0.5),
        p95Ms: percentile(durations, 0.95),
    };
}

function reportMeasurement(context: TestContext, measurement: BaselineMeasurement): void {
    context.diagnostic(
        [
            `rows=${measurement.rowCount}`,
            `matched=${measurement.matchedRows}`,
            `p50=${measurement.p50Ms.toFixed(2)}ms`,
            `p95=${measurement.p95Ms.toFixed(2)}ms`,
        ].join(' '),
    );
}

describe('Phase 2 deterministic fixtures', () => {
    test('contain stable IDs, duplicate keys, blanks, and mixed values', () => {
        const first = createPhase2Rows(128);
        const second = createPhase2Rows(128);

        assert.deepEqual(first, second);
        assert.equal(new Set(first.map((row) => row.id)).size, first.length);
        assert.ok(new Set(first.map((row) => row.duplicateKey)).size < first.length);
        assert.ok(first.some((row) => row.score === null));
        assert.ok(first.some((row) => row.score === undefined));
        assert.ok(first.some((row) => typeof row.mixed === 'string'));
        assert.ok(first.some((row) => typeof row.mixed === 'number'));
        assert.ok(first.some((row) => typeof row.mixed === 'boolean'));
        assert.ok(first.some((row) => row.mixed === null));
    });

    test('reject invalid fixture dimensions', () => {
        assert.throws(() => createPhase2Rows(-1), /non-negative safe integer/);
        assert.throws(() => createPhase2Rows(1, -1), /non-negative safe integer/);
    });
});

describe('Phase 2 reference main-thread baseline', () => {
    test('filters into an index mapping and preserves stable source order', () => {
        const rows = createPhase2Rows(10_000);
        const originalFirst = rows[0];
        const mapping = runReferencePipeline(rows);

        assert.ok(mapping.length > 0);
        assert.equal(rows[0], originalFirst);
        assert.ok(mapping.every((sourceIndex) => sourceIndex < rows.length));
        for (let index = 1; index < mapping.length; index++) {
            const previous = rows[mapping[index - 1]];
            const current = rows[mapping[index]];
            assert.ok(compareNullableScore(previous, current) <= 0);
        }
    });

    test('records 10k and 100k filter/sort diagnostics without timing thresholds', (context) => {
        const tenThousand = measureReferencePipeline(createPhase2Rows(10_000));
        const hundredThousand = measureReferencePipeline(createPhase2Rows(100_000));

        assert.ok(tenThousand.matchedRows > 0);
        assert.ok(hundredThousand.matchedRows > tenThousand.matchedRows);
        reportMeasurement(context, tenThousand);
        reportMeasurement(context, hundredThousand);
    });
});
