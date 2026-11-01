import type { DataRowHeightParams, DetailState } from '../types/layout';

export interface PreparedDetailChange {
    readonly previousState: Readonly<DetailState>;
    readonly state: Readonly<DetailState>;
    readonly expandedKeys: ReadonlySet<string>;
    assertCanCommit(): void;
    commit(): void;
}

/** Expansion identity only. Layout/mount preparation and command publication remain separate. */
export class GridDetailController<T extends object> {
    private expanded = new Set<string>();
    private revision = 0;
    private master: ((params: Readonly<DataRowHeightParams<T>>) => boolean) | null;

    constructor(isMaster: (params: Readonly<DataRowHeightParams<T>>) => boolean) {
        this.master = isMaster;
    }

    isMaster(params: Readonly<DataRowHeightParams<T>>): boolean {
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        const result = this.master(params);
        if (typeof result !== 'boolean') throw new Error('Detail isMaster must return a boolean');
        return result;
    }

    isExpanded(key: string, candidate?: ReadonlySet<string>): boolean {
        return (candidate ?? this.expanded).has(key);
    }

    getState(): Readonly<DetailState> {
        return this.snapshot(this.expanded);
    }

    prepareExpansion(
        params: Readonly<DataRowHeightParams<T>>,
        key: string,
        expanded: boolean,
    ): PreparedDetailChange | null {
        if (typeof key !== 'string' || key.length === 0 || typeof expanded !== 'boolean')
            throw new Error('Detail expansion requires a stable key and boolean state');
        if (!this.master) throw new Error('Cannot use destroyed detail state');
        if (expanded && !this.isMaster(params)) throw new Error('Only real master rows can expand');
        if (this.expanded.has(key) === expanded) return null;
        const next = new Set(this.expanded);
        if (expanded) next.add(key);
        else next.delete(key);
        return this.prepare(next);
    }

    private prepare(next: Set<string>): PreparedDetailChange {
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
            expandedKeys: next,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                if (committed) return;
                this.expanded = new Set(next);
                this.revision++;
                committed = true;
            },
        };
    }

    private snapshot(keys: ReadonlySet<string>): Readonly<DetailState> {
        const expanded = [...keys].sort().map((rowId) => Object.freeze({ rowId }));
        return Object.freeze({ version: 1, expanded: Object.freeze(expanded) });
    }

    destroy(): void {
        this.expanded.clear();
        this.master = null;
        this.revision++;
    }
}
