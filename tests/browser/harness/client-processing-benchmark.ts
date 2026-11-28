import { createClientDataView } from '../../../src/data/client/ClientDataPipeline.ts';
import {
    isKernelEligible,
    prepareClientData,
} from '../../../src/data/client/ClientProcessingPreparation.ts';
import { createPaginationProjection } from '../../../src/data/client/ClientSidePagination.ts';
import {
    GridCommandPipeline,
    type GridCommandVersions,
} from '../../../src/grid/GridCommandPipeline.ts';
import { sourceFixtureState } from './SourceFixtureGrid';
import { GridEventService } from '../../../src/grid/GridEventService.ts';
import { GridStateModel } from '../../../src/grid/GridStateModel.ts';
import { ColumnModel } from '../../../src/model/ColumnModel.ts';
import { ClientSideRowModel, type ClientDisplayView } from '../../../src/model/RowModel.ts';
import { ValueService } from '../../../src/model/ValueService.ts';
import type {
    ColumnDef,
    GridEventMap,
    GridEventType,
    GridState,
    LegacyGridState,
} from '../../../src/types.ts';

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
    readonly eligibility: number | null;
    readonly preparation: number | null;
    readonly columnFilter: number | null;
    readonly quickFilter: number | null;
    readonly sort: number | null;
    readonly pagination: number | null;
    readonly mappingCommit: number | null;
    readonly commandCommit: number | null;
    readonly renderSchedule: number | null;
}

export interface ResponsivenessMeasurements {
    readonly longestMainThreadTask: number | null;
    readonly frameInterval: number;
    readonly inputDelay: number;
}

export interface OwnedBytes {
    readonly preparedValuePayloadEstimate: number;
    readonly presence: number;
    readonly candidateMapping: number | null;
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
    readonly attributionVersion: 2;
    readonly userAgent: string;
    readonly viewport: string;
    readonly repetitions: number;
    readonly warmups: number;
    readonly ownedMemoryExclusions: readonly string[];
    readonly responsivenessScope: string;
    readonly measurementNotes: readonly string[];
    readonly cases: readonly Readonly<BenchmarkCaseResult>[];
    readonly structuralAssertions: Readonly<{
        identityAllocationFree: boolean;
        unchangedCommandIsNoOp: boolean;
        failedCandidatePreservesAcceptedMapping: boolean;
        validationRejectsCorruption: boolean;
        refreshChangesResult: boolean;
        longTaskOverlapCorrect: boolean;
    }>;
}

interface OperationResult {
    readonly matchedRows: number;
    readonly parity: boolean;
}

interface BenchmarkOperation {
    prepare(): void;
    run(): void;
    validate(): OperationResult;
    resetCallbackCounts(): void;
    getCallbackCounts(): Readonly<CallbackCounts>;
    resetCommandCounts(): void;
    getCommandCounts(): Readonly<CommandCounts>;
    collectDiagnostics(): Readonly<CaseDiagnostics>;
}

interface CommandSnapshot {
    readonly state: ReturnType<typeof sourceFixtureState>;
    readonly view: Readonly<ClientDisplayView>;
    readonly versions: Readonly<GridCommandVersions>;
    readonly dataVersion: number;
    readonly mappingVersion: number;
    readonly acceptedVersion: number;
    readonly rowModel: ClientSideRowModel<BenchmarkRow>;
}

interface CommandObservation extends Omit<CommandSnapshot, 'rowModel'> {
    readonly identityEpochChanged: boolean;
    readonly rowModelReplaced: boolean;
    readonly mappingReferencePreserved: boolean;
    readonly callbackCounts: Readonly<CallbackCounts>;
    readonly commandCounts: Readonly<CommandCounts>;
    readonly trace: readonly string[];
    readonly eventMetadataValid: boolean;
}

