import type { RealRowAddress } from '../types/layout';
import { snapshotHierarchyNodeKey } from '../data/hierarchy/HierarchyKey.ts';

export function snapshotRealRowAddress(input: unknown): Readonly<RealRowAddress> {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new Error('A persistent real row address is required');
    if (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
        throw new Error('Real row addresses must be plain records');
    const fields = Object.getOwnPropertyDescriptors(input);
    for (const key of Reflect.ownKeys(input)) {
        if (typeof key !== 'string' || !fields[key]?.enumerable || !('value' in fields[key]!))
            throw new Error('Real row addresses must contain only plain fields');
    }
    const value = input as Record<string, unknown>;
    const allowed =
        value.kind === 'node'
            ? ['kind', 'key']
            : value.kind === 'source'
              ? ['kind', 'sourceIndex', 'dataEpoch']
              : ['rowId'];
    if (Object.keys(fields).some((key) => !allowed.includes(key)))
        throw new Error('Invalid persistent real row address');
    if (value.kind === 'node') {
        const key = snapshotHierarchyNodeKey(value.key);
        if (key.kind === 'data') return Object.freeze({ kind: 'node', key });
        if (key.mode === 'tree' && key.kind === 'branch')
            return Object.freeze({
                kind: 'node',
                key: Object.freeze({ ...key, kind: 'branch' as const }),
            });
        throw new Error('Detail requires a real master, not a synthetic node');
    }
    if (value.kind === 'source') {
        if (
            typeof value.sourceIndex !== 'number' ||
            !Number.isSafeInteger(value.sourceIndex) ||
            value.sourceIndex < 0 ||
            typeof value.dataEpoch !== 'string' ||
            !value.dataEpoch.trim()
        )
            throw new Error('Invalid epoch-qualified source row address');
        return Object.freeze({
            kind: 'source',
            sourceIndex: value.sourceIndex,
            dataEpoch: value.dataEpoch,
        });
    }
    if (typeof value.rowId !== 'string' || !value.rowId.trim())
        throw new Error('Real row identity must be nonblank');
    return Object.freeze({ rowId: value.rowId });
}

/** Semantic identity never depends on the caller's object-property order. */
export function realRowAddressKey(address: Readonly<RealRowAddress>): string {
    if (address.kind === 'source')
        return JSON.stringify(['source', address.dataEpoch, address.sourceIndex]);
    if (address.kind === 'node') {
        const key = address.key;
        return JSON.stringify([
            'node',
            key.mode,
            key.kind,
            key.columns,
            key.path,
            key.kind === 'data'
                ? key.dataIdentity.kind === 'stable'
                    ? ['stable', key.dataIdentity.rowId]
                    : ['source', key.dataIdentity.dataEpoch, key.dataIdentity.sourceIndex]
                : null,
        ]);
    }
    return JSON.stringify(['row', address.rowId]);
}
