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
    readonly geometryRevision: number;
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
    private epochs = new WeakMap<object, EpochState>();
    private generation = 0;
    private destroyed = false;
    private readonly diagnostics = new Set<string>();

    constructor(min: number, max: number, target = 2048) {
        if (
            !Number.isFinite(min) ||
            !Number.isFinite(max) ||
            min < 8 ||
            max < min ||
            !Number.isSafeInteger(target) ||
            target < 1
        )
            throw new Error('Invalid measurement bounds/cache capacity');
        this.min = min;
        this.max = max;
        this.target = target;
    }

    get size(): number {
        return this.entries.size;
    }

    mount(key: string, causalToken: object, geometryRevision: number): HeightMount {
        if (this.destroyed) throw new Error('Cannot mount destroyed measurements');
        let epoch = this.epochs.get(causalToken);
        if (epoch && epoch.key !== key) throw new Error('Measurement epoch belongs to another row');
        if (!epoch) {
            epoch = { key, commits: 0, version: 0, reported: false };
            this.epochs.set(causalToken, epoch);
        }
        const previous = this.entries.get(key);
        if (previous && previous.epoch !== epoch && this.diagnostics.delete(key))
            previous.epoch.reported = false;
        const mount = Object.freeze({ key, generation: ++this.generation });
        const height = previous?.epoch === epoch ? previous.height : undefined;
        this.entries.delete(key);
        this.entries.set(key, { mount, epoch, geometryRevision, mounted: true, height });
        this.trim();
        return mount;
    }

    unmount(mount: HeightMount): void {
        const entry = this.entries.get(mount.key);
        if (entry?.mount !== mount) return;
        entry.mounted = false;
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
        this.entries.clear();
        this.epochs = new WeakMap();
        this.diagnostics.clear();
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
