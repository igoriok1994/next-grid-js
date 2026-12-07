import 'next-grid-js/styles.css';
import { Grid } from 'next-grid-js';
import type { FullWidthParams, MountedRowContent, DataRowHeightParams } from 'next-grid-js';

export async function verifyPresentationStyleReadOrder(): Promise<{
    readsWithProbe: number;
    probes: number;
    pageEnabled: boolean;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width: 640px; height: 360px';
    document.body.append(host);
    const instance = new Grid({
        container: host,
        columnDefs: [{ key: 'id' }],
        rowData: Array.from({ length: 30 }, (_, id) => ({ id })),
    });
    const observer = new MutationObserver(() => {});
    const original = window.getComputedStyle;
    try {
        await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
        observer.observe(host, { childList: true });
        const viewport = host.querySelector('.grid-body-viewport');
        let readsWithProbe = 0;
        window.getComputedStyle = (element, pseudo): CSSStyleDeclaration => {
            if (element === viewport && host.querySelector('[data-grid-presentation-probe]'))
                readsWithProbe++;
            return original.call(window, element, pseudo);
        };
        instance.setPaginationState({ enabled: true, page: 0, pageSize: 10 });
        const probes = observer
            .takeRecords()
            .flatMap(({ addedNodes }) => Array.from(addedNodes))
            .filter(
                (node) =>
                    node instanceof HTMLElement && node.dataset.gridPresentationProbe === 'root',
            ).length;
        return { readsWithProbe, probes, pageEnabled: instance.getPaginationState().enabled };
    } finally {
        window.getComputedStyle = original;
        observer.disconnect();
        instance.destroy();
        host.remove();
    }
}

export async function verifyThemedHeaderReuse(): Promise<{ headerHeight: number; probes: number }> {
    const host = document.createElement('div');
    host.className = 'grid-themed-header-fixture';
    host.style.cssText = 'width: 640px; height: 360px';
    const style = document.createElement('style');
    style.textContent =
        '.grid-themed-header-fixture .grid-container { --next-grid-header-height: 42px; }';
    document.head.append(style);
    document.body.append(host);
    const instance = new Grid({
        container: host,
        columnDefs: [{ key: 'id' }],
        rowData: [{ id: 1 }],
    });
    const settle = (): Promise<void> =>
        new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
    const observer = new MutationObserver(() => {});
    try {
        await settle();
        const headerHeight = host.querySelector<HTMLElement>('.grid-header')!.offsetHeight;
        observer.observe(host, { childList: true });
        instance.refreshRows();
        const probes = observer
            .takeRecords()
            .flatMap(({ addedNodes }) => Array.from(addedNodes))
            .filter(
                (node) =>
                    node instanceof HTMLElement && node.dataset.gridPresentationProbe === 'root',
            ).length;
        return { headerHeight, probes };
    } finally {
        observer.disconnect();
        instance.destroy();
        host.remove();
        style.remove();
    }
}

export async function verifyDirectRowBinding(): Promise<{
    countReads: number;
    rowReads: number[];
    text: string[];
}> {
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { DirectRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 3, 1);
    const columns = new ColumnModel<{ id: string }>([{ key: 'id' }]);
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 26);
    let countReads = 0;
    const rowReads: number[] = [];
    const model = new DirectRowModel({
        getRowCount: (): number => {
            countReads++;
            return 2;
        },
        getRow: (index): { id: string } | undefined => {
            rowReads.push(index);
            return index === 0 ? { id: 'first' } : undefined;
        },
    });
    countReads = 0;
    try {
        renderer.render(
            model,
            { first: 0, last: 2 },
            { first: 0, last: 0 },
            { logicalScrollTop: 0, physicalScrollTop: 0 },
        );
        return {
            countReads,
            rowReads,
            text: [0, 1, 2].map(
                (index) => host.querySelector(`[data-row-index="${index}"]`)?.textContent ?? '',
            ),
        };
    } finally {
        renderer.destroy();
    }
}

