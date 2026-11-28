import type { ColumnDef, GridApi, GridOptions, GridRenderDiagnostics } from '../../../src';
import {
    invariant,
    measure,
    settleFrames,
    summarize,
    type MeasurementSummary,
    type OperationSample,
} from './benchmarkMeasurements';

export interface BenchmarkRow {
    readonly id: string;
    readonly label: string;
    readonly region: string;
    readonly team: string;
    readonly amount: number;
    readonly children?: readonly BenchmarkRow[];
}

export function benchmarkRows(count: number): readonly BenchmarkRow[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `r${index}`,
        label: `Item ${index}`,
        region: `Region-${index % 10}`,
        team: `Team-${Math.floor(index / 10) % 10}`,
        amount: index,
    }));
}

export const benchmarkColumns: readonly ColumnDef<BenchmarkRow>[] = [
    { key: 'id', width: 100 },
    { key: 'label', width: 200 },
    { key: 'region', width: 150 },
    { key: 'team', width: 150 },
    { key: 'amount', width: 160, cellDataType: 'number' },
];

type FlatApi = Pick<
    GridApi<BenchmarkRow>,
    'setQuickFilter' | 'setSortModel' | 'refreshRows' | 'setRowData' | 'destroy'
>;
export interface FlatGridConstructor {
    new (options: GridOptions<BenchmarkRow>): FlatApi;
}

export interface GridBenchmarkCase extends MeasurementSummary {
    readonly rowCount: number;
    readonly workload: string;
    readonly dom: Readonly<{ rows: number; cells: number }>;
    readonly renderDurationsMs: readonly number[];
    readonly createdDuringScroll: number | null;
    readonly details: Readonly<Record<string, unknown>>;
}

export function domCounts(host: HTMLElement): GridBenchmarkCase['dom'] {
    return {
        rows: host.querySelectorAll('.grid-row').length,
        cells: host.querySelectorAll('.grid-cell').length,
    };
}

/** No current Grid runtime import: an independent archived-source runner injects its constructor. */
export async function runFlatGridBenchmark(
    GridConstructor: FlatGridConstructor,
    host: HTMLElement,
    samples = 5,
    warmups = 1,
): Promise<readonly GridBenchmarkCase[]> {
    const cases: GridBenchmarkCase[] = [];
    for (const rowCount of [10_000, 100_000]) {
        const sourceStart = performance.now();
        const rows = benchmarkRows(rowCount);
        const sourceConstructionMs = performance.now() - sourceStart;
        const frames: Readonly<GridRenderDiagnostics>[] = [];
        const errors: string[] = [];
        const options: GridOptions<BenchmarkRow> = {
            container: host,
            rowData: rows,
            columnDefs: benchmarkColumns,
            rowHeight: 28,
            defaultColDef: { isSortable: true, isFilterable: true },
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        };
        const startup: OperationSample[] = [];
        let lastDom = { rows: 0, cells: 0 };
        let grid: FlatApi | undefined;
        for (let index = 0; index < warmups + samples; index++) {
            const sample = await measure(
                () => {
                    grid = new GridConstructor(options);
                },
                settleFrames,
                frames,
            );
            invariant(
                host.querySelector('[role="grid"]')?.getAttribute('aria-rowcount') ===
                    String(rowCount + 1),
                'flat initial row count',
            );
            lastDom = domCounts(host);
            if (index >= warmups) startup.push(sample);
            grid!.destroy();
            invariant(host.childElementCount === 0, 'flat constructor cleanup');
        }
        cases.push({
            rowCount,
            workload: 'flat-construction',
            ...summarize(startup),
            dom: lastDom,
            renderDurationsMs: startup.flatMap((sample) => sample.renderDurationsMs),
            createdDuringScroll: null,
            details: { sourceConstructionMs },
        });
        grid = new GridConstructor(options);
        await settleFrames();
        let filtered = false;
        let sorted = false;
        let replacement = false;
        const otherRows = rows.map((row) => ({ ...row, amount: row.amount + 1 }));
        const viewport = host.querySelector<HTMLElement>('.grid-body-viewport')!;
        for (const workload of [
            'flat-filter',
            'flat-sort',
            'flat-refresh',
            'flat-replacement',
            'flat-scroll',
        ] as const) {
            const observations: OperationSample[] = [];
            let created = 0;
            for (let index = 0; index < warmups + samples; index++) {
                const createElement = document.createElement;
                if (workload === 'flat-scroll')
                    document.createElement = function (
                        tag: string,
                        elementOptions?: ElementCreationOptions,
                    ): HTMLElement {
                        created++;
                        return createElement.call(document, tag, elementOptions);
                    };
                let sample: OperationSample;
                try {
                    sample = await measure(
                        () => {
                            if (workload === 'flat-filter') {
                                filtered = true;
                                grid!.setQuickFilter('Region-3');
                            } else if (workload === 'flat-sort') {
                                sorted = true;
                                grid!.setSortModel([{ colId: 'amount', direction: 'desc' }]);
                            } else if (workload === 'flat-refresh') grid!.refreshRows();
                            else if (workload === 'flat-replacement') {
                                replacement = !replacement;
                                grid!.setRowData(replacement ? otherRows : rows);
                            } else
                                viewport.scrollTop =
                                    (viewport.scrollHeight - viewport.clientHeight) *
                                    (index % 2 ? 0.8 : 0.2);
                        },
                        settleFrames,
                        frames,
                    );
                } finally {
                    document.createElement = createElement;
                }
                const expected = filtered ? rowCount / 10 : rowCount;
                invariant(
                    host.querySelector('[role="grid"]')?.getAttribute('aria-rowcount') ===
                        String(expected + 1),
                    `${workload} row count`,
                );
                if (workload !== 'flat-scroll')
                    invariant(
                        host.querySelector(
                            '.grid-body-center-content .grid-row[data-row-index="0"] [data-column-id="id"]',
                        )?.textContent === (sorted ? `r${rowCount - 1}` : filtered ? 'r3' : 'r0'),
                        `${workload} first row`,
                    );
                invariant(errors.length === 0, `${workload} no grid errors`);
                if (index >= warmups) observations.push(sample);
                if (workload === 'flat-filter') {
                    grid.setQuickFilter('');
                    filtered = false;
                    await settleFrames();
                }
                if (workload === 'flat-sort') {
                    grid.setSortModel([]);
                    sorted = false;
                    await settleFrames();
                }
            }
            const dom = domCounts(host);
            invariant(dom.rows < 100 && dom.cells < 1000, `${workload} DOM bounds`);
            if (workload === 'flat-scroll')
                invariant(created === 0, 'flat steady scroll allocates no elements');
            cases.push({
                rowCount,
                workload,
                ...summarize(observations),
                dom,
                renderDurationsMs: observations.flatMap((sample) => sample.renderDurationsMs),
                createdDuringScroll: workload === 'flat-scroll' ? created : null,
                details: {
                    operation:
                        workload === 'flat-filter'
                            ? 'apply Region-3 filter; reset outside measurement'
                            : workload === 'flat-sort'
                              ? 'apply descending amount sort; clear outside measurement'
                              : workload,
                },
            });
        }
        grid.destroy();
        const stopped = frames.length;
        await settleFrames();
        invariant(host.childElementCount === 0 && frames.length === stopped, 'flat final cleanup');
    }
    return cases;
}
