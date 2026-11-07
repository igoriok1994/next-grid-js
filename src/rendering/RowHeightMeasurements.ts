interface EpochState {
    readonly key: string;
    commits: number;
    version: number;
    reported: boolean;
}

export interface HeightMount {
    readonly key: string;
    readonly generation: number;
}

interface RecordState {
    readonly mount: HeightMount;
    readonly epoch: EpochState;
    geometryRevision: number;
    mounted: boolean;
    height?: number;
}

/** Bounded measurement metadata. Callers retain causal tokens, never offscreen DOM.
 * A token changes for external content/metrics invalidation, not remount/scrollbar reflow.
 * Observer callbacks only queue inputs; prepare/commit belongs to Grid's existing frame.
 */
export class RowHeightMeasurements {
    private readonly min: number;
    private readonly max: number;
    private readonly target: number;
    private readonly entries = new Map<string, RecordState>();
    private readonly epochs = new Map<object, EpochState>();
    private readonly rowEpochs = new Map<string, object>();
    private epochCapacity = 4096;
    private generation = 0;
    private mutationVersion = 0;
    private destroyed = false;
    private readonly diagnostics = new Set<string>();

    constructor(min: number, max: number, target = 2048) {
        if (
            !Number.isFinite(min) ||
            !Number.isFinite(max) ||
            min < 8 ||
            max < min ||
            !Number.isSafeInteger(target) ||
            target < 1 ||
            target > 4096
        )
            throw new Error('Invalid measurement bounds/cache capacity');
        this.min = min;
        this.max = max;
        this.target = target;
    }

    get size(): number {
        return this.entries.size;
    }

    get epochCount(): number {
        return this.epochs.size;
    }

    setEpochCapacity(capacity: number): void {
        if (
            !Number.isSafeInteger(capacity) ||
            capacity < this.target ||
            capacity > 4096 ||
            capacity < this.epochs.size
        )
            throw new Error('Invalid causal measurement capacity');
        this.epochCapacity = capacity;
    }

    isCurrent(mount: HeightMount, geometryRevision: number): boolean {
        const entry = this.entries.get(mount.key);
        return (
            !this.destroyed &&
            entry?.mount === mount &&
            entry.mounted &&
            entry.geometryRevision === geometryRevision
        );
    }

    rearm(from: number, to: number): void {
        if (from === to) return;
        for (const entry of this.entries.values())
            if (entry.mounted && entry.geometryRevision === from) entry.geometryRevision = to;
        this.mutationVersion++;
    }

    invalidate(key?: string): void {
        this.mutationVersion++;
        if (key === undefined) {
            this.entries.clear();
            this.epochs.clear();
            this.rowEpochs.clear();
            this.diagnostics.clear();
        } else {
            const token = this.rowEpochs.get(key);
            if (token) this.epochs.delete(token);
            this.rowEpochs.delete(key);
            this.entries.delete(key);
            this.diagnostics.delete(key);
        }
    }

    prepareInvalidation(keys?: ReadonlySet<string>): { assertCanCommit(): void; accept(): void } {
        const version = this.mutationVersion;
        if (keys && keys.size > 4096) throw new Error('Measurement invalidation capacity exceeded');
        const selected = keys ? [...keys] : undefined;
        let accepted = false;
        const assertCanCommit = (): void => {
            if (this.destroyed || version !== this.mutationVersion)
                throw new Error('Stale measurement invalidation');
        };
        return {
            assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                assertCanCommit();
                if (selected) for (const key of selected) this.invalidate(key);
                else this.invalidate();
                accepted = true;
            },
        };
    }

    mount(key: string, causalToken: object, geometryRevision: number): HeightMount {
        if (this.destroyed) throw new Error('Cannot mount destroyed measurements');
        let epoch = this.epochs.get(causalToken);
        if (epoch && epoch.key !== key) throw new Error('Measurement epoch belongs to another row');
        if (!epoch) {
            const old = this.rowEpochs.get(key);
            if (!old && this.epochs.size >= this.epochCapacity)
                throw new Error('Causal measurement capacity exceeded');
            if (old) this.epochs.delete(old);
            epoch = { key, commits: 0, version: 0, reported: false };
            this.epochs.set(causalToken, epoch);
            this.rowEpochs.set(key, causalToken);
        }
        const previous = this.entries.get(key);
        if (previous && previous.epoch !== epoch && this.diagnostics.delete(key))
            previous.epoch.reported = false;
        const mount = Object.freeze({ key, generation: ++this.generation });
        const height = previous?.epoch === epoch ? previous.height : undefined;
        this.entries.delete(key);
        this.entries.set(key, { mount, epoch, geometryRevision, mounted: true, height });
        this.mutationVersion++;
        this.trim();
        return mount;
    }

    unmount(mount: HeightMount): void {
        const entry = this.entries.get(mount.key);
        if (entry?.mount !== mount) return;
        entry.mounted = false;
        this.mutationVersion++;
        this.trim();
    }

    prepare(
        mount: HeightMount,
        measured: number,
        current: number,
        geometryRevision: number,
    ): {
        readonly height: number;
        readonly assertCanCommit: () => void;
        readonly commit: () => void;
    } | null {
        const entry = this.entries.get(mount.key);
        if (
            this.destroyed ||
            !entry?.mounted ||
            entry.mount !== mount ||
            entry.geometryRevision !== geometryRevision ||
            !Number.isFinite(measured) ||
            !Number.isFinite(current)
        )
            return null;
        const height = Math.min(this.max, Math.max(this.min, measured));
        if (Math.abs(height - current) <= 0.5) return null;
        const epoch = entry.epoch;
        if (epoch.commits >= 3) {
            if (!epoch.reported) {
                epoch.reported = true;
                this.diagnostics.add(mount.key);
            }
            return null;
        }
        const version = epoch.version;
        let consumed = false;
        const assertCanCommit = (): void => {
            if (
                consumed ||
                this.destroyed ||
                this.entries.get(mount.key) !== entry ||
                !entry.mounted ||
                entry.geometryRevision !== geometryRevision ||
                epoch.version !== version
            )
                throw new Error('Stale measurement correction');
        };
        return Object.freeze({
            height,
            assertCanCommit,
            commit: (): void => {
                assertCanCommit();
                consumed = true;
                epoch.version++;
                epoch.commits++;
                entry.height = height;
                this.mutationVersion++;
                this.entries.delete(mount.key);
                this.entries.set(mount.key, entry);
            },
        });
    }

    takeDiagnostics(): readonly string[] {
        const result = [...this.diagnostics];
        this.diagnostics.clear();
        return result;
    }

    destroy(): void {
        this.destroyed = true;
        this.invalidate();
    }

    private trim(): void {
        for (const [key, entry] of this.entries) {
            if (this.entries.size <= this.target) break;
            if (!entry.mounted) {
                this.entries.delete(key);
                // A queued, undelivered diagnostic retires with its LRU entry, not its causal quota.
                if (this.diagnostics.delete(key)) entry.epoch.reported = false;
            }
        }
    }
}
