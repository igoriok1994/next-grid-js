import { createClientDataView } from '../../src/data/client/ClientDataPipeline.ts';
import {
    isKernelEligible,
    prepareClientData,
} from '../../src/data/client/ClientProcessingPreparation.ts';
import { processClientData } from '../../src/data/client/ClientProcessingKernel.ts';
import { createClientFilterMapping } from '../../src/data/client/ClientSideFilter.ts';
import { createPaginationProjection } from '../../src/data/client/ClientSidePagination.ts';
import { createClientSortMapping } from '../../src/data/client/ClientSideSort.ts';
import { GridCommandPipeline } from '../../src/grid/GridCommandPipeline.ts';
import { GridEventService } from '../../src/grid/GridEventService.ts';
import { GridStateModel } from '../../src/grid/GridStateModel.ts';
import { ColumnModel } from '../../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../../src/model/RowModel.ts';
import { ValueService } from '../../src/model/ValueService.ts';
import type { ColumnDef, GridEventType, GridState } from '../../src/types.ts';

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

export interface StageDurations {
    readonly eligibility: number;
    readonly preparation: number;
    readonly columnFilter: number;
    readonly quickFilter: number;
    readonly sort: number;
    readonly pagination: number;
    readonly mappingCommit: number;
    readonly commandCommit: number;
    readonly renderSchedule: number;
}

export interface ResponsivenessMeasurements {
    readonly longestMainThreadTask: number;
    readonly frameInterval: number;
    readonly inputDelay: number;
}

export interface OwnedBytes {
    readonly preparedValues: number;
    readonly presence: number;
    readonly candidateMapping: number;
    readonly acceptedMapping: number;
    readonly retained: number;
}

export interface CommandCounts {
    readonly scrollResets: number;
    readonly presentationUpdates: number;
    readonly renderSchedules: number;
    readonly events: number;
    readonly rowModelReplacements: number;
}

interface MutableCommandCounts {
    scrollResets: number;
    presentationUpdates: number;
    renderSchedules: number;
    events: number;
    rowModelReplacements: number;
}

interface CaseDiagnostics {
    readonly stageDurationsMs: Readonly<StageDurations>;
    readonly ownedBytes: Readonly<OwnedBytes>;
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
    readonly stageDurationsMs: Readonly<StageDurations>;
    readonly responsiveness: Readonly<ResponsivenessMeasurements>;
    readonly ownedBytes: Readonly<OwnedBytes>;
    readonly commandCounts: Readonly<CommandCounts>;
}

export interface ClientProcessingBenchmarkReport {
    readonly fixtureId: 'wp8-deterministic-v1';
    readonly attributionVersion: 1;
    readonly userAgent: string;
    readonly viewport: string;
    readonly repetitions: number;
    readonly warmups: number;
    readonly ownedMemoryExclusions: readonly string[];
    readonly responsivenessScope: string;
    readonly cases: readonly Readonly<BenchmarkCaseResult>[];
    readonly structuralAssertions: Readonly<{
        identityAllocationFree: boolean;
        unchangedCommandIsNoOp: boolean;
        failedCandidatePreservesAcceptedMapping: boolean;
    }>;
}

interface OperationResult {
    readonly matchedRows: number;
    readonly parity: boolean;
}

interface BenchmarkOperation {
    run(): OperationResult;
    resetCallbackCounts(): void;
    getCallbackCounts(): Readonly<CallbackCounts>;
    resetCommandCounts(): void;
    getCommandCounts(): Readonly<CommandCounts>;
    collectDiagnostics(): Readonly<CaseDiagnostics>;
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
        attributionVersion: 1,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        repetitions: REPETITIONS,
        warmups: WARMUPS,
        ownedMemoryExclusions: Object.freeze([
            'JavaScript object and array overhead',
            'engine allocator and garbage-collector overhead',
            'source row objects owned by the caller',
        ]),
        responsivenessScope: 'per-case measured samples; stage diagnostics excluded',
        cases: Object.freeze(cases),
        structuralAssertions: Object.freeze({
            identityAllocationFree: cases
                .filter((item) => item.workload === 'identity')
                .every((item) => Object.values(item.ownedBytes).every((bytes) => bytes === 0)),
            unchangedCommandIsNoOp: cases
                .filter((item) => item.workload === 'unchanged')
                .every(
                    (item) =>
                        Object.values(item.callbackCounts).every((count) => count === 0) &&
                        Object.values(item.commandCounts).every((count) => count === 0),
                ),
            failedCandidatePreservesAcceptedMapping: verifyFailedCandidatePreservesView(),
        }),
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
    operation.resetCommandCounts();

