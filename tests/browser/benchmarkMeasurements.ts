export interface OperationSample {
    readonly commandMs: number;
    readonly settledMs: number;
    readonly queuedTaskDelayMs: number;
    readonly longestTaskMs: number | null;
    readonly longTasks: readonly Readonly<{ startTime: number; duration: number }>[];
    readonly renderDurationsMs: readonly number[];
}

export interface MeasurementSummary {
    readonly durationsMs: readonly number[];
    readonly p50Ms: number;
    readonly p95Ms: number;
    readonly observations: readonly OperationSample[];
}

export function percentile(values: readonly number[], fraction: number): number {
    if (
        !values.length ||
        !Number.isFinite(fraction) ||
        fraction < 0 ||
        fraction > 1 ||
        values.some((value) => !Number.isFinite(value) || value < 0)
    )
        throw new Error('Invalid benchmark percentile input');
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}

export function summarize(observations: readonly OperationSample[]): MeasurementSummary {
    const durationsMs = observations.map((sample) => sample.commandMs);
    return {
        durationsMs,
        p50Ms: percentile(durationsMs, 0.5),
        p95Ms: percentile(durationsMs, 0.95),
        observations,
    };
}

export function nextTask(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function settleFrames(): Promise<void> {
    await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
}

export async function waitFor(check: () => boolean, label: string): Promise<void> {
    for (let frame = 0; frame < 120; frame++) {
        if (check()) return;
        await settleFrames();
    }
    throw new Error(`Benchmark did not settle: ${label}`);
}

/** Includes the queued render task; this is not a browser-input latency measurement. */
export async function measure(
    work: () => void,
    settle: () => Promise<void> = settleFrames,
    frames: readonly (number | Readonly<{ renderDurationMs: number }>)[] = [],
): Promise<OperationSample> {
    await nextTask();
    const firstFrame = frames.length;
    const entries: PerformanceEntry[] = [];
    const supported =
        typeof PerformanceObserver !== 'undefined' &&
        PerformanceObserver.supportedEntryTypes.includes('longtask');
    const observer = supported
        ? new PerformanceObserver((list) => entries.push(...list.getEntries()))
        : null;
    observer?.observe({ type: 'longtask' });
    const started = performance.now();
    const taskDelay = new Promise<number>((resolve) =>
        setTimeout(() => resolve(performance.now() - started), 0),
    );
    try {
        work();
        const commandMs = performance.now() - started;
        await settle();
        const queuedTaskDelayMs = await taskDelay;
        await nextTask();
        const ended = performance.now();
        entries.push(...(observer?.takeRecords() ?? []));
        const longTasks = entries
            .filter(
                (entry) => entry.startTime < ended && entry.startTime + entry.duration > started,
            )
            .map(({ startTime, duration }) => ({ startTime, duration }));
        return {
            commandMs,
            settledMs: ended - started,
            queuedTaskDelayMs,
            longestTaskMs: supported
                ? Math.max(0, ...longTasks.map((entry) => entry.duration))
                : null,
            longTasks,
            renderDurationsMs: frames
                .slice(firstFrame)
                .map((frame) => (typeof frame === 'number' ? frame : frame.renderDurationMs)),
        };
    } finally {
        observer?.disconnect();
    }
}

export function invariant(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(`Benchmark parity: ${message}`);
}
