import type {
    FullWidthRowDescriptor,
    MeasuredHeightInput,
} from '../../src/grid/GridRowContentController';
import type { RealRowAddress, RealRowParams } from '../../src/types/layout';
import type { RowGeometry } from '../../src/rendering/RowGeometry';
import type { RowHeightMeasurements } from '../../src/rendering/RowHeightMeasurements';

/** Test-owned accepted descriptor/ticket preparation; no renderer or source fetching. */
export function bindFullWidthMeasurements<T extends object>(
    params: ReadonlyMap<number, Readonly<RealRowParams<T>>>,
    geometry: RowGeometry,
    measurements: RowHeightMeasurements,
    values: ReadonlyMap<number, number>,
    context = 'accepted:1',
): {
    rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>;
    inputs: readonly MeasuredHeightInput[];
} {
    const rows = new Map<number, FullWidthRowDescriptor<T>>();
    const inputs: MeasuredHeightInput[] = [];
    for (const [rank, row] of params) {
        const address = realAddress(row.address);
        const key = JSON.stringify(address);
        rows.set(rank, {
            key,
            address,
            params: row,
            displayIndex: rank,
            contentRevision: String(row.dataVersion),
            bindingContext: context,
        });
        const measured = values.get(rank);
        if (measured !== undefined)
            inputs.push({
                key,
                address,
                displayIndex: rank,
                context,
                geometryRevision: geometry.revision,
                measured,
                mount: measurements.mount(key, {}, geometry.revision),
            });
    }
    return { rows, inputs };
}

function realAddress(
    address: Readonly<RealRowParams<object>['address']>,
): Readonly<RealRowAddress> {
    if ('rowId' in address && typeof address.rowId === 'string') return { rowId: address.rowId };
    if ('kind' in address && address.kind === 'source') return address;
    if ('kind' in address && address.kind === 'node') {
        if (address.key.kind === 'data') return { kind: 'node', key: address.key };
        if (address.key.mode === 'tree' && address.key.kind === 'branch')
            return { kind: 'node', key: { ...address.key, kind: 'branch' } };
    }
    throw new Error('Fixture measurement requires a real qualified address');
}