export async function verifyMappedRowBinding(): Promise<{
    lookups: number[];
    bound: (string | undefined)[][];
}> {
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 2, 1);
    const columns = new ColumnModel<{ id: string }>([{ key: 'id' }]);
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 26);
    const model = new ClientSideRowModel([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    model.commitDisplayView(
        { mapping: Uint32Array.of(2, 0, 1), totalRowCount: 3, windowStart: 1, windowLength: 2 },
        1,
    );
    const lookups: number[] = [];
    const resolveIndex = model.getSourceIndex.bind(model);
    model.getSourceIndex = (rank): number | undefined => {
        lookups.push(rank);
        return resolveIndex(rank);
    };
    try {
        renderer.render(
            model,
            { first: 0, last: 1 },
            { first: 0, last: 0 },
            { logicalScrollTop: 0, physicalScrollTop: 0 },
        );
        return {
            lookups,
            bound: [0, 1].map((rank) => {
                const row = host.querySelector<HTMLElement>(`[data-row-index="${rank}"]`);
                return [row?.dataset.sourceIndex, row?.textContent ?? undefined];
            }),
        };
    } finally {
        renderer.destroy();
    }
}

export async function verifyRowOwnershipReuse(): Promise<{
    joins: number;
    reordered: boolean;
    clipped: boolean;
}> {
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    const columns = new ColumnModel<{ id: number; label: string }>([
        { key: 'id' },
        { key: 'label' },
    ]);
    const model = new ClientSideRowModel([{ id: 1, label: 'One' }]);
    pool.ensureCapacity(host, 1, 2);
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 26);
    const frame = (last: number): void => {
        renderer.render(
            model,
            { first: 0, last: 0 },
            { first: 0, last },
            { logicalScrollTop: 0, physicalScrollTop: 0 },
            { centerCanvasWidth: 300 },
        );
    };
    let joins = 0;
    const join = Array.prototype.join;
    try {
        frame(1);
        const row = host.querySelector('[role="row"]')!;
        const id = host.querySelector('[data-column-id="id"]')!.id;
        const label = host.querySelector('[data-column-id="label"]')!.id;
        try {
            Array.prototype.join = function (this: unknown[], separator?: string): string {
                const first = this[0];
                if (
                    separator === ' ' &&
                    typeof first === 'string' &&
                    first.startsWith('next-grid-rows-') &&
                    first.includes('-cell-')
                )
                    joins++;
                return join.call(this, separator);
            };
            model.invalidate();
            frame(1);
        } finally {
            Array.prototype.join = join;
        }
        columns.commitPrepared(
            columns.prepareColumnState({
                version: 1,
                columns: [{ colId: 'label' }, { colId: 'id' }],
                applyOrder: true,
            })!,
        );
        frame(1);
        const reordered = row.getAttribute('aria-owns') === `${label} ${id}`;
        frame(0);
        const clipped = row.getAttribute('aria-owns') === label;
        return { joins, reordered, clipped };
    } finally {
        renderer.destroy();
    }
}

export async function verifyPlainTextReuse(): Promise<{
    refreshed: boolean;
    replaced: boolean;
    formatted: string[];
    hiddenText: string;
    recycled: boolean;
}> {
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    const model = new ClientSideRowModel([{ id: 1 }]);
    const formatted: string[] = [];
    pool.ensureCapacity(host, 1, 1);
    const columns = new ColumnModel<{ id: number }>([
        {
            key: 'id',
            formatter: ({ value }): string => {
                const text = String(value);
                formatted.push(text);
                return text;
            },
        },
    ]);
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 26);
    const scroll = { logicalScrollTop: 0, physicalScrollTop: 0 };
    const frame = (rows: typeof model, last: number): void => {
        renderer.render(rows, { first: 0, last }, { first: 0, last: 0 }, scroll);
    };
    try {
        frame(model, 0);
        const cell = host.querySelector('.grid-cell')!;
        const text = cell.firstChild;
        model.invalidate();
        frame(model, 0);
        const refreshed = cell.firstChild === text && cell.textContent === '1';
        const replacement = new ClientSideRowModel([{ id: 2 }]);
        frame(replacement, 0);
        const replaced = cell.firstChild === text && cell.textContent === '2';
        frame(replacement, -1);
        const hiddenText = cell.textContent ?? '';
        const recycled = cell.firstChild === text;
        return { refreshed, replaced, formatted, hiddenText, recycled };
    } finally {
        renderer.destroy();
    }
}

