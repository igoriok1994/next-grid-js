import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import type { HierarchyHeightUpdate } from '../data/hierarchy/HierarchyIndex';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { HeightParams, RealRowParams, RowHeightOptions } from '../types/layout';
import {
    GridHierarchyHeightController,
    hierarchyFullWidthKinds,
} from './GridHierarchyHeightController.ts';
import { RowHeightPreparationError } from './GridSourceHeightController.ts';
import type { PreparedRowHeights } from './GridRowHeightController';

interface Services<T extends object> {
    readonly viewport: ViewportModel;
    /** The body row height in use; it changes when the grid is resized at runtime. */
    readonly getRowHeight: () => number;
    readonly options: Readonly<RowHeightOptions<T>>;
    readonly getFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
    /** The full-width estimate: explicit, or the body row height in use. */
    readonly getFullWidthHeight?: () => number;
    /** True when no explicit full-width estimate was given, so it follows the body row height. */
    readonly fullWidthFollowsRowHeight?: boolean;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}
interface Demand {
    readonly owner: object;
    readonly context: string;
    readonly first: number;
    readonly last: number;
}

/** Bounded callback preparation over the shared structural index; no source notification or scheduler. */
export class GridRemoteHierarchyHeightController<T extends object> {
    private services: Services<T> | null;
    private readonly anchors: GridHierarchyHeightController<T>;
    private accepted: Demand | null = null;
    private failure: { demand: Demand; error: RowHeightPreparationError } | null = null;

    constructor(services: Services<T>) {
        this.services = services;
        this.anchors = new GridHierarchyHeightController(services);
    }

    needsDemand(view: RemoteHierarchyView<T>): boolean {
        if (!this.services) return false;
        return !this.covers(this.accepted, this.demand(view));
    }

    prepare(
        view: RemoteHierarchyView<T>,
        repair = false,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed hierarchy heights');
        const demand = this.demand(view);
        const kinds = services.getFullWidth ? new Map<number, boolean>() : undefined;
        let patch: { readonly geometry: RowGeometry; readonly commit: () => void } | undefined;
        if (
            !repair &&
            (reset || !this.covers(this.accepted, demand)) &&
            (services.options.getHeight || services.getFullWidth)
        ) {
            if (!reset && this.failure && this.covers(this.failure.demand, demand))
                throw this.failure.error;
            try {
                // A row without a height of its own follows the estimate of the index, so it
                // takes a new body row height with it.
                const updates: HierarchyHeightUpdate[] = [];
                const handles = reset === true ? view.getKnownHeightHandles() : reset;
                const positions = handles ?? ranks(demand.first, demand.last);
                for (const rank of positions) {
                    const node = handles
                        ? view.getHeightNode(rank)
                        : view.getDisplayedRowNode(rank);
                    if (!node) continue;
                    const handle = handles ? rank : view.getDisplayRow(rank)!.node.handle!;
                    const address = Object.freeze({ kind: 'node' as const, key: node.key });
                    const params: Readonly<HeightParams<T>> =
                        node.kind === 'leaf' || (node.kind === 'tree' && node.hasData)
                            ? Object.freeze({
                                  kind: 'data',
                                  address,
                                  data: node.data,
                                  sourceIndex: node.sourceIndex,
                                  dataVersion: view.getSourceModel().getDataVersion(),
                              })
                            : Object.freeze({ kind: 'synthetic', address, node });
                    const fullWidth =
                        params.kind === 'data' && services.getFullWidth
                            ? services.getFullWidth(params)
                            : false;
                    if (typeof fullWidth !== 'boolean')
                        throw new Error('getFullWidth must return a boolean');
                    kinds?.set(handle, fullWidth);
                    if (fullWidth && (node.kind !== 'leaf' || !node.rowId))
                        throw new Error('Full-width source rows require stable IDs');
                    const kept =
                        fullWidth && !reset && view.getIndex().isFullWidth(handle)
                            ? view.getIndex().getRowHeight(handle)
                            : undefined;
                    const follows = services.fullWidthFollowsRowHeight === true;
                    let value: number | undefined;
                    if (!fullWidth) value = services.options.getHeight?.(params);
                    // A full-width row keeps a measured height; at the default it follows.
                    else if (kept !== undefined && !(follows && kept === services.getRowHeight()))
                        value = kept;
                    else value = follows ? undefined : services.getFullWidthHeight?.();
                    updates.push({
                        handle,
                        ...(value === undefined ? { estimate: true as const } : { height: value }),
                        ...(services.getFullWidth ? { fullWidth } : undefined),
                    });
                }
                if (view.getHeightContext() !== demand.context || !view.isCurrent())
                    throw new Error('Stale hierarchy height preparation');
                patch = view.prepareHeightPatch(updates);
            } catch (cause) {
                const error =
                    cause instanceof RowHeightPreparationError
                        ? cause
                        : new RowHeightPreparationError(cause);
                this.failure = { demand, error };
                throw error;
            }
        }
        const prepared = this.anchors.prepare(view, patch?.geometry);
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            patch?.commit();
            prepared.accept?.();
            this.accepted = { ...demand, context: view.getHeightContext(false) };
            this.failure = null;
            accepted = true;
        };
        return {
            ...prepared,
            fullWidth: kinds ? hierarchyFullWidthKinds(view, kinds) : undefined,
            accept,
            commit: (height, preserveAnchor = true): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    cancelAnchor(): void {
        this.anchors.cancelAnchor();
    }
    prepareMeasuredValues(
        view: RemoteHierarchyView<T>,
        values: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        return this.anchors.prepareMeasuredValues(view, values);
    }
    adoptBoundView(view: RemoteHierarchyView<T>): void {
        this.anchors.adoptBoundView(view);
    }
    prepareMeasuredHandles(
        view: RemoteHierarchyView<T>,
        values: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        return this.anchors.prepareMeasuredHandles(view, values);
    }
    destroy(): void {
        this.anchors.destroy();
        this.services = null;
        this.accepted = null;
        this.failure = null;
    }

    private covers(accepted: Demand | null, next: Demand): boolean {
        return (
            accepted !== null &&
            accepted.owner === next.owner &&
            accepted.context === next.context &&
            accepted.first <= next.first &&
            accepted.last >= next.last
        );
    }
    private demand(view: RemoteHierarchyView<T>): Demand {
        const services = this.services!;
        const geometry: RowGeometry = view.getRowGeometry()!;
        const snapshot = services.viewport.getSnapshot();
        let first = 0;
        let last = -1;
        if (geometry.slotCount && snapshot.height) {
            const physicalMax = Math.max(
                0,
                services.viewport.getPhysicalCanvasHeight(geometry.dataCount, geometry) -
                    snapshot.height,
            );
            const logical = physicalMax
                ? Math.min(1, services.getOffsets().scrollTop / physicalMax) *
                  Math.max(0, geometry.totalHeight - snapshot.height)
                : 0;
            first = Math.max(
                0,
                (geometry.slotAt(logical) ?? geometry.slotCount - 1) -
                    services.viewport.getRowOverscan(),
            );
            last = Math.min(
                geometry.slotCount - 1,
                first +
                    Math.min(
                        4096,
                        services.viewport.getRequiredRowCapacityFor(snapshot.height, geometry),
                    ) -
                    1,
            );
        }
        return { owner: view.getHeightOwner(), context: view.getHeightContext(), first, last };
    }
}

function* ranks(first: number, last: number): IterableIterator<number> {
    for (let rank = first; rank <= last; rank++) yield rank;
}
