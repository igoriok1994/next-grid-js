import type { HierarchyDataIdentity, HierarchyKeyValue, HierarchyNodeKey } from './HierarchyTypes';

export interface HierarchyKeyContext {
    readonly mode: 'group' | 'tree';
    readonly columns: readonly string[];
    readonly dataEpoch?: string;
    readonly hasNode?: (key: Readonly<HierarchyNodeKey>) => boolean;
}

export function snapshotHierarchyNodeKey(value: unknown): Readonly<HierarchyNodeKey> {
    assertKeyRecord(value, ['mode', 'columns', 'path', 'kind', 'dataIdentity']);
    const { mode, kind } = value;
    if (mode !== 'group' && mode !== 'tree') throw new TypeError('Invalid hierarchy key mode');
    if (kind !== 'data' && kind !== 'branch' && kind !== 'groupTotal' && kind !== 'grandTotal')
        throw new TypeError('Invalid hierarchy key kind');
    const columns = snapshotStrings(value.columns);
    const path = snapshotStrings(value.path);
    if (new Set(columns).size !== columns.length || columns.some((id) => !id.trim()))
        throw new TypeError('Hierarchy key requires unique nonblank column IDs');
    for (const segment of path) {
        const decoded = decodeHierarchyKey(segment);
        if (mode === 'tree' && (typeof decoded !== 'string' || decoded.length === 0))
            throw new TypeError('Tree hierarchy key requires nonempty string path segments');
    }
    if ((kind === 'grandTotal') !== (path.length === 0))
        throw new TypeError('Only a hierarchy grand total may have an empty path');
    if (mode === 'tree') {
        if (
            columns.length ||
            kind === 'data' ||
            Object.prototype.hasOwnProperty.call(value, 'dataIdentity')
        )
            throw new TypeError('Invalid tree hierarchy key schema or data identity');
        return Object.freeze({ mode, kind, columns: Object.freeze([]) as readonly [], path });
    }
    if (!columns.length || path.length > columns.length)
        throw new TypeError('Invalid grouped hierarchy key path depth');
    if (kind === 'data') {
        if (path.length !== columns.length)
            throw new TypeError('Hierarchy data key requires the full grouping path');
        return Object.freeze({
            mode,
            kind,
            columns,
            path,
            dataIdentity: snapshotDataIdentity(value.dataIdentity),
        });
    }
    if (Object.prototype.hasOwnProperty.call(value, 'dataIdentity'))
        throw new TypeError('Synthetic hierarchy key cannot carry a data identity');
    return Object.freeze({ mode, kind, columns, path });
}

export function validateHierarchyNodeKey(
    value: unknown,
    context: HierarchyKeyContext,
): Readonly<HierarchyNodeKey> {
    const key = snapshotHierarchyNodeKey(value);
    if (key.mode !== context.mode || !stringsEqual(key.columns, context.columns))
        throw new Error('Hierarchy key belongs to a different schema');
    if (
        key.kind === 'data' &&
        key.dataIdentity.kind === 'source' &&
        key.dataIdentity.dataEpoch !== context.dataEpoch
    )
        throw new Error('Hierarchy data key belongs to a different source epoch');
    if (context.hasNode && !context.hasNode(key))
        throw new Error('Hierarchy node is unavailable in the current structural index');
    return key;
}

export function hierarchyNodeKeysEqual(
    left: Readonly<HierarchyNodeKey>,
    right: Readonly<HierarchyNodeKey>,
): boolean {
    if (left === right) return true;
    if (
        left.mode !== right.mode ||
        left.kind !== right.kind ||
        !stringsEqual(left.columns, right.columns) ||
        !stringsEqual(left.path, right.path)
    )
        return false;
    if (left.kind !== 'data' || right.kind !== 'data') return true;
    const a = left.dataIdentity;
    const b = right.dataIdentity;
    return a.kind === 'stable'
        ? b.kind === 'stable' && a.rowId === b.rowId
        : b.kind === 'source' && a.sourceIndex === b.sourceIndex && a.dataEpoch === b.dataEpoch;
}

