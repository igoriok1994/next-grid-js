import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService, GridValueError } from '../src/model/ValueService.ts';
import { CellRendererLifecycle } from '../src/rendering/CellRendererLifecycle.ts';
import type { PinnedCellRendererParams, GridApi, CellRendererInstance } from '../src/types.ts';
import type { CellSlot } from '../src/rendering/RowPool';

interface Row {
    amount: number;
}

// Structural lifecycle ownership only; actual native layout/input belongs to Task9.
class ElementDouble {
    parentNode: ElementDouble | null = null;
    isConnected = false;
    readonly ownerDocument: object;
    readonly children: ElementDouble[] = [];
    constructor(document: object) {
        this.ownerDocument = document;
    }
    get parentElement(): ElementDouble | null {
        return this.parentNode;
    }
    replaceChildren(...children: ElementDouble[]): void {
        for (const child of this.children) child.parentNode = null;
        this.children.splice(0, this.children.length, ...children);
        for (const child of children) child.parentNode = this;
    }
    remove(): void {
        this.parentNode?.replaceChildren();
    }
}
function harness(): { cell: CellSlot; document: Document; api: GridApi<Row>; root(): HTMLElement } {
    const document = { defaultView: { HTMLElement: ElementDouble } } as unknown as Document;
    return {
        document,
        api: Object.freeze({}) as GridApi<Row>,
        cell: {
            element: new ElementDouble(document),
            content: new ElementDouble(document),
        } as unknown as CellSlot,
        root: (): HTMLElement => new ElementDouble(document) as unknown as HTMLElement,
    };
}

test('WP5 pinned renderer definition is independent, inherited and absent from column state', () => {
    const renderer = (): never => {
        throw new Error('Dormant renderer invoked');
    };
    const columns = new ColumnModel<Row>([{ key: 'amount' }], { pinnedCellRenderer: renderer });
    assert.equal(columns.getColumns()[0].pinnedCellRenderer, renderer);
    assert.equal(columns.getColumns()[0].cellRenderer, undefined);
    assert.equal('pinnedCellRenderer' in columns.getColumnState().columns[0], false);
    assert.throws(
        () => new ColumnModel<Row>([{ key: 'amount', pinnedCellRenderer: 1 } as never]),
        /pinnedCellRenderer.*function/,
    );
});

test('WP5 pinned values keep real getter data and qualified errors without source indices', () => {
    const values = new ValueService<Row>();
    assert.equal(typeof values.resolvePinnedCell, 'function');
    let getterCalls = 0;
    const columns = new ColumnModel<Row>([
        {
            key: 'amount',
            valueGetter: (params): number => {
                getterCalls++;
                assert.deepEqual(Object.keys(params).sort(), ['colId', 'data']);
                return params.data.amount * 2;
            },
            formatter: ({ value }): string => `$${String(value)}`,
        },
    ]);
    const address = { kind: 'pinned', region: 'top', id: 'same' } as const;
    assert.deepEqual(values.resolvePinnedCell(columns.getColumns()[0], { amount: 4 }, address), {
        value: 8,
        formattedValue: '$8',
    });
    assert.equal(getterCalls, 1);
    const bad = new ColumnModel<Row>([
        {
            key: 'amount',
            formatter: (): never => {
                throw new Error('Broken badge');
            },
        },
    ]);
    assert.throws(
        () => values.resolvePinnedCell(bad.getColumns()[0], { amount: 4 }, address),
        (error: unknown): boolean => {
            assert.ok(error instanceof GridValueError);
            assert.equal(error.operation, 'formatter');
            assert.deepEqual(error.sourceIndices, []);
            assert.match(error.message, /top.*same.*Broken badge/);
            return true;
        },
    );
});

