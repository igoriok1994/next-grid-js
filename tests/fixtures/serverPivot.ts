import type {
    PivotConfig,
    PivotOptions,
    PivotResultColumn,
    RemoteDatasource,
    RemoteRowsRequest,
    RemoteRowsResult,
    RemotePivotTotal,
} from '../../src/types';
import { getPivotColumnId, getPivotSchemaKey } from '../../src/data/pivot/PivotKey.ts';
import { encodeHierarchyKey } from '../../src/data/hierarchy/HierarchyKey.ts';

export interface ServerSales {
    id: string;
    region: string;
    area: string;
    quarter: string;
    revenue: number;
}

export const serverPivotOptions: Readonly<PivotOptions> = {
    rowGroupColumns: ['region', 'area'],
    pivotColumns: ['quarter'],
    measures: [{ measureId: 'revenue', colId: 'revenue', aggFunc: 'sum' }],
    rowTotals: true,
    groupTotals: true,
    columnTotals: true,
};

const quarters = ['Q1', 'Q2', 'Q3'];
const areas = ['Central', 'Coastal', 'Inland'];

interface ServerPivotFixture {
    readonly datasource: RemoteDatasource<ServerSales>;
    readonly calls: readonly Readonly<RemoteRowsRequest>[];
    counts(): Readonly<{ calls: number; aborts: number; destroys: number; held: number }>;
    hold(): void;
    release(): void;
    fail(kind?: 'transient' | 'conflict'): void;
    setRevision(revision: string): void;
    setUnknownCounts(unknown: boolean): void;
    setPartial(value: boolean): void;
}

