import { RowHeightIndex } from '../model/RowHeightIndex.ts';
import type { RowGeometry } from '../rendering/RowGeometry';
import type {
    DataRowHeightParams,
    RowHeightBounds,
    RowHeightOptions,
    RowHeightAddress,
    RealRowParams,
} from '../types/layout';
import type { ViewportModel } from '../rendering/ViewportModel';
import type { IndexRange } from '../types';
import type { RowHeightMeasurements, HeightMount } from '../rendering/RowHeightMeasurements';
import type { ClientHierarchy } from '../data/hierarchy/ClientHierarchy';
import type { HierarchyAddressView } from '../data/hierarchy/HierarchyView';
import {
    GridHierarchyHeightController,
    hierarchyFullWidthKinds,
} from './GridHierarchyHeightController.ts';
import type { GridRemoteHierarchyHeightController } from './GridRemoteHierarchyHeightController';
import { missingRemoteModule } from './RemoteAbsence.ts';
import type { RemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyView';
import { GridSourceHeightController, type SourceHeightView } from './GridSourceHeightController.ts';
import type {
    FullWidthRowDescriptor,
    MeasuredHeightInput,
    MeasuredRowOwner,
} from './GridRowContentController';
import { isRemoteHierarchyView } from '../data/hierarchy/RemoteHierarchyKind.ts';

export interface PreparedRowHeights {
    readonly geometry: RowGeometry;
    readonly detailOverlay?: true;
    readonly detailChange?: import('./GridDetailController').PreparedDetailChange | null;
    readonly fullWidth?: Readonly<import('./GridCommandContext').PreparedFullWidthKinds>;
    readonly assertCanCommit?: () => void;
    readonly accept?: () => void;
    readonly getCommittedGeometry?: () => RowGeometry;
    readonly commit: (bodyHeight: number, preserveAnchor?: boolean) => void;
}

export interface PreparedHeightReset {
    readonly heights: ReadonlyMap<number, number>;
    readonly fullWidth?: ReadonlyMap<number, boolean>;
    readonly reserveKeys?: ReadonlySet<string>;
    readonly sourceIndices?: ReadonlySet<number>;
}

interface HeightServices<T extends object> {
    readonly viewport: ViewportModel;
    /** The body row height in use; it changes when the grid is resized at runtime. */
    readonly getRowHeight: () => number;
    readonly bounds: Readonly<Required<RowHeightBounds>>;
    readonly options: Readonly<RowHeightOptions<T>>;
    readonly getContext?: () => string;
    readonly getContentContext?: () => string;
    readonly getContentRows?: () => ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>;
    readonly getHierarchy?: () => ClientHierarchy<T> | RemoteHierarchyView<T> | null;
    readonly getMeasurementCapacity?: () => number;
    readonly getFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
    /** The full-width estimate: explicit, or the body row height in use. */
    readonly getFullWidthHeight?: () => number;
    /** True when no explicit full-width estimate was given, so it follows the body row height. */
    readonly fullWidthFollowsRowHeight?: boolean;
    readonly getKey?: (params: Readonly<DataRowHeightParams<T>>) => unknown;
    readonly getOffsets: () => Readonly<{ scrollTop: number; scrollLeft: number }>;
    readonly writeOffsets: (left: number, top: number) => void;
}

interface HeightAnchor {
    readonly key: unknown;
    readonly intra: number;
}

interface AcceptedFlatHeights {
    geometry: RowGeometry;
    base: RowHeightIndex;
    keys: readonly unknown[];
    context?: string;
    readonly sourceOwner?: object;
    readonly sourceVersion?: number;
    readonly reserves?: ReadonlyMap<string, Readonly<{ height: number; rank?: number }>>;
}

interface ResolvedMeasurement {
    readonly mount: HeightMount;
    readonly rank: number;
    readonly measured: number;
    readonly current: number;
    readonly geometryRevision: number;
}

/** Prepared client geometry and anchor metadata; owns no DOM or scheduler. */
export class GridRowHeightController<T extends object> {
    private services: Readonly<HeightServices<T>> | null;
    private accepted: AcceptedFlatHeights | null = null;
    private debt: {
        anchor: HeightAnchor | null;
        fromTop: number;
        toTop: number;
        logicalTop?: number;
    } | null = null;
    private fullWidthRows: ReadonlySet<number> = new Set();
    private fullWidthRead: ((index: number) => Readonly<DataRowHeightParams<T>>) | null = null;
    private fullWidthVersion = 0;
    private hierarchy: GridHierarchyHeightController<T> | null = null;
    private source: GridSourceHeightController<T> | null = null;
    private remoteHierarchy: GridRemoteHierarchyHeightController<T> | null = null;

    private readonly RemoteHeights: typeof GridRemoteHierarchyHeightController | undefined;
    /** `remoteHeights` comes from the remote module: only server hierarchy rows need it. */
    constructor(
        services: Readonly<HeightServices<T>>,
        remoteHeights?: typeof GridRemoteHierarchyHeightController,
    ) {
        this.services = services;
        this.RemoteHeights = remoteHeights;
    }

    /** Numerical consumer only: DOM measurement and mount tokens are owned by the layout code. */
    prepareMeasuredHeight(
        measurements: RowHeightMeasurements,
        mount: HeightMount,
        rank: number,
        measured: number,
        revision: number,
        binding: Readonly<{ key: unknown; context?: string }>,
    ): PreparedRowHeights | null {
        const previous = this.accepted;
        const services = this.services;
        if (
            !services ||
            !previous ||
            previous.geometry.revision !== revision ||
            previous.keys[rank] !== binding.key ||
            previous.context !== binding.context ||
            !Number.isSafeInteger(rank) ||
            rank < 0 ||
            rank >= previous.base.slotCount ||
            (services.getContext && previous.context !== services.getContext())
        )
            return null;
        const assertCurrent = (): void => {
            if (
                this.accepted !== previous ||
                !this.services ||
                (services.getContext && previous.context !== services.getContext())
            )
                throw new Error('Stale measured geometry');
        };
        return this.prepareResolvedMeasurements(
            measurements,
            [
                {
                    mount,
                    rank,
                    measured,
                    geometryRevision: revision,
                    current: previous.base.heightOf(rank),
                },
            ],
            assertCurrent,
            (values) => this.prepareFlatCorrections(previous, values),
        );
    }

    prepareMeasuredHeights(
        measurements: RowHeightMeasurements,
        inputs: readonly Readonly<MeasuredHeightInput>[],
    ): PreparedRowHeights | null {
        const services = this.services;
        const previous = this.accepted;
        const source = this.source;
        const hierarchy = services?.getHierarchy?.();
        const rows = services?.getContentRows?.();
        const context = services?.getContentContext?.();
        if (!services || !rows || context === undefined || (hierarchy && !hierarchy.isCurrent()))
            return null;
        const geometry = source
            ? source.getMeasurementGeometry()
            : hierarchy
              ? hierarchy.getRowGeometry()
              : previous?.geometry;
        if (!geometry) return null;
        if (inputs.length > 4096) throw new Error('Measurement input capacity exceeded');
        const resolved: ResolvedMeasurement[] = [];
        for (const input of inputs) {
            const row = rows.get(input.displayIndex);
            if (
                !row ||
                row.key !== input.key ||
                row.bindingContext !== input.context ||
                input.context !== context ||
                JSON.stringify(row.address) !== JSON.stringify(input.address) ||
                input.geometryRevision !== geometry.revision ||
                !measurements.isCurrent(input.mount, input.geometryRevision) ||
                input.mount.key !== input.key
            )
                continue;
            const rank = input.displayIndex;
            if (source) {
                if (!source.ownsMeasuredRow(input.address, rank, row.params.sourceIndex)) continue;
            } else if (hierarchy) {
                if (
                    !('kind' in input.address) ||
                    input.address.kind !== 'node' ||
                    hierarchy.getNodeDisplayIndex(input.address.key) !== rank
                )
                    continue;
                const node = hierarchy.getDisplayRow(rank)?.node;
                if (
                    !node ||
                    node.kind === 'sparse' ||
                    !hierarchy.getIndex().isFullWidth(node.handle)
                )
                    continue;
            } else {
                if (!previous || rank >= previous.base.slotCount) continue;
                const key = previous.keys[rank];
                if (
                    'rowId' in input.address
                        ? key !== input.address.rowId
                        : input.address.kind !== 'source' ||
                          input.address.sourceIndex !== row.params.sourceIndex ||
                          (services.getKey === undefined && key !== row.params.data)
                )
                    continue;
            }
            const slot = geometry.slotOfDataRank(rank);
            if (slot === undefined) continue;
            resolved.push({ ...input, rank, current: geometry.heightOf(slot) });
        }
        const assertCurrent = (): void => {
            if (
                !this.services ||
                services.getContentRows?.() !== rows ||
                services.getContentContext?.() !== context
            )
                throw new Error('Stale measured binding');
            if (
                source
                    ? this.source !== source || source.getMeasurementGeometry() !== geometry
                    : hierarchy
                      ? services.getHierarchy?.() !== hierarchy ||
                        !hierarchy.isCurrent() ||
                        hierarchy.getRowGeometry() !== geometry
                      : this.accepted !== previous
            )
                throw new Error('Stale measured geometry');
        };
        return this.prepareResolvedMeasurements(measurements, resolved, assertCurrent, (values) => {
            if (source)
                return source.prepareMeasuredValues(
                    values,
                    services.getMeasurementCapacity?.() ?? 2048,
                );
            if (isRemoteHierarchyView(hierarchy))
                return this.remoteHierarchy!.prepareMeasuredValues(hierarchy, values);
            if (hierarchy) return this.hierarchy!.prepareMeasuredValues(hierarchy, values);
            return this.prepareFlatCorrections(previous!, values);
        });
    }

    private prepareFlatCorrections(
        previous: AcceptedFlatHeights,
        values: ReadonlyMap<number, number>,
    ): PreparedRowHeights {
        let reserves = previous.reserves;
        if (this.services?.getFullWidth) {
            const rows = this.services.getContentRows?.();
            const next = new Map(reserves);
            for (const [rank, height] of values) {
                if (!this.fullWidthRows.has(rank)) continue;
                const key = previous.keys[rank];
                const address = rows?.get(rank)?.address;
                const scalarKey =
                    typeof key === 'string'
                        ? JSON.stringify(['row', key])
                        : address && 'kind' in address && address.kind === 'source'
                          ? JSON.stringify(['source', address.sourceIndex])
                          : undefined;
                if (scalarKey) next.set(scalarKey, { height, rank });
            }
            if (next.size > (this.services.getMeasurementCapacity?.() ?? 2048))
                throw new Error('Owned measurement reserve capacity exceeded');
            reserves = next;
        }
        return this.prepare(
            previous.base.slotCount,
            (): never => {
                throw new Error('Measured geometry must not reread source data');
            },
            new Set(values.keys()),
            values,
            undefined,
            reserves,
            previous.sourceOwner,
        );
    }

    private prepareResolvedMeasurements(
        measurements: RowHeightMeasurements,
        inputs: readonly ResolvedMeasurement[],
        assertCurrent: () => void,
        preparePixels: (values: ReadonlyMap<number, number>) => PreparedRowHeights,
    ): PreparedRowHeights | null {
        const latest = new Map<string, ResolvedMeasurement>();
        for (const input of inputs)
            if (measurements.isCurrent(input.mount, input.geometryRevision))
                latest.set(input.mount.key, input);
        const values = new Map<number, number>();
        const proposals: NonNullable<ReturnType<RowHeightMeasurements['prepare']>>[] = [];
        for (const input of latest.values()) {
            const correction = measurements.prepare(
                input.mount,
                input.measured,
                input.current,
                input.geometryRevision,
            );
            if (!correction) continue;
            values.set(input.rank, correction.height);
            proposals.push(correction);
        }
        if (!values.size) return null;
        assertCurrent();
        const prepared = preparePixels(values);
        let accepted = false;
        const assertCanCommit = (): void => {
            assertCurrent();
            prepared.assertCanCommit?.();
            for (const proposal of proposals) proposal.assertCanCommit();
        };
        const accept = (): void => {
            if (accepted) return;
            assertCanCommit();
            prepared.accept?.();
            for (const proposal of proposals) proposal.commit();
            measurements.rearm(
                latest.values().next().value!.geometryRevision,
                prepared.geometry.revision,
            );
            accepted = true;
        };
        return {
            ...prepared,
            assertCanCommit,
            accept,
            commit: (height, preserveAnchor = true): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    prepareKnownReset(
        indices: Iterable<number>,
        read: (index: number) => Readonly<DataRowHeightParams<T>> | undefined,
        resolve: (index: number) => number | undefined,
        fallback: (index: number, rank: number | undefined, data: T) => Readonly<RowHeightAddress>,
    ): PreparedHeightReset {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed row heights');
        const values = new Map<number, number>();
        const fullWidthValues = services.getFullWidth ? new Map<number, boolean>() : undefined;
        const reserveKeys = this.accepted?.reserves?.size ? new Set<string>() : undefined;
        if (!services.options.getHeight && !services.getFullWidth) return { heights: values };
        for (const sourceIndex of indices) {
            const params = read(sourceIndex);
            if (!params) continue;
            const rank = resolve(sourceIndex);
            const key = services.getKey?.(params);
            const reserveKey = reserveKeys
                ? JSON.stringify(typeof key === 'string' ? ['row', key] : ['source', sourceIndex])
                : undefined;
            if (reserveKey && this.accepted?.reserves?.has(reserveKey))
                reserveKeys?.add(reserveKey);
            const address =
                typeof key === 'string'
                    ? Object.freeze({ rowId: key })
                    : fallback(sourceIndex, rank, params.data);
            const fullWidth = services.getFullWidth
                ? services.getFullWidth(Object.freeze({ ...params, address }))
                : false;
            if (typeof fullWidth !== 'boolean')
                throw new Error('getFullWidth must return a boolean');
            let value: number | undefined;
            if (fullWidth) value = services.getFullWidthHeight?.();
            else {
                value = services.options.getHeight?.(Object.freeze({ ...params, address }));
            }
            const height = value === undefined ? services.getRowHeight() : value;
            if (
                !Number.isFinite(height) ||
                height < services.bounds.minHeight ||
                height > services.bounds.maxHeight
            )
                throw new Error('Row height is outside configured bounds');
            if (rank !== undefined) {
                values.set(rank, height);
                fullWidthValues?.set(rank, fullWidth);
            }
        }
        return { heights: values, fullWidth: fullWidthValues, reserveKeys };
    }

    invalidateFullWidthReserves(keys: ReadonlySet<string> | undefined): void {
        const accepted = this.accepted;
        if (!accepted?.reserves || !keys?.size) return;
        const reserves = new Map(accepted.reserves);
        for (const key of keys) reserves.delete(key);
        this.accepted = { ...accepted, reserves: reserves.size ? reserves : undefined };
    }

    prepareRepair(count: number): PreparedRowHeights | null {
        const services = this.services;
        const accepted = this.accepted;
        if (
            !services ||
            !accepted ||
            accepted.base.slotCount !== count ||
            (services.getContext && accepted.context !== services.getContext())
        )
            return null;
        const captured = services.getOffsets();
        const debt = this.debt;
        const target =
            debt && (captured.scrollTop === debt.fromTop || captured.scrollTop === debt.toTop)
                ? debt.logicalTop
                : undefined;
        return {
            geometry: accepted.geometry,
            commit: (bodyHeight, preserveAnchor = true): void => {
                if (!preserveAnchor) {
                    this.debt = null;
                    return;
                }
                if (!this.services || target === undefined) return;
                const current = services.getOffsets();
                if (current.scrollTop !== captured.scrollTop) {
                    this.debt = null;
                    return;
                }
                services.viewport.update({
                    ...services.viewport.getSnapshot(),
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                const physical = services.viewport.getPhysicalScrollTop(target, count);
                if (this.debt) this.debt.toTop = physical;
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    needsSourceDemand(view: SourceHeightView<T>, count: number): boolean {
        return this.source?.needsDemand(view, count) ?? true;
    }
    needsRemoteHierarchyDemand(view: RemoteHierarchyView<T>): boolean {
        return this.remoteHierarchy?.needsDemand(view) ?? true;
    }
    prepareRemoteHierarchy(
        view: RemoteHierarchyView<T>,
        repair = false,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        if (!this.RemoteHeights) throw missingRemoteModule();
        this.remoteHierarchy ??= new this.RemoteHeights(this.services);
        const prepared = this.remoteHierarchy.prepare(view, repair, reset);
        return {
            ...prepared,
            accept: (): void => {
                prepared.accept?.();
                this.source?.destroy();
                this.source = null;
                this.hierarchy?.destroy();
                this.hierarchy = null;
                this.accepted = null;
                this.debt = null;
                if (this.fullWidthRead) {
                    this.fullWidthRead = null;
                    this.fullWidthRows = new Set();
                    this.fullWidthVersion++;
                }
            },
        };
    }

    getKnownSourceIndices(model: import('../model/RowModel').SourceRowModel<T>): Iterable<number> {
        return this.source?.getKnownSourceIndices(model) ?? [];
    }
    getSourceHeightCounts(): Readonly<{ ordinary: number; reserved: number }> {
        return this.source?.getNumericCounts() ?? { ordinary: 0, reserved: 0 };
    }
    getMeasurementGeometry(count: number): RowGeometry | null {
        const geometry =
            this.source?.getMeasurementGeometry() ??
            this.services?.getHierarchy?.()?.getRowGeometry() ??
            this.accepted?.geometry;
        return geometry?.dataCount === count ? geometry : null;
    }

    prepareFullWidthMeasurementReset(
        owners: readonly Readonly<MeasuredRowOwner>[] = [],
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot reset destroyed full-width heights');
        if (this.source) return this.source.prepareFullWidthMeasurementReset();
        const hierarchy = services.getHierarchy?.();
        if (hierarchy) {
            if (owners.length > (services.getMeasurementCapacity?.() ?? 2048))
                throw new Error('Hierarchy metric reset capacity exceeded');
            const values = new Map<number, number>();
            const identity = hierarchy.getIdentity();
            for (const owner of owners) {
                if (
                    owner.rowId !== undefined &&
                    identity.isStable() &&
                    isRemoteHierarchyView(hierarchy)
                ) {
                    const handle = hierarchy.getHeightHandleByRowId(owner.rowId);
                    if (handle !== undefined && hierarchy.getIndex().isFullWidth(handle))
                        values.set(
                            handle,
                            services.getFullWidthHeight?.() ?? services.getRowHeight(),
                        );
                    continue;
                }
                const index =
                    owner.rowId !== undefined && identity.isStable()
                        ? identity.getSourceIndexById(owner.rowId)
                        : owner.sourceEpoch === identity.getDataEpoch()
                          ? owner.sourceIndex
                          : undefined;
                const key = index === undefined ? undefined : hierarchy.getSourceNodeKey(index);
                const handle = key === undefined ? undefined : hierarchy.getHeightHandle(key);
                if (handle !== undefined && hierarchy.getIndex().isFullWidth(handle))
                    values.set(handle, services.getFullWidthHeight?.() ?? services.getRowHeight());
            }
            const owner = isRemoteHierarchyView(hierarchy) ? this.remoteHierarchy : this.hierarchy;
            if (!owner) throw new Error('Hierarchy metric reset requires accepted geometry');
            return isRemoteHierarchyView(hierarchy)
                ? this.remoteHierarchy!.prepareMeasuredHandles(hierarchy, values)
                : this.hierarchy!.prepareMeasuredHandles(hierarchy, values);
        }
        const previous = this.accepted;
        if (!previous) throw new Error('Full-width metric reset requires accepted client geometry');
        const values = new Map<number, number>();
        for (const reserve of previous.reserves?.values() ?? [])
            if (reserve.rank !== undefined)
                values.set(
                    reserve.rank,
                    services.getFullWidthHeight?.() ?? services.getRowHeight(),
                );
        return this.prepare(
            previous.base.slotCount,
            (): never => {
                throw new Error('Metric reset must not reread rows');
            },
            new Set(values.keys()),
            values,
            undefined,
            new Map(),
            previous.sourceOwner,
        );
    }
    getOwnedHeightReserveCount(): number {
        return this.accepted?.reserves?.size ?? 0;
    }

    prepareSource(
        view: SourceHeightView<T>,
        count: number,
        demand: boolean,
        reset?: ReadonlySet<number> | true,
    ): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        this.source ??= new GridSourceHeightController(this.services);
        const prepared = this.source.prepare(view, count, demand, reset);
        return {
            ...prepared,
            accept: (): void => {
                prepared.accept?.();
                this.remoteHierarchy?.destroy();
                this.remoteHierarchy = null;
                this.hierarchy?.destroy();
                this.hierarchy = null;
                this.accepted = null;
                this.debt = null;
                if (this.fullWidthRead) {
                    this.fullWidthRead = null;
                    this.fullWidthRows = new Set();
                    this.fullWidthVersion++;
                }
            },
        };
    }
    prepareHierarchy(next: ClientHierarchy<T>): PreparedRowHeights {
        if (!this.services) throw new Error('Cannot prepare destroyed row heights');
        this.hierarchy ??= new GridHierarchyHeightController<T>(this.services);
        const prepared = this.hierarchy.prepare(next);
        const fullWidth = this.services.getFullWidth ? hierarchyFullWidthKinds(next) : undefined;
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            accepted = true;
            prepared.accept?.();
            this.remoteHierarchy?.destroy();
            this.remoteHierarchy = null;
            this.source?.destroy();
            this.source = null;
            this.accepted = null;
            this.debt = null;
            if (this.fullWidthRows.size) this.fullWidthRows = new Set();
            this.fullWidthRead = null;
        };
        return {
            ...prepared,
            fullWidth,
            accept,
            commit: (height, preserveAnchor = true): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    prepare(
        count: number,
        read: (index: number) => Readonly<DataRowHeightParams<T>>,
        heightIndices?: ReadonlySet<number>,
        heightValues?: ReadonlyMap<number, number>,
        fullWidthValues?: ReadonlyMap<number, boolean>,
        measuredReserves?: ReadonlyMap<string, Readonly<{ height: number; rank?: number }>>,
        sourceOwner?: object,
        resetReserveKeys?: ReadonlySet<string>,
    ): PreparedRowHeights {
        const services = this.services;
        if (!services) throw new Error('Cannot prepare destroyed row heights');
        let geometry = new RowHeightIndex(
            count,
            services.getRowHeight(),
            services.bounds.minHeight,
            services.bounds.maxHeight,
        );
        let keys: readonly unknown[] = [];
        const previous = this.accepted;
        // A new body row height changes every row without its own height: rebuild them all.
        const estimateChanged = previous?.base.getEstimate() !== services.getRowHeight();
        const precomputed =
            !estimateChanged && heightValues !== undefined && previous?.base.slotCount === count;
        const reserves = measuredReserves
            ? new Map(measuredReserves)
            : previous?.sourceOwner === sourceOwner && previous?.reserves
              ? new Map<string, Readonly<{ height: number; rank?: number }>>()
              : undefined;
        if (reserves && !measuredReserves && previous?.reserves)
            for (const [key, value] of previous.reserves)
                reserves.set(key, precomputed ? value : { height: value.height });
        if (reserves && resetReserveKeys) for (const key of resetReserveKeys) reserves.delete(key);
        const resetReserves =
            precomputed && fullWidthValues && reserves
                ? new Map(
                      [...reserves].flatMap(([key, value]) =>
                          value.rank === undefined ? [] : [[value.rank, key] as const],
                      ),
                  )
                : undefined;
        let sourceVersion = precomputed || count === 0 ? previous?.sourceVersion : undefined;
        const fullWidthRows = new Set<number>(
            precomputed && fullWidthValues ? this.fullWidthRows : undefined,
        );
        const fullWidthKeys = services.getFullWidth ? new Set<string>() : null;
        const pointReset =
            !estimateChanged &&
            heightIndices &&
            previous?.base.slotCount === count &&
            !services.getFullWidth;
        if (pointReset || precomputed) geometry = previous!.base;
        let geometryChanged = !previous || previous.base.slotCount !== count || estimateChanged;
        // Complete rebuilds collect heights and build the tree bottom-up once.
        const batch = !precomputed && !pointReset ? new Array<number>(count) : null;
        let order: number[] | null = null;
        if (precomputed) {
            // Order and identity are unchanged: only reset rows can differ.
            keys = previous!.keys;
            if (fullWidthValues)
                for (const [index, fullWidth] of fullWidthValues) {
                    if (index < 0 || index >= count) continue;
                    const reserve = resetReserves?.get(index);
                    if (reserve) reserves?.delete(reserve);
                    if (fullWidth) fullWidthRows.add(index);
                    else fullWidthRows.delete(index);
                }
            if (fullWidthKeys)
                for (const index of fullWidthValues ? fullWidthRows : this.fullWidthRows) {
                    const key = previous!.keys[index];
                    if (typeof key !== 'string') continue;
                    if (fullWidthKeys.has(key)) throw new Error('Duplicate full-width identity');
                    fullWidthKeys.add(key);
                }
            // Reset ranks come from the accepted display mapping, so they are within this count.
            const next = geometry.withHeights(heightValues!);
            if (next !== geometry) {
                geometryChanged = true;
                geometry = next;
            }
        } else if (pointReset) {
            const retained = previous!.keys.slice();
            keys = retained;
            order = [...heightIndices!].filter((index) => index >= 0 && index < count);
            order.sort((a, b) => a - b);
        }
        let reservesCleared = false;
        const total = precomputed ? 0 : order ? order.length : count;
        for (let step = 0; step < total; step++) {
            const index = order ? order[step] : step;
            const params = read(index);
            sourceVersion ??= params.dataVersion;
            if (!reservesCleared && previous?.sourceVersion !== params.dataVersion) {
                reserves?.clear();
                reservesCleared = true;
            }
            const key = services.getKey ? services.getKey(params) : params.data;
            const reserveKey = reserves
                ? JSON.stringify(
                      typeof key === 'string' ? ['row', key] : ['source', params.sourceIndex],
                  )
                : undefined;
            const fullWidth = services.getFullWidth
                ? services.getFullWidth(
                      Object.freeze({
                          ...params,
                          address:
                              typeof key === 'string'
                                  ? Object.freeze({ rowId: key })
                                  : Object.freeze({ displayIndex: index }),
                      }),
                  )
                : false;
            if (typeof fullWidth !== 'boolean')
                throw new Error('getFullWidth must return a boolean');
            if (fullWidth) {
                if (typeof key === 'string') {
                    if (fullWidthKeys!.has(key)) throw new Error('Duplicate full-width identity');
                    fullWidthKeys!.add(key);
                }
                fullWidthRows.add(index);
                const measured = reserveKey ? reserves?.get(reserveKey) : undefined;
                if (measured && reserveKey)
                    reserves!.set(reserveKey, { height: measured.height, rank: index });
            } else if (reserveKey) reserves?.delete(reserveKey);
            const value =
                !estimateChanged &&
                heightIndices &&
                !heightIndices.has(index) &&
                previous?.base.slotCount === count
                    ? previous.base.heightOf(index)
                    : fullWidth
                      ? ((reserveKey ? reserves?.get(reserveKey)?.height : undefined) ??
                        services.getFullWidthHeight?.())
                      : services.options.getHeight?.(
                            Object.freeze({
                                ...params,
                                address:
                                    typeof key === 'string'
                                        ? Object.freeze({ rowId: key })
                                        : Object.freeze({ displayIndex: index }),
                            }),
                        );
            const height = value === undefined ? services.getRowHeight() : value;
            if (!geometryChanged && previous!.base.heightOf(index) !== height)
                geometryChanged = true;
            if (batch) batch[index] = height;
            else geometry = geometry.withHeight(index, height);
            if (order) (keys as unknown[])[index] = key;
            else (keys as unknown[]).push(key);
        }
        if (batch && geometryChanged) {
            geometry = RowHeightIndex.fromHeights(
                batch,
                services.getRowHeight(),
                services.bounds.minHeight,
                services.bounds.maxHeight,
            );
        }
        // Reverse key lookup is only needed to resolve a scroll anchor.
        let indexByKey: Map<unknown, number | null> | undefined;
        const indices = {
            get(key: unknown): number | null | undefined {
                if (!indexByKey) {
                    indexByKey = new Map();
                    for (let index = 0; index < keys.length; index++)
                        indexByKey.set(keys[index], indexByKey.has(keys[index]) ? null : index);
                }
                return indexByKey.get(key);
            },
        };
        const base = geometryChanged ? geometry : previous!.base;
        const revision = (previous?.geometry.revision ?? 0) + 1;
        const projection: RowGeometry = geometryChanged
            ? base.withRevision(revision)
            : previous!.geometry;
        const captured = services.getOffsets();
        let target: number | null = null;
        let anchor: HeightAnchor | null = null;
        if (
            this.debt &&
            (captured.scrollTop === this.debt.fromTop || captured.scrollTop === this.debt.toTop)
        ) {
            anchor = this.debt.anchor;
            if (!anchor && count === 0) target = 0;
        } else if (previous && captured.scrollTop > 0 && previous.geometry.slotCount > 0) {
            const height = services.viewport.getSnapshot().height;
            const physicalHeight = services.viewport.getPhysicalCanvasHeight(
                previous.geometry.dataCount,
                previous.geometry,
            );
            const max = Math.max(0, physicalHeight - height);
            const logical =
                max === 0
                    ? 0
                    : (Math.min(max, captured.scrollTop) / max) *
                      Math.max(0, previous.geometry.totalHeight - height);
            const slot = previous.geometry.slotAt(logical);
            if (slot !== null) {
                const rank = previous.geometry.dataRankOf(slot);
                anchor = {
                    key: previous.keys[rank],
                    intra: logical - previous.geometry.offsetOf(slot),
                };
                if (indices.get(anchor.key) == null) {
                    anchor = null;
                    // Resolve removal against the old logical cohort, not new positional occupants.
                    for (let index = rank + 1; index < previous.keys.length; index++) {
                        if (indices.get(previous.keys[index]) != null) {
                            anchor = { key: previous.keys[index], intra: 0 };
                            break;
                        }
                    }
                    if (!anchor)
                        for (let index = rank - 1; index >= 0; index--) {
                            if (indices.get(previous.keys[index]) != null) {
                                anchor = { key: previous.keys[index], intra: 0 };
                                break;
                            }
                        }
                    if (!anchor) target = 0;
                }
            }
        }
        if (anchor) {
            const nextRank = indices.get(anchor.key);
            if (nextRank != null) {
                const nextSlot = projection.slotOfDataRank(nextRank)!;
                const start = projection.offsetOf(nextSlot);
                const end =
                    nextSlot + 1 < projection.slotCount
                        ? projection.offsetOf(nextSlot + 1)
                        : projection.totalHeight;
                // Clamp in absolute coordinates: adding a large prefix can round height-epsilon to end.
                const lastOffset = Math.max(start, end - end * (Number.EPSILON / 2));
                target = Math.min(start + anchor.intra, lastOffset);
            } else {
                target = 0;
                anchor = null;
            }
        }
        const next: AcceptedFlatHeights = {
            geometry: projection,
            base,
            keys: Object.freeze(keys),
            sourceOwner,
            sourceVersion,
            reserves: reserves?.size ? reserves : undefined,
        };
        let applied = false;
        let accepted = false;
        const accept = (): void => {
            if (accepted || !this.services) return;
            accepted = true;
            this.source?.destroy();
            this.source = null;
            this.hierarchy?.destroy();
            this.hierarchy = null;
            this.accepted = next;
            this.remoteHierarchy?.destroy();
            this.remoteHierarchy = null;
            // Source participants have now published; repair must match that accepted cohort.
            next.context = services.getContext?.();
            this.debt =
                target === null
                    ? null
                    : {
                          anchor,
                          fromTop: captured.scrollTop,
                          toTop: captured.scrollTop,
                          logicalTop: target,
                      };
            if (!precomputed || fullWidthValues) this.fullWidthRows = fullWidthRows;
            if (services.getFullWidth && (!precomputed || fullWidthValues)) this.fullWidthVersion++;
            this.fullWidthRead = services.getFullWidth
                ? precomputed
                    ? this.fullWidthRead
                    : read
                : null;
        };
        const preparedFullWidth =
            precomputed && !fullWidthValues ? this.fullWidthRows : fullWidthRows;
        return {
            geometry: projection,
            fullWidth: services.getFullWidth
                ? {
                      ranks: preparedFullWidth,
                      has: (rank): boolean => preparedFullWidth.has(rank),
                  }
                : undefined,
            accept,
            commit: (bodyHeight, preserveAnchor = true): void => {
                if (applied || !this.services) return;
                applied = true;
                accept();
                if (!preserveAnchor) {
                    this.debt = null;
                    return;
                }
                const current = services.getOffsets();
                // A command reset or newer user scroll wins over the captured anchor.
                if (target === null || current.scrollTop !== captured.scrollTop) {
                    this.debt = null;
                    return;
                }
                const snapshot = services.viewport.getSnapshot();
                services.viewport.update({
                    ...snapshot,
                    height: bodyHeight,
                    scrollTop: current.scrollTop,
                });
                const physical = services.viewport.getPhysicalScrollTop(target, count);
                this.debt = {
                    anchor,
                    fromTop: current.scrollTop,
                    toTop: physical,
                    logicalTop: target,
                };
                services.writeOffsets(current.scrollLeft, physical);
                this.debt = null;
            },
        };
    }

    cancelAnchor(): void {
        this.remoteHierarchy?.cancelAnchor();
        this.source?.cancelAnchor();
        this.hierarchy?.cancelAnchor();
        this.debt = null;
    }

    hasFullWidthRows(first: number, last: number): boolean {
        if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0)
            throw new Error('Invalid cell operand range');
        if (this.source) return this.source.hasFullWidthRows(first, last);
        const hierarchy = this.services?.getHierarchy?.();
        if (hierarchy) {
            for (let rank = first; rank <= last; rank++) {
                const row = hierarchy.getDisplayRow(rank);
                if (!row || row.node.kind === 'sparse')
                    throw new Error('Cell operand row is unavailable');
                if (hierarchy.getIndex().isFullWidth(row.node.handle)) return true;
                if (
                    (row.node.kind === 'leaf' || (row.node.kind === 'tree' && row.node.hasData)) &&
                    this.getCommandFullWidthRow(rank, hierarchy, true)
                )
                    return true;
            }
            return false;
        }
        for (const rank of this.fullWidthRows) if (rank >= first && rank <= last) return true;
        return false;
    }

    getCommandFullWidthRow(
        rank: number,
        hierarchy?: HierarchyAddressView<T> | null,
        requireLoaded = false,
    ): Readonly<RealRowParams<T>> | undefined {
        if (this.source) return this.source.getCommandFullWidthRow(rank, requireLoaded);
        const known = this.getFullWidthRows({ first: rank, last: rank }, hierarchy).get(rank);
        if (known || !hierarchy || !this.services?.getFullWidth) return known;
        const row = hierarchy.getDisplayRow(rank);
        if (!row || row.node.kind === 'sparse') {
            if (requireLoaded) throw new Error('Cell operand row is unavailable');
            return undefined;
        }
        if (row.node.kind !== 'leaf' && !(row.node.kind === 'tree' && row.node.hasData))
            return undefined;
        const node = hierarchy.getDisplayedRowNode(rank);
        if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData)) {
            if (requireLoaded) throw new Error('Cell operand row is unavailable');
            return undefined;
        }
        const params = Object.freeze({
            kind: 'data' as const,
            data: node.data,
            address: Object.freeze({ kind: 'node' as const, key: node.key }),
            sourceIndex: node.sourceIndex,
            dataVersion: hierarchy.getSourceModel().getDataVersion(),
        });
        const fullWidth = this.services.getFullWidth(params);
        if (typeof fullWidth !== 'boolean') throw new Error('getFullWidth must return a boolean');
        return fullWidth ? params : undefined;
    }

    getFullWidthRows(
        range: Readonly<IndexRange>,
        hierarchy?: HierarchyAddressView<T> | null,
    ): ReadonlyMap<number, Readonly<RealRowParams<T>>> {
        if (this.source) return this.source.getFullWidthRows(range);
        const rows = new Map<number, Readonly<RealRowParams<T>>>();
        if (!this.services) return rows;
        if (
            !Number.isSafeInteger(range.first) ||
            !Number.isSafeInteger(range.last) ||
            range.first < 0 ||
            range.last - range.first + 1 > 4096
        )
            throw new Error('Invalid full-width demand range');
        if (hierarchy) {
            if (isRemoteHierarchyView(hierarchy)) this.remoteHierarchy?.adoptBoundView(hierarchy);
            const index = hierarchy.getIndex();
            for (let rank = range.first; rank <= range.last; rank++) {
                const row = hierarchy.getDisplayRow(rank);
                if (!row || row.node.kind === 'sparse' || !index.isFullWidth(row.node.handle))
                    continue;
                const node = hierarchy.getDisplayedRowNode(rank);
                if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData)) continue;
                rows.set(
                    rank,
                    Object.freeze({
                        kind: 'data',
                        data: node.data,
                        address: Object.freeze({ kind: 'node', key: node.key }),
                        sourceIndex: node.sourceIndex,
                        dataVersion: hierarchy.getSourceModel().getDataVersion(),
                    }),
                );
            }
            return rows;
        }
        const read = this.fullWidthRead;
        if (!read || !this.accepted) return rows;
        for (
            let index = range.first;
            index <= Math.min(range.last, this.accepted.base.slotCount - 1);
            index++
        )
            if (this.fullWidthRows.has(index)) {
                const key = this.getFullWidthKey(index);
                rows.set(
                    index,
                    Object.freeze({
                        ...read(index),
                        address: Object.freeze(
                            typeof key === 'string' ? { rowId: key } : { displayIndex: index },
                        ),
                    }),
                );
            }
        return rows;
    }

    getFullWidthKey(displayIndex: number): unknown {
        if (this.source) return this.source.getFullWidthKey(displayIndex);
        return this.fullWidthRows.has(displayIndex) ? this.accepted?.keys[displayIndex] : undefined;
    }

    getFullWidthVersion(hierarchy?: HierarchyAddressView<T> | null): number {
        if (hierarchy) return hierarchy.getIndex().getVersion();
        if (this.source) return this.source.getFullWidthVersion();
        return this.fullWidthVersion;
    }

    destroy(): void {
        this.remoteHierarchy?.destroy();
        this.remoteHierarchy = null;
        this.source?.destroy();
        this.source = null;
        this.hierarchy?.destroy();
        this.hierarchy = null;
        this.debt = null;
        this.fullWidthRows = new Set();
        this.fullWidthRead = null;
        this.accepted = null;
        this.services = null;
    }
}