export async function verifyFractionalHeightReset(): Promise<{
    placements: number[][][];
    invalidRejected: number;
    fragmentsAgree: boolean;
}> {
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 3, 1, {
        start: document.createElement('div'),
        end: document.createElement('div'),
    });
    const renderer = new RowRenderer(
        pool,
        new ColumnModel<{ id: number }>([{ key: 'id', width: 100 }]),
        new ValueService(),
        host,
        26,
    );
    const model = new ClientSideRowModel([{ id: 0 }, { id: 1 }, { id: 2 }]);
    const placements: number[][][] = [];
    let invalidRejected = 0;
    let fragmentsAgree = true;
    try {
        for (const height of [26, 13.5, 0.5, 26]) {
            renderer.setRowHeight(height);
            renderer.render(
                model,
                { first: 0, last: 2 },
                { first: 0, last: 0 },
                {
                    logicalScrollTop: 0,
                    physicalScrollTop: 0,
                },
            );
            placements.push(
                [...renderer.getActiveRows().values()].map((row) => [row.top, row.height]),
            );
            for (const row of renderer.getActiveRows().values())
                for (const element of [row.element, row.fragments!.start, row.fragments!.end])
                    fragmentsAgree &&=
                        element.style.height === `${height}px` &&
                        element.style.transform === row.element.style.transform;
        }
        for (const height of [0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
            try {
                renderer.setRowHeight(height);
            } catch {
                invalidRejected++;
            }
        }
        return { placements, invalidRejected, fragmentsAgree };
    } finally {
        renderer.destroy();
    }
}

export async function verifyHierarchyAnchorGeometry(): Promise<{
    capturedIndex: number | undefined;
    intraRow: number | undefined;
    restoredTop: number;
}> {
    const { RemoteRowModel } = await import('../../../src/model/RemoteRowModel');
    const { ViewportModel } = await import('../../../src/rendering/ViewportModel');
    const { RowHeightIndex } = await import('../../../src/model/RowHeightIndex');
    const viewport = new ViewportModel(26);
    viewport.setRowGeometry(new RowHeightIndex(3, 20).withHeight(0, 10).withHeight(1, 30));
    let snapshot = { width: 240, height: 10, scrollLeft: 0, scrollTop: 25 };
    viewport.update(snapshot);
    let version = 0;
    // Only the anchor service boundary is exercised; no unsupported remote mode is enabled.
    const model = Object.assign(Object.create(RemoteRowModel.prototype) as object, {
        // The core recognizes remote rows by their kind.
        kind: 'serverSide',
        getHierarchyStore: () => ({}),
        getMappingVersion: () => version,
        getPaginationState: () => ({ enabled: false, page: 0, pageSize: 100 }),
        captureHierarchyAnchor: (index: number) => ({
            owner: 'wp1',
            generation: 0,
            handle: undefined,
            parent: null,
            siblingIndex: index,
        }),
        resolveHierarchyAnchor: () => 1,
    });
    const owner = {
        hierarchyScrollAnchor: null as { displayIndex: number; intraRow: number } | null,
        calibration: { isMeasurable: true },
        viewportModel: viewport,
        surfaceCoordinator: {
            getNativeOffsets: (): Pick<typeof snapshot, 'scrollTop' | 'scrollLeft'> => ({
                scrollTop: snapshot.scrollTop,
                scrollLeft: 0,
            }),
            writeOffsets: (left: number, top: number): void => {
                snapshot = { ...snapshot, scrollLeft: left, scrollTop: top };
            },
        },
        captureViewport: (): typeof snapshot => snapshot,
    };
    // The anchor service now lives on the frame coordinator; it reads grid state through its host.
    const { GridFrameCoordinator } = await import('../../../src/grid/GridFrameCoordinator');
    const coordinator = Object.assign(Object.create(GridFrameCoordinator.prototype) as object, {
        host: owner,
        captureViewport: owner.captureViewport,
    });
    const capture = Reflect.get(GridFrameCoordinator.prototype, 'captureHierarchyScrollAnchor') as (
        model: object,
        count: number,
        scroll: import('../../../src').VerticalScrollState,
    ) => void;
    const restore = Reflect.get(GridFrameCoordinator.prototype, 'restoreHierarchyScrollAnchor') as (
        model: object,
        count: number,
        snapshot: import('../../../src').ViewportSnapshot,
        top: number,
    ) => import('../../../src').ViewportSnapshot;
    capture.call(coordinator, model, 3, viewport.getVerticalScrollState(3));
    const capturedIndex = owner.hierarchyScrollAnchor?.displayIndex;
    const intraRow = owner.hierarchyScrollAnchor?.intraRow;
    viewport.setRowGeometry(new RowHeightIndex(3, 20).withHeight(0, 40));
    version++;
    const restored = restore.call(coordinator, model, 3, snapshot, 25);
    return { capturedIndex, intraRow, restoredTop: restored.scrollTop };
}