function snapshotDataIdentity(value: unknown): Readonly<HierarchyDataIdentity> {
    assertKeyRecord(value, ['kind', 'rowId', 'sourceIndex', 'dataEpoch']);
    if (
        value.kind === 'stable' &&
        typeof value.rowId === 'string' &&
        value.rowId.trim() &&
        Reflect.ownKeys(value).length === 2
    )
        return Object.freeze({ kind: 'stable', rowId: value.rowId });
    if (
        value.kind === 'source' &&
        typeof value.sourceIndex === 'number' &&
        Number.isSafeInteger(value.sourceIndex) &&
        value.sourceIndex >= 0 &&
        typeof value.dataEpoch === 'string' &&
        value.dataEpoch.trim() &&
        Reflect.ownKeys(value).length === 3
    )
        return Object.freeze({
            kind: 'source',
            sourceIndex: value.sourceIndex,
            dataEpoch: value.dataEpoch,
        });
    throw new TypeError('Invalid hierarchy data identity');
}

function snapshotStrings(value: unknown): readonly string[] {
    if (!Array.isArray(value)) throw new TypeError('Hierarchy key fields must be arrays');
    return Object.freeze(
        Array.from(value, (item: unknown): string => {
            if (typeof item !== 'string')
                throw new TypeError('Hierarchy key fields must contain strings');
            return item;
        }),
    );
}

function assertKeyRecord(
    value: unknown,
    keys: readonly string[],
): asserts value is Record<string, unknown> {
    if (
        typeof value !== 'object' ||
        value === null ||
        Array.isArray(value) ||
        Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !keys.includes(key))
    )
        throw new TypeError('Invalid hierarchy key fields');
}

function stringsEqual(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((item, index) => item === b[index]);
}

export interface HierarchyPath {
    readonly id: number;
    readonly parent: HierarchyPath | null;
    readonly segment: string;
    readonly depth: number;
}

export interface HierarchyPathTransaction {
    intern(segments: readonly string[]): HierarchyPath;
    getCreatedCount(): number;
    assertCanCommit(): void;
    commit(): void;
}

interface PathRecord {
    readonly path: HierarchyPath;
    readonly children: Map<string, HierarchyPath>;
    references: number;
}

/** Prefix records own no source data; publication and retention are separate operations. */
export class HierarchyPathInterner {
    private readonly root: HierarchyPath = Object.freeze({
        id: 0,
        parent: null,
        segment: '',
        depth: 0,
    });
    private readonly records = new Map<number, PathRecord>();
    private nextId = 1;
    private revision = 0;
    private destroyed = false;

    constructor() {
        this.records.set(0, { path: this.root, children: new Map(), references: 1 });
    }

    getSize(): number {
        this.assertActive();
        return this.records.size - 1;
    }

    find(segments: readonly string[]): HierarchyPath | undefined {
        this.assertActive();
        let path = this.root;
        for (const segment of segments) {
            const next = this.records.get(path.id)?.children.get(segment);
            if (!next) return undefined;
            path = next;
        }
        return path;
    }

    has(path: HierarchyPath): boolean {
        this.assertActive();
        return this.records.get(path.id)?.path === path;
    }

    *entries(): IterableIterator<HierarchyPath> {
        this.assertActive();
        for (const record of this.records.values()) if (record.path.parent) yield record.path;
    }

    *children(path?: HierarchyPath): IterableIterator<HierarchyPath> {
        yield* this.getRecord(path ?? this.root).children.values();
    }

    begin(): HierarchyPathTransaction {
        this.assertActive();
        const revision = this.revision;
        let nextId = this.nextId;
        let committed = false;
        const created: HierarchyPath[] = [];
        const staged = new Map<number, Map<string, HierarchyPath>>();
        const assertPending = (): void => {
            this.assertActive();
            if (committed || revision !== this.revision)
                throw new Error('Stale hierarchy path transaction');
        };
        return {
            intern: (segments): HierarchyPath => {
                assertPending();
                let path = this.root;
                for (const segment of segments) {
                    const existing =
                        this.records.get(path.id)?.children.get(segment) ??
                        staged.get(path.id)?.get(segment);
                    if (existing) {
                        path = existing;
                        continue;
                    }
                    decodeHierarchyKey(segment);
                    if (!Number.isSafeInteger(nextId))
                        throw new RangeError('Hierarchy path identity capacity exceeded');
                    const child = Object.freeze({
                        id: nextId++,
                        parent: path,
                        segment,
                        depth: path.depth + 1,
                    });
                    let siblings = staged.get(path.id);
                    if (!siblings) {
                        siblings = new Map();
                        staged.set(path.id, siblings);
                    }
                    siblings.set(segment, child);
                    created.push(child);
                    path = child;
                }
                return path;
            },
            getCreatedCount: (): number => created.length,
            assertCanCommit: assertPending,
            commit: (): void => {
                assertPending();
                for (const path of created) {
                    this.records.set(path.id, { path, children: new Map(), references: 0 });
                    this.records.get(path.parent!.id)!.children.set(path.segment, path);
                }
                this.nextId = nextId;
                if (created.length) this.revision++;
                committed = true;
            },
        };
    }

