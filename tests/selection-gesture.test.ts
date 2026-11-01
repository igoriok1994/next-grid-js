import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { resolvePinnedSurfaceGeometry } from '../src/model/PinnedSurfaceGeometry.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import {
    GridSelectionController,
    type SelectionFrame,
} from '../src/grid/GridSelectionController.ts';
import {
    hitTestSelectionCell,
    advanceSelectionAutoscroll,
    type SelectionHitContext,
} from '../src/rendering/ViewportNavigation.ts';

function context(direction: 'ltr' | 'rtl'): Readonly<SelectionHitContext<{ value: number }>> {
    const model = new ColumnModel<{ value: number }>([
        { key: 'value', colId: 'start', width: 100, pinned: 'start' },
        { key: 'value', colId: 'a', width: 100 },
        { key: 'value', colId: 'b', width: 100 },
        { key: 'value', colId: 'c', width: 100 },
        { key: 'value', colId: 'end', width: 100, pinned: 'end' },
    ]);
    const candidate = model.prepareReflow({
        availableWidth: 400,
        minCenterWidth: 80,
        isMeasurable: true,
        direction,
    })!;
    model.commitPrepared(candidate);
    return {
        layout: model.getLayoutSnapshot(),
        geometry: resolvePinnedSurfaceGeometry({
            nativeWidth: 400,
            nativeHeight: 240,
            nativeGutter: 16,
            overlayGuard: 0,
            startClipWidth: 100,
            endClipWidth: 100,
            centerContentWidth: 300,
            direction,
        }),
        rowCount: 1_000_000,
        rowHeight: 30,
        logicalTop: 90,
        logicalLeft: 100,
        bodyHeight: 240,
        bottomLane: 16,
    };
}

test('fractional hit-testing uses the shared uniform facade across pinned regions and RTL', () => {
    for (const direction of ['ltr', 'rtl'] as const)
        for (const height of [0.5, 13.5, 26]) {
            const legacy = { ...context(direction), rowHeight: height, logicalTop: height * 5 };
            const shared = {
                ...legacy,
                rowHeight: 99,
                rowGeometry: new UniformRowGeometry(legacy.rowCount, height),
            };
            for (const x of [50, 150, 350, 390])
                for (const y of [0, height - 0.001, height, 2 * height + 0.001, 239.9])
                    assert.deepEqual(
                        hitTestSelectionCell(shared, { x, y }),
                        hitTestSelectionCell(legacy, { x, y }),
                    );
        }
});

class GestureSurface {
    readonly listeners = new Map<string, Set<EventListener>>();
    addEventListener(type: string, listener: EventListener): void {
        const bucket = this.listeners.get(type) ?? new Set<EventListener>();
        bucket.add(listener);
        this.listeners.set(type, bucket);
    }
    removeEventListener(type: string, listener: EventListener): void {
        this.listeners.get(type)?.delete(listener);
    }
    emit(type: string, event: object): void {
        for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event as Event);
    }
    count(): number {
        return [...this.listeners.values()].reduce((sum, listeners) => sum + listeners.size, 0);
    }
}

