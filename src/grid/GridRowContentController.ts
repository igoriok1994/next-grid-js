import type { RealRowAddress, RealRowParams, RowContentParams } from '../types/layout';
import type { HeightMount, RowHeightMeasurements } from '../rendering/RowHeightMeasurements';
import type { RowContentSlot } from '../rendering/RowPool';
import type { RowGeometry } from '../rendering/RowGeometry';

export interface ContentMetricSnapshot {
    readonly externalRevision: number;
    readonly inlineWidth: number;
    readonly fontSignature: string;
    readonly themeSignature: string;
}
interface MeasurementServices {
    readonly root: HTMLElement;
    readonly measurements: RowHeightMeasurements;
    readonly getGeometry: () => RowGeometry | null;
    readonly getContext: () => string;
    readonly requestFrame: () => void;
}
interface ContentBinding<T extends object> {
    readonly slot: RowContentSlot;
    readonly inner: HTMLElement;
    readonly row: Readonly<FullWidthRowDescriptor<T>>;
    readonly generation: number;
    mount: HeightMount | null;
    blocked: number | null;
}

export interface MeasuredHeightInput {
    readonly key: string;
    readonly address: Readonly<RealRowAddress>;
    readonly displayIndex: number;
    readonly context: string;
    readonly mount: HeightMount;
    readonly measured: number;
    readonly geometryRevision: number;
}

export interface FullWidthRowDescriptor<T extends object> {
    readonly key: string;
    readonly address: Readonly<RealRowAddress>;
    readonly params: Readonly<RealRowParams<T>>;
    readonly displayIndex: number;
    readonly contentRevision: string;
    readonly bindingContext: string;
    readonly rowId?: string;
    readonly sourceEpoch?: string;
}

export interface MeasuredRowOwner {
    readonly sourceIndex: number;
    readonly rowId?: string;
    readonly sourceEpoch?: string;
}

export interface PreparedFullWidthRows<T extends object> {
    readonly rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>>;
    assertCanCommit(): void;
    accept(): void;
}

/** Bounded prepared content ownership; no source model, geometry index or scheduler. */
export class GridRowContentController<T extends object> {
    private rows: ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> = new Map();
    private version = 0;
    private capacity: (() => number) | null;
    private readonly causal = new Map<
        string,
        {
            readonly revision: string;
            readonly token: object;
            readonly sourceIndex?: number;
            readonly rowId?: string;
            readonly sourceEpoch?: string;
        }
    >();
    private pressureReported = false;
    private pressurePending = false;
    private causalVersion = 0;
    private measurement: Readonly<MeasurementServices> | null;
    private readonly bindings = new Map<RowContentSlot, ContentBinding<T>>();
    private readonly targets = new Map<Element, ContentBinding<T>>();
    private readonly pending = new Set<ContentBinding<T>>();
    private observer: ResizeObserver | null = null;
    private attributes: MutationObserver | null = null;
    private colorScheme: MediaQueryList | null = null;
    private metricsDirty = true;
    private fontVersion = 0;
    private signalVersion = 0;
    private metricSnapshot: Readonly<ContentMetricSnapshot> | null = null;
    private metricSignature = '';
    private acceptedMetricRevision: number | null = null;

    constructor(capacity: () => number, measurement?: Readonly<MeasurementServices>) {
        this.capacity = capacity;
        this.measurement = measurement ?? null;
    }

    getRows(): ReadonlyMap<number, Readonly<FullWidthRowDescriptor<T>>> {
        return this.rows;
    }

    getMeasurements(): RowHeightMeasurements | null {
        return this.measurement?.measurements ?? null;
    }
    getSignalVersion(): number {
        return this.signalVersion + this.fontVersion;
    }

    attach(slot: RowContentSlot, params: Readonly<RowContentParams<T>>, inner: HTMLElement): void {
        if (!this.measurement) return;
        const row = this.rows.get(params.displayIndex);
        if (
            !row ||
            row.params.data !== params.data ||
            row.params.dataVersion !== params.dataVersion ||
            row.params.sourceIndex !== params.sourceIndex ||
            slot.contentInner !== inner
        )
            throw new Error('Full-width measurement binding does not match accepted content');
        this.detach(slot);
        if (this.bindings.size >= this.getCapacity())
            throw new Error('Mounted measurement capacity exceeded');
        const binding: ContentBinding<T> = {
            slot,
            inner,
            row,
            generation: params.mountGeneration,
            mount: null,
            blocked: null,
        };
        this.bindings.set(slot, binding);
        this.targets.set(inner, binding);
        this.pending.add(binding);
        this.measurement.requestFrame();
    }