    retain(path: HierarchyPath): void {
        this.getRecord(path).references++;
    }

    release(path: HierarchyPath): void {
        let record = this.getRecord(path);
        if (record.references <= 0 || path.parent === null)
            throw new Error('Invalid hierarchy path release');
        record.references--;
        while (
            record.references === 0 &&
            record.children.size === 0 &&
            record.path.parent !== null
        ) {
            const parent = this.getRecord(record.path.parent);
            parent.children.delete(record.path.segment);
            this.records.delete(record.path.id);
            this.revision++;
            record = parent;
        }
    }

    destroy(): void {
        this.destroyed = true;
        this.records.clear();
    }

    private getRecord(path: HierarchyPath): PathRecord {
        this.assertActive();
        const record = this.records.get(path.id);
        if (!record || record.path !== path) throw new Error('Foreign or released hierarchy path');
        return record;
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Hierarchy path interner is destroyed');
    }
}

export function materializeHierarchyPath(path: HierarchyPath): readonly string[] {
    const segments: string[] = new Array(path.depth);
    let current: HierarchyPath | null = path;
    while (current?.parent) {
        segments[current.depth - 1] = current.segment;
        current = current.parent;
    }
    return Object.freeze(segments);
}

/** Tags are the wire protocol: labels and JavaScript coercion never define identity. */
export function encodeHierarchyKey(value: unknown): string {
    if (value === null || value === undefined) return '["blank"]';
    if (typeof value === 'string') return JSON.stringify(['string', value]);
    if (typeof value === 'boolean') return JSON.stringify(['boolean', value]);
    if (typeof value === 'number' && Number.isFinite(value))
        return JSON.stringify(['number', value === 0 ? 0 : value]);
    if (value instanceof Date) {
        const time = Date.prototype.getTime.call(value);
        if (Number.isFinite(time)) return JSON.stringify(['date', new Date(time).toISOString()]);
    }
    throw new TypeError(
        'Unsupported hierarchy key: provide a primitive, valid Date or key callback',
    );
}

export function decodeHierarchyKey(segment: string): HierarchyKeyValue {
    if (typeof segment !== 'string') throw new TypeError('Hierarchy key encoding must be a string');
    let parsed: unknown;
    try {
        parsed = JSON.parse(segment) as unknown;
    } catch {
        throw new TypeError('Invalid hierarchy key encoding');
    }
    if (!Array.isArray(parsed)) throw new TypeError('Invalid hierarchy key shape');
    let value: HierarchyKeyValue;
    if (parsed.length === 1 && parsed[0] === 'blank') value = null;
    else if (parsed.length === 2 && parsed[0] === 'string' && typeof parsed[1] === 'string')
        value = parsed[1];
    else if (parsed.length === 2 && parsed[0] === 'boolean' && typeof parsed[1] === 'boolean')
        value = parsed[1];
    else if (
        parsed.length === 2 &&
        parsed[0] === 'number' &&
        typeof parsed[1] === 'number' &&
        Number.isFinite(parsed[1])
    )
        value = parsed[1];
    else if (parsed.length === 2 && parsed[0] === 'date' && typeof parsed[1] === 'string') {
        const time = Date.parse(parsed[1]);
        if (!Number.isFinite(time)) throw new TypeError('Invalid hierarchy key date');
        value = new Date(time);
    } else throw new TypeError('Invalid hierarchy key shape');
    if (encodeHierarchyKey(value) !== segment)
        throw new TypeError('Hierarchy key must use canonical encoding');
    return value;
}