export async function verifyRowLayoutWrites(): Promise<{
    height: number;
    display: number;
    transform: number;
    positions: number[];
    recycledTransforms: string[];
}> {
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 3, 1);
    const renderer = new RowRenderer(
        pool,
        new ColumnModel<{ id: number }>([{ key: 'id', width: 100 }]),
        new ValueService(),
        host,
        13.5,
    );
    const rows = new ClientSideRowModel([{ id: 0 }, { id: 1 }, { id: 2 }]);
    const range = { first: 0, last: 2 };
    const columns = { first: 0, last: 0 };
    renderer.render(rows, range, columns, { logicalScrollTop: 0, physicalScrollTop: 0 });
    const counts = { height: 0, display: 0, transform: 0 };
    for (const row of renderer.getActiveRows().values()) {
        const style = row.element.style;
        Object.defineProperty(row.element, 'style', {
            configurable: true,
            value: new Proxy(style, {
                get(target, key): unknown {
                    return Reflect.get(target, key, target);
                },
                set(target, key, value): boolean {
                    if (key === 'height' || key === 'display' || key === 'transform') counts[key]++;
                    return Reflect.set(target, key, value, target);
                },
            }),
        });
    }
    renderer.render(rows, range, columns, { logicalScrollTop: 0, physicalScrollTop: 1 });
    const positions = [...renderer.getActiveRows().values()].map((row) => row.top);
    const writes = { ...counts };
    renderer.render(rows, { first: 0, last: -1 }, columns, {
        logicalScrollTop: 0,
        physicalScrollTop: 0,
    });
    renderer.render(rows, range, columns, { logicalScrollTop: 1, physicalScrollTop: 0 });
    const recycledTransforms = [...renderer.getActiveRows().values()].map(
        (row) => row.element.style.transform,
    );
    const result = { ...writes, positions, recycledTransforms };
    renderer.destroy();
    return result;
}

export async function verifySharedUniformBinding(): Promise<{
    calls: number;
    layoutReads: number;
    columnReads: number;
    shared: boolean;
    placements: number[][];
    fallback: number[];
}> {
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { UniformRowGeometry } = await import('../../../src/rendering/RowGeometry');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 3, 1);
    const columns = new ColumnModel<{ id: number }>([{ key: 'id' }]);
    let layoutReads = 0;
    let columnReads = 0;
    const readLayout = columns.getLayoutSnapshot.bind(columns);
    const readColumn = columns.getRenderColumn.bind(columns);
    columns.getLayoutSnapshot = (): ReturnType<typeof readLayout> => {
        layoutReads++;
        return readLayout();
    };
    columns.getRenderColumn = (index): ReturnType<typeof readColumn> => {
        columnReads++;
        return readColumn(index);
    };
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 26);
    const model = new ClientSideRowModel([{ id: 0 }, { id: 1 }, { id: 2 }]);
    let calls = 0;
    const geometry = new Proxy(new UniformRowGeometry(3, 13.5), {
        get(target, key, receiver): unknown {
            if (['slotOfDataRank', 'offsetOf', 'heightOf'].includes(String(key)))
                return (): never => {
                    calls++;
                    throw new Error('Uniform binding must remain arithmetic');
                };
            return Reflect.get(target, key, receiver);
        },
    });
    try {
        renderer.render(
            model,
            { first: 0, last: 2 },
            { first: 0, last: 0 },
            {
                logicalScrollTop: 0,
                physicalScrollTop: 0,
            },
            { centerCanvasWidth: 100, rowGeometry: geometry },
        );
        const placements = [...renderer.getActiveRows().values()].map((row) => [
            row.top,
            row.height,
        ]);
        const shared = Reflect.get(renderer, 'rowGeometry') === geometry;
        renderer.render(
            model,
            { first: 0, last: 2 },
            { first: 0, last: 0 },
            {
                logicalScrollTop: 0,
                physicalScrollTop: 0,
            },
        );
        const fallback = [...renderer.getActiveRows().values()].map((row) => row.height);
        return { calls, layoutReads, columnReads, shared, placements, fallback };
    } finally {
        renderer.destroy();
    }
}

