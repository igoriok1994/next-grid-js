import type { IndexRange } from '../types';
import type { DetailState, RealRowAddress, RealRowParams } from '../types/layout';
import type { RowGeometry } from '../rendering/RowGeometry';
import type { PreparedRowHeights } from './GridRowHeightController';
import type { GridDetailController, PreparedDetailChange } from './GridDetailController';
import { normalizeDetailState } from './GridDetailController.ts';
import type {
    GridDetailGeometryController,
    DetailGeometryOptions,
} from './GridDetailGeometryController';
import type { FullWidthRowDescriptor } from './GridRowContentController';
import type { MeasuredHeightInput } from './GridRowContentController';
import type { RowHeightMeasurements } from '../rendering/RowHeightMeasurements';
import { DetailRowGeometry } from '../rendering/DetailRowGeometry.ts';
import { realRowAddressKey, snapshotRealRowAddress } from '../model/RealRowAddress.ts';

export interface DetailWitness {
    readonly sourceIndex: number;
    readonly rank?: number;
}

/** Most rows one detail demand pass may cover; also bounds the detail descriptors it publishes. */
export const DETAIL_DEMAND_CAPACITY = 4096;

export interface DetailProjection<T extends object> {
    readonly owner: string;
    readonly count: number;
    readonly reuseAccepted?: boolean;
    read(rank: number): Readonly<RealRowParams<T>> | undefined;
    resolve(
        address: Readonly<RealRowAddress>,
        witness?: Readonly<DetailWitness>,
    ):
        | Readonly<{ params?: Readonly<RealRowParams<T>>; rank?: number; sourceIndex: number }>
        | undefined;
    address(params: Readonly<RealRowParams<T>>): Readonly<RealRowAddress>;
    range(geometry: RowGeometry): Readonly<IndexRange>;
    context(): string;
    fingerprint(): string;
    dataVersion(): number;
    readonly anchor?: DetailGeometryOptions['anchor'];
}

export interface PreparedDetailRows extends PreparedRowHeights {
    readonly detailChange: PreparedDetailChange | null;
}

/** Candidate reads are borrowed; accepted offscreen witnesses contain no data or callbacks. */
export class GridDetailRowsController<T extends object> {
    private state: GridDetailController<T> | null;
    private pixels: GridDetailGeometryController | null;
    private owner: string | null = null;
    private witnesses = new Map<string, Readonly<DetailWitness>>();
    private masters: ReadonlyMap<number, Readonly<RealRowParams<T>>> = new Map();
    private details: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> = new Map();
    private range: Readonly<IndexRange> = { first: 0, last: -1 };
    private fingerprint = '';
    private version = 0;
    private baseGeometry: RowGeometry | null = null;
    private placements: readonly Readonly<{ key: string; rank: number }>[] = [];
    private expandedKeys: ReadonlySet<string> = new Set();
    private stateRevision = -1;

    constructor(state: GridDetailController<T>, pixels: GridDetailGeometryController) {
        this.state = state;
        this.pixels = pixels;
    }

    getMasterRows(): ReadonlyMap<number, Readonly<RealRowParams<T>>> {
        return this.masters;
    }
    getDetailRows(): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> {
        return this.details;
    }
    getGeometry(): RowGeometry | null {
        return this.pixels?.getGeometry() ?? null;
    }

    keysForSources(
        indices: ReadonlySet<number>,
        measuredKeys?: ReadonlySet<string>,
    ): ReadonlySet<string> {
        const keys = new Set(
            [...this.witnesses]
                .filter(([, value]) => indices.has(value.sourceIndex))
                .map(([key]) => key),
        );
        if (this.owner && measuredKeys?.size) {
            // The measurement roster retains keys after collapse. The numeric cache
            // uses the same addresses without the prefix for its current owner.
            const prefix = `${this.owner}:`;
            for (const key of measuredKeys)
                if (key.startsWith(prefix)) keys.add(key.slice(prefix.length));
        }
        return keys;
    }

    needsDemand(fingerprint: string, range: Readonly<IndexRange>): boolean {
        return (
            this.fingerprint !== fingerprint ||
            range.first < this.range.first ||
            range.last > this.range.last
        );
    }

