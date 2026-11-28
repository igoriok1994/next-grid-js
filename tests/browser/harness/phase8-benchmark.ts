import '../../../src/styles/grid.scss';
import { scrollAxes, type ScrollAxis } from '../../fixtures/phase8CpuVerdict';
import { cpuCases, memoryCases } from '../../fixtures/phase8Workloads';
import type { TimingTotals } from '../../fixtures/phase8Timing';
import { invariant, nextTask, percentile } from './benchmarkMeasurements';
import { createFixture, enableRowCache } from './phase8BenchmarkFixture';
import { installPhase8PivotWidths, referencePivotWidth } from './phase8BenchmarkPivotWidths';
import { installPhase8Runtime } from './phase8BenchmarkRuntime';

installPhase8PivotWidths();
const host = document.querySelector<HTMLElement>('#grid')!;
host.style.cssText = 'width:960px;height:480px';
const args = new URLSearchParams(location.search);
const memory = args.has('memory');
const memorySmoke = memory && args.has('smoke');
const runtime = memory ? null : installPhase8Runtime();
if (!memory) enableRowCache();
const errors: string[] = [];

const categories = {
    structural: 518,
    cells: 2072,
    controls: 148,
    headers: 163,
    auxiliary: 128,
    renderers: 36,
    pins: 148,
    anchors: 296,
};

type Counts = Record<keyof typeof categories, number>;
type BodyControls = { groupToggle: number; groupLabel: number; detailToggle: number };
type DomCounts = Counts & {
    elements: number;
    text: number;
    comments: number;
    bodyControls: BodyControls;
};
interface Inventory {
    parent: DomCounts;
    child: DomCounts | null;
    fails: string[];
    configurationIssues: string[];
}
interface ScrollLeg {
    axis: ScrollAxis;
    count: number;
    intervalMs: number;
    p50: number;
    p95: number;
    droppedIntervals: number;
    sourceReads: number;
}
interface Sample {
    id: string;
    smoke: boolean;
    timing: Readonly<TimingTotals>;
    wallMs: number;
    longTasks: { startTime: number; duration: number }[] | null;
    scroll: Readonly<ScrollLeg>[] | undefined;
    snapshotMs: number;
    counters: ReturnType<typeof createFixture>['stats'];
    initialDom: Inventory | null;
    dom: Inventory;
    parentScrollAllocationCalls: number;
}

function field(owner: object | undefined | null, name: string): unknown {
    return owner ? Reflect.get(owner, name) : undefined;
}

// Include detached pooled nodes from their actual owners, not only attached query results.
function audit(
    grid: object,
    root: HTMLElement,
    omit: ReadonlySet<Element> = new Set(),
): {
    counts: Counts;
    elements: ReadonlySet<Element>;
    text: number;
    comments: number;
    bodyControls: BodyControls;
} {
    const counts = {
        structural: 0,
        cells: 0,
        controls: 0,
        headers: 0,
        auxiliary: 0,
        renderers: 0,
        pins: 0,
        anchors: 0,
    };
    const elements = new Set<Element>();
    const bodyControls = { groupToggle: 0, groupLabel: 0, detailToggle: 0 };
    const text = new Set<Node>();
    const comments = new Set<Node>();
    const structures = new Set<object>();
    const belongs = new Map<Element, 'pins' | 'anchors'>();
    function include(node: Node, bucket?: 'pins' | 'anchors'): void {
        if (node instanceof Element) {
            if (omit.has(node)) return;
            elements.add(node);
            if (bucket) belongs.set(node, bucket);
            for (const child of node.childNodes) include(child, bucket);
            if (node.shadowRoot) include(node.shadowRoot, bucket);
        } else if (node instanceof ShadowRoot) {
            for (const child of node.childNodes) include(child, bucket);
        } else if (node.nodeType === Node.TEXT_NODE) text.add(node);
        else if (node.nodeType === Node.COMMENT_NODE) comments.add(node);
    }
    function pooled(value: unknown, bucket?: 'pins' | 'anchors'): void {
        if (!value || typeof value !== 'object') return;
        if (value instanceof Node) {
            include(value, bucket);
            return;
        }
        if (structures.has(value)) return;
        structures.add(value);
        if (value instanceof Map || Array.isArray(value)) {
            for (const item of value.values()) pooled(item, bucket);
        } else {
            for (const item of Object.values(value)) pooled(item, bucket);
        }
    }
    include(root);
    const slots = field(field(grid, 'rowPool') as object | undefined, 'slots');
    invariant(Array.isArray(slots), 'body pool inventory');
    for (const slot of slots) pooled(slot, slot.spanAnchor ? 'anchors' : undefined);
    const regions = field(field(grid, 'pinnedRowsRenderer') as object | undefined, 'regions');
    if (regions) {
        for (const region of Object.values(regions)) pooled(field(region.pool, 'slots'), 'pins');
    }
    for (const owner of ['headerRenderer', 'groupHeaderRenderer'])
        pooled(field(field(grid, owner) as object | undefined, 'slots'));
    for (const element of elements) {
        const reserve = belongs.get(element);
        if (reserve) counts[reserve]++;
        else if (ownsRenderer(element, root)) counts.renderers++;
        else if (
            element.closest(
                '.grid-header-cell,.grid-header-group-cell,.grid-header-row,.grid-header-group-row',
            )
        )
            counts.headers++;
        else if (element.matches('.grid-row,.grid-row-content-shell,.grid-row-content-inner'))
            counts.structural++;
        else if (element.matches('.grid-group-toggle')) bodyControls.groupToggle++;
        else if (element.matches('.grid-group-label')) bodyControls.groupLabel++;
        else if (element.matches('.grid-detail-toggle')) bodyControls.detailToggle++;
        else if (element.closest('.grid-cell') || element.matches('.grid-cell-content'))
            counts.cells++;
        else counts.auxiliary++;
    }
    counts.controls =
        bodyControls.groupToggle + bodyControls.groupLabel + bodyControls.detailToggle;
    return { counts, elements, text: text.size, comments: comments.size, bodyControls };
}