export async function verifyRowGeometryBinding(): Promise<{
    lookups: number;
    placements: number[][];
    errors: number;
    detailGeometryChecks: number;
}> {
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    const { RowPool } = await import('../../../src/rendering/RowPool');
    const { RowHeightIndex } = await import('../../../src/model/RowHeightIndex');
    const { DetailRowGeometry } = await import('../../../src/rendering/DetailRowGeometry');
    const { ColumnModel } = await import('../../../src/model/ColumnModel');
    const { ClientSideRowModel } = await import('../../../src/model/RowModel');
    const { ValueService } = await import('../../../src/model/ValueService');
    let lookups = 0;
    const base = new RowHeightIndex(3, 13.5);
    const geometry = new Proxy(base, {
        get(target, key, receiver): unknown {
            if (key === 'slotOfDataRank')
                return (rank: number): number | undefined => {
                    lookups++;
                    return target.slotOfDataRank(rank);
                };
            return Reflect.get(target, key, receiver);
        },
    });
    const host = document.createElement('div');
    const pool = new RowPool();
    pool.ensureCapacity(host, 3, 1);
    const columns = new ColumnModel<{ id: number }>([{ key: 'id', width: 100 }]);
    const renderer = new RowRenderer(pool, columns, new ValueService(), host, 13.5);
    const rows = new ClientSideRowModel([{ id: 0 }, { id: 1 }, { id: 2 }]);
    let detailGeometryChecks = 0;
    const previousBrand = Object.getOwnPropertyDescriptor(DetailRowGeometry, Symbol.hasInstance);
    Object.defineProperty(DetailRowGeometry, Symbol.hasInstance, {
        configurable: true,
        value(value: unknown): boolean {
            detailGeometryChecks++;
            return Reflect.apply(Function.prototype[Symbol.hasInstance], DetailRowGeometry, [
                value,
            ]) as boolean;
        },
    });
    let stats: ReturnType<typeof renderer.render>;
    try {
        stats = renderer.render(
            rows,
            { first: 0, last: 2 },
            { first: 0, last: 0 },
            { logicalScrollTop: 0, physicalScrollTop: 0 },
            { centerCanvasWidth: 100, rowGeometry: geometry },
        );
    } finally {
        if (previousBrand)
            Object.defineProperty(DetailRowGeometry, Symbol.hasInstance, previousBrand);
        else Reflect.deleteProperty(DetailRowGeometry, Symbol.hasInstance);
    }
    const placements = [...renderer.getActiveRows().values()].map((row) => [row.top, row.height]);
    renderer.destroy();
    return { lookups, placements, errors: stats.errors.length, detailGeometryChecks };
}

export async function verifyPresentationReuse(): Promise<{
    unchanged: number;
    widthChanged: number;
    heightChanged: number;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:480px;height:260px';
    document.body.append(host);
    const instance = new Grid({
        container: host,
        columnDefs: [{ key: 'id', width: 100 }],
        rowData: [{ id: 1 }, { id: 2 }],
    });
    const observer = new MutationObserver(() => {});
    const probes = (): number =>
        observer
            .takeRecords()
            .flatMap((record) => [...record.addedNodes])
            .filter(
                (node) =>
                    node instanceof HTMLElement && node.dataset.gridPresentationProbe === 'root',
            ).length;
    try {
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        observer.observe(host, { childList: true, subtree: true });
        instance.refreshRows();
        const unchanged = probes();
        host.style.width = '520px';
        instance.refreshRows();
        const widthChanged = probes();
        host.style.height = '180px';
        instance.refreshRows();
        const heightChanged = probes();
        return { unchanged, widthChanged, heightChanged };
    } finally {
        observer.disconnect();
        instance.destroy();
        host.remove();
    }
}