test('WP5 pinned renderer updates and disposes through shared lifecycle without body identity', () => {
    const h = harness(),
        errors: GridValueError[] = [];
    const contexts: Readonly<PinnedCellRendererParams<Row>>[] = [];
    let factories = 0,
        updates = 0,
        destroyed = 0;
    const columns = new ColumnModel<Row>([
        {
            key: 'amount',
            pinnedCellRenderer: (
                params,
            ): CellRendererInstance<Row, PinnedCellRendererParams<Row>> => {
                factories++;
                contexts.push(params);
                return {
                    element: h.root(),
                    update: (next): boolean => {
                        updates++;
                        contexts.push(next);
                        return true;
                    },
                    destroy: (): void => {
                        destroyed++;
                    },
                };
            },
        },
    ]);
    const lifecycle = new CellRendererLifecycle<Row>(
        {
            api: h.api,
            getIdentity: (): never => {
                throw new Error('Body identity requested');
            },
        },
        new ValueService<Row>(),
    );
    assert.equal(typeof lifecycle.bindPinned, 'function');
    lifecycle.bindPinned(
        h.cell,
        columns.getColumns()[0],
        { amount: 1 },
        { kind: 'pinned', region: 'top', id: 'same' },
        errors,
    );
    lifecycle.bindPinned(
        h.cell,
        columns.getColumns()[0],
        { amount: 2 },
        { kind: 'pinned', region: 'top', id: 'same' },
        errors,
    );
    assert.equal(factories, 1);
    assert.equal(updates, 1);
    for (const params of contexts) {
        assert.equal(params.document, h.document);
        assert.equal(params.api, h.api);
        assert.equal(params.address.region, 'top');
        for (const key of ['sourceIndex', 'displayIndex', 'dataEpoch'])
            assert.equal(key in params, false);
    }
    lifecycle.bindPinned(
        h.cell,
        columns.getColumns()[0],
        { amount: 3 },
        { kind: 'pinned', region: 'bottom', id: 'same' },
        errors,
    );
    assert.equal(factories, 2);
    assert.equal(destroyed, 1);
    lifecycle.destroy(errors);
    lifecycle.destroy(errors);
    assert.equal(destroyed, 2);
    assert.deepEqual(errors, []);
});

test('WP5 renderer ownership spans independent region lifecycles and failed cleanup retires once', () => {
    const h = harness();
    const errors: GridValueError[] = [];
    let destroyed = 0;
    const instance = {
        element: h.root(),
        destroy: (): never => {
            destroyed++;
            throw new Error('Cleanup failed');
        },
    };
    const columns = new ColumnModel<Row>([
        { key: 'amount', pinnedCellRenderer: (): typeof instance => instance },
    ]);
    const ownership = { instances: new WeakSet<object>(), roots: new WeakSet<HTMLElement>() };
    const context = {
        api: h.api,
        ownership,
        getIdentity: (): never => {
            throw new Error('No source identity');
        },
    };
    const top = new CellRendererLifecycle(context, new ValueService<Row>());
    const bottom = new CellRendererLifecycle(context, new ValueService<Row>());
    top.bindPinned(
        h.cell,
        columns.getColumns()[0],
        { amount: 1 },
        { kind: 'pinned', region: 'top', id: 'a' },
        errors,
    );
    assert.throws(
        () =>
            bottom.bindPinned(
                harness().cell,
                columns.getColumns()[0],
                { amount: 1 },
                { kind: 'pinned', region: 'bottom', id: 'a' },
                errors,
            ),
        /shared or reused/,
    );
    assert.equal(destroyed, 0);
    top.destroy(errors);
    top.destroy(errors);
    bottom.destroy(errors);
    assert.equal(destroyed, 1);
    assert.equal(errors.length, 1);
    assert.deepEqual(errors[0].sourceIndices, []);
    assert.match(errors[0].message, /top.*a.*Cleanup failed/);
});

test('WP5 root ownership failures preserve the qualified pinned address', () => {
    const h = harness(),
        errors: GridValueError[] = [];
    const root = h.root();
    const columns = new ColumnModel<Row>([
        {
            key: 'amount',
            pinnedCellRenderer: (): CellRendererInstance<Row, PinnedCellRendererParams<Row>> => ({
                element: root,
                mount: (): void => root.remove(),
                destroy: (): void => {},
            }),
        },
    ]);
    const lifecycle = new CellRendererLifecycle<Row>(
        {
            api: h.api,
            getIdentity: (): never => {
                throw new Error('No body identity');
            },
        },
        new ValueService<Row>(),
    );
    assert.throws(
        () =>
            lifecycle.bindPinned(
                h.cell,
                columns.getColumns()[0],
                { amount: 1 },
                { kind: 'pinned', region: 'bottom', id: 'qualified' },
                errors,
            ),
        (error: unknown): boolean => {
            assert.ok(error instanceof GridValueError);
            assert.deepEqual(error.sourceIndices, []);
            assert.match(error.message, /bottom.*qualified.*retain/);
            return true;
        },
    );
    lifecycle.destroy(errors);
});
