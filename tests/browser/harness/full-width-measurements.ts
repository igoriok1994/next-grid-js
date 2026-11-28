import {
    Grid,
    type GridRenderDiagnostics,
    type MountedRowContent,
    type RowContentParams,
} from '../../../src';
import { SurfaceCoordinator } from '../../../src/rendering/SurfaceCoordinator';
import { GridRowContentController } from '../../../src/grid/GridRowContentController';
import { GridPresentationCoordinator } from '../../../src/grid/GridPresentationCoordinator';
import { GridCommandPipeline } from '../../../src/grid/GridCommandPipeline';
import { GridSourceHeightController } from '../../../src/grid/GridSourceHeightController';

export async function verifySourceHeightAcceptanceGuard(): Promise<{
    messages: string[];
    eventsReadable: boolean;
    rows: number;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:600px;height:240px';
    document.body.append(host);
    let grid: Grid<Row> | undefined;
    let accepting = false;
    let attempted = false;
    const messages: string[] = [];
    const prepare = GridSourceHeightController.prototype.prepare;
    GridSourceHeightController.prototype.prepare = function (...args): ReturnType<typeof prepare> {
        const prepared = prepare.apply(this, args);
        return {
            ...prepared,
            accept: (): void => {
                accepting = true;
                try {
                    prepared.accept?.();
                } finally {
                    accepting = false;
                }
            },
        };
    };
    let eventsReadable = false;
    try {
        grid = new Grid<Row>({
            container: host,
            columnDefs: [{ key: 'id', width: 100 }],
            variableRowHeights: { getHeight: (): number => 26 },
            rowSource: {
                getRowCount: (): number => {
                    if (accepting && grid && !attempted) {
                        attempted = true;
                        try {
                            grid.setColumnWidth('id', 200);
                            messages.push('mutation accepted');
                        } catch (cause) {
                            messages.push(String(cause));
                        }
                    }
                    return 20;
                },
                getRow: (index): Row => ({ id: String(index), height: 26, label: '' }),
            },
        });
        grid.addEventListener('columnStateChanged', () => {
            eventsReadable = Boolean(grid?.getState());
        });
        grid.resetRowHeights();
        grid.setColumnWidth('id', 130);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        return {
            messages,
            eventsReadable,
            rows: Number(host.querySelector('[role="grid"]')?.getAttribute('aria-rowcount')) - 1,
        };
    } finally {
        GridSourceHeightController.prototype.prepare = prepare;
        grid?.destroy();
        host.remove();
    }
}

interface Row {
    id: string;
    height: number;
    label: string;
}
interface Capture {
    callback: ResizeObserverCallback;
    observer: ResizeObserver;
    targets: Set<Element>;
}
interface Fixture {
    grid: Grid<Row>;
    host: HTMLElement;
    roots: Map<string, HTMLElement>;
    frames: Readonly<GridRenderDiagnostics>[];
    events: string[];
    errors: string[];
    captures: Capture[];
    factories(): number;
    observations(): number;
    settle(): Promise<void>;
    heights(): number[];
    late(target: Element): void;
    destroy(): void;
}