const wp3 = new URLSearchParams(location.search).has('wp3');
if (wp3) document.querySelector<HTMLElement>('#grid')!.style.height = '200px';
const rows = Array.from({ length: wp3 ? 8 : 1000 }, (_, index) => ({
    id: index + 1,
    height: 26 + (index % 4) * 26,
    label: (index % 2 ? 'Odd' : 'Even') + ` row ${index + 1}`,
}));

export async function verifyDisabledLayoutWork(): Promise<{
    fixedFrames: number;
    fixedGeometryFrames: number;
    indexedFrames: number;
    indexedGeometryFrames: number;
    detailCalls: number;
    geometryMismatches: number;
}> {
    const { RowRenderer } = await import('../../../src/rendering/RowRenderer');
    type Renderer = import('../../../src/rendering/RowRenderer').RowRenderer<object>;
    const host = document.createElement('div');
    host.style.cssText = 'width:240px;height:130px';
    document.body.append(host);
    const originalRender = RowRenderer.prototype.render;
    const originalToggle = Reflect.get(RowRenderer.prototype, 'bindDetailToggle') as (
        ...args: unknown[]
    ) => void;
    const result = {
        fixedFrames: 0,
        fixedGeometryFrames: 0,
        indexedFrames: 0,
        indexedGeometryFrames: 0,
        detailCalls: 0,
        geometryMismatches: 0,
    };
    let indexed = false;
    RowRenderer.prototype.render = function (
        this: Renderer,
        ...args: Parameters<Renderer['render']>
    ): ReturnType<Renderer['render']> {
        if (host.contains(Reflect.get(this, 'bodyContent') as HTMLElement)) {
            if (instance) {
                const owner = Reflect.get(
                    instance,
                    'viewportModel',
                ) as import('../../../src/rendering/ViewportModel').ViewportModel;
                if (args[4]?.rowGeometry !== owner.getRowGeometry(args[0].getDisplayedRowCount()))
                    result.geometryMismatches++;
            }
            if (indexed) {
                result.indexedFrames++;
                if (args[4]?.rowGeometry) result.indexedGeometryFrames++;
            } else {
                result.fixedFrames++;
                if (args[4]?.rowGeometry) result.fixedGeometryFrames++;
            }
        }
        return Reflect.apply(originalRender, this, args);
    };
    Reflect.set(
        RowRenderer.prototype,
        'bindDetailToggle',
        function (this: Renderer, ...args: unknown[]) {
            if (host.contains(Reflect.get(this, 'bodyContent') as HTMLElement))
                result.detailCalls++;
            return Reflect.apply(originalToggle, this, args);
        },
    );
    let instance: Grid<(typeof rows)[number]> | undefined;
    try {
        for (const variable of [false, true]) {
            indexed = variable;
            instance = new Grid({
                container: host,
                rowData: rows.slice(0, 20),
                columnDefs: [{ key: 'id' }],
                rowHeight: 13.5,
                ...(variable ? { variableRowHeights: { getHeight: (): number => 26 } } : {}),
            });
            instance.refreshRows();
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            instance.destroy();
            instance = undefined;
        }
        return result;
    } finally {
        instance?.destroy();
        RowRenderer.prototype.render = originalRender;
        Reflect.set(RowRenderer.prototype, 'bindDetailToggle', originalToggle);
        host.remove();
    }
}
export type LayoutRow = (typeof rows)[number];
const fullWidth = wp3 || new URLSearchParams(location.search).has('fullWidth');
let wp3FullWidthEnabled = true;
const throwFullWidth = new URLSearchParams(location.search).has('throwFullWidth');
const detailEnabled = new URLSearchParams(location.search).has('detail');
const gatedDetail = new URLSearchParams(location.search).has('gateDetail');
const nestedDetail = new URLSearchParams(location.search).has('nestedDetail');
const paged = new URLSearchParams(location.search).has('paged');
const throwDetail = new URLSearchParams(location.search).has('throwDetail');
let releaseDetail: (() => void) | undefined;
let retainedChild: { getState(): unknown } | undefined;
let detailMounts = 0,
    detailDisposals = 0;