function gestureHarness(
    initialX = 100,
    role: 'grid' | 'treegrid' = 'grid',
    getRowKey?: (displayIndex: number) => string | undefined,
    rangeAnchor?: number,
): {
    root: GestureSurface & { capture: number | null };
    document: GestureSurface;
    view: GestureSurface;
    controller: GridSelectionController;
    pointer: (x: number, y: number) => object;
    frame: () => Readonly<SelectionFrame<{ value: number }>>;
    start: (extend?: boolean) => void;
    invalidate: () => void;
    readonly stats: { frames: number; commits: number; nativeX: number; clicks: number };
} {
    const document = new GestureSurface();
    const view = Object.assign(new GestureSurface(), { performance: { now: (): number => 100 } });
    class Element extends GestureSurface {
        readonly dataset: Record<string, string> = {};
        readonly classes = new Set<string>();
        readonly classList = {
            add: (name: string): void => {
                this.classes.add(name);
            },
            remove: (name: string): void => {
                this.classes.delete(name);
            },
        };
        readonly ownerDocument = Object.assign(document, {
            defaultView: Object.assign(view, { Element }),
        });
        capture: number | null = null;
        readonly kind: string;
        readonly parent: Element | null;
        constructor(kind: string, parent: Element | null = null) {
            super();
            this.kind = kind;
            this.parent = parent;
        }
        contains(target: Element): boolean {
            return target === this || Boolean(target.parent && this.contains(target.parent));
        }
        closest(selector: string): Element | null {
            const own =
                selector === '.grid-cell'
                    ? 'cell'
                    : selector === '.grid-row'
                      ? 'row'
                      : selector.split(',').some((part) => part.trim() === `[role="${role}"]`)
                        ? 'root'
                        : null;
            return own === this.kind ? this : (this.parent?.closest(selector) ?? null);
        }
        setPointerCapture(id: number): void {
            this.capture = id;
        }
        hasPointerCapture(id: number): boolean {
            return this.capture === id;
        }
        releasePointerCapture(): void {
            this.capture = null;
        }
    }
    const root = new Element('root');
    const row = new Element('row', root);
    row.dataset.rowIndex = '3';
    const cell = new Element('cell', row);
    cell.dataset.columnId = 'b';
    let stamp = 'initial';
    let frames = 0;
    let commits = 0;
    let clicks = 0;
    let nativeX = initialX;
    let nativeY = 0;
    const controller = new GridSelectionController({
        root: root as unknown as HTMLElement,
        selectOnRowClick: false,
        cellSelectionEnabled: true,
        rangeEnabled: true,
        getStamp: (): string => stamp,
        getRowKey,
        getRangeAnchor: (hit): Readonly<{ displayIndex: number; colId: string }> => ({
            ...hit,
            displayIndex: rangeAnchor ?? hit.displayIndex,
        }),
        canStartRange: (): boolean => true,
        requestFrame: (): void => {
            frames++;
        },
        onRowClick: (): boolean => {
            clicks++;
            return true;
        },
        onDrag: (): boolean => {
            commits++;
            return true;
        },
    });
    const pointer = (x: number, y: number): object => ({
        target: cell,
        button: 0,
        buttons: 1,
        defaultPrevented: false,
        isPrimary: true,
        pointerType: 'mouse',
        pointerId: 1,
        clientX: x,
        clientY: y,
        timeStamp: 100,
        preventDefault(): void {},
        stopPropagation(): void {},
    });
    const frame = (): Readonly<SelectionFrame<{ value: number }>> => ({
        ...context('ltr'),
        logicalLeft: nativeX,
        left: 0,
        top: 0,
        physicalTop: nativeY,
        maxPhysicalTop: 2000,
        writeOffsets: (
            x,
            y,
        ): Readonly<{ logicalLeft: number; logicalTop: number; physicalTop: number }> => {
            nativeX = Math.floor(x);
            nativeY = Math.floor(y);
            return { logicalLeft: nativeX, logicalTop: 90 + nativeY, physicalTop: nativeY };
        },
    });
    return {
        root,
        document,
        view,
        controller,
        pointer,
        frame,
        start(extend = false): void {
            root.emit('pointerdown', { ...pointer(150, 20), shiftKey: extend });
            document.emit('pointermove', pointer(150, 75));
        },
        invalidate(): void {
            stamp = 'new';
        },
        get stats(): { frames: number; commits: number; nativeX: number; clicks: number } {
            return { frames, commits, nativeX, clicks };
        },
    };
}

