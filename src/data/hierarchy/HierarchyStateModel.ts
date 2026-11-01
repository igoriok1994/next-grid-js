import type {
    ExpansionDepth,
    ExpansionOverride,
    HierarchyBranchKey,
    HierarchyState,
    HierarchyExpansionState,
} from './HierarchyTypes';
import {
    HierarchyPathInterner,
    materializeHierarchyPath,
    validateHierarchyNodeKey,
} from './HierarchyKey.ts';
import type { HierarchyPath, HierarchyPathTransaction } from './HierarchyKey';
import {
    expansionEntries,
    expansionsEqual,
    findExpansion,
    updateExpansion,
} from './HierarchyExpansion.ts';
import type { ExpansionRoot } from './HierarchyExpansion';
import { FLAT_HIERARCHY_STATE } from './HierarchyNormalization.ts';

export interface PreparedHierarchyStateChange {
    readonly previousState: Readonly<HierarchyState>;
    readonly state: Readonly<HierarchyState>;
    readonly previousVersion: number;
    readonly work: Readonly<{ pathNodesCreated: number; overrideNodesCopied: number }>;
}

type ActiveConfig = Omit<Exclude<HierarchyState, { mode: 'flat' }>, 'expansion'>;
interface StateRecord {
    readonly namespace: symbol;
    readonly config: Readonly<ActiveConfig> | null;
    readonly depth: ExpansionDepth;
    readonly root: ExpansionRoot;
    readonly snapshot: Readonly<HierarchyState>;
}
interface StateCandidate {
    readonly record: StateRecord;
    readonly paths: HierarchyPathTransaction;
    readonly retain: readonly HierarchyPath[];
    readonly release: readonly HierarchyPath[];
}

const ownedSnapshots = new WeakMap<Readonly<HierarchyState>, StateRecord>();
const ownedExpansions = new WeakSet<object>();

/** Only this exact immutable owner-issued object may expose the lazy overrides getter. */
export function materializeOwnedHierarchyExpansion(
    value: object,
): Readonly<HierarchyExpansionState> | null {
    if (!ownedExpansions.has(value)) return null;
    const expansion = value as Readonly<HierarchyExpansionState>;
    return { defaultExpandedDepth: expansion.defaultExpandedDepth, overrides: expansion.overrides };
}

export class HierarchyStateModel {
    private readonly namespace = Symbol('hierarchy paths');
    private readonly paths: HierarchyPathInterner;
    private readonly ownsPaths: boolean;
    private record: StateRecord;
    private version = 0;
    private candidates = new WeakMap<PreparedHierarchyStateChange, StateCandidate>();
    private preparing = false;
    private destroyed = false;

    /** The caller normalizes runtime/registry/membership before supplying authored state. */
    constructor(state: Readonly<HierarchyState>, paths?: HierarchyPathInterner) {
        this.paths = paths ?? new HierarchyPathInterner();
        this.ownsPaths = paths === undefined;
        const prepared = this.buildState(state);
        prepared.paths.commit();
        for (const path of prepared.retain) this.paths.retain(path);
        this.record = prepared.record;
    }

    getSnapshot(): Readonly<HierarchyState> {
        this.assertActive();
        return this.record.snapshot;
    }
    getVersion(): number {
        this.assertActive();
        return this.version;
    }
    getPathCount(): number {
        this.assertActive();
        return this.paths.getSize();
    }

    isExpanded(key: Readonly<HierarchyBranchKey>): boolean {
        this.assertActive();
        const branch = this.validateBranch(key);
        const path = this.paths.find(branch.path);
        return (
            (path ? findExpansion(this.record.root, path.id)?.expanded : undefined) ??
            defaultExpanded(this.record.depth, branch.path.length)
        );
    }

    prepareExpansion(
        key: Readonly<HierarchyBranchKey>,
        expanded: boolean,
    ): Readonly<PreparedHierarchyStateChange> | null {
        return this.prepare(() => {
            const branch = this.validateBranch(key);
            if (typeof expanded !== 'boolean')
                throw new TypeError('Hierarchy expansion must be boolean');
            const existing = this.paths.find(branch.path);
            const before = existing ? findExpansion(this.record.root, existing.id) : undefined;
            const implicit = defaultExpanded(this.record.depth, branch.path.length);
            if ((before?.expanded ?? implicit) === expanded) return null;
            const paths = this.paths.begin();
            const path = existing ?? paths.intern(branch.path);
            const work = { copied: 0 };
            const value = expanded === implicit ? undefined : expanded;
            const root = updateExpansion(this.record.root, path, value, work);
            const record = createRecord(
                this.record.config,
                this.record.depth,
                root,
                this.namespace,
            );
            return this.stage(
                {
                    record,
                    paths,
                    retain: before === undefined && value !== undefined ? [path] : [],
                    release: before !== undefined && value === undefined ? [path] : [],
                },
                work.copied,
            );
        });
    }

