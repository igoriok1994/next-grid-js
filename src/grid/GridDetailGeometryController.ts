import type { PreparedRowHeights } from './GridRowHeightController';
import type { RowGeometry } from '../rendering/RowGeometry';
import { DetailRowGeometry } from '../rendering/DetailRowGeometry.ts';
import type { ViewportModel } from '../rendering/ViewportModel';

export interface DetailPlacement {
    readonly key: string;
    readonly rank: number;
}

export interface DetailGeometryOptions {
    readonly repair?: boolean;
    readonly corrections?: ReadonlyMap<string, number>;
    readonly reset?: true | ReadonlySet<string>;
    readonly capacity?: number;
    readonly mounted?: ReadonlySet<string>;
    readonly anchor?: Readonly<{ rank: number; detail: boolean; intra: number }> | null;
}

interface Services {
    readonly viewport: ViewportModel;
    readonly estimate: number;
    readonly min: number;
    readonly max: number;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}

/** Scalar detail overlay only: no payloads, source resolvers, DOM or scheduler. */
export class GridDetailGeometryController {
    private services: Readonly<Services> | null;
    private owner: string | null = null;
    private heights = new Map<string, number>();
    private geometry: RowGeometry | null = null;
    private revision = 0;
    private anchorDebt: Readonly<{
        owner: string;
        anchor: DetailGeometryOptions['anchor'];
        fromTop: number;
        toTop: number;
    }> | null = null;

    constructor(services: Readonly<Services>) {
        if (
            ![services.estimate, services.min, services.max].every(Number.isFinite) ||
            services.estimate < services.min ||
            services.estimate > services.max ||
            services.min < 8 ||
            services.max < services.min
        )
            throw new Error('Invalid detail geometry bounds/estimate');
        this.services = services;
    }

    getGeometry(): RowGeometry | null {
        return this.geometry;
    }
    getCachedHeightCount(): number {
        return this.heights.size;
    }