function createFixture(measure: boolean, maximum = 100, count = 3, stable = true): Fixture {
    const host = document.createElement('div');
    host.style.cssText = 'width:600px;height:240px';
    host.dataset.wp3Measurement = 'true';
    const style = document.createElement('style');
    style.textContent = '[data-wp3-measurement] .grid-row-content-shell{border:0;padding:0}';
    document.head.append(style);
    document.body.append(host);
    const Native = window.ResizeObserver;
    let observations = 0,
        factories = 0;
    const active = new Set<Element>();
    const captures: Capture[] = [];
    window.ResizeObserver = class extends Native {
        private readonly capture: Capture;
        constructor(callback: ResizeObserverCallback) {
            super(callback);
            this.capture = { callback, observer: this, targets: new Set() };
            captures.push(this.capture);
        }
        override observe(target: Element, options?: ResizeObserverOptions): void {
            if (
                target.classList.contains('grid-row-content-inner') &&
                !this.capture.targets.has(target)
            ) {
                observations++;
                active.add(target);
                this.capture.targets.add(target);
            }
            super.observe(target, options);
        }
        override unobserve(target: Element): void {
            active.delete(target);
            this.capture.targets.delete(target);
            super.unobserve(target);
        }
        override disconnect(): void {
            for (const target of this.capture.targets) active.delete(target);
            this.capture.targets.clear();
            super.disconnect();
        }
    };
    const events: string[] = [],
        errors: string[] = [];
    const frames: Readonly<GridRenderDiagnostics>[] = [];
    const roots = new Map<string, HTMLElement>();
    let grid: Grid<Row>;
    try {
        grid = new Grid<Row>({
            container: host,
            columnDefs: [
                { key: 'id', width: 80, pinned: 'start' },
                { key: 'label', width: 1000 },
                { key: 'height', width: 80, pinned: 'end' },
            ],
            rowData:
                count === 3
                    ? [
                          { id: 'a', height: 150, label: 'One' },
                          { id: 'b', height: 150, label: 'Two' },
                          { id: 'c', height: 26, label: 'Ordinary' },
                      ]
                    : Array.from(
                          { length: count },
                          (_, i): Row => ({ id: 'row' + i, height: 150, label: 'Row ' + i }),
                      ),
            getRowId: stable ? (row): string => row.id : undefined,
            rowSelection: false,
            cellSelection: false,
            variableRowHeights: false,
            getFullWidth: (params): boolean => params.data.id !== 'c',
            fullWidthHeight: { estimatedHeight: 80, measureHeight: measure },
            rowHeightBounds: { minHeight: 8, maxHeight: maximum },
            fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
                const element = document.createElement('div');
                const button = document.createElement('button');
                element.append(button);
                const update = (next: Readonly<RowContentParams<Row>>): void => {
                    element.style.height = next.data.height + 'px';
                    button.textContent = next.data.label;
                };
                update(params);
                factories++;
                roots.set(params.data.id, element);
                return {
                    element,
                    update,
                    destroy: (): void => {
                        if (roots.get(params.data.id) === element) roots.delete(params.data.id);
                    },
                };
            },
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
            onError: (event): void => {
                errors.push(event.message);
            },
        });
    } catch (error) {
        window.ResizeObserver = Native;
        host.remove();
        style.remove();
        throw error;
    }
    for (const type of [
        'modelUpdated',
        'stateChanged',
        'historyChanged',
        'selectionChanged',
    ] as const)
        grid.addEventListener(type, () => events.push(type));
    return {
        grid,
        host,
        roots,
        frames,
        events,
        errors,
        captures,
        factories: (): number => factories,
        observations: (): number => observations,
        settle: async (): Promise<void> => {
            for (let i = 0; i < 6; i++)
                await new Promise<void>((done) => requestAnimationFrame(() => done()));
        },
        heights: (): number[] => {
            const shells = new Map(
                [
                    ...host.querySelectorAll<HTMLElement>('.grid-row-content-shell:not([hidden])'),
                ].map((el) => [el.id, el]),
            );
            return [
                ...host.querySelectorAll<HTMLElement>(
                    '.grid-body-center-content > .grid-row[data-row-index]',
                ),
            ]
                .sort((a, b) => Number(a.dataset.rowIndex) - Number(b.dataset.rowIndex))
                .flatMap((row) => {
                    const shell = shells.get(row.getAttribute('aria-owns') ?? '');
                    return shell ? [shell.getBoundingClientRect().height] : [];
                });
        },
        late: (target): void => {
            // Delivered box data is deliberately wrong: production must reread current intrinsic DOM.
            const entry = {
                target,
                contentRect: new DOMRect(0, 0, 600, 9999),
            } as ResizeObserverEntry;
            for (const capture of captures) capture.callback([entry], capture.observer);
        },
        destroy: (): void => {
            try {
                grid.destroy();
                if (active.size) throw new Error('Full-width observers survived teardown');
            } finally {
                window.ResizeObserver = Native;
                host.remove();
                style.remove();
            }
        },
    };
}

