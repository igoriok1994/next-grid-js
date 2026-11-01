import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { getEntryTarget, navigateGrid, getReachableLeafIds } from '../src/model/GridNavigation.ts';
import type {
    NavigationContext,
    NavigationKey,
    NavigationTarget,
} from '../src/model/GridNavigation.ts';
import { GridKeyboardController } from '../src/grid/GridKeyboardController.ts';
import { RowHeightIndex } from '../src/model/RowHeightIndex.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';

const context: NavigationContext = {
    colIds: ['start', 'a', 'b', 'end'],
    rowCount: 20,
    direction: 'ltr',
    bodyHeight: 105,
    rowHeight: 30,
};
const body = { kind: 'cell', displayIndex: 5, colId: 'a' } as const;
const header = { kind: 'header', colId: 'a' } as const;

test('uniform geometry preserves legacy page-key steps for fractional viewport and row heights', () => {
    for (const rowHeight of [0.5, 13.5, 26, 30]) {
        const rowGeometry = new UniformRowGeometry(context.rowCount, rowHeight);
        for (const bodyHeight of [0, rowHeight / 2, rowHeight, rowHeight * 3, rowHeight * 3.5]) {
            const legacy = { ...context, rowHeight, bodyHeight };
            // Geometry owns the effective height even if the legacy estimate differs.
            const uniform = { ...legacy, rowHeight: 99, rowGeometry };
            for (const displayIndex of [0, 5, context.rowCount - 1])
                for (const key of ['PageUp', 'PageDown'] as const) {
                    const position = { ...body, displayIndex };
                    assert.deepEqual(
                        navigateGrid(position, key, uniform),
                        navigateGrid(position, key, legacy),
                        `${key}: height=${rowHeight}, body=${bodyHeight}, row=${displayIndex}`,
                    );
                }
        }
    }
});

test('page navigation uses indexed pixel positions and always leaves oversized rows', () => {
    const rowGeometry = new RowHeightIndex(5, 10).withHeight(1, 80).withHeight(3, 80);
    const indexed = { ...context, rowCount: 5, bodyHeight: 45, rowGeometry };
    const at = (displayIndex: number): Readonly<NavigationTarget> => ({
        kind: 'cell',
        colId: 'a',
        displayIndex,
    });
    assert.deepEqual(navigateGrid(at(0), 'PageDown', indexed), at(1));
    assert.deepEqual(navigateGrid(at(1), 'PageDown', indexed), at(2));
    assert.deepEqual(navigateGrid(at(3), 'PageUp', indexed), at(1));
    assert.deepEqual(navigateGrid(at(0), 'PageUp', indexed), at(0));
    assert.deepEqual(navigateGrid(at(4), 'PageDown', indexed), at(4));
    assert.throws(() => navigateGrid(at(0), 'PageDown', { ...indexed, rowCount: 6 }));
});

test('root hierarchy keys arbitrate before edit/selection while native, modified and IME keys keep their owners', () => {
    const root = new EventTarget();
    const doc = { activeElement: root };
    Object.assign(root, { ownerDocument: doc });
    const calls: string[] = [];
    const controller = new GridKeyboardController({
        root: root as unknown as HTMLElement,
        getPosition: (): Readonly<NavigationTarget> => body,
        getContext: (): Readonly<NavigationContext> => context,
        onHierarchyKey: (event): boolean => {
            calls.push('hierarchy');
            return event.key === 'Enter';
        },
        onControlKey: (): boolean => {
            calls.push('control');
            return false;
        },
        onSelectionKey: (): boolean => {
            calls.push('selection');
            return false;
        },
        onNavigate: (): boolean => {
            calls.push('navigation');
            return true;
        },
        onHeaderSort: (): boolean => false,
        onHeaderMenu: (): boolean => false,
    });
    const send = (fields: object, target?: object): Event => {
        const event = Object.assign(
            new Event('keydown', { cancelable: true }),
            {
                key: 'Enter',
                shiftKey: false,
                ctrlKey: false,
                altKey: false,
                metaKey: false,
                isComposing: false,
            },
            fields,
        );
        if (target) Object.defineProperty(event, 'target', { value: target });
        root.dispatchEvent(event);
        return event;
    };
    assert.equal(send({}).defaultPrevented, true);
    assert.deepEqual(calls.splice(0), ['hierarchy']);
    send({ shiftKey: true });
    assert.deepEqual(calls.splice(0), ['control', 'selection']);
    send({ isComposing: true });
    assert.deepEqual(calls.splice(0), []);
    send({}, { closest: (): object => ({}) });
    assert.deepEqual(calls.splice(0), []);
    doc.activeElement = new EventTarget();
    send({});
    assert.deepEqual(calls.splice(0), ['control']);
    controller.destroy();
    send({});
    assert.deepEqual(calls, []);
});