    const sampleCount = temperature === 'cold' ? 1 : REPETITIONS;
    const durationsMs: number[] = [];
    const longTasks: number[] = [];
    const measurementStartedAt = performance.now();
    let measurementEndedAt = Number.POSITIVE_INFINITY;
    const recordLongTasks = (entries: readonly PerformanceEntry[]): void => {
        for (const entry of entries) {
            if (entry.startTime >= measurementStartedAt && entry.startTime <= measurementEndedAt) {
                longTasks.push(entry.duration);
            }
        }
    };
    const observer =
        typeof PerformanceObserver === 'undefined'
            ? null
            : new PerformanceObserver((list) => {
                  recordLongTasks(list.getEntries());
              });
    observer?.observe({ entryTypes: ['longtask'] });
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
    measurementEndedAt = performance.now();
    const callbackCounts = operation.getCallbackCounts();
    const commandCounts = operation.getCommandCounts();
    await nextTask();
    recordLongTasks(observer?.takeRecords() ?? []);
    observer?.disconnect();
    const diagnostics = operation.collectDiagnostics();
    const frameInterval = await measureFrameInterval(operation.run);
    const inputDelay = await measureInputDelay(operation.run);

    return Object.freeze({
        rowCount,
        workload,
        temperature,
        processingPath,
        matchedRows,
        parity,
        durationsMs: Object.freeze(durationsMs),
        callbackCounts,
        stageDurationsMs: diagnostics.stageDurationsMs,
        responsiveness: Object.freeze({
            longestMainThreadTask: Math.max(0, ...longTasks),
            frameInterval,
            inputDelay,
        }),
        ownedBytes: diagnostics.ownedBytes,
        commandCounts,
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
        resetCommandCounts: () => undefined,
        getCommandCounts: () => freezeCommandCounts(createCommandCounts()),
        collectDiagnostics: () => collectDataDiagnostics(rows, state, requestedPath),
    };
}

function createCommandOperation(
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
): BenchmarkOperation {
    const callbackCounts = createCallbackCounts();
    const commandCounts = createCommandCounts();
    let renderScheduleDuration = 0;
    const columnModel = new ColumnModel<BenchmarkRow>(createColumns(true, callbackCounts));
    const stateModel = new GridStateModel(
        {
            ...createState('combined'),
            pagination: { enabled: true, page: 0, pageSize: 100 },
        },
        (colId) => columnModel.hasColumn(colId),
    );
    const eventService = new GridEventService();
    for (const eventType of [
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
        'error',
    ] as const satisfies readonly GridEventType[]) {
        eventService.addEventListener(eventType, () => {
            commandCounts.events++;
        });
    }
    const pipeline = new GridCommandPipeline({
        rowModel: new ClientSideRowModel(rows),
        stateModel,
        columnModel,
        valueService: new ValueService<BenchmarkRow>(),
        eventService,
        hooks: {
            resetScrollTop: (): void => {
                commandCounts.scrollResets++;
            },
            updatePresentation: (): void => {
                commandCounts.presentationUpdates++;
            },
            scheduleRender: (): void => {
                const startedAt = performance.now();
                commandCounts.renderSchedules++;
                renderScheduleDuration += performance.now() - startedAt;
            },
            onRowModelChanged: (): void => {
                commandCounts.rowModelReplacements++;
            },
        },
    });
    pipeline.initialize();
    resetCallbackCounts(callbackCounts);
    resetCommandCounts(commandCounts);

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
        resetCommandCounts: (): void => {
            resetCommandCounts(commandCounts);
            renderScheduleDuration = 0;
        },
        getCommandCounts: (): Readonly<CommandCounts> => freezeCommandCounts(commandCounts),
        collectDiagnostics: (): Readonly<CaseDiagnostics> => {
            renderScheduleDuration = 0;
            const startedAt = performance.now();
            runCommand(pipeline, stateModel, rows, workload);
            const commandCommit = performance.now() - startedAt;
            const totalRows = pipeline.getRowModel().getTotalRowCount();
            const mappingBytes = totalRows * Uint32Array.BYTES_PER_ELEMENT;
            return Object.freeze({
                stageDurationsMs: freezeStageDurations({
                    commandCommit,
                    renderSchedule: renderScheduleDuration,
                }),
                ownedBytes: freezeOwnedBytes({
                    candidateMapping: mappingBytes,
                    acceptedMapping: mappingBytes,
                    retained: mappingBytes,
                }),
            });
        },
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

function collectDataDiagnostics(
    rows: readonly BenchmarkRow[],
    state: Readonly<GridState>,
    requestedPath: 'kernel' | 'fallback',
): Readonly<CaseDiagnostics> {
    const counts = createCallbackCounts();
    const columnModel = new ColumnModel<BenchmarkRow>(
        createColumns(requestedPath === 'fallback', counts),
    );
    const rowModel = new ClientSideRowModel(rows);
    const valueService = new ValueService<BenchmarkRow>();
    const hasOperations =
        Object.keys(state.filters).length > 0 ||
        state.quickFilter.length > 0 ||
        state.sort.length > 0;

    const eligibilityMeasurement = measureSync(() => isKernelEligible(columnModel, state));
    let preparation = 0;
    let columnFilter = 0;
    let quickFilter = 0;
    let sort = 0;
    let preparedValues = 0;
    let presence = 0;

    if (hasOperations && requestedPath === 'kernel') {
        const preparationMeasurement = measureSync(() =>
            prepareClientData(rowModel, columnModel, valueService, state),
        );
        preparation = preparationMeasurement.duration;
        const prepared = preparationMeasurement.value;
        presence = prepared.rowPresent.byteLength;
        preparedValues = Math.max(0, prepared.ownedBytes - presence);

        if (Object.keys(state.filters).length > 0) {
            columnFilter = measureSync(() =>
                processClientData(prepared, {
                    ...state,
                    quickFilter: '',
                    sort: [],
                }),
            ).duration;
        }
        if (state.quickFilter.length > 0) {
            quickFilter = measureSync(() =>
                processClientData(prepared, {
                    ...state,
                    filters: {},
                    sort: [],
                }),
            ).duration;
        }
        if (state.sort.length > 0) {
            sort = measureSync(() =>
                processClientData(prepared, {
                    ...state,
                    filters: {},
                    quickFilter: '',
                }),
            ).duration;
        }
    } else if (hasOperations) {
        if (Object.keys(state.filters).length > 0) {
            columnFilter = measureSync(() =>
                createClientFilterMapping(rowModel, columnModel, valueService, state.filters, ''),
            ).duration;
        }
        if (state.quickFilter.length > 0) {
            quickFilter = measureSync(() =>
                createClientFilterMapping(
                    rowModel,
                    columnModel,
                    valueService,
                    {},
                    state.quickFilter,
                ),
            ).duration;
        }
        if (state.sort.length > 0) {
            sort = measureSync(() =>
                createClientSortMapping(rowModel, columnModel, valueService, state.sort),
            ).duration;
        }
    }

    const result = createClientDataView(rowModel, columnModel, valueService, state);
    const pagination = measureSync(() =>
        createPaginationProjection(result.view.totalRowCount, state.pagination),
    ).duration;
    const mappingCommit = measureSync(() =>
        rowModel.commitDisplayView(result.view, 1, 'owned'),
    ).duration;
    const mappingBytes = result.view.mapping?.byteLength ?? 0;

    return Object.freeze({
        stageDurationsMs: freezeStageDurations({
            eligibility: eligibilityMeasurement.duration,
            preparation,
            columnFilter,
            quickFilter,
            sort,
            pagination,
            mappingCommit,
        }),
        ownedBytes: freezeOwnedBytes({
            preparedValues,
            presence,
            candidateMapping: mappingBytes,
            acceptedMapping: mappingBytes,
            retained: mappingBytes,
        }),
    });
}

function verifyFailedCandidatePreservesView(): boolean {
    const rows = createRows(256);
    let failComparison = false;
    const columnModel = new ColumnModel<BenchmarkRow>([
        {
            key: 'score',
            cellDataType: 'number',
            isSortable: true,
            comparator: ({ valueA, valueB }): number => {
                if (failComparison) throw new Error('injected benchmark failure');
                return Number(valueA) - Number(valueB);
            },
        },
    ]);
    const stateModel = new GridStateModel(
        {
            version: 1,
            sort: [{ colId: 'score', direction: 'asc' }],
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
    const rowModel = pipeline.getRowModel();
    if (!(rowModel instanceof ClientSideRowModel)) return false;
    const acceptedVersion = rowModel.getAcceptedProcessingVersion();
    const mappingVersion = rowModel.getMappingVersion();
    const firstIndices = Array.from(
        { length: Math.min(16, rowModel.getDisplayedRowCount()) },
        (_, index) => rowModel.getSourceIndex(index),
    );

    failComparison = true;
    try {
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'desc' }],
            },
            'api',
        );
        return false;
    } catch {
        return (
            rowModel.getAcceptedProcessingVersion() === acceptedVersion &&
            rowModel.getMappingVersion() === mappingVersion &&
            firstIndices.every(
                (sourceIndex, index) => rowModel.getSourceIndex(index) === sourceIndex,
            )
        );
    }
}

