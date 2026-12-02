import { appendFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { summarizePhase8Cpu } from '../fixtures/phase8CpuVerdict';
import { cpuCases, memoryCases } from '../fixtures/phase8Workloads';

const mode = process.env.PHASE8_BENCH_MODE;
const chosen = process.env.PHASE8_BENCH_CASE;

for (const id of cpuCases) {
    if (chosen && id !== chosen) continue;
    test(`WP12 CPU ${id}`, async ({ page, browser }, info) => {
        if (mode !== 'smoke' && mode !== 'capture' && mode !== 'quick')
            throw new Error('Use verify:phase8:bench or bench:quick with an explicit stage');
        const smoke = mode === 'smoke';
        // Quick: the full fixture with one session and five samples, for before/after checks
        // without the reference capture protocol. It records budgets but does not gate on them.
        const quick = mode === 'quick';
        const samples = smoke ? 1 : quick ? 5 : 25;
        if (mode === 'capture') expect(browser.version()).toBe(process.env.PHASE8_BENCH_VERSION);
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto('/phase8-benchmark.html');
        await page.waitForFunction(() => Boolean(window.phase8Benchmark));
        const environment = await page.evaluate(() => ({
            viewport: [innerWidth, innerHeight],
            dpr: devicePixelRatio,
            visibility: document.visibilityState,
        }));
        expect(environment).toEqual({ viewport: [1280, 800], dpr: 1, visibility: 'visible' });
        const evidencePath = info.outputPath('samples.jsonl');
        type Sample = Awaited<ReturnType<Window['phase8Benchmark']['measureCase']>> & {
            warmup: boolean;
        };
        const sessions: Sample[][] = [];
        for (let session = 1; session <= (smoke || quick ? 1 : 3); session++) {
            const observations: Sample[] = [];
            for (let sample = smoke ? 1 : 0; sample <= samples; sample++) {
                const result = await page.evaluate(
                    ({ id, smoke }) => window.phase8Benchmark.measureCase(id, smoke),
                    { id, smoke },
                );
                const observation = { session, sample, warmup: !sample, ...result };
                appendFileSync(evidencePath, JSON.stringify(observation) + '\n');
                expect(errors).toEqual([]);
                observations.push(observation);
            }
            sessions.push(observations);
        }
        const { results, p95, limit, budgetFailures } = summarizePhase8Cpu(id, sessions);
        const measured = sessions.flat().filter(({ warmup }) => !warmup);
        const domFailures = [
            ...new Set(
                measured.flatMap(({ dom, initialDom }) => [
                    ...dom.fails,
                    ...(initialDom?.fails ?? []),
                ]),
            ),
        ];
        const configurationIssues = [
            ...new Set(
                measured.flatMap(({ dom, initialDom }) => [
                    ...dom.configurationIssues,
                    ...(initialDom?.configurationIssues ?? []),
                ]),
            ),
        ];
        writeFileSync(
            info.outputPath('summary.json'),
            JSON.stringify(
                {
                    id,
                    smoke,
                    quick,
                    browser: browser.version(),
                    environment,
                    sessions: results,
                    p95,
                    limit,
                    budgetFailures,
                    domFailures,
                    configurationIssues,
                },
                null,
                2,
            ),
        );
        if (!smoke) {
            expect(configurationIssues, `Reference configuration for ${id}`).toEqual([]);
            expect(domFailures, `DOM ceilings for ${id}`).toEqual([]);
            if (!quick) expect(budgetFailures, `CPU budgets for ${id}`).toEqual([]);
        } else {
            expect(configurationIssues, `Reference configuration for ${id}`).toEqual([]);
            if (id === 'XQ/enter' || id === 'XQ/exit') {
                expect(domFailures, 'retained pivot/source DOM').toEqual([]);
                const { initialDom, dom } = measured[0];
                const [source, pivot] = id === 'XQ/enter' ? [initialDom!, dom] : [dom, initialDom!];
                expect(source.parent.bodyControls).toMatchObject({ groupToggle: 0, groupLabel: 0 });
                expect(source.parent.bodyControls.detailToggle).toBeGreaterThan(0);
                expect(pivot.parent.bodyControls.detailToggle).toBe(0);
                expect(pivot.parent.bodyControls.groupToggle).toBeGreaterThan(0);
                expect(pivot.parent.bodyControls.groupLabel).toBe(
                    pivot.parent.bodyControls.groupToggle,
                );
            }
            if (id.endsWith('/scroll')) {
                expect(measured[0].parentScrollAllocationCalls, 'new parent pool shells').toBe(0);
            }
        }
    });
}

if (mode === 'smoke' && !chosen) {
    for (const id of memoryCases) {
        test(`WP12 Memory bridge smoke ${id}`, async ({ page }) => {
            await page.goto('/phase8-benchmark.html?memory&smoke');
            await page.waitForFunction(() => Boolean(window.phase8Benchmark));
            const issues = await page.evaluate(async (id) => {
                const api = window.phase8Benchmark;
                api.loadMemory(id);
                try {
                    await api.prepareMemory();
                    await api.runMemory();
                    return api.verifyMemory().configurationIssues;
                } finally {
                    await api.destroyMemory();
                }
            }, id);
            expect(issues).toEqual([]);
            await expect(page.locator('#grid > .grid-container')).toHaveCount(0);
        });
    }
}

if (mode === 'smoke' && !chosen) {
    test('WP12 CPU ownership hooks partition deferred work', async ({ page }) => {
        // The memory page does not install the CPU hooks on load.
        await page.goto('/phase8-benchmark.html?memory&smoke');
        await page.waitForFunction(() => Boolean(window.phase8Benchmark));
        const result = await page.evaluate(async () => {
            const { installPhase8Runtime } = await import('./phase8BenchmarkRuntime.ts');
            let clock = 0;
            const seen = new Set<string>();
            const runtime = installPhase8Runtime((): number => clock);
            const target = document.createElement('div');
            document.body.append(target);
            runtime.timing.start();
            runtime.run('command', () => {
                clock += 2;
                runtime.run('render', () => {
                    clock += 3;
                });
                const mutation = new MutationObserver(() => {
                    clock += 11;
                    seen.add('mutation');
                    mutation.disconnect();
                });
                mutation.observe(target, { attributes: true });
                const resize = new ResizeObserver(() => {
                    clock += 13;
                    seen.add('resize');
                    resize.disconnect();
                });
                resize.observe(target);
                target.style.width = '8px';
                clearTimeout(
                    setTimeout(() => {
                        throw new Error('cancelled timer ran');
                    }, 10),
                );
                setTimeout(() => {
                    clock += 2;
                    void Promise.resolve().then(() => {
                        clock += 3;
                        queueMicrotask(() => {
                            clock += 5;
                            seen.add('promise/microtask');
                        });
                    });
                    requestAnimationFrame(() => {
                        clock += 7;
                        runtime.run('render', () => {
                            clock += 4;
                        });
                        seen.add('frame');
                    });
                }, 20);
                clock++;
            });
            await runtime.settle((): boolean => seen.size === 4);
            target.remove();
            return { timing: runtime.timing.finish(), seen: [...seen].sort() };
        });
        expect(result.seen).toEqual(['frame', 'mutation', 'promise/microtask', 'resize']);
        expect(result.timing).toEqual({ command: 6, continuation: 41, render: 4 });
    });

    test('WP12 CPU long tasks are delivered once, by callback or takeRecords', async ({ page }) => {
        await page.goto('/phase8-benchmark.html?memory&smoke');
        await page.waitForFunction(() => Boolean(window.phase8Benchmark));
        const result = await page.evaluate(async () => {
            if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return null;
            const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
            const observed: PerformanceEntry[] = [];
            const observer = new PerformanceObserver((list) => observed.push(...list.getEntries()));
            observer.observe({ type: 'longtask' });
            await nextTask();
            const began = performance.now();
            // The entry exists only after the busy task ends, so run it as its own task.
            await new Promise<void>((resolve) =>
                setTimeout(() => {
                    const end = performance.now() + 120;
                    while (performance.now() < end);
                    resolve();
                }, 0),
            );
            await nextTask();
            // Mirrors measureCase: undelivered records are appended after the final task hop.
            observed.push(...observer.takeRecords());
            observer.disconnect();
            return observed.map(({ startTime, duration }) => ({ startTime, duration, began }));
        });
        test.skip(result === null, 'Long task entries are unavailable in this browser');
        expect(result!.length).toBe(1);
        expect(result![0].duration).toBeGreaterThanOrEqual(50);
        expect(result![0].startTime + result![0].duration).toBeGreaterThan(result![0].began);
    });
}