let mounted = 0,
    disposed = 0;
function showLifecycle(): void {
    document.querySelector('#lifecycle')!.textContent = `${mounted}/${disposed}`;
}
export const grid = new Grid({
    container: document.querySelector<HTMLElement>('#grid')!,
    rowData: rows,
    ...(wp3
        ? {
              direction: new URLSearchParams(location.search).has('rtl')
                  ? ('rtl' as const)
                  : ('ltr' as const),
              rowHeight: 13.5,
          }
        : {}),
    ...(paged
        ? {
              initialState: {
                  version: 1 as const,
                  pagination: { enabled: true, page: 0, pageSize: 1 },
              },
          }
        : {}),
    variableRowHeights: wp3
        ? false
        : {
              getHeight: (params): number | undefined =>
                  params.kind === 'data' ? params.data.height : undefined,
          },
    ...(detailEnabled
        ? {
              detail: {
                  isMaster: (): boolean => true,
                  estimatedHeight: 160,
                  measureHeight: false,
                  renderer: async ({
                      document,
                      registerChild,
                  }: import('../../../src').DetailRendererParams<LayoutRow>): Promise<
                      MountedRowContent<LayoutRow>
                  > => {
                      if (gatedDetail)
                          await new Promise<void>((resolve) => {
                              releaseDetail = resolve;
                              document.querySelector('#status')!.textContent = 'Waiting';
                          });
                      else await new Promise<void>((resolve) => setTimeout(resolve, 80));
                      if (throwDetail) {
                          detailMounts++;
                          document.querySelector('#status')!.textContent =
                              `${detailMounts}/${detailDisposals}`;
                          throw new Error('Detail load failed');
                      }
                      const element = document.createElement('div');
                      element.textContent = 'Loaded detail';
                      if (nestedDetail) {
                          element.textContent = '';
                          element.style.cssText = 'width:100%;height:140px';
                          const child = new Grid({
                              container: element,
                              ariaLabel: 'Detail items',
                              columnDefs: [
                                  { key: 'id', width: 80 },
                                  { key: 'item', width: 300 },
                              ],
                              rowData: Array.from({ length: 20 }, (_, index) => ({
                                  id: index + 1,
                                  item: `Item ${index + 1}`,
                              })),
                          });
                          retainedChild = child;
                          registerChild(child);
                      }
                      detailMounts++;
                      document.querySelector('#status')!.textContent =
                          `${detailMounts}/${detailDisposals}`;
                      return {
                          element,
                          destroy: (): void => {
                              detailDisposals++;
                              document.querySelector('#status')!.textContent =
                                  `${detailMounts}/${detailDisposals}`;
                          },
                      };
                  },
              },
          }
        : {}),
    ...(fullWidth
        ? {
              getFullWidth: ({ data }: DataRowHeightParams<LayoutRow>): boolean =>
                  wp3 ? wp3FullWidthEnabled && data.id === 2 : data.id % 7 === 0,
              fullWidthHeight: { estimatedHeight: 120, measureHeight: false },
              fullWidthRenderer: (
                  params: FullWidthParams<LayoutRow>,
              ): MountedRowContent<LayoutRow> => {
                  if (throwFullWidth && params.data.id === 7) {
                      mounted++;
                      showLifecycle();
                      throw new Error('full-width factory failure');
                  }
                  const element = params.document.createElement('section');
                  element.style.cssText =
                      'display:flex;gap:16px;align-items:center;padding:16px;box-sizing:border-box;min-height:100%';
                  const title = params.document.createElement('strong');
                  title.textContent = `Order review #${params.data.id}`;
                  const button = params.document.createElement('button');
                  button.type = 'button';
                  button.textContent = `Inspect ${params.data.id}`;
                  element.append(title, button);
                  mounted++;
                  showLifecycle();
                  return {
                      element,
                      destroy: (): void => {
                          disposed++;
                          showLifecycle();
                      },
                  };
              },
          }
        : {}),
    columnDefs: [
        { key: 'id', width: 100, pinned: 'start', isSortable: true },
        { key: 'label', width: fullWidth ? 1400 : 400, isFilterable: true },
        { key: 'height', width: 150, pinned: fullWidth ? 'end' : undefined },
    ],
    getRowId: (row): string => String(row.id),
});

