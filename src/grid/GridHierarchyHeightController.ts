import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { HierarchyNodeKey } from '../data/hierarchy/HierarchyTypes';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { PreparedRowHeights } from './GridRowHeightController';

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
    private debt: { anchor: Anchor | null; fromTop: number; toTop: number } | null = null;
    private intent = 0;

    constructor(services: Readonly<Services>) {
        this.services = services;
    }

    prepare(
        next: ClientHierarchy<T> | RemoteHierarchyView<T>,
        numericGeometry?: RowGeometry,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed hierarchy heights');
        const geometry = numericGeometry ?? next.getRowGeometry();
        if (!geometry) throw new Error('Hierarchy pixel geometry is not configured');
        const captured = services.getOffsets();
        const intent = this.intent;
        const previous = this.accepted;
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
                    if (ancestor !== undefined)
                        anchor = { key: next.getDisplayNodeKey(ancestor)!, intra: 0 };
                    else {
                        anchor = null;
                        for (let index = rank + 1; index < old.dataCount; index++) {
                            const candidate = previous.getDisplayNodeKey(index)!;
                            if (this.resolve(next, candidate) !== undefined) {
                                anchor = { key: candidate, intra: 0 };
                                break;
                            }
                        }
                        if (!anchor)
                            for (let index = rank - 1; index >= 0; index--) {
                                const candidate = previous.getDisplayNodeKey(index)!;
                                if (this.resolve(next, candidate) !== undefined) {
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
            commit: (bodyHeight): void => {
                if (applied || !this.services) return;
                accept();
                applied = true;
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
    destroy(): void {
        this.cancelAnchor();
        this.accepted = null;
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
