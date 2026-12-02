import { DEFAULT_VALUE_LABELS } from '../../locale/valueLabels.ts';
import type {
    PivotConfig,
    PivotKeyParams,
    PivotResultColumn,
    PivotResultColumnKey,
} from '../../types';
import type { NormalizedColumn } from '../../model/ColumnModel';
import { decodeHierarchyKey, encodeHierarchyKey } from '../hierarchy/HierarchyKey.ts';
import { comparePivotSegments, getPivotColumnId, getPivotSchemaKey } from './PivotKey.ts';
import { getPivotColumnLimit, requirePivotSourceColumn } from './PivotNormalization.ts';
import type { PivotWorkInput, PreparedPivotSchema } from './PivotTypes';

interface PivotTuple {
    readonly children: Map<string, PivotTuple>;
    path?: readonly string[];
}

export interface PivotDiscovery {
    readonly schema: Readonly<PreparedPivotSchema>;
    readonly pathsByRow: readonly (readonly string[] | undefined)[];
    readonly keyReads: number;
    readonly sourceRows: number;
}

export function preparePivotSchema<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    config: Readonly<PivotConfig>,
): Readonly<PreparedPivotSchema> {
    return discoverPivotSchema(input, config).schema;
}

export function discoverPivotSchema<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    config: Readonly<PivotConfig>,
): PivotDiscovery {
    const limit = getPivotColumnLimit(input.pivotColumnLimit);
    const measureCount = config.measures.length;
    const totalCount = config.rowTotals ? measureCount : 0;
    const overflow = (): never => {
        throw new RangeError(`Pivot generated column limit ${limit} exceeded`);
    };
    if (measureCount > limit) overflow();

    const columns = config.pivotColumns.map((id) =>
        requirePivotSourceColumn(input.columnModel, id),
    );
    const root: PivotTuple = { children: new Map() };
    const paths: (readonly string[])[] = [];
    const count = input.rowModel.getSourceRowCount();
    const pathsByRow = new Array<readonly string[] | undefined>(count);
    let keyReads = 0;
    let sourceRows = 0;
    for (let sourceIndex = 0; sourceIndex < count; sourceIndex++) {
        // The model read is internal; only value and key callbacks need the staleness guard.
        const data = input.rowModel.getSourceRow(sourceIndex);
        if (data === undefined) continue;
        sourceRows++;
        keyReads += columns.length;
        const path = readPivotSegments(input, columns, data, sourceIndex, 'pivot');
        let tuple = root;
        for (const segment of path) {
            let next = tuple.children.get(segment);
            if (!next) {
                next = { children: new Map() };
                tuple.children.set(segment, next);
            }
            tuple = next;
        }
        if (!tuple.path) {
            if ((paths.length + 1) * measureCount + totalCount > limit) overflow();
            tuple.path = Object.freeze(path);
            paths.push(tuple.path);
        }
        pathsByRow[sourceIndex] = tuple.path;
    }
    paths.sort(comparePivotPaths);
    const schemaKey = getPivotSchemaKey(config);
    const generated: Readonly<PivotResultColumn>[] = [];
    const append = (
        pivotPath: readonly string[],
        kind: PivotResultColumnKey['totalKind'],
    ): void => {
        const label =
            kind === 'rowTotal'
                ? (input.columnModel.valueLabels ?? DEFAULT_VALUE_LABELS).pivotRowTotal
                : pivotPath
                      .map((segment) => {
                          const value = decodeHierarchyKey(segment);
                          return value instanceof Date
                              ? value.toISOString()
                              : String(value ?? '(blank)');
                      })
                      .join(' / ');
        for (const { measureId } of config.measures) {
            const key = Object.freeze({ schemaKey, pivotPath, measureId, totalKind: kind });
            generated.push(
                Object.freeze({
                    colId: getPivotColumnId(key),
                    key,
                    name: `${label} · ${measureId}`,
                }),
            );
        }
    };
    for (const path of paths) append(path, 'none');
    if (config.rowTotals) append(Object.freeze([]), 'rowTotal');
    const schema = Object.freeze({
        schemaKey,
        schemaRevision: JSON.stringify([
            schemaKey,
            generated.map(({ key }) => [key.pivotPath, key.measureId, key.totalKind]),
        ]),
        columns: Object.freeze(generated),
        pivotPaths: Object.freeze(paths),
    });
    return { schema, pathsByRow, keyReads, sourceRows };
}

/** Reads every key of one row under a single guarded callback frame, then encodes them. */
export function readPivotSegments<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    columns: readonly Readonly<NormalizedColumn<T>>[],
    data: T,
    sourceIndex: number,
    axis: PivotKeyParams<T>['axis'],
): string[] {
    const getter = input.pivotKeyGetter;
    const raw = input.runCallback(() => {
        const keys = new Array<unknown>(columns.length);
        for (let index = 0; index < columns.length; index++) {
            const column = columns[index];
            const value = input.valueService.getValue(column, data, sourceIndex);
            keys[index] = getter
                ? getter(Object.freeze({ data, colId: column.colId, sourceIndex, value, axis }))
                : value;
        }
        return keys;
    });
    const segments = new Array<string>(columns.length);
    for (let index = 0; index < columns.length; index++) {
        try {
            segments[index] = encodeHierarchyKey(raw[index]);
        } catch (cause) {
            throw Object.assign(
                new TypeError(
                    `Invalid pivot key for "${columns[index].colId}" at source row ${sourceIndex}`,
                ),
                { cause },
            );
        }
    }
    return segments;
}

export function readPivotSegment<T extends object>(
    input: Readonly<PivotWorkInput<T>>,
    column: Readonly<NormalizedColumn<T>>,
    data: T,
    sourceIndex: number,
    axis: PivotKeyParams<T>['axis'],
): string {
    const { colId } = column;
    const getter = input.pivotKeyGetter;
    // Application callbacks share one guarded call; encoding is internal and needs no guard.
    const key = input.runCallback(() => {
        const value = input.valueService.getValue(column, data, sourceIndex);
        return getter ? getter(Object.freeze({ data, colId, sourceIndex, value, axis })) : value;
    });
    try {
        return encodeHierarchyKey(key);
    } catch (cause) {
        throw Object.assign(
            new TypeError(`Invalid pivot key for "${colId}" at source row ${sourceIndex}`),
            { cause },
        );
    }
}

export function comparePivotPaths(a: readonly string[], b: readonly string[]): number {
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
        const order = comparePivotSegments(a[index], b[index]);
        if (order) return order;
    }
    return a.length - b.length;
}