describe('Delegated selection gesture lifetime', () => {
    test('payload changes preserve drag, but replaced or unavailable start/anchor keys cancel', () => {
        for (const invalidation of ['start', 'anchor', 'unavailable', 'none'] as const) {
            const keys = new Map([
                [3, 'row-3'],
                [2, 'row-2'],
            ]);
            const h = gestureHarness(100, 'grid', (index) => keys.get(index), 2);
            h.start(true);
            h.controller.advance(h.frame(), 100);
            assert.equal(h.controller.isActive(), true);
            h.controller.advance(h.frame(), 116);
            assert.equal(h.controller.isActive(), true, 'stable row keys retain the gesture');
            if (invalidation === 'start') keys.set(3, 'replacement');
            if (invalidation === 'anchor') keys.set(2, 'replacement');
            if (invalidation === 'unavailable') keys.delete(2);
            h.document.emit('pointerup', h.pointer(150, 75));
            h.controller.advance(h.frame(), 132);
            assert.equal(h.stats.commits, invalidation === 'none' ? 1 : 0);
            assert.equal(h.controller.isActive(), false);
            assert.equal(h.root.capture, null);
            assert.equal(h.document.count(), 0);
            h.controller.destroy();
        }
    });

    test('grid and treegrid use the same delegated gesture lifetime and root boundary', () => {
        for (const role of ['grid', 'treegrid'] as const) {
            const h = gestureHarness(100, role);
            h.start();
            assert.equal(h.controller.isActive(), true);
            h.invalidate();
            h.controller.advance(h.frame(), 100);
            assert.equal(h.controller.isActive(), false);
            h.controller.destroy();
            assert.equal(h.root.count(), 0);
        }
    });
    test('cancelled gesture suppresses its release click even after a long hold, not the next click', () => {
        const h = gestureHarness();
        h.start();
        h.controller.cancel();
        h.root.emit('click', { ...h.pointer(150, 75), detail: 1, timeStamp: 2000 });
        assert.equal(h.stats.clicks, 0);
        h.root.emit('pointerdown', h.pointer(150, 75));
        h.document.emit('pointerup', h.pointer(150, 75));
        h.root.emit('click', { ...h.pointer(150, 75), detail: 1, timeStamp: 2100 });
        assert.equal(h.stats.clicks, 1);
        h.controller.destroy();
    });
    test('unrelated lost capture is ignored; touch never installs gesture hooks', () => {
        const h = gestureHarness();
        h.root.emit('pointerdown', { ...h.pointer(150, 20), pointerType: 'touch' });
        assert.equal(h.controller.isActive(), false);
        assert.equal(h.document.count(), 0);
        h.start();
        h.root.emit('lostpointercapture', { pointerId: 99 });
        assert.equal(h.controller.isActive(), true);
        h.root.emit('lostpointercapture', { pointerId: 1 });
        assert.equal(h.controller.isActive(), false);
        h.controller.destroy();
    });
    test('stationary preview reuses its column set; release commits once and releases every transient listener', () => {
        const h = gestureHarness();
        h.start();
        h.controller.advance(h.frame(), 100);
        const preview = h.controller.getPreview();
        h.controller.advance(h.frame(), 116);
        assert.equal(h.controller.getPreview(), preview);
        assert.equal(h.stats.commits, 0);
        h.document.emit('pointerup', h.pointer(150, 75));
        h.controller.advance(h.frame(), 132);
        h.controller.advance(h.frame(), 148);
        assert.equal(h.stats.commits, 1);
        assert.equal(h.root.capture, null);
        assert.equal(h.document.count(), 0);
        assert.equal(h.view.count(), 0);
        h.controller.destroy();
        assert.equal(h.root.count(), 0);
    });
    test('revision invalidation and backward clock cancel without publication or retained capture', () => {
        for (const cause of ['stamp', 'clock'] as const) {
            const h = gestureHarness();
            h.start();
            h.controller.advance(h.frame(), 100);
            if (cause === 'stamp') h.invalidate();
            h.controller.advance(h.frame(), cause === 'clock' ? 99 : 116);
            assert.equal(h.controller.isActive(), false);
            assert.equal(h.controller.needsFrame(), false);
            assert.equal(h.stats.commits, 0);
            assert.equal(h.root.capture, null);
            assert.equal(h.document.count(), 0);
            h.controller.destroy();
        }
    });
    test('native integer rounding preserves subpixel autoscroll intent across frames', () => {
        const h = gestureHarness(0);
        h.start();
        h.document.emit('pointermove', h.pointer(277, 120));
        h.controller.advance(h.frame(), 100);
        for (let time = 101; time < 130; time++) h.controller.advance(h.frame(), time);
        assert.ok(h.stats.nativeX > 0);
        h.controller.destroy();
        assert.equal(h.document.count(), 0);
        assert.equal(h.root.capture, null);
    });
});

