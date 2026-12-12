import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { HierarchyNodeKey } from '../data/hierarchy/HierarchyTypes';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { PreparedRowHeights } from './GridRowHeightController';
import type { PreparedFullWidthKinds } from './GridCommandContext';

/** Prepared scalar flags over the existing index; remote iteration visits known metadata only. */
export function hierarchyFullWidthKinds<T extends object>(
    view: ClientHierarchy<T> | RemoteHierarchyView<T>,
    overrides?: ReadonlyMap<number, boolean>,
): Readonly<PreparedFullWidthKinds> {
    const index = view.getIndex();
    const page = view.getPagination();
    const start = page.enabled ? page.page * page.pageSize : 0;
    const count = view.getCounts().pageNodes;
    const has = (rank: number): boolean => {
        if (!Number.isSafeInteger(rank) || rank < 0 || rank >= count) return false;
        const node = index.getAt(start + rank);
        return (
            node !== undefined &&
            node.kind !== 'sparse' &&
            (overrides?.get(node.handle) ?? index.isFullWidth(node.handle))
        );
    };
    return {
        has,
        sourceIndices: {
            *[Symbol.iterator](): IterableIterator<number> {
                const handles =
                    'getKnownHeightHandles' in view
                        ? view.getKnownHeightHandles()
                        : view.getBuildContext().sourceLeaves;
                for (const handle of handles) {
                    if (!(overrides?.get(handle) ?? index.isFullWidth(handle))) continue;
                    const source = view.getHeightSourceIndex(handle);
                    if (source !== undefined) yield source;
                }
            },
        },
        ranks: {
            *[Symbol.iterator](): IterableIterator<number> {
                if ('getKnownHeightHandles' in view) {
                    for (const handle of view.getKnownHeightHandles()) {
                        const rank = index.getRank(handle);
                        if (rank !== undefined && has(rank - start)) yield rank - start;
                    }
                } else for (let rank = 0; rank < count; rank++) if (has(rank)) yield rank;
            },
        },
    };
}

interface Services {
    readonly viewport: ViewportModel;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}
interface Anchor {
    readonly key: Readonly<HierarchyNodeKey>;
    readonly intra: number;
}

/** Pixel publication/anchor participant only; source callbacks and index commits stay with hierarchy. */
export class GridHierarchyHeightController<T extends object> {
    private services: Readonly<Services> | null;
    private accepted: ClientHierarchy<T> | RemoteHierarchyView<T> | null = null;
    private acceptedOwner: object | null = null;
    private debt: { anchor: Anchor | null; fromTop: number; toTop: number } | null = null;
    private intent = 0;

    constructor(services: Readonly<Services>) {
        this.services = services;
    }