describe('Pure keyboard targets', () => {
    test('first entry is first body cell, then header for empty data, then root', () => {
        assert.deepEqual(getEntryTarget(context), {
            kind: 'cell',
            displayIndex: 0,
            colId: 'start',
        });
        assert.deepEqual(getEntryTarget({ ...context, rowCount: 0 }), {
            kind: 'header',
            colId: 'start',
        });
        assert.equal(getEntryTarget({ ...context, colIds: [] }), null);
        assert.deepEqual(navigateGrid(null, 'ArrowDown', context), getEntryTarget(context));
    });

    test('every directional/endpoint key has deterministic LTR and RTL targets', () => {
        const keys = [
            ['ArrowLeft', 5, 'start'],
            ['ArrowRight', 5, 'b'],
            ['ArrowUp', 4, 'a'],
            ['ArrowDown', 6, 'a'],
            ['Home', 5, 'start'],
            ['End', 5, 'end'],
            ['PageUp', 3, 'a'],
            ['PageDown', 7, 'a'],
        ] as const;
        for (const direction of ['ltr', 'rtl'] as const) {
            for (const [key, row, column] of keys) {
                const colId =
                    direction === 'rtl' && key === 'ArrowLeft'
                        ? 'b'
                        : direction === 'rtl' && key === 'ArrowRight'
                          ? 'start'
                          : column;
                assert.deepEqual(
                    navigateGrid(body, key, { ...context, direction }),
                    { kind: 'cell', displayIndex: row, colId },
                    `${direction}/${key}`,
                );
            }
        }
    });

    test('left/right cross partition boundaries without wrapping rows', () => {
        assert.deepEqual(navigateGrid({ ...body, colId: 'start' }, 'ArrowLeft', context), {
            ...body,
            colId: 'start',
        });
        assert.deepEqual(navigateGrid({ ...body, colId: 'b' }, 'ArrowRight', context), {
            ...body,
            colId: 'end',
        });
        assert.deepEqual(navigateGrid({ ...body, colId: 'end' }, 'ArrowRight', context), {
            ...body,
            colId: 'end',
        });
    });

    test('leaf header/body transitions have no separate group hierarchy', () => {
        assert.deepEqual(navigateGrid({ ...body, displayIndex: 0 }, 'ArrowUp', context), header);
        assert.deepEqual(navigateGrid(header, 'ArrowDown', context), { ...body, displayIndex: 0 });
        assert.deepEqual(navigateGrid(header, 'ArrowUp', context), header);
        assert.deepEqual(navigateGrid(header, 'ArrowRight', context), { ...header, colId: 'b' });
        assert.deepEqual(navigateGrid(header, 'End', context), { ...header, colId: 'end' });
        assert.deepEqual(navigateGrid(header, 'ArrowDown', { ...context, rowCount: 0 }), header);
    });

    test('Ctrl/Cmd Home/End target current-page body corners from body or header', () => {
        for (const position of [body, header]) {
            assert.deepEqual(navigateGrid(position, 'Home', context, true), {
                kind: 'cell',
                displayIndex: 0,
                colId: 'start',
            });
            assert.deepEqual(
                navigateGrid(position, 'End', { ...context, direction: 'rtl' }, true),
                { kind: 'cell', displayIndex: 19, colId: 'end' },
            );
        }
        assert.deepEqual(navigateGrid(header, 'End', { ...context, rowCount: 0 }, true), {
            kind: 'header',
            colId: 'end',
        });
    });

    test('Page keys use floor(bodyHeight/rowHeight)-1, never overscan or another page', () => {
        assert.deepEqual(navigateGrid(body, 'PageDown', { ...context, bodyHeight: 29 }), {
            ...body,
            displayIndex: 6,
        });
        assert.deepEqual(navigateGrid(body, 'PageDown', { ...context, bodyHeight: 3000 }), {
            ...body,
            displayIndex: 19,
        });
        assert.deepEqual(navigateGrid({ ...body, displayIndex: 0 }, 'PageUp', context), {
            ...body,
            displayIndex: 0,
        });
        assert.deepEqual(navigateGrid(header, 'PageDown', context), { ...body, displayIndex: 0 });
        assert.deepEqual(navigateGrid(header, 'PageUp', context), header);
    });

    test('fully clipped pins/hidden leaves/zero center are not navigation targets', () => {
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 's1', width: 80, pinned: 'start' },
            { key: 's2', width: 80, pinned: 'start' },
            { key: 'a', width: 80 },
            { key: 'hidden', width: 80, isVisible: false },
            { key: 'e1', width: 80, pinned: 'end' },
            { key: 'e2', width: 80, pinned: 'end' },
        ]);
        assert.deepEqual(getReachableLeafIds(model.getLayoutSnapshot()), []);
        model.commitPrepared(
            model.prepareReflow({
                availableWidth: 600,
                minCenterWidth: 80,
                direction: 'ltr',
                isMeasurable: true,
            })!,
        );
        assert.deepEqual(getReachableLeafIds(model.getLayoutSnapshot()), [
            's1',
            's2',
            'a',
            'e1',
            'e2',
        ]);
        model.commitPrepared(
            model.prepareReflow({
                availableWidth: 100,
                minCenterWidth: 80,
                direction: 'rtl',
                isMeasurable: true,
            })!,
        );
        const ids = getReachableLeafIds(model.getLayoutSnapshot());
        assert.deepEqual(ids, ['s1', 'e2']);
        assert.deepEqual(
            navigateGrid({ ...body, colId: 's1' }, 'ArrowLeft', {
                ...context,
                colIds: ids,
                direction: 'rtl',
            }),
            { ...body, colId: 'e2' },
        );
    });

    test('offscreen center leaves remain horizontally reachable', () => {
        const model = new ColumnModel<Record<string, unknown>>([
            { key: 'a', width: 200 },
            { key: 'b', width: 200 },
            { key: 'c', width: 200 },
        ]);
        model.commitPrepared(
            model.prepareReflow({
                availableWidth: 100,
                minCenterWidth: 80,
                direction: 'ltr',
                isMeasurable: true,
            })!,
        );
        assert.deepEqual(getReachableLeafIds(model.getLayoutSnapshot()), ['a', 'b', 'c']);
    });

    test('invalid geometry/context fails fast rather than producing NaN targets', () => {
        for (const extra of [
            { rowCount: -1 },
            { rowCount: 1.5 },
            { rowHeight: 0 },
            { bodyHeight: Infinity },
            { direction: 'bad' },
            { colIds: ['a', 'a'] },
        ]) {
            assert.throws(
                () => getEntryTarget({ ...context, ...extra } as NavigationContext),
                /navigation/i,
            );
        }
        assert.throws(() => navigateGrid(body, 'Tab' as NavigationKey, context), /key/i);
    });
});