// Retained renderers may be detached; an attached app outside this grid belongs to an outer one.
function ownsRenderer(element: Element, root: HTMLElement): boolean {
    const app = element.closest('[data-phase8-app]');
    return app !== null && (!app.isConnected || root.contains(app));
}

function inventory(fixture: ReturnType<typeof createFixture>, id: string): Inventory {
    const root = host.querySelector<HTMLElement>(':scope > .grid-container')!;
    const child = fixture.child();
    const childRoot = root.querySelector<HTMLElement>('.grid-container');
    const childAudit = child && childRoot ? audit(child, childRoot) : null;
    const parent = audit(fixture.grid(), root, childAudit?.elements);
    const variant = id.split('/')[0];
    const ordinary = 3029;
    const maxParent = ['X', 'XQ', 'N'].includes(variant)
        ? 3509
        : variant === 'S'
          ? 3325
          : variant === 'P'
            ? 3177
            : variant === 'F' || variant === 'D'
              ? 3065
              : ordinary;
    const fails = Object.entries(categories)
        .filter(([group, maximum]) => parent.counts[group as keyof typeof categories] > maximum)
        .map(([group]) => group);
    // Fixtures that do not enable a capability reserve nothing for it, whatever the shared ceiling.
    const allowed = {
        renderers: ['F', 'D', 'X', 'XQ', 'N'],
        pins: ['P', 'X', 'XQ', 'N'],
        anchors: ['S', 'X', 'XQ', 'N'],
    };
    for (const [group, variants] of Object.entries(allowed))
        if (!variants.includes(variant) && parent.counts[group as keyof typeof categories] > 0)
            fails.push(`${group} (not enabled for ${variant})`);
    const configurationIssues: string[] = [];
    if (fixture.grid().getPivotState().enabled) {
        const widths = [
            ...new Set(
                fixture
                    .grid()
                    .getColumnState()
                    .columns.map(({ width }) => width),
            ),
        ];
        if (widths.some((width) => width !== referencePivotWidth))
            configurationIssues.push(
                `Pivot reference requires ${referencePivotWidth} px columns; observed ${widths.join(', ')} px`,
            );
    }
    if (parent.elements.size > maxParent) fails.push('parent elements');
    if (parent.text + parent.comments > parent.elements.size || parent.comments)
        fails.push('parent text/comments');
    if (childAudit) {
        if (childAudit.elements.size > 782) fails.push('child elements');
        const childLimits = {
            structural: 294,
            cells: 252,
            controls: 84,
            headers: 24,
            auxiliary: 128,
        };
        for (const [group, maximum] of Object.entries(childLimits))
            if (childAudit.counts[group as keyof typeof childLimits] > maximum)
                fails.push(`child ${group}`);
        if (childAudit.counts.renderers || childAudit.counts.pins || childAudit.counts.anchors)
            fails.push('child renderers/pins/anchors');
        if (childAudit.text + childAudit.comments > childAudit.elements.size || childAudit.comments)
            fails.push('child text/comments');
        if (parent.elements.size + childAudit.elements.size > 4291) fails.push('combined elements');
    }
    return {
        parent: {
            ...parent.counts,
            elements: parent.elements.size,
            text: parent.text,
            comments: parent.comments,
            bodyControls: parent.bodyControls,
        },
        child: childAudit
            ? {
                  ...childAudit.counts,
                  elements: childAudit.elements.size,
                  text: childAudit.text,
                  comments: childAudit.comments,
                  bodyControls: childAudit.bodyControls,
              }
            : null,
        fails,
        configurationIssues,
    };
}