    prepareState(state: Readonly<HierarchyState>): Readonly<PreparedHierarchyStateChange> | null {
        return this.prepare(() => {
            const prepared = this.buildState(state);
            if (
                sameConfig(this.record.config, prepared.record.config) &&
                this.record.depth === prepared.record.depth &&
                expansionsEqual(this.record.root, prepared.record.root)
            )
                return null;
            return this.stage(
                {
                    ...prepared,
                    release: Array.from(expansionEntries(this.record.root), (entry) => entry.path),
                },
                prepared.copied,
            );
        });
    }

    /** Retire only author intent below authoritative absent prefixes, not every override. */
    prepareRemovePrefixes(
        prefixes: readonly HierarchyPath[],
    ): Readonly<PreparedHierarchyStateChange> | null {
        return this.prepare(() => {
            const stack = [...prefixes];
            const visited = new Set<number>();
            const release: HierarchyPath[] = [];
            let root = this.record.root;
            const work = { copied: 0 };
            while (stack.length) {
                const path = stack.pop()!;
                if (visited.has(path.id)) continue;
                if (!this.paths.has(path)) throw new Error('Foreign or released hierarchy prefix');
                visited.add(path.id);
                for (const child of this.paths.children(path)) stack.push(child);
                if (!findExpansion(root, path.id)) continue;
                root = updateExpansion(root, path, undefined, work);
                release.push(path);
            }
            if (!release.length) return null;
            return this.stage(
                {
                    record: createRecord(
                        this.record.config,
                        this.record.depth,
                        root,
                        this.namespace,
                    ),
                    paths: this.paths.begin(),
                    retain: [],
                    release,
                },
                work.copied,
            );
        });
    }

    assertCanCommit(change: Readonly<PreparedHierarchyStateChange>): void {
        this.assertCanMutate();
        const candidate = this.candidates.get(change);
        if (!candidate) throw new Error('Foreign or invalid hierarchy state candidate');
        if (
            change.previousVersion !== this.version ||
            change.previousState !== this.record.snapshot
        )
            throw new Error('Stale hierarchy state candidate');
        candidate.paths.assertCanCommit();
    }

    commitPrepared(change: Readonly<PreparedHierarchyStateChange>): void {
        this.assertCanCommit(change);
        const candidate = this.candidates.get(change)!;
        candidate.paths.commit();
        for (const path of candidate.retain) this.paths.retain(path);
        for (const path of candidate.release) this.paths.release(path);
        this.record = candidate.record;
        this.version++;
        this.candidates.delete(change);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.assertCanMutate();
        for (const entry of expansionEntries(this.record.root)) this.paths.release(entry.path);
        if (this.ownsPaths) this.paths.destroy();
        this.record = createRecord(null, 0, null, this.namespace);
        this.candidates = new WeakMap();
        this.destroyed = true;
    }

    private buildState(state: Readonly<HierarchyState>): StateCandidate & { copied: number } {
        const config = snapshotConfig(state);
        const paths = this.paths.begin();
        const depth = config
            ? (state as Exclude<HierarchyState, { mode: 'flat' }>).expansion.defaultExpandedDepth
            : 0;
        if (depth !== 'all' && (!Number.isSafeInteger(depth) || depth < 0))
            throw new TypeError('Invalid hierarchy expansion depth');
        let root: ExpansionRoot = null;
        const retain: HierarchyPath[] = [];
        const work = { copied: 0 };
        const seen = new Set<string>();
        if (config && state.mode !== 'flat') {
            for (const override of state.expansion.overrides) {
                const branch = validateBranch(override.key, config);
                if (typeof override.expanded !== 'boolean')
                    throw new TypeError('Hierarchy expansion must be boolean');
                const encoded = JSON.stringify(branch.path);
                if (seen.has(encoded))
                    throw new TypeError('Duplicate hierarchy expansion override');
                seen.add(encoded);
                if (override.expanded === defaultExpanded(depth, branch.path.length)) continue;
                const path = paths.intern(branch.path);
                root = updateExpansion(root, path, override.expanded, work);
                retain.push(path);
            }
        }
        return {
            record: createRecord(config, depth, root, this.namespace),
            paths,
            retain,
            release: [],
            copied: work.copied,
        };
    }

    private stage(
        candidate: StateCandidate,
        copied: number,
    ): Readonly<PreparedHierarchyStateChange> {
        const change = Object.freeze({
            previousState: this.record.snapshot,
            state: candidate.record.snapshot,
            previousVersion: this.version,
            work: Object.freeze({
                pathNodesCreated: candidate.paths.getCreatedCount(),
                overrideNodesCopied: copied,
            }),
        });
        this.candidates.set(change, candidate);
        return change;
    }

    private validateBranch(key: Readonly<HierarchyBranchKey>): Readonly<HierarchyBranchKey> {
        if (!this.record.config) throw new Error('Hierarchy expansion is disabled in flat mode');
        return validateBranch(key, this.record.config);
    }

