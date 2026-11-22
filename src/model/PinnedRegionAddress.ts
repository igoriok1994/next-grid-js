import type { RegionRowAddress, RegionTotalAddress } from '../types/layout';
import { snapshotPinnedRowAddress } from './PinnedRowModel.ts';
import { snapshotHierarchyNodeKey } from '../data/hierarchy/HierarchyKey.ts';

export type PinnedRegionAddress = Readonly<RegionRowAddress | RegionTotalAddress>;

export function snapshotPinnedRegionAddress(value: unknown): PinnedRegionAddress {
    const fields = record(value);
    if (fields.kind === 'pinned') return snapshotPinnedRowAddress(value);
    if (
        fields.kind !== 'pinnedTotal' ||
        (fields.region !== 'top' && fields.region !== 'bottom') ||
        Object.keys(fields).some((key) => !['kind', 'region', 'owner'].includes(key))
    )
        throw new Error('Invalid pinned total address');
    const owner = record(fields.owner);
    if (owner.kind === 'pivotResult') return snapshotPivotTotalAddress(fields.region, owner);
    if (owner.kind !== 'node' || Object.keys(owner).some((key) => key !== 'kind' && key !== 'key'))
        throw new Error('Invalid pinned total owner');
    const key = snapshotHierarchyNodeKey(owner.key);
    if (key.kind !== 'groupTotal' && key.kind !== 'grandTotal')
        throw new Error('Pinned total requires an aggregate owner');
    return Object.freeze({
        kind: 'pinnedTotal',
        region: fields.region,
        owner: Object.freeze({ kind: 'node', key: Object.freeze({ ...key, kind: key.kind }) }),
    });
}

function snapshotPivotTotalAddress(
    region: 'top' | 'bottom',
    owner: Record<string, unknown>,
): PinnedRegionAddress {
    if (Object.keys(owner).some((key) => key !== 'kind' && key !== 'key'))
        throw new Error('Invalid pinned pivot total owner');
    const key = record(owner.key);
    const { dataEpoch, schemaKey, groupPath, totalKind } = key;
    if (
        Object.keys(key).some(
            (field) => !['dataEpoch', 'schemaKey', 'groupPath', 'totalKind'].includes(field),
        ) ||
        typeof dataEpoch !== 'string' ||
        typeof schemaKey !== 'string' ||
        !Array.isArray(groupPath) ||
        groupPath.some((segment) => typeof segment !== 'string') ||
        (totalKind !== 'groupTotal' && totalKind !== 'grandTotal') ||
        (totalKind === 'grandTotal') !== (groupPath.length === 0)
    )
        throw new Error('Pinned pivot total requires an aggregate owner');
    return Object.freeze({
        kind: 'pinnedTotal',
        region,
        owner: Object.freeze({
            kind: 'pivotResult',
            key: Object.freeze({
                dataEpoch,
                schemaKey,
                groupPath: Object.freeze([...(groupPath as string[])]),
                totalKind,
            }),
        }),
    });
}

export function pinnedRegionAddressKey(value: PinnedRegionAddress): string {
    return JSON.stringify(snapshotPinnedRegionAddress(value));
}

function record(value: unknown): Record<string, unknown> {
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    )
        throw new Error('Pinned address must be a plain record');
    const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Reflect.ownKeys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (typeof key !== 'string' || !('value' in descriptor) || !descriptor.enumerable)
            throw new Error('Pinned address cannot contain accessors or hidden properties');
        result[key] = descriptor.value;
    }
    return result;
}