async function measureCase(id: string, smoke: boolean): Promise<Sample> {
    invariant(cpuCases.includes(id), `unknown CPU case ${id}`);
    invariant(runtime, 'CPU mode');
    errors.length = 0;
    runtime.reset();
    const fixture = createFixture(host, id, smoke, (message) => errors.push(message));
    const scope = (work: () => void): void => runtime.run('command', work);
    const observed: PerformanceEntry[] = [];
    const supportsLongTasks = PerformanceObserver.supportedEntryTypes.includes('longtask');
    const observer = supportsLongTasks
        ? new PerformanceObserver((list) => observed.push(...list.getEntries()))
        : null;
    let measuring = false;
    let completed = false;
    try {
        await fixture.setup(runtime.settle, scope);
        invariant(!errors.length, errors.join('; '));
        const initialDom = id.endsWith('/build') ? null : inventory(fixture, id);
        const viewport = id.endsWith('/scroll') ? fixture.viewport() : null;
        const pools = viewport
            ? ([
                  field(fixture.grid(), 'rowPool'),
                  ...Object.values(
                      (field(field(fixture.grid(), 'pinnedRowsRenderer') as object, 'regions') ??
                          {}) as Record<string, { pool: object }>,
                  ).map(({ pool }) => pool),
              ] as object[])
            : [];
        const allocationCount = (): number =>
            pools.reduce((total, pool) => total + runtime.allocationCalls(pool), 0);
        const oldAllocations = allocationCount();
        const verticalStep = viewport ? viewport.clientHeight / 2 : 0;
        const centerWidth = viewport
            ? (host.querySelector<HTMLElement>('.grid-header-viewport')?.clientWidth ??
              viewport.clientWidth)
            : 0;
        await nextTask();
        observer?.observe({ type: 'longtask' });
        const began = performance.now();
        let scroll: Readonly<ScrollLeg>[] | undefined;
        runtime.timing.start();
        measuring = true;
        if (viewport) {
            invariant(
                viewport.scrollTop === 0 && viewport.scrollLeft === 0,
                'steady scroll starts at zero',
            );
            // Start all legs from a known sample state; the reverse leg continues from the forward leg.
            scroll = [];
            const horizontalStep = centerWidth / 2;
            let horizontal = 1;
            for (const axis of scrollAxes) {
                // Span rows start at r:1000; put the horizontal leg where spans exist.
                if (axis === 'across' && ['S', 'X'].includes(id.split('/')[0]))
                    viewport.scrollTop = Math.min(
                        viewport.scrollHeight - viewport.clientHeight,
                        30_000,
                    );
                const initial = await runtime.frame();
                let time = initial;
                const durations: number[] = [];
                let droppedIntervals = 0;
                const previousReads = fixture.stats.sourceReads;
                while (time - initial < (smoke ? 55 : 2000)) {
                    const old = runtime.timing.snapshot();
                    if (axis === 'across') {
                        viewport.scrollLeft += horizontal * horizontalStep;
                        if (viewport.scrollLeft >= viewport.scrollWidth - viewport.clientWidth - 1)
                            horizontal = -1;
                        else if (viewport.scrollLeft === 0) horizontal = 1;
                    } else viewport.scrollTop += axis === 'down' ? verticalStep : -verticalStep;
                    const tick = await runtime.frame();
                    // The Grid frame queued by the scroll event runs after this callback.
                    await nextTask();
                    if (tick - time > 25) droppedIntervals++;
                    time = tick;
                    const next = runtime.timing.snapshot();
                    durations.push(
                        Math.max(
                            0,
                            next.continuation - old.continuation + (next.render - old.render),
                        ),
                    );
                }
                scroll.push({
                    axis,
                    count: durations.length,
                    intervalMs: time - initial,
                    p50: percentile(durations, 0.5),
                    p95: percentile(durations, 0.95),
                    droppedIntervals,
                    sourceReads: fixture.stats.sourceReads - previousReads,
                });
            }
        } else scope(fixture.execute);
        await runtime.settle(() => {
            invariant(!errors.length, errors.join('; '));
            return fixture.ready();
        });
        const wallMs = performance.now() - began;
        const timing = runtime.timing.finish();
        measuring = false;
        await nextTask();
        observed.push(...(observer?.takeRecords() ?? []));
        const longTasks = observed
            .filter(
                (entry) =>
                    entry.startTime < began + wallMs && entry.startTime + entry.duration > began,
            )
            .map(({ startTime, duration }) => ({ startTime, duration }));
        if (!scroll) fixture.verify();
        const stateStart = performance.now();
        fixture.grid().getState();
        const snapshotMs = performance.now() - stateStart;
        const dom = inventory(fixture, id);
        const parentScrollAllocationCalls = allocationCount() - oldAllocations;
        if (scroll && parentScrollAllocationCalls !== 0)
            dom.fails.push('parent steady-scroll pool growth');
        invariant(!errors.length, errors.join('; '));
        completed = true;
        return {
            id,
            smoke,
            timing,
            wallMs,
            longTasks: supportsLongTasks ? longTasks : null,
            scroll,
            snapshotMs,
            counters: { ...fixture.stats },
            initialDom,
            dom,
            parentScrollAllocationCalls,
        };
    } finally {
        if (measuring) runtime.timing.finish();
        observer?.disconnect();
        scope(fixture.destroy);
        if (completed) await runtime.settle(() => host.childElementCount === 0);
        const { fullMount, fullDispose, detailMount, detailDispose, childMount, childDispose } =
            fixture.stats;
        invariant(
            fullMount === fullDispose &&
                detailMount === detailDispose &&
                childMount === childDispose,
            'dispose mounted resources exactly once',
        );
    }
}

