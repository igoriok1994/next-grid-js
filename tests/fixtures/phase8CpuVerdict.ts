import { percentile } from '../browser/harness/benchmarkMeasurements.ts';
import { commandBudget, renderBudget } from './phase8Workloads.ts';

export const scrollAxes = ['down', 'up', 'across'] as const;
export type ScrollAxis = (typeof scrollAxes)[number];

export interface CpuSample {
    readonly warmup?: boolean;
    readonly timing: Readonly<{ command: number; continuation: number; render: number }>;
    readonly scroll?: readonly Readonly<{ axis: ScrollAxis; p95: number }>[];
}

interface SessionPercentiles {
    readonly ca: Readonly<{ p50: number; p95: number }>;
    readonly render: Readonly<{ p50: number; p95: number }>;
    readonly scrollP95: readonly number[] | undefined;
}

interface CpuVerdict {
    readonly results: readonly SessionPercentiles[];
    readonly p95: Readonly<{ ca: number; render: number; scroll: readonly number[] | undefined }>;
    readonly limit: number | null;
    readonly budgetFailures: readonly string[];
}

export function summarizePhase8Cpu(
    id: string,
    sessions: readonly (readonly CpuSample[])[],
): CpuVerdict {
    const limit = commandBudget(id);
    const results = sessions.map((session, sessionIndex) => {
        const ca: number[] = [];
        const render: number[] = [];
        const scrollSamples: number[][] | undefined =
            limit === null ? scrollAxes.map(() => []) : undefined;
        for (const { timing, scroll, warmup } of session) {
            if (scrollSamples) {
                if (
                    scroll?.length !== scrollAxes.length ||
                    !scrollAxes.every((axis, index) => scroll[index]?.axis === axis)
                ) {
                    const sample = warmup ? 'warmup' : `sample ${ca.length + 1}`;
                    throw new Error(
                        `${id} session ${sessionIndex + 1} ${sample}: expected scroll legs ${scrollAxes.join(', ')}`,
                    );
                }
                if (!warmup) scroll.forEach(({ p95 }, index) => scrollSamples[index].push(p95));
            }
            if (warmup) continue;
            ca.push(timing.command + timing.continuation);
            render.push(timing.render);
        }
        return {
            ca: { p50: percentile(ca, 0.5), p95: percentile(ca, 0.95) },
            render: { p50: percentile(render, 0.5), p95: percentile(render, 0.95) },
            scrollP95: scrollSamples?.map((samples) => percentile(samples, 0.95)),
        };
    });
    const p95 = {
        ca: percentile(
            results.map(({ ca }) => ca.p95),
            0.5,
        ),
        render: percentile(
            results.map(({ render }) => render.p95),
            0.5,
        ),
        scroll: results[0].scrollP95?.map((_leg, index) =>
            percentile(
                results.map((item) => item.scrollP95![index]),
                0.5,
            ),
        ),
    };
    const budgetFailures: string[] = [];
    if (p95.scroll) {
        p95.scroll.forEach((value, index) => {
            if (value > 8)
                budgetFailures.push(`${id} ${scrollAxes[index]} p95 ${value} ms exceeds 8 ms`);
        });
    } else if (limit !== null) {
        if (p95.ca > limit) budgetFailures.push(`C+A for ${id}: ${p95.ca} ms exceeds ${limit} ms`);
        const renderLimit = renderBudget(id);
        if (p95.render > renderLimit)
            budgetFailures.push(`R for ${id}: ${p95.render} ms exceeds ${renderLimit} ms`);
    }
    return { results, p95, limit, budgetFailures };
}