export function createServerPivotFixture(regions = 36): Readonly<ServerPivotFixture> {
    const data: ServerSales[] = [];
    for (let region = 0; region < regions; region++)
        for (const [areaIndex, area] of areas.entries())
            for (const [quarterIndex, quarter] of quarters.entries())
                data.push({
                    id: String(data.length),
                    region: `Region ${String(region + 1).padStart(2, '0')}`,
                    area,
                    quarter,
                    revenue: (region + 1) * 100 + areaIndex * 10 + quarterIndex,
                });
    const calls: Readonly<RemoteRowsRequest>[] = [];
    const waits: (() => void)[] = [];
    let held = false;
    let nextFault: 'transient' | 'conflict' | null = null;
    let schemaRevision = 'schema-1';
    let unknownCounts = false;
    let partial = false;
    let aborts = 0;
    let destroys = 0;

    const datasource: RemoteDatasource<ServerSales> = {
        getRows(request) {
            calls.push(request);
            const fault = request.pivot ? nextFault : null;
            if (fault) nextFault = null;
            return new Promise((resolve, reject) => {
                const abort = (): void => {
                    aborts++;
                };
                request.signal.addEventListener('abort', abort, { once: true });
                const respond = (): void => {
                    request.signal.removeEventListener('abort', abort);
                    // Intentionally deliver even after abort so tests can verify ticket retirement.
                    if (fault === 'transient') reject(new Error('Temporary server outage'));
                    else resolve(answer(request, fault === 'conflict'));
                };
                if (held) waits.push(respond);
                else queueMicrotask(respond);
            });
        },
        destroy() {
            destroys++;
        },
    };

    function answer(
        request: Readonly<RemoteRowsRequest>,
        conflict: boolean,
    ): RemoteRowsResult<ServerSales> {
        const { startRow, endRow, pivot } = request;
        const quick = request.quickFilter.toLowerCase();
        const matching = data.filter((row) =>
            [row.region, row.area, row.quarter].some((value) =>
                value.toLowerCase().includes(quick),
            ),
        );
        if (!pivot)
            return {
                startRow,
                rowCount: { kind: 'final', count: matching.length },
                rows: matching.slice(startRow, endRow),
            };
        const schemaKey = getPivotSchemaKey(pivot);
        const schema = makeColumns(pivot, schemaKey, regions ? quarters : []);
        const groupPath = request.groupKeys;
        const belongs = (row: ServerSales): boolean =>
            groupPath.every(
                (segment, level) =>
                    segment === encodeHierarchyKey(axis(row, pivot.rowGroupColumns[level])),
            );
        const inside = matching.filter(belongs);
        const aggregateRows = pivot.aggregationScope === 'all' ? data.filter(belongs) : inside;
        const dimension = pivot.rowGroupColumns[groupPath.length];
        const nextDimension = pivot.rowGroupColumns[groupPath.length + 1];
        const siblings = new Map<string, ServerSales[]>();
        if (dimension)
            for (const row of inside) {
                const segment = encodeHierarchyKey(axis(row, dimension));
                const group = siblings.get(segment) ?? [];
                group.push(row);
                siblings.set(segment, group);
            }
        const drawn = [...siblings].map(([segment, group]) => ({
            groupPath: [...groupPath, segment],
            childCount: {
                kind: 'final' as const,
                count: nextDimension
                    ? new Set(group.map((row) => axis(row, nextDimension))).size
                    : 0,
            },
            values: values(
                schema,
                aggregateRows.filter((row) => encodeHierarchyKey(axis(row, dimension)) === segment),
            ),
            status: partial ? ('partial' as const) : ('complete' as const),
        }));
        if (!pivot.rowGroupColumns.length)
            drawn.push({
                groupPath: [],
                childCount: { kind: 'final', count: 0 },
                values: values(schema, aggregateRows),
                status: partial ? 'partial' : 'complete',
            });
        for (const sort of [...request.sort].reverse())
            drawn.sort(
                (a, b) =>
                    (sort.direction === 'asc' ? 1 : -1) *
                    ((a.values[sort.colId] ?? 0) - (b.values[sort.colId] ?? 0)),
            );
        const total: RemotePivotTotal['totalKind'] | undefined = groupPath.length
            ? pivot.groupTotals
                ? 'groupTotal'
                : undefined
            : pivot.columnTotals
              ? 'grandTotal'
              : undefined;
        return {
            kind: 'pivot',
            startRow,
            groupPath,
            schemaKey,
            schemaRevision: conflict ? 'foreign-schema' : schemaRevision,
            aggregateRevision: 'aggregates-1',
            ...(!request.pivotSchemaRevision || conflict ? { schema } : {}),
            rowCount: { kind: 'final', count: drawn.length },
            nodes: drawn.slice(startRow, endRow),
            ...(total
                ? {
                      totals: [
                          {
                              totalKind: total,
                              groupPath,
                              status: 'complete' as const,
                              values: values(schema, aggregateRows),
                          },
                      ],
                  }
                : {}),
            ...(unknownCounts
                ? {}
                : {
                      sourceRowCount: { kind: 'final' as const, count: data.length },
                      matchingRowCount: { kind: 'final' as const, count: matching.length },
                  }),
        };
    }
    return {
        datasource,
        calls,
        counts: (): ReturnType<ServerPivotFixture['counts']> => ({
            calls: calls.length,
            aborts,
            destroys,
            held: waits.length,
        }),
        hold: (): void => {
            held = true;
        },
        release: (): void => {
            held = false;
            for (const finish of waits.splice(0)) finish();
        },
        fail: (kind: NonNullable<typeof nextFault> = 'transient'): void => {
            nextFault = kind;
        },
        setRevision: (revision: string): void => {
            schemaRevision = revision;
        },
        setUnknownCounts: (unknown: boolean): void => {
            unknownCounts = unknown;
        },
        setPartial: (value: boolean): void => {
            partial = value;
        },
    };
}

function axis(row: ServerSales, column: string | undefined): string {
    if (column === 'region' || column === 'area' || column === 'quarter') return row[column];
    return '';
}

function makeColumns(
    pivot: Readonly<PivotConfig>,
    schemaKey: string,
    discovered: readonly string[],
): PivotResultColumn[] {
    const paths = discovered.map((quarter) => ({
        name: quarter,
        path: [encodeHierarchyKey(quarter)],
        totalKind: 'none' as const,
    }));
    const tuples = pivot.rowTotals
        ? [...paths, { name: 'Total', path: [], totalKind: 'rowTotal' as const }]
        : paths;
    return tuples.flatMap(({ name, path, totalKind }) =>
        pivot.measures.map(({ measureId }) => {
            const key = { schemaKey, pivotPath: path, measureId, totalKind };
            return { colId: getPivotColumnId(key), name: `${name} · ${measureId}`, key };
        }),
    );
}

function values(
    columns: readonly PivotResultColumn[],
    rows: readonly ServerSales[],
): Record<string, number> {
    return Object.fromEntries(
        columns.map((column) => [
            column.colId,
            rows.reduce(
                (sum, row) =>
                    column.key.totalKind === 'rowTotal' ||
                    column.key.pivotPath[0] === encodeHierarchyKey(row.quarter)
                        ? sum + row.revenue
                        : sum,
                0,
            ),
        ]),
    );
}
