import type { DetailState } from '../types/layout';
import { realRowAddressKey, snapshotRealRowAddress } from '../model/RealRowAddress.ts';

// The detail state shape and limits that the core validates and uses without the detail module.

/** Most rows one detail demand pass may cover; also bounds the detail descriptors it publishes. */
export const DETAIL_DEMAND_CAPACITY = 4096;

export function normalizeDetailState(input: Readonly<DetailState>): Readonly<DetailState> {
    if (
        !input ||
        typeof input !== 'object' ||
        Object.keys(input).some((key) => key !== 'version' && key !== 'expanded') ||
        input.version !== 1 ||
        !Array.isArray(input.expanded)
    )
        throw new Error('Invalid detail state');
    const keys = new Set<string>();
    const expanded = input.expanded.map((value) => {
        const address = snapshotRealRowAddress(value);
        const key = realRowAddressKey(address);
        if (keys.has(key)) throw new Error('Duplicate detail master address');
        keys.add(key);
        return address;
    });
    return Object.freeze({ version: 1, expanded: Object.freeze(expanded) });
}
