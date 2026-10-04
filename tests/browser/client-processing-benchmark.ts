import { createClientDataView } from '../../src/data/client/ClientDataPipeline.ts';
import { GridCommandPipeline } from '../../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../../src/grid/GridEventService.ts';
import { GridStateModel } from '../../src/grid/GridStateModel.ts';
import { ColumnModel } from '../../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../../src/model/RowModel.ts';
import { ValueService } from '../../src/model/ValueService.ts';
import type { ColumnDef, GridState } from '../../src/types.ts';

interface BenchmarkRow {
    id: number;
    name: string;
    score: number | null;
    active: boolean;
    created: Date;
}

export type BenchmarkWorkload =
    | 'identity'
    | 'filter'
    | 'quick-filter'
    | 'sort'
    | 'multi-sort'
    | 'combined'
    | 'unchanged'
    | 'pagination-only'
    | 'refresh'
    | 'source-replacement';

export type BenchmarkTemperature = 'cold' | 'warm';
export type BenchmarkProcessingPath = 'identity' | 'kernel' | 'fallback' | 'command';

export interface CallbackCounts {
    readonly valueGetter: number;
    readonly formatter: number;
    readonly comparator: number;
    readonly filterPredicate: number;
    readonly quickFilterTextGetter: number;
}

interface MutableCallbackCounts {
    valueGetter: number;
    formatter: number;
    comparator: number;
    filterPredicate: number;
    quickFilterTextGetter: number;
}

export interface BenchmarkCaseResult {
    readonly rowCount: number;
    readonly workload: BenchmarkWorkload;
    readonly temperature: BenchmarkTemperature;
    readonly processingPath: BenchmarkProcessingPath;
    readonly matchedRows: number;
    readonly parity: boolean;
    readonly durationsMs: readonly number[];
    readonly callbackCounts: Readonly<CallbackCounts>;
}

export interface ClientProcessingBenchmarkReport {
    readonly fixtureId: 'wp8-deterministic-v1';
    readonly userAgent: string;
    readonly viewport: string;
    readonly repetitions: number;
    readonly warmups: number;
    readonly cases: readonly Readonly<BenchmarkCaseResult>[];
}

interface OperationResult {
    readonly matchedRows: number;
    readonly parity: boolean;
}

interface BenchmarkOperation {
    run(): OperationResult;
    resetCallbackCounts(): void;
    getCallbackCounts(): Readonly<CallbackCounts>;
}

declare global {
    interface Window {
        nextGridClientProcessingBenchmark: Promise<ClientProcessingBenchmarkReport>;
    }
}

const FIXTURE_ID = 'wp8-deterministic-v1' as const;
const REPETITIONS = 10;
const WARMUPS = 2;
const ROW_COUNTS = [10_000, 100_000] as const;
const DATA_WORKLOADS = [
    'filter',
    'quick-filter',
    'sort',
    'multi-sort',
    'combined',
] as const satisfies readonly BenchmarkWorkload[];
const COMMAND_WORKLOADS = [
    'unchanged',
    'pagination-only',
    'refresh',
    'source-replacement',
] as const satisfies readonly BenchmarkWorkload[];
const TEMPERATURES = ['cold', 'warm'] as const satisfies readonly BenchmarkTemperature[];

window.nextGridClientProcessingBenchmark = runBenchmark();

async function runBenchmark(): Promise<ClientProcessingBenchmarkReport> {
    const results = document.querySelector<HTMLElement>('#results');
    if (!results) throw new Error('Benchmark results element is missing');

    const cases: BenchmarkCaseResult[] = [];
    for (const rowCount of ROW_COUNTS) {
        const rows = createRows(rowCount);
        for (const temperature of TEMPERATURES) {
            cases.push(
                await measureCase(rowCount, 'identity', temperature, 'identity', () =>
                    createDataOperation(rows, 'identity', 'kernel'),
                ),
            );
        }
        for (const workload of DATA_WORKLOADS) {
            for (const processingPath of ['kernel', 'fallback'] as const) {
                for (const temperature of TEMPERATURES) {
                    cases.push(
                        await measureCase(rowCount, workload, temperature, processingPath, () =>
                            createDataOperation(rows, workload, processingPath),
                        ),
                    );
                }
            }
        }
        for (const workload of COMMAND_WORKLOADS) {
            for (const temperature of TEMPERATURES) {
                cases.push(
                    await measureCase(rowCount, workload, temperature, 'command', () =>
                        createCommandOperation(rows, workload),
                    ),
                );
            }
        }
    }

    const report: ClientProcessingBenchmarkReport = Object.freeze({
        fixtureId: FIXTURE_ID,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        repetitions: REPETITIONS,
        warmups: WARMUPS,
        cases: Object.freeze(cases),
    });
    results.textContent = JSON.stringify(report);
    document.title = `${cases.every((item) => item.parity) ? 'PASS' : 'FAIL'} - NextGrid Client Processing Benchmark`;
    return report;
}

