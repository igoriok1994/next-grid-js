import type {
    DataRowHeightParams,
    RealRowParams,
    RealRowAddress,
    DetailState,
} from '../types/layout';
import { realRowAddressKey, snapshotRealRowAddress } from '../model/RealRowAddress.ts';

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

export interface PreparedDetailChange {
    readonly previousState: Readonly<DetailState>;
    readonly state: Readonly<DetailState>;
    readonly expandedKeys: ReadonlySet<string>;
    assertCanCommit(): void;
    commit(): void;
}

/** Expansion identity only. Layout/mount preparation and command publication remain separate. */
export class GridDetailController<T extends object> {
    private expanded = new Map<string, Readonly<RealRowAddress>>();
    private revision = 0;
    private master: ((params: Readonly<RealRowParams<T>>) => boolean) | null;

    constructor(isMaster: (params: Readonly<RealRowParams<T>>) => boolean) {
        this.master = isMaster;
    }

    isMaster(params: Readonly<RealRowParams<T>>): boolean {
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        const result = this.master(Object.freeze({ ...params }));
        if (typeof result !== 'boolean') throw new Error('Detail isMaster must return a boolean');
        return result;
    }

    isExpanded(
        address: string | Readonly<RealRowAddress>,
        candidate?: ReadonlySet<string>,
    ): boolean {
        const key = realRowAddressKey(
            snapshotRealRowAddress(typeof address === 'string' ? { rowId: address } : address),
        );
        return (candidate ?? this.expanded).has(key);
    }

    getState(): Readonly<DetailState> {
        return this.snapshot(this.expanded);
    }

    getRevision(): number {
        return this.revision;
    }

    /** Eligibility was resolved by the prepared source projection, not by this state owner. */
    prepareKnownState(addresses: readonly Readonly<RealRowAddress>[]): PreparedDetailChange | null {
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        const next = new Map<string, Readonly<RealRowAddress>>();
        for (const input of addresses) {
            const address = snapshotRealRowAddress(input);
            const key = realRowAddressKey(address);
            if (next.has(key)) throw new Error('Duplicate detail master address');
            next.set(key, address);
        }
        return next.size === this.expanded.size &&
            [...next.keys()].every((key) => this.expanded.has(key))
            ? null
            : this.prepare(next);
    }

    prepareExpansion(
        params: Readonly<DataRowHeightParams<T>>,
        address: string | Readonly<RealRowAddress>,
        expanded: boolean,
    ): PreparedDetailChange | null {
        if (typeof expanded !== 'boolean')
            throw new Error('Detail expansion requires a stable key and boolean state');
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        const row = snapshotRealRowAddress(
            typeof address === 'string' ? { rowId: address } : address,
        );
        const key = realRowAddressKey(row);
        if (expanded && !this.isMaster({ ...params, address: row }))
            throw new Error('Only real master rows can expand');
        if (this.expanded.has(key) === expanded) return null;
        const next = new Map(this.expanded);
        if (expanded) next.set(key, row);
        else next.delete(key);
        return this.prepare(next);
    }

    prepareRestore(
        state: Readonly<DetailState>,
        resolveMaster: (
            address: Readonly<RealRowAddress>,
        ) => Readonly<RealRowParams<T>> | undefined,
    ): PreparedDetailChange | null {
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        state = normalizeDetailState(state);
        const next = new Map<string, Readonly<RealRowAddress>>();
        for (const value of state.expanded) {
            const address = snapshotRealRowAddress(value);
            const key = realRowAddressKey(address);
            if (next.has(key)) throw new Error('Duplicate detail master address');
            const params = resolveMaster(address);
            if (!params || !this.isMaster(params))
                throw new Error('Unavailable or ineligible detail master');
            next.set(key, address);
        }
        if (
            next.size === this.expanded.size &&
            [...next.keys()].every((key) => this.expanded.has(key))
        )
            return null;
        return this.prepare(next);
    }

    private prepare(next: Map<string, Readonly<RealRowAddress>>): PreparedDetailChange {
        const revision = this.revision;
        const previousState = this.getState();
        const state = this.snapshot(next);
        let committed = false;
        const assertCanCommit = (): void => {
            if (!this.master || (!committed && this.revision !== revision))
                throw new Error('Stale or retired detail candidate');
        };
        return {
            previousState,
            state,
            expandedKeys: new Set(next.keys()),
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (committed) return;
                this.expanded = new Map(next);
                this.revision++;
                committed = true;
            },
        };
    }

    private snapshot(keys: ReadonlyMap<string, Readonly<RealRowAddress>>): Readonly<DetailState> {
        const expanded = [...keys]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([, address]) => address);
        return Object.freeze({ version: 1, expanded: Object.freeze(expanded) });
    }

    destroy(): void {
        this.expanded.clear();
        this.master = null;
        this.revision++;
    }
}