function measureSync<T>(operation: () => T): { readonly duration: number; readonly value: T } {
    const startedAt = performance.now();
    const value = operation();
    return { duration: performance.now() - startedAt, value };
}

function freezeStageDurations(values: Partial<StageDurations>): Readonly<StageDurations> {
    return Object.freeze({
        eligibility: values.eligibility ?? 0,
        preparation: values.preparation ?? 0,
        columnFilter: values.columnFilter ?? 0,
        quickFilter: values.quickFilter ?? 0,
        sort: values.sort ?? 0,
        pagination: values.pagination ?? 0,
        mappingCommit: values.mappingCommit ?? 0,
        commandCommit: values.commandCommit ?? 0,
        renderSchedule: values.renderSchedule ?? 0,
    });
}

function freezeOwnedBytes(values: Partial<OwnedBytes>): Readonly<OwnedBytes> {
    return Object.freeze({
        preparedValues: values.preparedValues ?? 0,
        presence: values.presence ?? 0,
        candidateMapping: values.candidateMapping ?? 0,
        acceptedMapping: values.acceptedMapping ?? 0,
        retained: values.retained ?? 0,
    });
}

function createCommandCounts(): MutableCommandCounts {
    return {
        scrollResets: 0,
        presentationUpdates: 0,
        renderSchedules: 0,
        events: 0,
        rowModelReplacements: 0,
    };
}

function resetCommandCounts(counts: MutableCommandCounts): void {
    counts.scrollResets = 0;
    counts.presentationUpdates = 0;
    counts.renderSchedules = 0;
    counts.events = 0;
    counts.rowModelReplacements = 0;
}

function freezeCommandCounts(counts: MutableCommandCounts): Readonly<CommandCounts> {
    return Object.freeze({ ...counts });
}

async function measureFrameInterval(operation: () => unknown): Promise<number> {
    return new Promise((resolve) =>
        requestAnimationFrame((startedAt) => {
            operation();
            requestAnimationFrame((endedAt) => resolve(endedAt - startedAt));
        }),
    );
}

async function measureInputDelay(operation: () => unknown): Promise<number> {
    const startedAt = performance.now();
    const pending = new Promise<number>((resolve) =>
        setTimeout(() => {
            resolve(performance.now() - startedAt);
        }, 0),
    );
    operation();
    return pending;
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
