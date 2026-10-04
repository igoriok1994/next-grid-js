import { ColumnModel } from '../../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../../src/model/RowModel.ts';
import { ValueService } from '../../src/model/ValueService.ts';
import { createClientDataView } from '../../src/data/client/ClientDataPipeline.ts';
import { prepareClientData } from '../../src/data/client/ClientProcessingPreparation.ts';
import { processClientData } from '../../src/data/client/ClientProcessingKernel.ts';
import type { ColumnDef, GridState } from '../../src/types.ts';

interface BenchmarkRow {
    id: number;
    name: string;
    score: number | null;
    active: boolean;
    created: Date;
}

interface Distribution {
    readonly p50Ms: number;
    readonly p95Ms: number;
}

interface BenchmarkCaseResult {
    readonly rowCount: number;
    readonly matchedRows: number;
    readonly parity: boolean;
    readonly fallback: Distribution;
    readonly kernel: Distribution;
    readonly preparationMs: number;
    readonly processingMs: number;
    readonly integrationMs: number;
    readonly longestMainThreadTaskMs: number;
    readonly frameDelayMs: number;
    readonly inputDelayMs: number;
    readonly ownedBytes: number;
}

export interface KernelBenchmarkReport {
    readonly userAgent: string;
    readonly viewport: string;
    readonly repetitions: number;
    readonly cases: readonly BenchmarkCaseResult[];
}

declare global {
    interface Window {
        nextGridKernelBenchmark: Promise<KernelBenchmarkReport>;
    }
}

const REPETITIONS = 10;
const WARMUPS = 2;

window.nextGridKernelBenchmark = runBenchmark();

async function runBenchmark(): Promise<KernelBenchmarkReport> {
    const results = document.querySelector<HTMLElement>('#results');
    if (!results) throw new Error('Benchmark results element is missing');
    const cases: BenchmarkCaseResult[] = [];
    for (const rowCount of [10_000, 100_000]) {
        cases.push(await runCase(rowCount));
    }
    const report: KernelBenchmarkReport = Object.freeze({
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        repetitions: REPETITIONS,
        cases: Object.freeze(cases),
    });
    results.textContent = JSON.stringify(report);
    document.title = `${cases.every((item) => item.parity) ? 'PASS' : 'FAIL'} - NextGrid Kernel Benchmark`;
    return report;
}

async function runCase(rowCount: number): Promise<BenchmarkCaseResult> {
    const rows = createRows(rowCount);
    const state = createState();
    const builtInColumns = new ColumnModel<BenchmarkRow>(createColumns(false));
    const fallbackColumns = new ColumnModel<BenchmarkRow>(createColumns(true));
    const valueService = new ValueService<BenchmarkRow>();

    const kernelOperation = (): ReturnType<typeof createClientDataView<BenchmarkRow>> => {
        const rowModel = new ClientSideRowModel(rows);
        const result = createClientDataView(rowModel, builtInColumns, valueService, state);
        rowModel.commitDisplayView(result.view, 1, 'owned');
        return result;
    };
    const fallbackOperation = (): ReturnType<typeof createClientDataView<BenchmarkRow>> => {
        const rowModel = new ClientSideRowModel(rows);
        const result = createClientDataView(rowModel, fallbackColumns, valueService, state);
        rowModel.commitDisplayView(result.view, 1, 'owned');
        return result;
    };

    for (let index = 0; index < WARMUPS; index++) {
        kernelOperation();
        fallbackOperation();
    }

    const longTasks: number[] = [];
    const observer = typeof PerformanceObserver === 'undefined'
        ? null
        : new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) longTasks.push(entry.duration);
        });
    observer?.observe({ entryTypes: ['longtask'] });
    const fallbackDurations = await measure(fallbackOperation, REPETITIONS);
    const kernelDurations = await measure(kernelOperation, REPETITIONS);

    const detailRowModel = new ClientSideRowModel(rows);
    const preparationStart = performance.now();
    const prepared = prepareClientData(
        detailRowModel,
        builtInColumns,
        valueService,
        state,
    );
    const preparationMs = performance.now() - preparationStart;
    const processingStart = performance.now();
    const mapping = processClientData(prepared, state);
    const processingMs = performance.now() - processingStart;
    const integrationStart = performance.now();
    detailRowModel.commitDisplayView({
        mapping,
        totalRowCount: mapping?.length ?? rows.length,
        windowStart: 0,
        windowLength: mapping?.length ?? rows.length,
    }, 1, 'owned');
    const integrationMs = performance.now() - integrationStart;

    const fallback = fallbackOperation();
    const kernel = kernelOperation();
    const parity = mappingsEqual(fallback.view.mapping, kernel.view.mapping);
    const frameDelayMs = await measureFrameDelay(kernelOperation);
    const inputDelayMs = await measureInputDelay(kernelOperation);
    await new Promise((resolve) => setTimeout(resolve, 0));
    observer?.disconnect();

    return Object.freeze({
        rowCount,
        matchedRows: kernel.view.totalRowCount,
        parity,
        fallback: distribution(fallbackDurations),
        kernel: distribution(kernelDurations),
        preparationMs,
        processingMs,
        integrationMs,
        longestMainThreadTaskMs: Math.max(0, ...longTasks),
        frameDelayMs,
        inputDelayMs,
        ownedBytes: prepared.ownedBytes + (mapping?.byteLength ?? 0),
    });
}