async function measureCase(
    rowCount: number,
    workload: BenchmarkWorkload,
    temperature: BenchmarkTemperature,
    processingPath: BenchmarkProcessingPath,
    createOperation: () => BenchmarkOperation,
): Promise<BenchmarkCaseResult> {
    const operation = createOperation();
    if (temperature === 'warm') {
        for (let index = 0; index < WARMUPS; index++) operation.run();
    }
    operation.resetCallbackCounts();

    const sampleCount = temperature === 'cold' ? 1 : REPETITIONS;
    const durationsMs: number[] = [];
    let matchedRows = 0;
    let parity = true;
    for (let index = 0; index < sampleCount; index++) {
        await nextTask();
        const startedAt = performance.now();
        const result = operation.run();
        durationsMs.push(performance.now() - startedAt);
        matchedRows = result.matchedRows;
        parity &&= result.parity;
    }

    return Object.freeze({
        rowCount,
        workload,
        temperature,
        processingPath,
        matchedRows,
        parity,
        durationsMs: Object.freeze(durationsMs),
        callbackCounts: operation.getCallbackCounts(),
    });
}

function createDataOperation(
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
    requestedPath: 'kernel' | 'fallback',
): BenchmarkOperation {
    const state = createState(workload);
    const callbackCounts = createCallbackCounts();
    const columns = new ColumnModel<BenchmarkRow>(
        createColumns(requestedPath === 'fallback', callbackCounts),
    );
    const rowModel = new ClientSideRowModel(rows);
    const valueService = new ValueService<BenchmarkRow>();
    const referencePath = requestedPath === 'kernel' ? 'fallback' : 'kernel';
    const reference = createClientDataView(
        new ClientSideRowModel(rows),
        new ColumnModel(createColumns(referencePath === 'fallback', createCallbackCounts())),
        new ValueService<BenchmarkRow>(),
        state,
    );
    let processingVersion = 0;

    return {
        run: (): OperationResult => {
            const result = createClientDataView(rowModel, columns, valueService, state);
            rowModel.commitDisplayView(result.view, ++processingVersion, 'owned');
            const expectedPath = workload === 'identity' ? 'identity' : requestedPath;
            return {
                matchedRows: result.view.totalRowCount,
                parity:
                    result.processingPath === expectedPath &&
                    mappingsEqual(result.view.mapping, reference.view.mapping),
            };
        },
        resetCallbackCounts: (): void => resetCallbackCounts(callbackCounts),
        getCallbackCounts: (): Readonly<CallbackCounts> => freezeCallbackCounts(callbackCounts),
    };
}

function createCommandOperation(
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
): BenchmarkOperation {
    const callbackCounts = createCallbackCounts();
    const columnModel = new ColumnModel<BenchmarkRow>(createColumns(false, callbackCounts));
    const stateModel = new GridStateModel(
        {
            ...createState('combined'),
            pagination: { enabled: true, page: 0, pageSize: 100 },
        },
        (colId) => columnModel.hasColumn(colId),
    );
    const pipeline = new GridCommandPipeline({
        rowModel: new ClientSideRowModel(rows),
        stateModel,
        columnModel,
        valueService: new ValueService<BenchmarkRow>(),
        eventService: new GridEventService(),
        hooks: {
            resetScrollTop: (): void => undefined,
            updatePresentation: (): void => undefined,
            scheduleRender: (): void => undefined,
        },
    });
    pipeline.initialize();

    return {
        run: (): OperationResult => {
            runCommand(pipeline, stateModel, rows, workload);
            return {
                matchedRows: pipeline.getRowModel().getTotalRowCount(),
                parity: true,
            };
        },
        resetCallbackCounts: (): void => resetCallbackCounts(callbackCounts),
        getCallbackCounts: (): Readonly<CallbackCounts> => freezeCallbackCounts(callbackCounts),
    };
}

