import { snapshotFilterModel } from '../../grid/GridStateModel.ts';
import { snapshotAggregateRegistry } from '../hierarchy/HierarchyNormalization.ts';
import { foldPivotAggregates, getPivotMatches } from './PivotAggregation.ts';
import { assertClientPivotMode, normalizeClientPivot } from './PivotNormalization.ts';
import { buildPivotResultIndex } from './PivotResultIndex.ts';
import { discoverPivotSchema } from './PivotSchema.ts';
import type {
    ClientPivotInput,
    PivotBaseToken,
    PivotSourceColumns,
    PivotWorkInput,
    PreparedPivotView,
} from './PivotTypes';
import type { AggregateDefinition } from '../../types';

const preparing = new WeakSet<object>();
const ownedCandidates = new WeakSet<Readonly<PreparedPivotView>>();
const disposedCandidates = new WeakSet<Readonly<PreparedPivotView>>();

export function prepareClientPivot<T extends object>(
    input: Readonly<ClientPivotInput<T>>,
    previous?: Readonly<PreparedPivotView>,
): Readonly<PreparedPivotView> {
    assertClientPivotMode(input);
    const liveBase = input.base;
    const base = Object.freeze({
        owner: liveBase.owner,
        dataEpoch: liveBase.dataEpoch,
        sourceRevision: liveBase.sourceRevision,
        contextRevision: liveBase.contextRevision,
    });
    assertBaseIsValid(base);
    if (preparing.has(base.owner)) throw new Error('Reentrant pivot preparation');
    if (previous) assertPrevious(previous, base);

    const { rowModel, valueService, pivotKeyGetter, runCallback: runGuard } = input;
    const assertCurrent = createTokenCheck(
        liveBase,
        base,
        () => rowModel.getDataVersion(),
        input.assertCurrent,
    );
    function runCallback<R>(work: () => R): R {
        assertCurrent();
        const result = runGuard(work);
        assertCurrent();
        return result;
    }

    preparing.add(base.owner);
    try {
        assertCurrent();
        const columnModel = snapshotSourceColumns(input.columnModel);
        const { config, registry, processing, pivotColumnLimit } = runCallback(() => {
            const pivotColumnLimit = input.pivotColumnLimit;
            let registry!: Readonly<Record<string, Readonly<AggregateDefinition>>>;
            let processing!: ClientPivotInput<T>['processing'];
            const config = normalizeClientPivot(
                {
                    rowMode: 'client',
                    treeData: false,
                    options: input.options,
                    pivotColumnLimit,
                    columnModel,
                },
                () => {
                    assertCurrent();
                    const { filters, quickFilter } = input.processing;
                    processing = Object.freeze({
                        filters: snapshotFilterModel(
                            filters,
                            (colId) => columnModel.getColumnById(colId) !== undefined,
                        ),
                        quickFilter,
                    });
                    assertCurrent();
                    registry = snapshotAggregateRegistry(input.aggregateFunctions);
                    return registry;
                },
            );
            return { config, registry, processing, pivotColumnLimit };
        });
        const workInput: PivotWorkInput<T> = {
            rowMode: 'client',
            treeData: false,
            options: config,
            pivotColumnLimit,
            rowModel,
            valueService,
            pivotKeyGetter,
            columnModel,
            processing,
            base,
            runCallback,
            assertCurrent,
        };
        const matches = getPivotMatches(workInput);
        const discovery = discoverPivotSchema(workInput, config);
        const { schema } = discovery;
        const result = foldPivotAggregates(workInput, config, schema, {
            matches,
            registry,
            pathsByRow: discovery.pathsByRow,
        });
        const owned = buildPivotResultIndex(config, schema, result.aggregates, base);
        try {
            assertCurrent();
            const source = discovery.pathsByRow.length;
            return ownCandidate(
                {
                    config,
                    base,
                    schema,
                    index: owned.index,
                    counts: Object.freeze({
                        source,
                        matched: matches?.length ?? discovery.sourceRows,
                        resultNodes: owned.count,
                    }),
                    work: Object.freeze({
                        keyReads: discovery.keyReads + result.keyReads,
                        valueReads: result.valueReads,
                        bucketContributions: result.bucketContributions,
                    }),
                },
                assertCurrent,
                owned.dispose,
            );
        } catch (error) {
            owned.dispose();
            throw error;
        }
    } finally {
        preparing.delete(base.owner);
    }
}

function assertBaseIsValid(base: Readonly<PivotBaseToken>): void {
    if (
        !base.owner ||
        typeof base.owner !== 'object' ||
        typeof base.dataEpoch !== 'string' ||
        !base.dataEpoch.trim() ||
        !Number.isSafeInteger(base.sourceRevision) ||
        base.sourceRevision < 0 ||
        !Number.isSafeInteger(base.contextRevision) ||
        base.contextRevision < 0
    )
        throw new TypeError('Invalid pivot base token');
}

function assertPrevious(
    previous: Readonly<PreparedPivotView>,
    base: Readonly<PivotBaseToken>,
): void {
    if (!ownedCandidates.has(previous) || previous.base.owner !== base.owner)
        throw new Error('Foreign pivot candidate');
    if (disposedCandidates.has(previous)) throw new Error('Previous pivot candidate is disposed');
    if (
        previous.base.contextRevision > base.contextRevision ||
        (previous.base.dataEpoch === base.dataEpoch &&
            previous.base.sourceRevision > base.sourceRevision)
    )
        throw new Error('Stale pivot base relative to previous candidate');
}

function createTokenCheck(
    live: Readonly<PivotBaseToken>,
    base: Readonly<PivotBaseToken>,
    getSourceVersion: () => number,
    checkCaller: () => void,
): () => void {
    return (): void => {
        checkCaller();
        if (
            live.owner !== base.owner ||
            live.dataEpoch !== base.dataEpoch ||
            live.sourceRevision !== base.sourceRevision ||
            live.contextRevision !== base.contextRevision ||
            getSourceVersion() !== base.sourceRevision
        )
            throw new Error('Stale pivot source or context token');
    };
}

function snapshotSourceColumns<T extends object>(
    model: PivotSourceColumns<T>,
): PivotSourceColumns<T> {
    const columns = Object.freeze(
        model
            .getColumns()
            .filter(
                (column) =>
                    column.kind === undefined &&
                    model.getProcessingIndex(column.colId) !== undefined,
            ),
    );
    const byId = new Map(columns.map((column) => [column.colId, column]));
    const positions = new Map(columns.map((column, index) => [column.colId, index]));
    return {
        getColumns: () => columns,
        getColumnById: (colId) => byId.get(colId),
        getProcessingIndex: (colId) => positions.get(colId),
    };
}

function ownCandidate(
    snapshot: Omit<PreparedPivotView, 'dispose' | 'assertCanCommit'>,
    validate: (() => void) | undefined,
    release: (() => void) | undefined,
): Readonly<PreparedPivotView> {
    const candidate: Readonly<PreparedPivotView> = Object.freeze({
        ...snapshot,
        assertCanCommit(): void {
            if (!validate) throw new Error('Pivot candidate is disposed');
            validate();
        },
        dispose(): void {
            if (!release) return;
            disposedCandidates.add(candidate);
            validate = undefined;
            release();
            release = undefined;
        },
    });
    ownedCandidates.add(candidate);
    return candidate;
}