    prepare(
        base: Readonly<PreparedRowHeights>,
        projection: Readonly<DetailProjection<T>>,
        options: Readonly<DetailGeometryOptions> = {},
        restore?: Readonly<DetailState>,
        supplied?: PreparedDetailChange,
    ): PreparedDetailRows {
        const state = this.state,
            pixels = this.pixels;
        if (!state || !pixels) throw new Error('Cannot prepare destroyed detail rows');
        if (projection.count !== base.geometry.dataCount)
            throw new Error('Detail projection count mismatch');
        const version = this.version;
        const reuse =
            projection.reuseAccepted !== false &&
            supplied === undefined &&
            restore === undefined &&
            this.owner === projection.owner &&
            this.fingerprint === projection.fingerprint() &&
            this.stateRevision === state.getRevision();
        const requested = reuse
            ? undefined
            : normalizeDetailState(supplied?.state ?? restore ?? state.getState());
        const strict = restore !== undefined || supplied !== undefined;
        const acceptedKeys = reuse
            ? this.expandedKeys
            : new Set(state.getState().expanded.map(realRowAddressKey));
        const nextWitnesses = reuse ? this.witnesses : new Map<string, Readonly<DetailWitness>>();
        const retained: Readonly<RealRowAddress>[] = [];
        const nextPlacements: { key: string; rank: number }[] = [];
        const changedExpanded = new Set<string>();
        const expanded = reuse ? this.expandedKeys : changedExpanded;
        for (const input of requested?.expanded ?? []) {
            const address = snapshotRealRowAddress(input);
            const key = realRowAddressKey(address);
            const witness = this.owner === projection.owner ? this.witnesses.get(key) : undefined;
            const resolved = projection.resolve(address, witness);
            if (
                !resolved ||
                (resolved.params
                    ? !state.isMaster(resolved.params)
                    : !acceptedKeys.has(key) || !witness)
            ) {
                if (strict) throw new Error('Unavailable or ineligible detail master');
                continue;
            }
            const canonical = resolved.params ? projection.address(resolved.params) : address;
            const canonicalKey = realRowAddressKey(canonical);
            if (expanded.has(canonicalKey)) throw new Error('Duplicate detail master address');
            if (supplied && key !== canonicalKey)
                throw new Error('Noncanonical supplied detail master');
            changedExpanded.add(canonicalKey);
            retained.push(canonical);
            nextWitnesses.set(canonicalKey, {
                sourceIndex: resolved.sourceIndex,
                rank: resolved.rank,
            });
            if (resolved.rank !== undefined)
                nextPlacements.push({ key: canonicalKey, rank: resolved.rank });
        }
        const placements = reuse ? this.placements : nextPlacements;
        const detailChange = supplied ?? (reuse ? null : state.prepareKnownState(retained));
        const current =
            reuse &&
            base.geometry === this.baseGeometry &&
            !options.repair &&
            options.reset === undefined &&
            options.corrections === undefined
                ? pixels.getGeometry()
                : null;
        const prepared = current
            ? { ...base, geometry: current, getCommittedGeometry: (): RowGeometry => current }
            : pixels.prepare(base, placements, projection.owner, {
                  ...options,
                  anchor: projection.anchor !== undefined ? projection.anchor : options.anchor,
              });
        const range = projection.range(prepared.geometry);
        if (
            !Number.isSafeInteger(range.first) ||
            !Number.isSafeInteger(range.last) ||
            range.first < 0 ||
            range.last >= projection.count ||
            range.last < range.first - 1
        )
            throw new Error('Invalid detail demand range');
        if (range.last - range.first + 1 > DETAIL_DEMAND_CAPACITY)
            throw new Error('Detail demand capacity exceeded');
        const masters = new Map<number, Readonly<RealRowParams<T>>>();
        const addresses = new Map<number, Readonly<RealRowAddress>>();
        const details = new Map<number, Readonly<RealRowParams<T>>>();
        for (let rank = range.first; rank <= range.last; rank++) {
            const retained = reuse ? this.masters.get(rank) : undefined;
            if (retained) {
                const address = snapshotRealRowAddress(retained.address);
                masters.set(rank, retained);
                addresses.set(rank, address);
                if (expanded.has(realRowAddressKey(address))) details.set(rank, retained);
                continue;
            }
            const params = projection.read(rank);
            if (!params || !state.isMaster(params)) continue;
            masters.set(rank, params);
            const address = projection.address(params);
            addresses.set(rank, address);
            if (expanded.has(realRowAddressKey(address))) details.set(rank, params);
        }
        let accepted = false;
        const assertCanCommit = (): void => {
            if (!this.state || (!accepted && version !== this.version))
                throw new Error('Stale detail row candidate');
            if (!accepted) {
                detailChange?.assertCanCommit();
                prepared.assertCanCommit?.();
            }
        };
        const accept = (): void => {
            if (accepted) return;
            assertCanCommit();
            detailChange?.commit();
            prepared.accept?.();
            this.baseGeometry = base.getCommittedGeometry?.() ?? base.geometry;
            this.placements = placements;
            const context = projection.context();
            const dataVersion = projection.dataVersion();
            const committedMasters = new Map<number, Readonly<RealRowParams<T>>>();
            const committedDetails = new Map<number, Readonly<FullWidthRowDescriptor<T>>>();
            for (const [rank, params] of masters) {
                const address = addresses.get(rank)!;
                const current = Object.freeze({ ...params, address, dataVersion });
                committedMasters.set(rank, current);
                if (details.has(rank))
                    committedDetails.set(rank, {
                        key: `${projection.owner}:${realRowAddressKey(address)}`,
                        address,
                        params: current,
                        displayIndex: rank,
                        bindingContext: context,
                        contentRevision: String(dataVersion),
                        ...('rowId' in address
                            ? { rowId: address.rowId }
                            : address.kind === 'source'
                              ? { sourceEpoch: address.dataEpoch }
                              : {}),
                    });
            }
            this.owner = projection.owner;
            this.witnesses = nextWitnesses;
            this.expandedKeys = expanded;
            this.stateRevision = state.getRevision();
            this.masters = committedMasters;
            this.details = committedDetails;
            this.range = range;
            this.fingerprint = projection.fingerprint();
            this.version++;
            accepted = true;
        };
        return {
            ...prepared,
            detailOverlay: true,
            detailChange,
            assertCanCommit,
            accept,
            commit: (height, preserveAnchor): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    prepareMeasuredHeights(
        measurements: RowHeightMeasurements,
        inputs: readonly Readonly<MeasuredHeightInput>[],
        capacity = 2048,
    ): PreparedRowHeights | null {
        const geometry = this.getGeometry();
        if (!(geometry instanceof DetailRowGeometry)) return null;
        if (inputs.length > 4096) throw new Error('Detail measurement input capacity exceeded');
        const latest = new Map<string, Readonly<MeasuredHeightInput>>();
        for (const input of inputs) latest.set(input.key, input);
        const values = new Map<string, number>();
        const proposals: NonNullable<ReturnType<RowHeightMeasurements['prepare']>>[] = [];
        for (const input of latest.values()) {
            const row = this.details.get(input.displayIndex);
            if (
                !row ||
                row.key !== input.key ||
                row.bindingContext !== input.context ||
                realRowAddressKey(row.address) !== realRowAddressKey(input.address) ||
                input.geometryRevision !== geometry.revision ||
                !measurements.isCurrent(input.mount, geometry.revision)
            )
                continue;
            const slot = geometry.detailSlotOfDataRank(input.displayIndex);
            if (slot === undefined) continue;
            const proposal = measurements.prepare(
                input.mount,
                input.measured,
                geometry.heightOf(slot),
                geometry.revision,
            );
            if (!proposal) continue;
            values.set(realRowAddressKey(row.address), proposal.height);
            proposals.push(proposal);
        }
        if (!proposals.length) return null;
        const prepared = this.prepareCorrection({
            corrections: values,
            capacity,
            mounted: new Set(
                [...this.details.values()].map((row) => realRowAddressKey(row.address)),
            ),
        });
        let accepted = false;
        const assertCanCommit = (): void => {
            if (accepted) return;
            prepared.assertCanCommit?.();
            for (const proposal of proposals) proposal.assertCanCommit();
        };
        const accept = (): void => {
            if (accepted) return;
            assertCanCommit();
            prepared.accept?.();
            for (const proposal of proposals) proposal.commit();
            measurements.rearm(geometry.revision, prepared.geometry.revision);
            accepted = true;
        };
        return {
            ...prepared,
            detailOverlay: true,
            assertCanCommit,
            accept,
            commit: (height, preserveAnchor): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    prepareMeasurementReset(keys: true | ReadonlySet<string>): PreparedRowHeights {
        return this.prepareCorrection({ reset: keys });
    }

    private prepareCorrection(options: Readonly<DetailGeometryOptions>): PreparedRowHeights {
        if (!this.pixels || !this.baseGeometry || !this.owner)
            throw new Error('Detail geometry is not initialized');
        const version = this.version;
        const prepared = this.pixels.prepare(
            { geometry: this.baseGeometry, commit: (): void => {} },
            this.placements,
            this.owner,
            options,
        );
        let accepted = false;
        const assertCanCommit = (): void => {
            if (accepted) return;
            if (!this.state || version !== this.version)
                throw new Error('Stale measured detail geometry');
            prepared.assertCanCommit?.();
        };
        const accept = (): void => {
            if (accepted) return;
            assertCanCommit();
            prepared.accept?.();
            this.version++;
            accepted = true;
        };
        return {
            ...prepared,
            detailOverlay: true,
            assertCanCommit,
            accept,
            commit: (height, preserveAnchor): void => {
                accept();
                prepared.commit(height, preserveAnchor);
            },
        };
    }

    destroy(): void {
        this.state = null;
        this.pixels?.destroy();
        this.pixels = null;
        this.witnesses.clear();
        this.masters = new Map();
        this.details = new Map();
        this.owner = null;
        this.baseGeometry = null;
        this.placements = [];
        this.expandedKeys = new Set();
        this.version++;
    }
}