    private prepare<R>(work: () => R): R {
        this.assertCanMutate();
        this.preparing = true;
        try {
            return work();
        } finally {
            this.preparing = false;
        }
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Hierarchy state model is destroyed');
    }
    private assertCanMutate(): void {
        this.assertActive();
        if (this.preparing) throw new Error('Cannot mutate hierarchy state during preparation');
    }
}

function validateBranch(
    key: Readonly<HierarchyBranchKey>,
    config: Readonly<ActiveConfig>,
): Readonly<HierarchyBranchKey> {
    const branch = validateHierarchyNodeKey(key, { mode: config.mode, columns: config.columns });
    if (branch.kind !== 'branch') throw new TypeError('Hierarchy expansion requires a branch key');
    return branch as Readonly<HierarchyBranchKey>;
}

function defaultExpanded(depth: ExpansionDepth, level: number): boolean {
    return depth === 'all' || level <= depth;
}

function snapshotConfig(state: Readonly<HierarchyState>): Readonly<ActiveConfig> | null {
    if (state.mode === 'flat') return null;
    validateHierarchyNodeKey(
        { mode: state.mode, columns: state.columns, path: [], kind: 'grandTotal' },
        { mode: state.mode, columns: state.columns },
    );
    return Object.freeze({
        mode: state.mode,
        columns: Object.freeze([...state.columns]),
        valueColumns: Object.freeze(
            state.valueColumns.map((entry) =>
                Object.freeze({ colId: entry.colId, aggFunc: entry.aggFunc }),
            ),
        ),
        aggregationScope: state.aggregationScope,
        groupTotals: state.groupTotals,
        grandTotal: state.grandTotal,
    });
}

export function hierarchyStatesEqual(
    a: Readonly<HierarchyState>,
    b: Readonly<HierarchyState>,
): boolean {
    if (a === b) return true;
    if (a.mode === 'flat' || b.mode === 'flat') return a.mode === b.mode;
    if (!sameConfig(a, b) || a.expansion.defaultExpandedDepth !== b.expansion.defaultExpandedDepth)
        return false;
    const ownedA = ownedSnapshots.get(a);
    const ownedB = ownedSnapshots.get(b);
    // Same-namespace roots compare interned identities/counts, never serialized paths.
    // The detached records contain no model/Grid owner and remain valid after destroy.
    if (ownedA && ownedB && ownedA.namespace === ownedB.namespace)
        return expansionsEqual(ownedA.root, ownedB.root);
    const left = a.expansion.overrides;
    const right = b.expansion.overrides;
    if (left.length !== right.length) return false;
    // Separate owners can intern the same authored paths in a different order.
    const paths = new Map(left.map((entry) => [JSON.stringify(entry.key.path), entry.expanded]));
    return right.every((entry) => paths.get(JSON.stringify(entry.key.path)) === entry.expanded);
}

function sameConfig(a: Readonly<ActiveConfig> | null, b: Readonly<ActiveConfig> | null): boolean {
    if (a === null || b === null) return a === b;
    return (
        a.mode === b.mode &&
        a.aggregationScope === b.aggregationScope &&
        a.groupTotals === b.groupTotals &&
        a.grandTotal === b.grandTotal &&
        a.columns.length === b.columns.length &&
        a.columns.every((id, i) => id === b.columns[i]) &&
        a.valueColumns.length === b.valueColumns.length &&
        a.valueColumns.every(
            (entry, i) =>
                entry.colId === b.valueColumns[i].colId &&
                entry.aggFunc === b.valueColumns[i].aggFunc,
        )
    );
}

/** Captures only immutable scalar metadata, never a live owner or datasource. */
function createRecord(
    config: Readonly<ActiveConfig> | null,
    depth: ExpansionDepth,
    root: ExpansionRoot,
    namespace: symbol,
): StateRecord {
    if (!config)
        return { namespace, config: null, depth: 0, root: null, snapshot: FLAT_HIERARCHY_STATE };
    let cached: readonly Readonly<ExpansionOverride>[] | undefined;
    const expansion = Object.freeze({
        defaultExpandedDepth: depth,
        get overrides(): readonly Readonly<ExpansionOverride>[] {
            if (!cached)
                cached = Object.freeze(
                    Array.from(expansionEntries(root), (entry) => {
                        const path = materializeHierarchyPath(entry.path);
                        const key: Readonly<HierarchyBranchKey> =
                            config.mode === 'tree'
                                ? Object.freeze({
                                      mode: 'tree',
                                      columns: config.columns as readonly [],
                                      path,
                                      kind: 'branch',
                                  })
                                : Object.freeze({
                                      mode: 'group',
                                      columns: config.columns,
                                      path,
                                      kind: 'branch',
                                  });
                        return Object.freeze({ key, expanded: entry.expanded });
                    }),
                );
            return cached;
        },
    });
    ownedExpansions.add(expansion);
    const record = {
        namespace,
        config,
        depth,
        root,
        snapshot: Object.freeze({ ...config, expansion }),
    };
    ownedSnapshots.set(record.snapshot, record);
    return record;
}