    prepare(
        base: Readonly<PreparedRowHeights>,
        placements: readonly Readonly<DetailPlacement>[],
        owner: string,
        options: Readonly<DetailGeometryOptions> = {},
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed detail geometry');
        const captured = services.getOffsets();
        const debt = this.anchorDebt;
        const repairDebt =
            options.repair &&
            debt?.owner === owner &&
            (captured.scrollTop === debt.fromTop || captured.scrollTop === debt.toTop)
                ? debt
                : null;
        // A repair must retain intent from before accepted geometry changed.
        if (repairDebt) options = { ...options, anchor: repairDebt.anchor };
        if (
            options.anchor === undefined &&
            this.geometry &&
            this.owner === owner &&
            this.geometry.dataCount
        ) {
            const previous = this.geometry;
            const top = services.viewport.getVerticalScrollState(
                previous.dataCount,
                previous,
            ).logicalScrollTop;
            const slot = previous.slotAt(top) ?? previous.slotCount - 1;
            const rank = previous.dataRankOf(slot);
            options = {
                ...options,
                anchor: {
                    rank,
                    detail:
                        previous instanceof DetailRowGeometry &&
                        previous.detailSlotOfDataRank(rank) === slot,
                    intra: Math.max(0, top - previous.offsetOf(slot)),
                },
            };
        }
        if (!owner) throw new Error('Detail geometry requires a source owner');
        if (
            options.anchor &&
            (!Number.isSafeInteger(options.anchor.rank) ||
                options.anchor.rank < 0 ||
                !Number.isFinite(options.anchor.intra) ||
                options.anchor.intra < 0 ||
                typeof options.anchor.detail !== 'boolean')
        )
            throw new Error('Invalid detail layout anchor');
        const version = this.revision;
        const ordered = placements
            .map((entry) => Object.freeze({ key: entry.key, rank: entry.rank }))
            .sort((a, b) => a.rank - b.rank);
        const keys = new Set<string>();
        let previousRank = -1;
        for (const entry of ordered) {
            if (!entry.key || keys.has(entry.key) || entry.rank === previousRank)
                throw new Error('Duplicate or empty detail placement');
            if (
                !Number.isSafeInteger(entry.rank) ||
                entry.rank < 0 ||
                entry.rank >= base.geometry.dataCount
            )
                throw new Error('Detail master rank is outside body geometry');
            keys.add(entry.key);
            previousRank = entry.rank;
        }
        const heights = owner === this.owner ? new Map(this.heights) : new Map<string, number>();
        if (options.reset === true) heights.clear();
        else if (options.reset) for (const key of options.reset) heights.delete(key);
        for (const [key, height] of options.corrections ?? []) {
            if (
                !keys.has(key) ||
                !Number.isFinite(height) ||
                height < services.min ||
                height > services.max
            )
                throw new Error('Invalid detail height correction');
            heights.delete(key);
            heights.set(key, height);
        }
        const capacity = options.capacity ?? Math.max(2048, options.mounted?.size ?? 0);
        if (
            !Number.isSafeInteger(capacity) ||
            capacity < 1 ||
            capacity > 4096 ||
            (options.mounted?.size ?? 0) > capacity
        )
            throw new Error('Invalid detail height cache capacity');
        for (const key of heights.keys()) {
            if (heights.size <= capacity) break;
            if (!options.mounted?.has(key)) heights.delete(key);
        }
        if (heights.size > capacity) throw new Error('Mounted detail height capacity exceeded');
        const ranks = ordered.map((entry) => entry.rank);
        const values = ordered.map((entry) => heights.get(entry.key) ?? services.estimate);
        const revision = Math.max(version + 1, base.geometry.revision);
        // An empty overlay still carries the monotonic revision so cached geometry cannot be revived.
        const compose = (body: RowGeometry): RowGeometry =>
            ordered.length || body.revision < revision
                ? new DetailRowGeometry(body, ranks, values, revision)
                : body;
        const geometry = compose(base.geometry);
        let committedGeometry: RowGeometry | null = null;
        let applied = false;
        let writtenTop: number | null = null;
        const assertCanCommit = (): void => {
            if (!this.services || (!committedGeometry && this.revision !== version))
                throw new Error('Stale detail geometry candidate');
            if (!committedGeometry) base.assertCanCommit?.();
        };
        const accept = (): void => {
            if (committedGeometry) return;
            assertCanCommit();
            base.accept?.();
            committedGeometry = compose(base.getCommittedGeometry?.() ?? base.geometry);
            this.owner = owner;
            this.heights = heights;
            this.geometry = committedGeometry;
            this.revision = revision;
            if (!repairDebt) this.anchorDebt = null;
        };
        return {
            geometry,
            fullWidth: base.fullWidth,
            assertCanCommit,
            accept,
            getCommittedGeometry: (): RowGeometry => {
                if (!committedGeometry) throw new Error('Detail geometry is not published');
                return committedGeometry;
            },
            commit: (height, preserveAnchor = true): void => {
                if (applied || !this.services) return;
                accept();
                const ownsAnchor = preserveAnchor && options.anchor !== undefined;
                base.commit(height, preserveAnchor && !ownsAnchor);
                if (!ownsAnchor) {
                    this.anchorDebt = null;
                    applied = true;
                    return;
                }
                const current = services.getOffsets();
                if (current.scrollTop !== captured.scrollTop && current.scrollTop !== writtenTop) {
                    this.anchorDebt = null;
                    applied = true;
                    return;
                }
                const projection = committedGeometry!;
                const anchor = options.anchor;
                let target = 0;
                if (anchor && projection.dataCount) {
                    const rank = Math.min(projection.dataCount - 1, Math.max(0, anchor.rank));
                    const detail =
                        anchor.detail && projection instanceof DetailRowGeometry
                            ? projection.detailSlotOfDataRank(rank)
                            : undefined;
                    const slot = detail ?? projection.slotOfDataRank(rank)!;
                    const intra = anchor.detail && detail === undefined ? 0 : anchor.intra;
                    target =
                        projection.offsetOf(slot) +
                        Math.max(0, Math.min(intra, projection.heightOf(slot) - 0.001));
                }
                services.viewport.update({
                    ...services.viewport.getSnapshot(),
                    height,
                    scrollTop: current.scrollTop,
                });
                writtenTop = services.viewport.getPhysicalScrollTop(target, projection.dataCount);
                this.anchorDebt = { owner, anchor, fromTop: captured.scrollTop, toTop: writtenTop };
                services.writeOffsets(current.scrollLeft, writtenTop);
                this.anchorDebt = null;
                applied = true;
            },
        };
    }

    destroy(): void {
        this.services = null;
        this.owner = null;
        this.heights.clear();
        this.geometry = null;
        this.anchorDebt = null;
        this.revision++;
    }
}