interface CommandBenchmarkOperation extends BenchmarkOperation {
    getObservation(): CommandObservation;
    getExpectation(): CommandObservation;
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
        attributionVersion: 2,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        repetitions: REPETITIONS,
        warmups: WARMUPS,
        ownedMemoryExclusions: Object.freeze([
            'JavaScript object and array overhead',
            'engine allocator and garbage-collector overhead',
            'source row objects owned by the caller',
            'transient scratch buffers and unobserved peak allocations',
            'row-model mapping-validation buffers; retained reports mapping bytes only',
        ]),
        responsivenessScope:
            'tasks overlapping isolated samples; validation and stage diagnostics excluded',
        measurementNotes: Object.freeze([
            'Cold is one first operation on a fresh fixture, not cold JIT; no cold percentile is reported.',
            'Warm has two warmups and ten measured samples. Callback/hook totals cover measured samples only.',
            'Counters add diagnostic overhead. Frame interval/input delay are proxies, not Grid FPS.',
            'Prepared value payload is an estimate of referenced values, not exclusively owned allocation.',
            'Candidate/accepted may alias. Command candidate allocation and commit/scheduler stages are unavailable.',
            'Correctness uses independent fixtures after all timing/probes; references do not precede cold timing.',
        ]),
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
            validationRejectsCorruption:
                verifyValidatorSensitivity() && verifyDataCallbackSensitivity(),
            refreshChangesResult: verifyRefreshChangesResult(),
            longTaskOverlapCorrect:
                overlapsSample({ startTime: 9, duration: 80 }, 10, 89) &&
                !overlapsSample({ startTime: 0, duration: 5 }, 10, 89),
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
    const sampleCount = temperature === 'cold' ? 1 : REPETITIONS;
    const durationsMs: number[] = [];
    const longTasks: number[] = [];
    const callbackCounts = createCallbackCounts();
    const commandCounts = createCommandCounts();
    const supportsLongTasks =
        typeof PerformanceObserver !== 'undefined' &&
        PerformanceObserver.supportedEntryTypes.includes('longtask');

    let operation = createOperation();

    // Warmup phase for warm runs
    if (temperature === 'warm') {
        for (let index = 0; index < WARMUPS; index++) runPrepared(operation);
    }

    for (let index = 0; index < sampleCount; index++) {
        if (temperature === 'cold' && index > 0) {
            operation = createOperation(); // independent fixture for each cold sample
        }

        operation.prepare();
        operation.resetCallbackCounts();
        operation.resetCommandCounts();

        const entries: PerformanceEntry[] = [];
        const observer = !supportsLongTasks
            ? null
            : new PerformanceObserver((list) => {
                  entries.push(...list.getEntries());
              });
        observer?.observe({ entryTypes: ['longtask'] });

        await nextTask(); // flush task queue

        const startedAt = performance.now();
        operation.run();
        const endedAt = performance.now();

        durationsMs.push(endedAt - startedAt);

        await nextTask();
        const records = observer?.takeRecords() ?? [];
        entries.push(...records);
        observer?.disconnect();
        for (const entry of entries) {
            if (overlapsSample(entry, startedAt, endedAt)) longTasks.push(entry.duration);
        }
        addCounts(callbackCounts, operation.getCallbackCounts());
        addCounts(commandCounts, operation.getCommandCounts());
    }

    // Diagnostics pass (done on a warmed up or fresh fixture as appropriate)
    const diagnosticsOperation = createOperation();
    if (temperature === 'warm') {
        for (let i = 0; i < WARMUPS; i++) runPrepared(diagnosticsOperation);
    }
    const diagnostics = diagnosticsOperation.collectDiagnostics();

    // Responsiveness probes
    const frameOperation = createOperation();
    if (temperature === 'warm') {
        for (let i = 0; i < WARMUPS; i++) runPrepared(frameOperation);
    }
    frameOperation.prepare();
    const frameInterval = await measureFrameInterval(frameOperation.run);

    const inputOperation = createOperation();
    if (temperature === 'warm') {
        for (let i = 0; i < WARMUPS; i++) runPrepared(inputOperation);
    }
    inputOperation.prepare();
    const inputDelay = await measureInputDelay(inputOperation.run);

    const correctnessOperation = createOperation();
    let parity = true;
    let matchedRows = 0;
    for (let index = 0; index < (temperature === 'warm' ? WARMUPS + sampleCount : 1); index++) {
        correctnessOperation.prepare();
        correctnessOperation.resetCallbackCounts();
        correctnessOperation.resetCommandCounts();
        correctnessOperation.run();
        const result = correctnessOperation.validate();
        parity &&= result.parity;
        matchedRows = result.matchedRows;
    }