export async function verifyIntrinsicMeasurement(measure: boolean): Promise<{
    heights: number[];
    overflow: boolean;
    focused: boolean;
    contentObservers: number;
    remainingObservers: number;
    events: string[];
    frames: number;
    correctionFrames: number;
}> {
    const f = createFixture(measure);
    try {
        await f.settle();
        const content = f.host.querySelector<HTMLElement>('.grid-row-content-shell:not([hidden])')!;
        content.focus();
        return {
            heights: f.heights(),
            overflow: content.scrollHeight > content.clientHeight,
            focused: document.activeElement === content,
            contentObservers: f.observations(),
            remainingObservers: 0,
            events: [...f.events, ...f.errors],
            frames: f.frames.length,
            correctionFrames: f.frames.filter((frame) => frame.rowContent?.measuredValues).length,
        };
    } finally {
        f.destroy();
    }
}

export async function verifyMeasurementEpochs(): Promise<{
    steps: number[];
    errors: number;
    events: string[];
    factories: number;
    metadata: GridRenderDiagnostics['rowContent'];
}> {
    const f = createFixture(true, 200);
    const steps: number[] = [];
    try {
        await f.settle();
        steps.push(f.heights()[0]);
        for (const height of [100, 60, 40, 30]) {
            f.roots.get('a')!.style.height = height + 'px';
            await f.settle();
            steps.push(f.heights()[0]);
        }
        f.grid.resetRowHeights([{ rowId: 'a' }]);
        await f.settle();
        steps.push(f.heights()[0]);
        const root = f.host.querySelector<HTMLElement>('.grid-container')!;
        root.style.setProperty('--next-grid-font-size', '18px');
        await f.settle();
        f.roots.get('a')!.style.height = '20px';
        await f.settle();
        steps.push(f.heights()[0]);
        document.fonts.dispatchEvent(new Event('loadingdone'));
        await f.settle();
        f.roots.get('a')!.style.height = '10px';
        await f.settle();
        steps.push(f.heights()[0]);
        root.style.color = 'rgb(12, 34, 56)';
        await f.settle();
        f.roots.get('a')!.style.height = '9px';
        await f.settle();
        steps.push(f.heights()[0]);
        f.host.style.width = '640px';
        await f.settle();
        f.roots.get('a')!.replaceChildren();
        f.roots.get('a')!.style.height = '0px';
        await f.settle();
        steps.push(f.heights()[0]);
        return {
            steps,
            errors: f.errors.length,
            events: f.events,
            factories: f.factories(),
            metadata: f.frames[f.frames.length - 1]?.rowContent,
        };
    } finally {
        f.destroy();
    }
}

export async function verifyLateMeasurements(): Promise<{
    heights: number[];
    errors: string[];
    events: string[];
}> {
    const f = createFixture(true, 200);
    try {
        await f.settle();
        const old = f.roots.get('a')!.parentElement!;
        f.grid.applyRowTransaction({
            update: [{ rowId: 'a', data: { id: 'a', height: 40, label: 'Changed' } }],
        });
        await f.settle();
        const before = f.heights();
        f.late(old);
        await f.settle();
        if (JSON.stringify(f.heights()) !== JSON.stringify(before))
            throw new Error('Late observation retargeted stale box data');
        return { heights: f.heights(), errors: f.errors, events: f.events };
    } finally {
        f.destroy();
    }
}