export function setWp3Host(width: number, hidden = false): void {
    const host = document.querySelector<HTMLElement>('#grid')!;
    host.style.width = `${width}px`;
    host.hidden = hidden;
}

export function setWp3ColumnsVisible(visible: boolean): void {
    const current = grid.getColumnState();
    grid.applyColumnState({
        ...current,
        columns: current.columns.map((column) => ({ ...column, isVisible: visible })),
    });
}

let previousWp3Descriptors: unknown;
export function wp3ContentSnapshot(): { size: number; same: boolean; keys: string[] } {
    const controller = Reflect.get(grid, 'rowContentController') as
        | import('../../../src/grid/GridRowContentController').GridRowContentController<LayoutRow>
        | undefined;
    const descriptors = controller?.getRows();
    const result = {
        size: descriptors?.size ?? -1,
        same: previousWp3Descriptors === descriptors,
        keys: descriptors ? [...descriptors.values()].map((row) => row.key) : [],
    };
    previousWp3Descriptors = descriptors;
    return result;
}

export function setWp3RowKind(fullWidth: boolean): void {
    wp3FullWidthEnabled = fullWidth;
    grid.resetRowHeights();
}
document
    .querySelector('#reverse')!
    .addEventListener('click', () => grid.setSortModel([{ colId: 'id', direction: 'desc' }]));
document.querySelector('#filter')!.addEventListener('click', () => grid.setQuickFilter('Odd'));
document
    .querySelector('#focus')!
    .addEventListener('click', () => grid.setFocusedCell({ row: { rowId: '1' }, colId: 'label' }));
document.querySelector('#invalid')!.addEventListener('click', () => {
    try {
        grid.setRowData([{ id: 9999, height: -1, label: 'Odd invalid' }]);
    } catch {
        document.querySelector('#status')!.textContent = 'Rejected';
    }
});
window.addEventListener('pagehide', () => grid.destroy(), { once: true });
document.querySelector('#resolve-detail')!.addEventListener('click', () => releaseDetail?.());
document.querySelector('#check-child')!.addEventListener('click', () => {
    try {
        retainedChild?.getState();
        document.querySelector('#child-state')!.textContent = 'alive';
    } catch {
        document.querySelector('#child-state')!.textContent = 'destroyed';
    }
});
document
    .querySelector('#expand-detail')!
    .addEventListener('click', () => grid.setDetailExpanded({ rowId: '1' }, true));
document
    .querySelector('#collapse-detail')!
    .addEventListener('click', () => grid.setDetailExpanded({ rowId: '1' }, false));
document.querySelector('#remove-anchor')!.addEventListener('click', () => {
    let remaining = document.querySelector<HTMLElement>('.grid-body-viewport')!.scrollTop;
    let index = 0;
    while (remaining >= 26 + (index % 4) * 26) {
        remaining -= 26 + (index % 4) * 26;
        index++;
    }
    grid.applyRowTransaction({ remove: [String(index + 1)] });
});
document.querySelector('#grow')!.addEventListener('click', () =>
    grid.applyRowTransaction({
        update: [{ rowId: '1', data: { id: 1, height: 104, label: 'Even row 1' } }],
    }),
);

export function verifyWp0LayoutSafety(): Readonly<{
    rejected: boolean;
    empty: boolean;
    unchanged: boolean;
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:800px;height:40000px';
    document.body.appendChild(host);
    let rejected = false;
    try {
        new Grid({
            container: host,
            columnDefs: [{ key: 'id' }],
            rowData: [],
            variableRowHeights: {},
        });
    } catch (error) {
        rejected = error instanceof Error && /layout.*limit/i.test(error.message);
    }
    const empty = host.childElementCount === 0;
    host.remove();
    const before = JSON.stringify(grid.getState());
    let mixedRejected = false;
    try {
        grid.setDetailExpanded(
            {
                rowId: '1',
                kind: 'pivotResult',
                key: {},
            } as unknown as import('../../../src').RowAddress,
            true,
        );
    } catch {
        mixedRejected = true;
    }
    return {
        rejected,
        empty,
        unchanged: mixedRejected && JSON.stringify(grid.getState()) === before,
    };
}