describe('Selection geometry and shared-frame autoscroll', () => {
    test('outside edges keep horizontal motion only when that physical side has no pin', () => {
        const input = {
            point: { x: 500, y: 100 },
            centerLeft: 0,
            centerWidth: 400,
            rightPinnedWidth: 0,
            height: 240,
            x: 100,
            y: 100,
            maxX: 500,
            maxY: 2000,
            direction: 'ltr' as const,
            previousTime: 100,
            time: 116,
        };
        assert.equal(advanceSelectionAutoscroll(input).x, 116);
        assert.equal(advanceSelectionAutoscroll({ ...input, rightPinnedWidth: 100 }).x, 100);
        assert.equal(advanceSelectionAutoscroll({ ...input, point: { x: -100, y: 100 } }).x, 84);
        assert.equal(
            advanceSelectionAutoscroll({ ...input, centerLeft: 100, point: { x: -100, y: 100 } }).x,
            100,
        );
    });
    test('hit testing follows physical pins/RTL and logical row offsets without DOM reads', () => {
        const ltr = context('ltr');
        assert.deepEqual(hitTestSelectionCell(ltr, { x: 25, y: 15 }), {
            displayIndex: 3,
            colId: 'start',
        });
        assert.deepEqual(hitTestSelectionCell(ltr, { x: 150, y: 75 }), {
            displayIndex: 5,
            colId: 'b',
        });
        assert.deepEqual(hitTestSelectionCell(ltr, { x: 375, y: 15 }), {
            displayIndex: 3,
            colId: 'end',
        });
        const rtl = context('rtl');
        assert.deepEqual(hitTestSelectionCell(rtl, { x: 25, y: 15 }), {
            displayIndex: 3,
            colId: 'end',
        });
        assert.deepEqual(hitTestSelectionCell(rtl, { x: 250, y: 75 }), {
            displayIndex: 5,
            colId: 'b',
        });
        assert.deepEqual(hitTestSelectionCell(rtl, { x: 375, y: 15 }), {
            displayIndex: 3,
            colId: 'start',
        });
    });

    test('scrollbar lanes are not data cells; outside drag coordinates clamp and partial final rows stay bounded', () => {
        const ctx = context('ltr');
        assert.equal(hitTestSelectionCell(ctx, { x: 405, y: 100 }), null);
        assert.equal(hitTestSelectionCell(ctx, { x: 150, y: 245 }), null);
        assert.deepEqual(hitTestSelectionCell(ctx, { x: 500, y: 500 }), {
            displayIndex: 10,
            colId: 'end',
        });
        assert.deepEqual(hitTestSelectionCell({ ...ctx, rowCount: 5 }, { x: 25, y: 200 }), {
            displayIndex: 4,
            colId: 'start',
        });
        assert.equal(hitTestSelectionCell({ ...ctx, rowCount: 0 }, { x: 25, y: 15 }), null);
    });

    test('autoscroll caps a stalled frame at 32ms and keeps independent axes at boundaries', () => {
        const input = {
            point: { x: 299, y: 239 },
            centerLeft: 100,
            centerWidth: 200,
            rightPinnedWidth: 100,
            height: 240,
            x: 0,
            y: 90,
            maxX: 500,
            maxY: 2000,
            direction: 'ltr' as const,
            previousTime: 100,
            time: 1100,
        };
        const moved = advanceSelectionAutoscroll(input);
        assert.ok(moved.x > 0 && moved.x <= 32);
        assert.ok(moved.y > 90 && moved.y <= 122);
        const boundary = advanceSelectionAutoscroll({ ...input, x: 500 });
        assert.equal(boundary.x, 500);
        assert.ok(boundary.y > 90);
        assert.equal(advanceSelectionAutoscroll({ ...input, x: 500, y: 2000 }).continue, false);
    });

    test('RTL physical edge reverses logical horizontal motion; pins/zero center do not autoscroll x', () => {
        const input = {
            point: { x: 299, y: 120 },
            centerLeft: 100,
            centerWidth: 200,
            rightPinnedWidth: 100,
            height: 240,
            x: 100,
            y: 90,
            maxX: 500,
            maxY: 2000,
            direction: 'rtl' as const,
            previousTime: 100,
            time: 116,
        };
        assert.ok(advanceSelectionAutoscroll(input).x < 100);
        assert.equal(advanceSelectionAutoscroll({ ...input, point: { x: 350, y: 120 } }).x, 100);
        assert.equal(advanceSelectionAutoscroll({ ...input, centerWidth: 0 }).x, 100);
    });

    test('duplicate times do not move; backward/nonfinite clocks cancel; native subpixel intent is retained', () => {
        const input = {
            point: { x: 277, y: 120 },
            centerLeft: 100,
            centerWidth: 200,
            rightPinnedWidth: 100,
            height: 240,
            x: 100,
            y: 90,
            maxX: 500,
            maxY: 2000,
            direction: 'ltr' as const,
            previousTime: 100,
            time: 100,
        };
        assert.equal(advanceSelectionAutoscroll(input).x, 100);
        assert.equal(advanceSelectionAutoscroll({ ...input, time: 99 }).cancelled, true);
        assert.equal(advanceSelectionAutoscroll({ ...input, time: Number.NaN }).cancelled, true);
        const fractional = advanceSelectionAutoscroll({ ...input, time: 101 });
        assert.ok(fractional.x > 100 && fractional.x < 101);
    });
});