    prepare(
        next: ClientHierarchy<T> | RemoteHierarchyView<T>,
        numericGeometry?: RowGeometry,
        baseline?: ClientHierarchy<T> | RemoteHierarchyView<T>,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed hierarchy heights');
        const geometry = numericGeometry ?? next.getRowGeometry();
        if (!geometry) throw new Error('Hierarchy pixel geometry is not configured');
        const captured = services.getOffsets();
        const intent = this.intent;
        const previous = baseline ?? this.accepted;
        let anchor: Anchor | null = null;
        let target: number | null = null;
        const page = next.getPagination();
        const previousPage = previous?.isCurrent() ? previous.getPagination() : null;
        const samePage =
            !previousPage ||
            (page.enabled === previousPage.enabled &&
                page.page === previousPage.page &&
                page.pageSize === previousPage.pageSize);
        if (
            samePage &&
            this.debt &&
            (captured.scrollTop === this.debt.fromTop || captured.scrollTop === this.debt.toTop)
        ) {
            anchor = this.debt.anchor;
            if (!anchor) target = 0;
        } else if (samePage && previous?.isCurrent() && captured.scrollTop > 0) {
            const old = previous.getRowGeometry()!;
            const height = services.viewport.getSnapshot().height;
            const physicalMax = Math.max(
                0,
                services.viewport.getPhysicalCanvasHeight(old.dataCount, old) - height,
            );
            const logical =
                physicalMax === 0
                    ? 0
                    : (Math.min(captured.scrollTop, physicalMax) / physicalMax) *
                      Math.max(0, old.totalHeight - height);
            const rank = old.slotAt(logical);
            const key = rank === null ? undefined : previous.getDisplayNodeKey(rank);
            if (key && rank !== null) {
                anchor = { key, intra: logical - old.offsetOf(rank) };
                if (this.resolve(next, key) === undefined) {
                    const ancestor = this.resolve(next, key, true);
                    const ancestorKey =
                        ancestor === undefined ? undefined : next.getDisplayNodeKey(ancestor);
                    if (ancestorKey) anchor = { key: ancestorKey, intra: 0 };
                    else {
                        anchor = null;
                        for (let index = rank + 1; index < old.dataCount; index++) {
                            // A server row that is not loaded has no key to look for.
                            const candidate = previous.getDisplayNodeKey(index);
                            if (candidate && this.resolve(next, candidate) !== undefined) {
                                anchor = { key: candidate, intra: 0 };
                                break;
                            }
                        }
                        if (!anchor)
                            for (let index = rank - 1; index >= 0; index--) {
                                const candidate = previous.getDisplayNodeKey(index);
                                if (candidate && this.resolve(next, candidate) !== undefined) {
                                    anchor = { key: candidate, intra: 0 };
                                    break;
                                }
                            }
                        if (!anchor) target = 0;
                    }
                }
            }
        }
        if (anchor) {
            const rank = this.resolve(next, anchor.key);
            if (rank === undefined) {
                anchor = null;
                target = 0;
            } else {
                const start = geometry.offsetOf(rank);
                const end =
                    rank + 1 < geometry.slotCount
                        ? geometry.offsetOf(rank + 1)
                        : geometry.totalHeight;
                target = Math.min(
                    start + anchor.intra,
                    Math.max(start, end - end * (Number.EPSILON / 2)),
                );
            }
        }
        let accepted = false;
        let applied = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            accepted = true;
            this.accepted = next;
            this.acceptedOwner =
                'getHeightOwner' in next ? next.getHeightOwner() : next.getSourceModel();
            this.debt =
                target === null || this.intent !== intent
                    ? null
                    : { anchor, fromTop: captured.scrollTop, toTop: captured.scrollTop };
        };
        return {
            geometry,
            accept,
            getCommittedGeometry: (): RowGeometry => {
                if (!this.services) throw new Error('Cannot publish destroyed hierarchy heights');
                return numericGeometry ?? next.getRowGeometry()!;
            },
            commit: (bodyHeight, preserveAnchor = true): void => {
                if (applied || !this.services) return;
                accept();
                applied = true;
                if (!preserveAnchor) {
                    this.debt = null;
                    return;
                }
                const current = services.getOffsets();
                if (
                    target === null ||
                    this.intent !== intent ||
                    current.scrollTop !== captured.scrollTop
                ) {
                    this.debt = null;
                    return;
                }
                services.viewport.update({
                    ...services.viewport.getSnapshot(),
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                const physical = services.viewport.getPhysicalScrollTop(target, geometry.dataCount);
                if (this.debt) this.debt.toTop = physical;
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    cancelAnchor(): void {
        this.debt = null;
        this.intent++;
    }
    /** Reacquire a remote read view after a height-only commit, preserving presentation debt. */
    adoptBoundView(next: RemoteHierarchyView<T>): void {
        if (
            this.accepted &&
            !this.accepted.isCurrent() &&
            this.acceptedOwner === next.getHeightOwner() &&
            next.isCurrent()
        )
            this.accepted = next;
    }

    prepareMeasuredValues(
        next: ClientHierarchy<T> | RemoteHierarchyView<T>,
        values: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        const handles = new Map<number, number>();
        for (const [rank, height] of values) {
            const row = next.getDisplayRow(rank);
            if (!row || row.node.kind === 'sparse' || !next.getIndex().isFullWidth(row.node.handle))
                throw new Error('Stale measured hierarchy row');
            handles.set(row.node.handle, height);
        }
        return this.prepareMeasuredHandles(next, handles);
    }

    prepareMeasuredHandles(
        next: ClientHierarchy<T> | RemoteHierarchyView<T>,
        values: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        const updates = [...values].map(([handle, height]) => {
            if (!next.getIndex().isFullWidth(handle))
                throw new Error('Stale measured hierarchy handle');
            return { handle, height };
        });
        const patch = next.prepareHeightPatch(updates);
        const anchor = this.prepare(next, patch.geometry, next);
        let accepted = false;
        const assertCanCommit = (): void => {
            if (!this.services || !next.isCurrent())
                throw new Error('Stale measured hierarchy owner');
            patch.assertCanCommit();
        };
        const accept = (): void => {
            if (accepted) return;
            assertCanCommit();
            patch.commit();
            anchor.accept?.();
            accepted = true;
        };
        return {
            ...anchor,
            getCommittedGeometry: patch.getCommittedGeometry,
            assertCanCommit,
            accept,
            commit: (height, preserveAnchor = true): void => {
                accept();
                anchor.commit(height, preserveAnchor);
            },
        };
    }
    destroy(): void {
        this.cancelAnchor();
        this.accepted = null;
        this.acceptedOwner = null;
        this.services = null;
    }

    private resolve(
        next: ClientHierarchy<T> | RemoteHierarchyView<T>,
        key: Readonly<HierarchyNodeKey>,
        ancestor = false,
    ): number | undefined {
        const state = next.getState();
        if (
            state.mode !== key.mode ||
            state.columns.length !== key.columns.length ||
            !state.columns.every((id, index) => id === key.columns[index])
        )
            return undefined;
        if (
            key.kind === 'data' &&
            key.dataIdentity.kind === 'source' &&
            key.dataIdentity.dataEpoch !== next.getIdentity().getDataEpoch()
        ) {
            if (!ancestor) return undefined;
            return next.getNearestVisibleAncestorIndex({
                mode: 'group',
                kind: 'branch',
                columns: key.columns,
                path: key.path,
            });
        }
        return ancestor ? next.getNearestVisibleAncestorIndex(key) : next.getNodeDisplayIndex(key);
    }
}