export async function verifyRecycledMeasurement(): Promise<{
    reused: boolean;
    heights: number[];
    errors: string[];
    events: string[];
}> {
    const f = createFixture(true, 200, 1000);
    try {
        await f.settle();
        const old = [...f.roots.values()].map((root) => root.parentElement!);
        const labels = new Map(old.map((inner) => [inner, inner.parentElement!.ariaLabel]));
        const viewport = f.host.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = viewport.scrollHeight;
        await f.settle();
        const reused = old.find(
            (inner) =>
                !inner.parentElement!.hidden &&
                inner.parentElement!.ariaLabel !== labels.get(inner),
        );
        for (const root of f.roots.values()) root.style.height = '40px';
        await f.settle();
        const before = f.heights();
        if (reused) f.late(reused);
        await f.settle();
        if (JSON.stringify(f.heights()) !== JSON.stringify(before))
            throw new Error('Late recycled delivery changed accepted heights');
        return { reused: !!reused, heights: f.heights(), errors: f.errors, events: f.events };
    } finally {
        f.destroy();
    }
}

export async function verifyMeasurementRepair(): Promise<{
    steps: number[];
    writes: number;
    errors: string[];
    events: string[];
}> {
    const f = createFixture(true, 200);
    const original = SurfaceCoordinator.prototype.writeOffsets;
    let writes = 0;
    try {
        await f.settle();
        f.host.style.height = '100px';
        await f.settle();
        const viewport = f.host.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = 170;
        await f.settle();
        SurfaceCoordinator.prototype.writeOffsets = function (left, top): void {
            writes++;
            SurfaceCoordinator.prototype.writeOffsets = original;
            throw new Error('WP3 injected native offset failure ' + left + '/' + top);
        };
        const steps: number[] = [];
        for (const height of [100, 60, 40]) {
            f.roots.get('a')!.style.height = height + 'px';
            await f.settle();
            steps.push(f.heights()[0]);
        }
        return { steps, writes, errors: f.errors, events: f.events };
    } finally {
        SurfaceCoordinator.prototype.writeOffsets = original;
        f.destroy();
    }
}

export async function verifyMeasurementRejection(): Promise<{
    rejected: number[];
    recovered: number[];
    frozen: number[];
    resetRejected: boolean;
    errors: string[];
    events: string[];
}> {
    const f = createFixture(true, 200);
    const presentation = Reflect.get(f.grid, 'presentation');
    if (!(presentation instanceof GridPresentationCoordinator))
        throw new Error('Missing presentation owner');
    const services: unknown = Reflect.get(presentation, 'services');
    if (!services || typeof services !== 'object') throw new Error('Missing presentation services');
    const validate: unknown = Reflect.get(services, 'validatePoolCapacity');
    if (typeof validate !== 'function') throw new Error('Missing pool validator');
    let reject = false;
    Reflect.set(services, 'validatePoolCapacity', (...args: unknown[]): void => {
        if (reject) throw new Error('WP3 injected candidate capacity failure');
        Reflect.apply(validate, services, args);
    });
    try {
        await f.settle();
        reject = true;
        f.roots.get('a')!.style.height = '100px';
        f.roots.get('b')!.style.height = '110px';
        await f.settle();
        const rejected = f.heights();
        reject = false;
        f.roots.get('a')!.style.height = '90px';
        f.roots.get('b')!.style.height = '95px';
        await f.settle();
        const recovered = f.heights();
        let resetRejected = false;
        reject = true;
        try {
            f.grid.resetRowHeights([{ rowId: 'a' }]);
        } catch {
            resetRejected = true;
        }
        reject = false;
        for (const height of [60, 40]) {
            f.roots.get('a')!.style.height = height + 'px';
            await f.settle();
        }
        return {
            rejected,
            recovered,
            frozen: f.heights(),
            resetRejected,
            errors: f.errors,
            events: f.events,
        };
    } finally {
        Reflect.set(services, 'validatePoolCapacity', validate);
        f.destroy();
    }
}