function runCommand(
    pipeline: GridCommandPipeline<BenchmarkRow>,
    stateModel: GridStateModel,
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
): void {
    switch (workload) {
        case 'unchanged':
            pipeline.applyStatePatch(stateModel.getSnapshot(), 'api');
            return;
        case 'pagination-only': {
            const current = stateModel.getCommittedState().pagination;
            pipeline.applyStatePatch(
                {
                    version: 1,
                    pagination: { ...current, page: current.page === 0 ? 1 : 0 },
                },
                'api',
            );
            return;
        }
        case 'refresh':
            pipeline.refreshRows();
            return;
        case 'source-replacement':
            pipeline.setRowData(rows);
            return;
        default:
            throw new Error(`Unsupported command benchmark workload "${workload}"`);
    }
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

function createColumns(
    callbacks: boolean,
    counts: MutableCallbackCounts,
): readonly ColumnDef<BenchmarkRow>[] {
    return [
        {
            key: 'name',
            cellDataType: 'text',
            isFilterable: true,
            valueGetter: callbacks
                ? ({ data }): string => {
                      counts.valueGetter++;
                      return data.name;
                  }
                : undefined,
            formatter: callbacks
                ? ({ value }): string => {
                      counts.formatter++;
                      return String(value ?? '');
                  }
                : undefined,
        },
        {
            key: 'score',
            cellDataType: 'number',
            isSortable: true,
            comparator: callbacks
                ? ({ valueA, valueB }): number => {
                      counts.comparator++;
                      return Number(valueA) - Number(valueB);
                  }
                : undefined,
        },
        {
            key: 'active',
            cellDataType: 'boolean',
            isFilterable: true,
            filterPredicate: callbacks
                ? ({ value, model }): boolean => {
                      counts.filterPredicate++;
                      return (
                          model.type === 'boolean' &&
                          model.operator === 'equals' &&
                          value === model.value
                      );
                  }
                : undefined,
            quickFilterTextGetter: callbacks
                ? ({ value }): string => {
                      counts.quickFilterTextGetter++;
                      return String(value);
                  }
                : undefined,
        },
        {
            key: 'created',
            cellDataType: 'dateTime',
            isSortable: true,
            comparator: callbacks
                ? ({ valueA, valueB }): number => {
                      counts.comparator++;
                      return (valueA as Date).getTime() - (valueB as Date).getTime();
                  }
                : undefined,
        },
    ];
}

function createState(workload: BenchmarkWorkload): Readonly<GridState> {
    const base: GridState = {
        version: 1,
        filters: {},
        quickFilter: '',
        sort: [],
        pagination: { enabled: false, page: 0, pageSize: 100 },
    };
    switch (workload) {
        case 'identity':
            return base;
        case 'filter':
            return {
                ...base,
                filters: { active: { type: 'boolean', operator: 'equals', value: true } },
            };
        case 'quick-filter':
            return { ...base, quickFilter: 'group 1' };
        case 'sort':
            return { ...base, sort: [{ colId: 'score', direction: 'asc' }] };
        case 'multi-sort':
            return {
                ...base,
                sort: [
                    { colId: 'score', direction: 'asc' },
                    { colId: 'created', direction: 'desc' },
                ],
            };
        default:
            return {
                ...base,
                filters: { active: { type: 'boolean', operator: 'equals', value: true } },
                quickFilter: 'group 1',
                sort: [
                    { colId: 'score', direction: 'asc' },
                    { colId: 'created', direction: 'desc' },
                ],
            };
    }
}

function createCallbackCounts(): MutableCallbackCounts {
    return {
        valueGetter: 0,
        formatter: 0,
        comparator: 0,
        filterPredicate: 0,
        quickFilterTextGetter: 0,
    };
}

function resetCallbackCounts(counts: MutableCallbackCounts): void {
    counts.valueGetter = 0;
    counts.formatter = 0;
    counts.comparator = 0;
    counts.filterPredicate = 0;
    counts.quickFilterTextGetter = 0;
}

function freezeCallbackCounts(counts: MutableCallbackCounts): Readonly<CallbackCounts> {
    return Object.freeze({ ...counts });
}

function nextTask(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function mappingsEqual(left: Uint32Array | null, right: Uint32Array | null): boolean {
    if (left === right) return true;
    if (left === null || right === null || left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
}