function createRows(count: number): readonly BenchmarkRow[] {
    return Array.from({ length: count }, (_, id) => ({
        id,
        name: `group ${id % 97} item ${id}`,
        score: id % 41 === 0 ? null : (id * 17) % 10_000,
        active: id % 3 !== 0,
        created: new Date(Date.UTC(2026, 0, 1 + (id % 28), id % 24)),
    }));
}

function createColumns(useComparator: boolean): readonly ColumnDef<BenchmarkRow>[] {
    return [
        { key: 'name', cellDataType: 'text', isFilterable: true },
        {
            key: 'score',
            cellDataType: 'number',
            isSortable: true,
            comparator: useComparator
                ? ({ valueA, valueB }): number => Number(valueA) - Number(valueB)
                : undefined,
        },
        { key: 'active', cellDataType: 'boolean', isFilterable: true },
        { key: 'created', cellDataType: 'dateTime', isSortable: true },
    ];
}

function createState(): Readonly<GridState> {
    return {
        version: 1,
        filters: { active: { type: 'boolean', operator: 'equals', value: true } },
        quickFilter: 'group 1',
        sort: [
            { colId: 'score', direction: 'asc' },
            { colId: 'created', direction: 'desc' },
        ],
        pagination: { enabled: false, page: 0, pageSize: 100 },
    };
}

async function measure(
    operation: () => unknown,
    repetitions: number,
): Promise<number[]> {
    const durations: number[] = [];
    for (let index = 0; index < repetitions; index++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const startedAt = performance.now();
        operation();
        durations.push(performance.now() - startedAt);
    }
    return durations;
}

function distribution(values: readonly number[]): Distribution {
    const sorted = [...values].sort((left, right) => left - right);
    return Object.freeze({
        p50Ms: percentile(sorted, 0.5),
        p95Ms: percentile(sorted, 0.95),
    });
}

function percentile(sorted: readonly number[], ratio: number): number {
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))] ?? 0;
}

async function measureFrameDelay(operation: () => unknown): Promise<number> {
    return new Promise((resolve) => requestAnimationFrame((startedAt) => {
        operation();
        requestAnimationFrame((endedAt) => resolve(endedAt - startedAt));
    }));
}

async function measureInputDelay(operation: () => unknown): Promise<number> {
    const startedAt = performance.now();
    const pending = new Promise<number>((resolve) => setTimeout(() => {
        resolve(performance.now() - startedAt);
    }, 0));
    operation();
    return pending;
}

function mappingsEqual(left: Uint32Array | null, right: Uint32Array | null): boolean {
    if (left === right) return true;
    if (left === null || right === null || left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
}