    return Object.freeze({
        rowCount,
        workload,
        temperature,
        processingPath,
        matchedRows,
        parity,
        durationsMs: Object.freeze(durationsMs),
        callbackCounts: freezeCallbackCounts(callbackCounts),
        stageDurationsMs: diagnostics.stageDurationsMs,
        responsiveness: Object.freeze({
            longestMainThreadTask: supportsLongTasks ? Math.max(0, ...longTasks) : null,
            frameInterval,
            inputDelay,
        }),
        ownedBytes: diagnostics.ownedBytes,
        commandCounts: freezeCommandCounts(commandCounts),
    });
}

function createDataOperation(
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
    requestedPath: 'kernel' | 'fallback',
    callbackCounts = createCallbackCounts(),
    valueService = new ValueService<BenchmarkRow>(),
): BenchmarkOperation {
    const state = createState(workload);
    const columns = new ColumnModel<BenchmarkRow>(
        createColumns(requestedPath === 'fallback', callbackCounts),
    );
    const rowModel = new ClientSideRowModel(rows);
    const referencePath = requestedPath === 'kernel' ? 'fallback' : 'kernel';
    let processingVersion = 0;
    let expectedCallbackCounts: Readonly<CallbackCounts> | null = null;

    let lastResult: ReturnType<typeof createClientDataView> | null = null;
    return {
        prepare: () => undefined,
        run: (): void => {
            lastResult = createClientDataView(rowModel, columns, valueService, state);
            rowModel.commitDisplayView(lastResult.view, ++processingVersion, 'owned');
        },
        validate: (): OperationResult => {
            const expectedPath = workload === 'identity' ? 'identity' : requestedPath;
            if (expectedCallbackCounts === null) {
                expectedCallbackCounts = expectedFixtureCallbackCounts(
                    rows,
                    workload,
                    requestedPath === 'fallback',
                );
            }
            const reference = createClientDataView(
                new ClientSideRowModel(rows),
                new ColumnModel(
                    createColumns(referencePath === 'fallback', createCallbackCounts()),
                ),
                new ValueService<BenchmarkRow>(),
                state,
            );
            return {
                matchedRows: rowModel.getTotalRowCount(),
                parity:
                    lastResult?.processingPath === expectedPath &&
                    viewsEqual(readClientView(rowModel), reference.view) &&
                    JSON.stringify(callbackCounts) === JSON.stringify(expectedCallbackCounts),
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
): CommandBenchmarkOperation {
    const replacementRows =
        workload === 'source-replacement'
            ? rows.map((row) => ({
                  ...row,
                  score: row.score === null ? 1 : null,
                  name: `${row.name} replaced`,
              }))
            : rows;
    let activeRows = rows;
    let nextRows = rows;
    let shifted = false;
    const getName = (row: BenchmarkRow): string =>
        shifted && row.id % 2 === 0 ? 'hidden' : row.name;
    const callbackCounts = createCallbackCounts();
    const commandCounts = createCommandCounts();
    const trace: string[] = [];
    const events: GridEventMap[GridEventType][] = [];
    const columnModel = new ColumnModel<BenchmarkRow>(createColumns(true, callbackCounts, getName));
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
        eventService.addEventListener(eventType, (event) => {
            commandCounts.events++;
            trace.push(event.type);
            events.push(event);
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
                trace.push('resetScrollTop');
            },
            updatePresentation: (): void => {
                commandCounts.presentationUpdates++;
                trace.push('updatePresentation');
            },
            scheduleRender: (): void => {
                commandCounts.renderSchedules++;
                trace.push('scheduleRender');
            },
            onRowModelChanged: (): void => {
                commandCounts.rowModelReplacements++;
                trace.push('onRowModelChanged');
            },
        },
    });
    pipeline.initialize();
    let before = captureCommandSnapshot(pipeline);
    let requestedState = before.state;

    const getExpectation = (): CommandObservation => {
        const referenceCounts = createCallbackCounts();
        const reference = createClientDataView(
            new ClientSideRowModel(nextRows),
            new ColumnModel(createColumns(true, referenceCounts, getName)),
            new ValueService<BenchmarkRow>(),
            requestedState,
        );
        const mutation = workload !== 'unchanged';
        const replaced = workload === 'source-replacement';
        const changedView = !viewsEqual(before.view, reference.view);
        const state = { ...requestedState, pagination: reference.pagination };
        const expectedTrace =
            workload === 'unchanged'
                ? []
                : workload === 'pagination-only'
                  ? [
                        'resetScrollTop',
                        'updatePresentation',
                        'scheduleRender',
                        'paginationChanged',
                        'stateChanged',
                        'modelUpdated',
                    ]
                  : [
                        ...(replaced ? ['onRowModelChanged'] : []),
                        'updatePresentation',
                        'scheduleRender',
                        'modelUpdated',
                    ];
        return {
            state,
            identityEpochChanged: workload === 'refresh' || replaced,
            view: reference.view,
            versions: {
                focusVersion: before.versions.focusVersion,
                selectionVersion: before.versions.selectionVersion,
                transactionVersion: before.versions.transactionVersion + Number(mutation),
                modelVersion: before.versions.modelVersion + Number(mutation),
                processingVersion: before.versions.processingVersion + Number(mutation),
                layoutVersion: before.versions.layoutVersion,
            },
            dataVersion: replaced ? 0 : before.dataVersion + Number(workload === 'refresh'),
            mappingVersion: replaced ? 1 : before.mappingVersion + Number(changedView),
            acceptedVersion: before.acceptedVersion + Number(mutation),
            rowModelReplaced: replaced,
            mappingReferencePreserved:
                workload === 'pagination-only' || (!changedView && !replaced),
            callbackCounts:
                workload === 'pagination-only'
                    ? createCallbackCounts()
                    : expectedFixtureCallbackCounts(nextRows, workload, true, getName),
            commandCounts: {
                scrollResets: Number(workload === 'pagination-only'),
                presentationUpdates: Number(mutation),
                renderSchedules: Number(mutation),
                events: workload === 'pagination-only' ? 3 : Number(mutation),
                rowModelReplacements: Number(replaced),
            },
            trace: expectedTrace,
            eventMetadataValid: true,
        };
    };
    const getObservation = (): CommandObservation => {
        const snapshot = captureCommandSnapshot(pipeline);
        const identity = snapshot.state.selection.rowIdentity;
        const previousIdentity = before.state.selection.rowIdentity;
        return {
            ...snapshot,
            identityEpochChanged:
                identity.kind === 'generated' &&
                previousIdentity.kind === 'generated' &&
                identity.dataEpoch !== previousIdentity.dataEpoch,
            rowModelReplaced: snapshot.rowModel !== before.rowModel,
            mappingReferencePreserved: snapshot.view.mapping === before.view.mapping,
            callbackCounts: freezeCallbackCounts(callbackCounts),
            commandCounts: freezeCommandCounts(commandCounts),
            trace: [...trace],
            eventMetadataValid: events.every(
                (event) =>
                    event.source === 'api' &&
                    statesEqual(event.state, snapshot.state) &&
                    event.transactionVersion === before.versions.transactionVersion + 1 &&
                    event.modelVersion === before.versions.modelVersion + 1,
            ),
        };
    };

    const operation: CommandBenchmarkOperation = {
        prepare: (): void => {
            before = captureCommandSnapshot(pipeline);
            requestedState =
                workload === 'pagination-only'
                    ? {
                          ...before.state,
                          pagination: {
                              ...before.state.pagination,
                              page: before.state.pagination.page === 0 ? 1 : 0,
                          },
                      }
                    : before.state;
            if (workload === 'refresh') shifted = !shifted;
            nextRows =
                workload === 'source-replacement'
                    ? activeRows === rows
                        ? replacementRows
                        : rows
                    : activeRows;
        },
        run: (): void => {
            switch (workload) {
                case 'unchanged':
                case 'pagination-only':
                    pipeline.applyStatePatch(requestedState, 'api');
                    break;
                case 'refresh':
                    pipeline.refreshRows();
                    break;
                case 'source-replacement':
                    pipeline.setRowData(nextRows);
                    activeRows = nextRows;
                    break;
                default:
                    throw new Error(`Unsupported command benchmark workload "${workload}"`);
            }
        },
        validate: (): OperationResult => {
            const observed = getObservation();
            return {
                matchedRows: observed.view.totalRowCount,
                parity: commandObservationsEqual(observed, getExpectation()),
            };
        },
        resetCallbackCounts: (): void => resetCallbackCounts(callbackCounts),
        getCallbackCounts: (): Readonly<CallbackCounts> => freezeCallbackCounts(callbackCounts),
        resetCommandCounts: (): void => {
            resetCommandCounts(commandCounts);
            trace.length = 0;
            events.length = 0;
        },
        getCommandCounts: (): Readonly<CommandCounts> => freezeCommandCounts(commandCounts),
        collectDiagnostics: (): Readonly<CaseDiagnostics> => {
            runPrepared(operation);
            const mappingBytes = readClientView(pipeline.getRowModel()).mapping?.byteLength ?? 0;
            return Object.freeze({
                stageDurationsMs: freezeStageDurations({}),
                ownedBytes: freezeOwnedBytes({
                    candidateMapping: workload === 'unchanged' ? 0 : null,
                    acceptedMapping: mappingBytes,
                    retained: mappingBytes,
                }),
            });
        },
        getObservation,
        getExpectation,
    };
    return operation;
}

function readClientView(
    rowModel: ReturnType<GridCommandPipeline<BenchmarkRow>['getRowModel']>,
): Readonly<ClientDisplayView> {
    if (!(rowModel instanceof ClientSideRowModel))
        throw new Error('Benchmark requires a client row model');
    // Test-only inspection: fail loudly if the private ownership contract changes.
    const mapping: unknown = Reflect.get(rowModel, 'displayMapping');
    const start: unknown = Reflect.get(rowModel, 'windowStart');
    if (
        (mapping !== null && !(mapping instanceof Uint32Array)) ||
        typeof start !== 'number' ||
        !Number.isSafeInteger(start)
    ) {
        throw new Error('Unsupported client row-model inspection contract');
    }
    return {
        mapping,
        windowStart: start,
        windowLength: rowModel.getDisplayedRowCount(),
        totalRowCount: rowModel.getTotalRowCount(),
    };
}

function captureCommandSnapshot(pipeline: GridCommandPipeline<BenchmarkRow>): CommandSnapshot {
    const rowModel = pipeline.getRowModel();
    if (!(rowModel instanceof ClientSideRowModel))
        throw new Error('Benchmark requires a client row model');
    return {
        rowModel,
        state: sourceFixtureState(pipeline.getState()),
        view: readClientView(rowModel),
        versions: pipeline.getVersions(),
        dataVersion: rowModel.getDataVersion(),
        mappingVersion: rowModel.getMappingVersion(),
        acceptedVersion: rowModel.getAcceptedProcessingVersion(),
    };
}

function commandObservationsEqual(
    actual: CommandObservation,
    expected: CommandObservation,
): boolean {
    return (
        commandStatesEqual(actual.state, expected.state, expected.identityEpochChanged) &&
        actual.identityEpochChanged === expected.identityEpochChanged &&
        viewsEqual(actual.view, expected.view) &&
        actual.versions.selectionVersion === expected.versions.selectionVersion &&
        actual.versions.focusVersion === expected.versions.focusVersion &&
        actual.versions.transactionVersion === expected.versions.transactionVersion &&
        actual.versions.modelVersion === expected.versions.modelVersion &&
        actual.versions.processingVersion === expected.versions.processingVersion &&
        actual.versions.layoutVersion === expected.versions.layoutVersion &&
        actual.dataVersion === expected.dataVersion &&
        actual.mappingVersion === expected.mappingVersion &&
        actual.acceptedVersion === expected.acceptedVersion &&
        actual.rowModelReplaced === expected.rowModelReplaced &&
        actual.mappingReferencePreserved === expected.mappingReferencePreserved &&
        JSON.stringify(actual.callbackCounts) === JSON.stringify(expected.callbackCounts) &&
        JSON.stringify(actual.commandCounts) === JSON.stringify(expected.commandCounts) &&
        JSON.stringify(actual.trace) === JSON.stringify(expected.trace) &&
        actual.eventMetadataValid
    );
}

function statesEqual(left: Readonly<GridState>, right: Readonly<GridState>): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

function commandStatesEqual(
    actual: Readonly<GridState>,
    expected: Readonly<GridState>,
    epochChanged: boolean,
): boolean {
    if (!epochChanged) return statesEqual(actual, expected);
    const actualSelection = actual.selection;
    const expectedSelection = expected.selection;
    if (actualSelection.version === 3 || expectedSelection.version === 3) return false;
    const current = actualSelection.rowIdentity;
    const previous = expectedSelection.rowIdentity;
    if (
        current.kind !== 'generated' ||
        previous.kind !== 'generated' ||
        typeof current.dataEpoch !== 'string' ||
        current.dataEpoch.length === 0 ||
        current.dataEpoch === previous.dataEpoch
    )
        return false;
    return statesEqual(
        {
            ...actual,
            selection: {
                ...actualSelection,
                rowIdentity: { ...current, dataEpoch: previous.dataEpoch },
            },
        },
        expected,
    );
}

function viewsEqual(
    left: Readonly<ClientDisplayView>,
    right: Readonly<ClientDisplayView>,
): boolean {
    return (
        left.totalRowCount === right.totalRowCount &&
        left.windowStart === right.windowStart &&
        left.windowLength === right.windowLength &&
        mappingsEqual(left.mapping, right.mapping)
    );
}

function verifyValidatorSensitivity(): boolean {
    const operation = createCommandOperation(createRows(2048), 'pagination-only');
    operation.prepare();
    operation.resetCallbackCounts();
    operation.resetCommandCounts();
    if (operation.validate().parity) return false; // Ignoring the requested page must fail.
    operation.run();
    const actual = operation.getObservation();
    const expected = operation.getExpectation();
    if (!commandObservationsEqual(actual, expected) || !actual.view.mapping) return false;
    const reorderedVersions = {
        layoutVersion: actual.versions.layoutVersion,
        processingVersion: actual.versions.processingVersion,
        modelVersion: actual.versions.modelVersion,
        transactionVersion: actual.versions.transactionVersion,
        focusVersion: actual.versions.focusVersion,
        selectionVersion: actual.versions.selectionVersion,
    };
    if (!commandObservationsEqual({ ...actual, versions: reorderedVersions }, expected))
        return false;
    const versionCorruptions = (
        [
            'selectionVersion',
            'focusVersion',
            'transactionVersion',
            'modelVersion',
            'processingVersion',
            'layoutVersion',
        ] as const
    ).map((key) => ({
        ...actual,
        versions: { ...actual.versions, [key]: actual.versions[key] + 1 },
    }));
    const corrupted = actual.view.mapping.slice();
    [corrupted[0], corrupted[1]] = [corrupted[1], corrupted[0]];
    return [
        { ...actual, view: { ...actual.view, mapping: corrupted } },
        { ...actual, view: { ...actual.view, windowStart: 0 } },
        {
            ...actual,
            state: { ...actual.state, pagination: { ...actual.state.pagination, page: 0 } },
        },
        ...versionCorruptions,
        { ...actual, mappingVersion: actual.mappingVersion + 1 },
        { ...actual, trace: [...actual.trace].reverse() },
        { ...actual, commandCounts: { ...actual.commandCounts, renderSchedules: 0 } },
        {
            ...actual,
            callbackCounts: {
                ...actual.callbackCounts,
                filterPredicate: actual.callbackCounts.filterPredicate + 1,
            },
        },
        { ...actual, eventMetadataValid: false },
        { ...actual, identityEpochChanged: true },
    ].every((bad) => !commandObservationsEqual(bad, expected));
}

function verifyRefreshChangesResult(): boolean {
    const operation = createCommandOperation(createRows(2048), 'refresh');
    const before = operation.getObservation().view;
    operation.prepare();
    operation.resetCallbackCounts();
    operation.resetCommandCounts();
    operation.run();
    const after = operation.getObservation();
    const expected = operation.getExpectation();
    const identity = after.state.selection.rowIdentity;
    if (identity.kind !== 'generated') return false;
    return (
        operation.validate().parity &&
        !viewsEqual(before, after.view) &&
        !commandObservationsEqual({ ...after, view: before }, expected) &&
        !commandObservationsEqual({ ...after, state: expected.state }, expected) &&
        !commandObservationsEqual({ ...after, identityEpochChanged: false }, expected) &&
        !commandObservationsEqual(
            {
                ...after,
                state: {
                    ...after.state,
                    selection: {
                        ...after.state.selection,
                        rowIdentity: { ...identity, dataEpoch: '' },
                    },
                },
            },
            expected,
        )
    );
}

function verifyDataCallbackSensitivity(): boolean {
    const rows = createRows(256);
    for (const workload of [
        'identity',
        'filter',
        'quick-filter',
        'sort',
        'multi-sort',
        'combined',
    ] as const) {
        for (const path of ['kernel', 'fallback'] as const) {
            const counts = createCallbackCounts();
            const operation = createDataOperation(rows, workload, path, counts);
            operation.run();
            if (!operation.validate().parity) return false;
            for (const key of Object.keys(counts) as (keyof CallbackCounts)[]) {
                const original = counts[key];
                counts[key] = original + 1;
                if (operation.validate().parity) return false;
                if (original > 0) {
                    counts[key] = original - 1;
                    if (operation.validate().parity) return false;
                }
                counts[key] = original;
            }
        }
    }
    const valueService = new ValueService<BenchmarkRow>();
    const readQuickText = valueService.getQuickFilterText.bind(valueService);
    valueService.getQuickFilterText = (...args): string => {
        readQuickText(...args);
        return readQuickText(...args);
    };
    const duplicateReads = createDataOperation(
        rows,
        'quick-filter',
        'fallback',
        createCallbackCounts(),
        valueService,
    );
    duplicateReads.run();
    if (duplicateReads.validate().parity) return false;
    return true;
}

// Fixture-specific oracle: no pipeline, ValueService, or fixture callbacks are invoked.
function expectedFixtureCallbackCounts(
    rows: readonly BenchmarkRow[],
    workload: BenchmarkWorkload,
    callbacks: boolean,
    getName: (row: BenchmarkRow) => string = (row) => row.name,
): Readonly<CallbackCounts> {
    const counts = createCallbackCounts();
    if (!callbacks || workload === 'identity' || workload === 'unchanged')
        return freezeCallbackCounts(counts);

    const combined = !['filter', 'quick-filter', 'sort', 'multi-sort'].includes(workload);
    const filtered = combined || workload === 'filter';
    const searched = combined || workload === 'quick-filter';
    const sorted = combined || workload === 'sort' || workload === 'multi-sort';
    const secondarySort = combined || workload === 'multi-sort';
    const candidates = rows.filter((row) => {
        if (filtered) {
            counts.filterPredicate++;
            if (!row.active) return false;
        }
        if (!searched) return true;
        counts.valueGetter++;
        counts.formatter++;
        const name = getName(row).toLowerCase();
        // Only name and active are searchable; boolean text matches neither token.
        const matches = name.includes('group') && name.includes('1');
        if (!matches) counts.quickFilterTextGetter++;
        return matches;
    });
    if (sorted) {
        // Native Array.sort defines comparison frequency for this browser, not grid code.
        candidates.sort((left, right) => {
            let scoreOrder: number;
            if (left.score === null || right.score === null) {
                scoreOrder = left.score === right.score ? 0 : left.score === null ? 1 : -1;
            } else {
                counts.comparator++;
                scoreOrder = left.score - right.score;
            }
            if (scoreOrder !== 0) return scoreOrder;
            if (secondarySort) {
                counts.comparator++;
                const dateOrder = right.created.getTime() - left.created.getTime();
                if (dateOrder !== 0) return dateOrder;
            }
            return left.id - right.id;
        });
    }
    return freezeCallbackCounts(counts);
}

function overlapsSample(
    entry: Pick<PerformanceEntry, 'startTime' | 'duration'>,
    start: number,
    end: number,
): boolean {
    return entry.startTime < end && entry.startTime + entry.duration > start;
}

function runPrepared(operation: Pick<BenchmarkOperation, 'prepare' | 'run'>): void {
    operation.prepare();
    operation.run();
}

function addCounts<T extends object>(total: T, sample: Readonly<T>): void {
    for (const key of Object.keys(total) as (keyof T)[]) {
        const left = total[key];
        const right = sample[key];
        if (typeof left !== 'number' || typeof right !== 'number')
            throw new Error('Expected numeric counters');
        total[key] = (left + right) as T[keyof T];
    }
}

function collectDataDiagnostics(
    rows: readonly BenchmarkRow[],
    state: Readonly<Pick<GridState, 'sort' | 'filters' | 'quickFilter' | 'pagination'>>,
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
    let preparation: number | null = null;
    let preparedValues: number = 0;
    let presence: number = 0;

    if (hasOperations && requestedPath === 'kernel') {
        const preparationMeasurement = measureSync(() =>
            prepareClientData(rowModel, columnModel, valueService, state),
        );
        preparation = preparationMeasurement.duration;
        const prepared = preparationMeasurement.value;
        presence = prepared.rowPresent.byteLength;
        preparedValues = Math.max(0, prepared.ownedBytes - presence);
    }

    // We cannot accurately measure individual columnFilter/quickFilter/sort stages
    // without copying production pipeline logic or modifying src to expose them.
    // As per WP8 instructions, mark them as unavailable (null) instead of running microbenchmarks.
    const columnFilter: number | null = null;
    const quickFilter: number | null = null;
    const sort: number | null = null;

    const result = createClientDataView(rowModel, columnModel, valueService, state);
    const pagination = measureSync(() =>
        createPaginationProjection(result.view.totalRowCount, state.pagination),
    ).duration;

    const mappingCommit = measureSync(() =>
        rowModel.commitDisplayView(result.view, 1, 'owned'),
    ).duration;

    const mappingBytes = result.view.mapping?.byteLength ?? null;
    const acceptedBytes = mappingBytes; // They are aliased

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
            preparedValuePayloadEstimate: preparedValues,
            presence,
            candidateMapping: mappingBytes ?? 0,
            acceptedMapping: acceptedBytes ?? 0,
            retained: acceptedBytes ?? 0,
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
    const effects: string[] = [];
    const eventService = new GridEventService();
    for (const type of [
        'error',
        'sortChanged',
        'filterChanged',
        'paginationChanged',
        'stateChanged',
        'modelUpdated',
    ] as const) {
        eventService.addEventListener(type, (event) => effects.push(event.type));
    }
    const pipeline = new GridCommandPipeline({
        rowModel: new ClientSideRowModel(rows),
        stateModel,
        columnModel,
        valueService: new ValueService<BenchmarkRow>(),
        eventService,
        hooks: {
            resetScrollTop: (): void => {
                effects.push('resetScrollTop');
            },
            updatePresentation: (): void => {
                effects.push('updatePresentation');
            },
            scheduleRender: (): void => {
                effects.push('scheduleRender');
            },
        },
    });
    pipeline.initialize();
    const rowModel = pipeline.getRowModel();
    if (!(rowModel instanceof ClientSideRowModel)) return false;
    const acceptedVersion = rowModel.getAcceptedProcessingVersion();
    const mappingVersion = rowModel.getMappingVersion();
    const acceptedState = pipeline.getState();
    const versions = pipeline.getVersions();
    const dataVersion = rowModel.getDataVersion();
    const acceptedView = readClientView(rowModel);
    const firstIndices = Array.from({ length: rowModel.getDisplayedRowCount() }, (_, index) =>
        rowModel.getSourceIndex(index),
    );

    failComparison = true;
    effects.length = 0;
    try {
        pipeline.applyStatePatch(
            {
                version: 1,
                sort: [{ colId: 'score', direction: 'desc' }],
            },
            'api',
        );
        return false;
    } catch (e) {
        if (!(e instanceof Error) || !e.message.includes('injected benchmark failure'))
            return false;
        return (
            rowModel.getAcceptedProcessingVersion() === acceptedVersion &&
            rowModel.getMappingVersion() === mappingVersion &&
            rowModel.getDataVersion() === dataVersion &&
            statesEqual(pipeline.getState(), acceptedState) &&
            JSON.stringify(pipeline.getVersions()) === JSON.stringify(versions) &&
            viewsEqual(readClientView(rowModel), acceptedView) &&
            readClientView(rowModel).mapping === acceptedView.mapping &&
            JSON.stringify(effects) === JSON.stringify(['error']) &&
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
        eligibility: values.eligibility ?? null,
        preparation: values.preparation ?? null,
        columnFilter: values.columnFilter ?? null,
        quickFilter: values.quickFilter ?? null,
        sort: values.sort ?? null,
        pagination: values.pagination ?? null,
        mappingCommit: values.mappingCommit ?? null,
        commandCommit: values.commandCommit ?? null,
        renderSchedule: values.renderSchedule ?? null,
    });
}

function freezeOwnedBytes(values: Partial<OwnedBytes>): Readonly<OwnedBytes> {
    return Object.freeze({
        preparedValuePayloadEstimate: values.preparedValuePayloadEstimate ?? 0,
        presence: values.presence ?? 0,
        candidateMapping: values.candidateMapping === undefined ? 0 : values.candidateMapping,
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
    getName: (row: BenchmarkRow) => string = (row) => row.name,
): readonly ColumnDef<BenchmarkRow>[] {
    return [
        {
            key: 'name',
            cellDataType: 'text',
            isFilterable: true,
            valueGetter: callbacks
                ? ({ data }): string => {
                      counts.valueGetter++;
                      return getName(data);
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

function createState(workload: BenchmarkWorkload): Readonly<LegacyGridState> {
    const base: LegacyGridState = {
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
