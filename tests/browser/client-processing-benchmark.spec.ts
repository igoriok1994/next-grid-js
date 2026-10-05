import { expect, test } from '@playwright/test';
import type { ClientProcessingBenchmarkReport } from './client-processing-benchmark.ts';

const WORKLOADS = [
    'identity',
    'filter',
    'quick-filter',
    'sort',
    'multi-sort',
    'combined',
    'unchanged',
    'pagination-only',
    'refresh',
    'source-replacement',
] as const;
const DATA_WORKLOADS = ['filter', 'quick-filter', 'sort', 'multi-sort', 'combined'] as const;
const COMMAND_WORKLOADS = [
    'unchanged',
    'pagination-only',
    'refresh',
    'source-replacement',
] as const;

test('records the complete synchronous client-processing matrix', async ({ page }, testInfo) => {
    await page.goto('/client-processing-benchmark.html');
    const report = await page.evaluate(async (): Promise<ClientProcessingBenchmarkReport> => {
        return window.nextGridClientProcessingBenchmark;
    });

    expect(report.fixtureId).toBe('wp8-deterministic-v1');
    expect(report.warmups).toBe(2);
    expect(report.ownedMemoryExclusions).toContain(
        'transient scratch buffers and unobserved peak allocations',
    );
    expect(report.responsivenessScope).toContain('stage diagnostics excluded');
    expect(report.cases).toHaveLength(60);
    expect(new Set(report.cases.map((item) => item.rowCount))).toEqual(new Set([10_000, 100_000]));
    expect(new Set(report.cases.map((item) => item.workload))).toEqual(new Set(WORKLOADS));
    expect(new Set(report.cases.map((item) => item.temperature))).toEqual(
        new Set(['cold', 'warm']),
    );
    const badParity = report.cases
        .filter((c) => !c.parity)
        .map((c) => c.workload + ' ' + c.processingPath + ' ' + c.temperature);
    if (badParity.length > 0) console.log('BAD PARITY:', badParity);
    expect(report.cases.every((item) => item.parity)).toBe(true);
    expect(report.cases.every((item) => item.durationsMs.length > 0)).toBe(true);
    expect(
        report.cases.every((item) =>
            Object.values(item.callbackCounts).every((count) => count >= 0),
        ),
    ).toBe(true);
    for (const rowCount of [10_000, 100_000]) {
        for (const temperature of ['cold', 'warm']) {
            expect(
                report.cases
                    .filter(
                        (item) =>
                            item.rowCount === rowCount &&
                            item.temperature === temperature &&
                            item.workload === 'identity',
                    )
                    .map((item) => item.processingPath),
            ).toEqual(['identity']);
            for (const workload of DATA_WORKLOADS) {
                expect(
                    report.cases
                        .filter(
                            (item) =>
                                item.rowCount === rowCount &&
                                item.temperature === temperature &&
                                item.workload === workload,
                        )
                        .map((item) => item.processingPath),
                ).toEqual(['kernel', 'fallback']);
            }
            for (const workload of COMMAND_WORKLOADS) {
                expect(
                    report.cases
                        .filter(
                            (item) =>
                                item.rowCount === rowCount &&
                                item.temperature === temperature &&
                                item.workload === workload,
                        )
                        .map((item) => item.processingPath),
                ).toEqual(['command']);
            }
        }
    }
    expect(
        report.cases.some(
            (item) =>
                item.processingPath === 'fallback' &&
                Object.values(item.callbackCounts).some((count) => count > 0),
        ),
    ).toBe(true);
    expect(report.attributionVersion).toBe(2);
    expect(
        report.cases.every((item) =>
            Object.values(item.stageDurationsMs).every(
                (duration) => duration === null || duration >= 0,
            ),
        ),
    ).toBe(true);
    expect(
        report.cases.every((item) =>
            Object.values(item.responsiveness).every(
                (duration) => duration === null || duration >= 0,
            ),
        ),
    ).toBe(true);
    expect(
        report.cases.every((item) =>
            Object.values(item.ownedBytes).every((bytes) => bytes === null || bytes >= 0),
        ),
    ).toBe(true);
    expect(
        report.cases.every((item) =>
            Object.values(item.commandCounts).every((count) => count >= 0),
        ),
    ).toBe(true);
    expect(report.structuralAssertions).toEqual({
        identityAllocationFree: true,
        unchangedCommandIsNoOp: true,
        failedCandidatePreservesAcceptedMapping: true,
        validationRejectsCorruption: true,
        refreshChangesResult: true,
        longTaskOverlapCorrect: true,
    });
    for (const item of report.cases.filter((item) => item.workload === 'unchanged')) {
        expect(item.ownedBytes.candidateMapping).toBe(0);
        expect(item.ownedBytes.acceptedMapping).toBeGreaterThan(0);
        expect(item.ownedBytes.retained).toBe(item.ownedBytes.acceptedMapping);
    }
    for (const item of report.cases.filter((item) => item.processingPath === 'command')) {
        expect(item.stageDurationsMs.commandCommit).toBeNull();
        expect(item.stageDurationsMs.renderSchedule).toBeNull();
    }
    expect(
        report.cases
            .filter((item) => item.workload === 'unchanged')
            .every(
                (item) =>
                    Object.values(item.callbackCounts).every((count) => count === 0) &&
                    Object.values(item.commandCounts).every((count) => count === 0),
            ),
    ).toBe(true);

    expect(
        report.cases.some(
            (item) =>
                item.rowCount === 100_000 &&
                item.workload === 'pagination-only' &&
                item.temperature === 'warm' &&
                item.callbackCounts.filterPredicate > 0,
        ),
    ).toBe(true);
    console.log(`NEXT_GRID_PROCESSING_BENCHMARK=${JSON.stringify(report)}`);
    await testInfo.attach('client-processing-report.json', {
        body: JSON.stringify(report, null, 2),
        contentType: 'application/json',
    });
});