    detach(slot: RowContentSlot): void {
        const binding = this.bindings.get(slot);
        if (!binding) return;
        this.bindings.delete(slot);
        this.targets.delete(binding.inner);
        this.pending.delete(binding);
        this.observer?.unobserve(binding.inner);
        if (binding.mount) this.measurement?.measurements.unmount(binding.mount);
    }

    readMetrics(
        rawHost: Readonly<{ width: number; height: number }>,
        inlineWidth: number,
    ): Readonly<ContentMetricSnapshot> | null {
        const services = this.measurement;
        if (!services) return null;
        const style = services.root.ownerDocument.defaultView!.getComputedStyle(services.root);
        const fontSignature = JSON.stringify([
            style.fontFamily,
            style.fontSize,
            style.fontWeight,
            style.fontStyle,
            style.lineHeight,
            style.letterSpacing,
            this.fontVersion,
        ]);
        const themeSignature = JSON.stringify([
            style.colorScheme,
            style.color,
            style.backgroundColor,
        ]);
        const signature =
            rawHost.width > 0 && rawHost.height > 0
                ? JSON.stringify([
                      rawHost.width,
                      rawHost.height,
                      fontSignature,
                      themeSignature,
                      services.getContext(),
                  ])
                : this.metricSignature;
        const previous = this.metricSnapshot;
        const changed = this.metricSignature !== '' && signature !== this.metricSignature;
        if (signature) this.metricSignature = signature;
        const metrics = Object.freeze({
            externalRevision: (previous?.externalRevision ?? 0) + (changed ? 1 : 0),
            inlineWidth,
            fontSignature,
            themeSignature,
        });
        if (!previous || changed || previous.inlineWidth !== inlineWidth)
            for (const binding of this.bindings.values()) this.pending.add(binding);
        this.metricSnapshot = metrics;
        this.metricsDirty = false;
        if (this.acceptedMetricRevision === null && this.causal.size === 0)
            this.acceptedMetricRevision = metrics.externalRevision;
        return metrics;
    }

    needsMetricReset(metrics: Readonly<ContentMetricSnapshot>): boolean {
        return metrics.externalRevision !== this.acceptedMetricRevision;
    }