export async function verifyMeasurementPressure(): Promise<{
    fallback: number[];
    restored: number[];
    metadata: GridRenderDiagnostics['rowContent'];
    pressureErrors: number;
    cleaned: boolean;
}> {
    const f = createFixture(true, 200, 400);
    const controller = Reflect.get(f.grid, 'rowContentController');
    if (!(controller instanceof GridRowContentController)) throw new Error('Missing content owner');
    let destroyed = false;
    try {
        await f.settle();
        for (
            let i = controller.getMetadataCounts().causal;
            i < controller.getMeasurementCapacity();
            i++
        )
            controller.getCausalEpoch('pressure:' + i, 'test-pressure');
        const viewport = f.host.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = viewport.scrollHeight;
        await f.settle();
        const fallback = f.heights();
        document.fonts.dispatchEvent(new Event('loadingdone'));
        await f.settle();
        const restored = f.heights();
        const metadata = f.frames[f.frames.length - 1]?.rowContent;
        const pressureErrors = f.errors.filter((error) =>
            error.includes('metadata-pressure'),
        ).length;
        const late = [...f.roots.values()][0]?.parentElement;
        f.destroy();
        destroyed = true;
        const signals = controller.getSignalVersion();
        const frames = f.frames.length;
        if (late) f.late(late);
        document.fonts.dispatchEvent(new Event('loadingdone'));
        await f.settle();
        const counts = controller.getMetadataCounts();
        return {
            fallback,
            restored,
            metadata,
            pressureErrors,
            cleaned:
                signals === controller.getSignalVersion() &&
                frames === f.frames.length &&
                Object.values(counts).every((count) => count === 0),
        };
    } finally {
        if (!destroyed) f.destroy();
    }
}

export async function verifyMeasurementChrome(): Promise<number[]> {
    const f = createFixture(true, 200);
    try {
        for (const root of f.roots.values()) root.style.height = '40px';
        const style = document.createElement('style');
        style.textContent =
            '[data-wp3-measurement] .grid-row-content-shell{border:3px solid;padding:5px}';
        f.host.append(style);
        await f.settle();
        return f.heights();
    } finally {
        f.destroy();
    }
}

export async function verifyOffpageMeasurementReset(stable: boolean): Promise<{
    hidden: boolean;
    heights: number[];
    errors: string[];
}> {
    const f = createFixture(true, 200, 3, stable);
    try {
        await f.settle();
        const pipeline = Reflect.get(f.grid, 'commandPipeline');
        if (!(pipeline instanceof GridCommandPipeline)) throw new Error('Missing command owner');
        const epoch = pipeline.getIdentityModel().getDataEpoch();
        f.grid.setPaginationState({ enabled: true, page: 1, pageSize: 1 });
        await f.settle();
        const hidden = !f.roots.has('a');
        f.grid.resetRowHeights([
            stable ? { rowId: 'a' } : { kind: 'source', sourceIndex: 0, dataEpoch: epoch },
        ]);
        await f.settle();
        f.grid.setPaginationState({ enabled: true, page: 0, pageSize: 1 });
        await f.settle();
        return { hidden, heights: f.heights(), errors: f.errors };
    } finally {
        f.destroy();
    }
}

export async function mountFullWidthInteraction(): Promise<{
    accepted: boolean;
    cellRejected: boolean;
}> {
    keyboardFixture?.destroy();
    keyboardFixture = createFixture(false);
    await keyboardFixture.settle();
    const grid = keyboardFixture.grid;
    const accepted = grid.setFocusedFullWidthRow({ rowId: 'b' });
    const cellRejected = !grid.setFocusedCell({ row: { rowId: 'b' }, colId: 'label' });
    grid.setFocusedCell({ row: { rowId: 'c' }, colId: 'label' });
    await keyboardFixture.settle();
    const button = keyboardFixture.roots.get('b')!.querySelector('button')!;
    button.addEventListener('keydown', (event): void => {
        if (event.key === 'Escape' && button.dataset.consume === 'true') event.preventDefault();
    });
    return { accepted, cellRejected };
}

export function interactionFocus(): ReturnType<Grid<Row>['getFocusPosition']> {
    return keyboardFixture!.grid.getFocusPosition();
}

let keyboardFixture: Fixture | null = null;
export async function mountMeasurementKeyboard(): Promise<void> {
    keyboardFixture?.destroy();
    keyboardFixture = createFixture(true);
    await keyboardFixture.settle();
}
export function destroyMeasurementKeyboard(): void {
    keyboardFixture?.destroy();
    keyboardFixture = null;
}