let memoryFixture: ReturnType<typeof createFixture> | null = null;
let memoryId = '';
async function settleMemory(ready: () => boolean): Promise<void> {
    const expires = performance.now() + 5000;
    let stable = 0;
    while (performance.now() < expires) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (ready()) {
            if (++stable === 3) return;
        } else stable = 0;
    }
    throw new Error('Memory fixture failed to settle');
}

const api = {
    measureCase,
    loadMemory: (id: string): void => {
        invariant(memory && memoryCases.some((item) => item === id), 'unknown memory case');
        invariant(!memoryFixture, 'fresh memory page');
        errors.length = 0;
        memoryId = id;
        memoryFixture = createFixture(host, id, memorySmoke, (message) => errors.push(message));
    },
    prepareMemory: async (): Promise<void> => {
        invariant(memoryFixture, 'memory fixture loaded');
        await memoryFixture.setup(settleMemory);
    },
    runMemory: async (): Promise<void> => {
        invariant(memoryFixture, 'memory fixture loaded');
        memoryFixture.execute();
        await settleMemory(memoryFixture.ready);
    },
    verifyMemory: (): Inventory => {
        invariant(memoryFixture, 'memory fixture loaded');
        memoryFixture.verify();
        invariant(!errors.length, errors.join('; '));
        return inventory(memoryFixture, memoryId);
    },
    destroyMemory: async (): Promise<void> => {
        const fixture = memoryFixture;
        memoryFixture?.destroy();
        await settleMemory(() => host.childElementCount === 0);
        // Drop the fixture closure (saved state, datasource, height sets) before heap capture.
        memoryFixture = null;
        if (fixture) {
            const { fullMount, fullDispose, detailMount, detailDispose, childMount, childDispose } =
                fixture.stats;
            invariant(
                fullMount === fullDispose &&
                    detailMount === detailDispose &&
                    childMount === childDispose,
                'memory fixture tears down all mounted resources',
            );
        }
    },
};

declare global {
    interface Window {
        phase8Benchmark: typeof api;
    }
}
window.phase8Benchmark = api;