    prepareMetricReset(metrics: Readonly<ContentMetricSnapshot>): {
        assertCanCommit(): void;
        accept(): void;
    } {
        const services = this.measurement;
        if (!services) throw new Error('Content measurement is disabled');
        const change = this.prepareMeasurementInvalidation(services.measurements);
        let accepted = false;
        return {
            assertCanCommit: change.assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                change.accept();
                this.acceptedMetricRevision = metrics.externalRevision;
                this.rearmInvalidatedBindings();
                accepted = true;
            },
        };
    }

    rearmInvalidatedBindings(keys?: ReadonlySet<string>): void {
        for (const binding of this.bindings.values())
            if (!keys || keys.has(binding.row.key)) {
                binding.mount = null;
                binding.blocked = null;
                this.pending.add(binding);
            }
        this.measurement?.requestFrame();
    }

    captureMeasurements(
        metrics: Readonly<ContentMetricSnapshot>,
    ): readonly Readonly<MeasuredHeightInput>[] {
        const services = this.measurement;
        if (!services || this.needsMetricReset(metrics) || this.pending.size === 0) return [];
        const geometry = services.getGeometry();
        if (!geometry) return [];
        services.measurements.setEpochCapacity(this.getMeasurementCapacity());
        const inputs: MeasuredHeightInput[] = [];
        const context = services.getContext();
        for (const binding of this.pending) {
            this.pending.delete(binding);
            const current = this.rows.get(binding.row.displayIndex);
            if (
                this.bindings.get(binding.slot) !== binding ||
                !binding.inner.isConnected ||
                current?.key !== binding.row.key ||
                current.params.data !== binding.row.params.data ||
                current.params.dataVersion !== binding.row.params.dataVersion ||
                context !== binding.row.bindingContext ||
                binding.blocked === metrics.externalRevision
            )
                continue;
            const host = binding.slot.contentHost!;
            const rect = binding.inner.getBoundingClientRect();
            if (!rect.width || !host.getClientRects().length) continue;
            if (
                !binding.mount ||
                !services.measurements.isCurrent(binding.mount, geometry.revision)
            ) {
                const token = this.getCausalEpoch(
                    binding.row.key,
                    JSON.stringify([
                        metrics.externalRevision,
                        binding.row.contentRevision,
                        binding.row.params.sourceIndex,
                        binding.row.displayIndex,
                    ]),
                    binding.row.params.sourceIndex,
                    binding.row.rowId,
                    binding.row.sourceEpoch,
                );
                if (!token) {
                    binding.blocked = metrics.externalRevision;
                    continue;
                }
                binding.mount = services.measurements.mount(
                    binding.row.key,
                    token,
                    geometry.revision,
                );
                this.ensureObserver();
                this.observer!.observe(binding.inner, { box: 'border-box' });
            }
            const style = host.ownerDocument.defaultView!.getComputedStyle(host);
            const border = cssPixels(style.borderTopWidth) + cssPixels(style.borderBottomWidth);
            // Owned controls before the intrinsic root contribute to flow, not shell chrome.
            const leadingFlow = Math.max(
                0,
                rect.top -
                    host.getBoundingClientRect().top +
                    host.scrollTop -
                    cssPixels(style.borderTopWidth) -
                    cssPixels(style.paddingTop),
            );
            const chrome =
                border +
                cssPixels(style.paddingTop) +
                cssPixels(style.paddingBottom) +
                Math.max(0, host.offsetHeight - host.clientHeight - border);
            inputs.push({
                key: binding.row.key,
                address: binding.row.address,
                displayIndex: binding.row.displayIndex,
                context: binding.row.bindingContext,
                mount: binding.mount,
                measured: rect.height + leadingFlow + chrome,
                geometryRevision: geometry.revision,
            });
        }
        return inputs;
    }

    private ensureObserver(): void {
        if (this.observer || !this.measurement) return;
        const services = this.measurement;
        const doc = services.root.ownerDocument;
        const view = doc.defaultView!;
        this.observer = new view.ResizeObserver((entries) => {
            let changed = false;
            for (const entry of entries) {
                const binding = this.targets.get(entry.target);
                if (binding && !this.pending.has(binding)) {
                    this.pending.add(binding);
                    changed = true;
                }
            }
            if (changed) {
                this.signalVersion++;
                this.measurement?.requestFrame();
            }
        });
        this.attributes = new view.MutationObserver(this.onMetricsDirty);
        for (let node: HTMLElement | null = services.root; node; node = node.parentElement)
            this.attributes.observe(node, {
                attributes: true,
                attributeFilter: ['class', 'style', 'data-theme', 'hidden', 'dir'],
            });
        doc.fonts?.addEventListener('loadingdone', this.onFontsChanged);
        doc.fonts?.addEventListener('loadingerror', this.onFontsChanged);
        this.colorScheme = view.matchMedia('(prefers-color-scheme: dark)');
        this.colorScheme.addEventListener('change', this.onMetricsDirty);
    }

    private readonly onMetricsDirty = (): void => {
        if (this.metricsDirty) return;
        this.metricsDirty = true;
        this.measurement?.requestFrame();
    };
    private readonly onFontsChanged = (): void => {
        this.fontVersion++;
        this.onMetricsDirty();
    };

    getMeasurementCapacity(): number {
        // The roster survives unmount, so a smaller viewport must not shrink capacity below it.
        return Math.max(2048, this.getCapacity(), this.causal.size);
    }

    /** Scalar causal roster survives unmount and value-cache eviction; only external invalidation retires it. */
    getCausalEpoch(
        key: string,
        revision: string,
        sourceIndex?: number,
        rowId?: string,
        sourceEpoch?: string,
    ): object | null {
        const previous = this.causal.get(key);
        if (previous?.revision === revision) return previous.token;
        if (!previous && this.causal.size >= this.getMeasurementCapacity()) {
            if (!this.pressureReported) this.pressurePending = this.pressureReported = true;
            return null;
        }
        const token = Object.freeze({});
        this.causal.set(key, { revision, token, sourceIndex, rowId, sourceEpoch });
        this.causalVersion++;
        return token;
    }

    getMeasuredOwners(): readonly Readonly<MeasuredRowOwner>[] {
        const owners: Readonly<MeasuredRowOwner>[] = [];
        for (const { sourceIndex, rowId, sourceEpoch } of this.causal.values())
            if (sourceIndex !== undefined) owners.push({ sourceIndex, rowId, sourceEpoch });
        return owners;
    }

    invalidateCausalEpochs(): void {
        this.causalVersion++;
        this.causal.clear();
        this.pressureReported = false;
        this.pressurePending = false;
    }

    keysForSources(indices: ReadonlySet<number>): ReadonlySet<string> {
        const keys = new Set<string>();
        for (const [key, entry] of this.causal)
            if (entry.sourceIndex !== undefined && indices.has(entry.sourceIndex)) keys.add(key);
        return keys;
    }

    prepareMeasurementInvalidation(
        measurements: RowHeightMeasurements,
        keys?: ReadonlySet<string>,
    ): {
        assertCanCommit(): void;
        accept(): void;
    } {
        this.getCapacity();
        if (keys && keys.size > 4096) throw new Error('Causal invalidation capacity exceeded');
        const version = this.causalVersion;
        const selected = keys ? [...keys] : undefined;
        const change = measurements.prepareInvalidation(keys);
        let accepted = false;
        const assertCanCommit = (): void => {
            if (!this.capacity || version !== this.causalVersion)
                throw new Error('Stale causal invalidation');
            change.assertCanCommit();
        };
        return {
            assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                assertCanCommit();
                change.accept();
                if (selected) {
                    for (const key of selected) this.causal.delete(key);
                    this.causalVersion++;
                } else this.invalidateCausalEpochs();
                accepted = true;
            },
        };
    }

    takeDiagnostics(kind: 'full-width' | 'detail' = 'full-width'): readonly string[] {
        const result =
            this.measurement?.measurements
                .takeDiagnostics()
                .map(
                    (key) =>
                        `${kind === 'detail' ? 'Detail' : 'Full-width'} height correction limit reached: ${key}`,
                ) ?? [];
        if (this.pressurePending) result.push(`${kind}-metadata-pressure`);
        this.pressurePending = false;
        return result;
    }

    getMetadataCounts(): Readonly<{
        causal: number;
        descriptors: number;
        mounted: number;
        pending: number;
        measuredValues: number;
        measurementEpochs: number;
    }> {
        return {
            causal: this.causal.size,
            descriptors: this.rows.size,
            mounted: this.bindings.size,
            pending: this.pending.size,
            measuredValues: this.measurement?.measurements.size ?? 0,
            measurementEpochs: this.measurement?.measurements.epochCount ?? 0,
        };
    }

    /**
     * `limit` raises the descriptor bound above the pool capacity for owners that keep descriptors
     * for rows beyond the viewport (details); only rendered rows ever mount a binding.
     */
    prepareRows(
        rows: readonly FullWidthRowDescriptor<T>[],
        context: string,
        limit = 0,
    ): PreparedFullWidthRows<T> {
        const capacity = Math.max(this.getCapacity(), limit);
        if (rows.length > capacity) throw new Error('Full-width descriptor capacity exceeded');
        if (typeof context !== 'string' || context.length === 0)
            throw new Error('Full-width bindings require an owner context');
        const next = new Map<number, Readonly<FullWidthRowDescriptor<T>>>();
        const keys = new Set<string>();
        for (const row of rows) {
            if (row.bindingContext !== context)
                throw new Error('Full-width descriptor context mismatch');
            if (
                typeof row.key !== 'string' ||
                row.key.length === 0 ||
                typeof row.contentRevision !== 'string' ||
                row.contentRevision.length === 0 ||
                row.params.kind !== 'data' ||
                !Number.isSafeInteger(row.displayIndex) ||
                row.displayIndex < 0 ||
                !Number.isSafeInteger(row.params.sourceIndex) ||
                row.params.sourceIndex < 0 ||
                !Number.isSafeInteger(row.params.dataVersion) ||
                row.params.dataVersion < 0
            )
                throw new Error('Invalid real full-width descriptor');
            if (next.has(row.displayIndex) || keys.has(row.key))
                throw new Error('Duplicate full-width ownership');
            keys.add(row.key);
            next.set(
                row.displayIndex,
                Object.freeze({
                    ...row,
                    address: Object.freeze({ ...row.address }),
                    params: Object.freeze({
                        ...row.params,
                        address: Object.freeze({ ...row.params.address }),
                    }),
                }),
            );
        }
        const version = this.version;
        let accepted = false;
        const assertCanCommit = (): void => {
            if (this.version !== version) throw new Error('Stale full-width bindings');
            if (next.size > Math.max(this.getCapacity(), limit))
                throw new Error('Full-width descriptor capacity changed');
        };
        return Object.freeze({
            rows: next,
            assertCanCommit,
            accept: (): void => {
                if (accepted) return;
                assertCanCommit();
                this.rows = next;
                this.version++;
                accepted = true;
            },
        });
    }

    destroy(): void {
        const doc = this.measurement?.root.ownerDocument;
        this.observer?.disconnect();
        this.attributes?.disconnect();
        doc?.fonts?.removeEventListener('loadingdone', this.onFontsChanged);
        doc?.fonts?.removeEventListener('loadingerror', this.onFontsChanged);
        this.colorScheme?.removeEventListener('change', this.onMetricsDirty);
        this.observer = null;
        this.attributes = null;
        this.colorScheme = null;
        this.bindings.clear();
        this.targets.clear();
        this.pending.clear();
        this.measurement?.measurements.destroy();
        this.measurement = null;
        this.metricSnapshot = null;
        this.invalidateCausalEpochs();
        this.capacity = null;
        this.rows = new Map();
        this.version++;
    }

    private getCapacity(): number {
        if (!this.capacity) throw new Error('Cannot prepare destroyed full-width content');
        const capacity = this.capacity();
        if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > 4096)
            throw new Error('Invalid full-width descriptor capacity');
        return capacity;
    }
}

function cssPixels(value: string): number {
    const number = Number.parseFloat(value);
    return Number.isFinite(number) ? number : 0;
}
