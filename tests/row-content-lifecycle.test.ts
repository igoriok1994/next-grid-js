import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RowContentLifecycle } from '../src/rendering/RowContentLifecycle.ts';
import type { RowSlot } from '../src/rendering/RowPool';
import type { GridApi, RowContentParams } from '../src';
import type { GridValueError } from '../src/model/ValueService';
import type { FullWidthRowDescriptor } from '../src/grid/GridRowContentController';

interface Row {
    id: string;
}

// Structural ownership doubles only; real API/document/focus assertions run in browsers.
class ElementDouble {
    parentNode: ElementDouble | null = null;
    isConnected = false;
    hidden = false;
    textContent = '';
    readonly classList = { add: (): void => {}, remove: (): void => {} };
    readonly children: ElementDouble[] = [];
    readonly ownerDocument: object;
    constructor(ownerDocument: object) {
        this.ownerDocument = ownerDocument;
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
function harness(): { slot: RowSlot; document: Document; api: GridApi<Row>; root(): HTMLElement } {
    const document = { defaultView: { HTMLElement: ElementDouble } } as unknown as Document;
    const slot = {
        element: new ElementDouble(document),
        displayIndex: 0,
        contentHost: new ElementDouble(document),
        contentInner: new ElementDouble(document),
    } as unknown as RowSlot;
    return {
        slot,
        document,
        api: Object.freeze({}) as GridApi<Row>,
        root: (): HTMLElement => new ElementDouble(document) as unknown as HTMLElement,
    };
}
function row(id = 'a', revision = '1'): FullWidthRowDescriptor<Row> {
    return {
        key: id,
        address: { rowId: id },
        displayIndex: 0,
        params: {
            kind: 'data',
            address: { rowId: id },
            data: { id },
            sourceIndex: 0,
            dataVersion: Number(revision),
        },
        contentRevision: revision,
        bindingContext: 'source:1',
    };
}

test('same owner updates once while geometry moves do not remount and adopted instances destroy once', () => {
    const h = harness();
    const errors: GridValueError[] = [];
    const contexts: Readonly<RowContentParams<Row>>[] = [];
    let factories = 0,
        updates = 0,
        destroys = 0;
    const lifecycle = new RowContentLifecycle<Row>(
        (params) => {
            factories++;
            contexts.push(params);
            return {
                element: h.root(),
                update: (next): void => {
                    updates++;
                    contexts.push(next);
                },
                destroy: (): void => {
                    destroys++;
                },
            };
        },
        { api: h.api },
    );
    const first = row();
    lifecycle.bind(h.slot, first, errors);
    lifecycle.bind(h.slot, first, errors);
    lifecycle.bind(h.slot, row('a', '2'), errors);
    lifecycle.release(h.slot, errors);
    lifecycle.bind(h.slot, row('b'), errors);
    lifecycle.destroy(errors);
    lifecycle.destroy(errors);
    assert.deepEqual([factories, updates, destroys], [2, 1, 2]);
    assert.equal(contexts[0].api, h.api);
    assert.equal(contexts[0].document, h.document);
    assert.deepEqual(contexts[0].address, { rowId: 'a' });
    assert.equal(contexts[0].mountGeneration, contexts[1].mountGeneration);
    assert.ok(contexts[2].mountGeneration > contexts[0].mountGeneration);
    assert.deepEqual(errors, []);
});

test('update and destroy faults retire once and hold a stable error until meaningful invalidation', () => {
    const h = harness();
    const errors: GridValueError[] = [];
    let factories = 0,
        destroys = 0;
    const lifecycle = new RowContentLifecycle<Row>(
        () => {
            factories++;
            return {
                element: h.root(),
                update: (): never => {
                    throw new Error('update failed');
                },
                destroy: (): never => {
                    destroys++;
                    throw new Error('destroy failed');
                },
            };
        },
        { api: h.api },
    );
    lifecycle.bind(h.slot, row(), errors);
    const changed = row('a', '2');
    lifecycle.bind(h.slot, changed, errors);
    lifecycle.bind(h.slot, changed, errors);
    assert.deepEqual([factories, destroys, errors.length], [1, 1, 2]);
    assert.deepEqual(
        errors.map((e) => e.operation),
        ['rendererDestroy', 'rendererUpdate'],
    );
    lifecycle.bind(h.slot, row('a', '3'), errors);
    lifecycle.destroy(errors);
    assert.deepEqual([factories, destroys], [2, 2]);
});

test('source replacement and missing update remount without reusing generations', () => {
    const h = harness();
    const errors: GridValueError[] = [];
    const generations: number[] = [];
    let destroys = 0;
    const lifecycle = new RowContentLifecycle<Row>(
        (params) => {
            generations.push(params.mountGeneration);
            return {
                element: h.root(),
                destroy: (): void => {
                    destroys++;
                },
            };
        },
        { api: h.api },
    );
    lifecycle.bind(h.slot, row(), errors, 1);
    const changed = row('a', '2');
    lifecycle.bind(h.slot, changed, errors, 1);
    lifecycle.bind(h.slot, changed, errors, 2);
    lifecycle.destroy(errors);
    assert.deepEqual(generations, [1, 2, 3]);
    assert.equal(destroys, 3);
    assert.deepEqual(errors, []);
});

test('asynchronous update is rejected and its rejection is observed', async () => {
    const h = harness();
    const errors: GridValueError[] = [];
    let destroys = 0;
    const lifecycle = new RowContentLifecycle<Row>(
        () => ({
            element: h.root(),
            update: async (): Promise<void> => {
                throw new Error('async update');
            },
            destroy: (): void => {
                destroys++;
            },
        }),
        { api: h.api },
    );
    lifecycle.bind(h.slot, row(), errors);
    lifecycle.bind(h.slot, row('a', '2'), errors);
    assert.equal(destroys, 1);
    assert.equal(errors[0]?.operation, 'rendererUpdate');
    lifecycle.destroy(errors);
    await Promise.resolve();
});

test('invalid roots are disposed without adopting connected, shared or foreign elements', () => {
    for (const fault of ['connected', 'shared', 'foreign'] as const) {
        const h = harness();
        const errors: GridValueError[] = [];
        const root = h.root();
        let destroys = 0;
        const lifecycle = new RowContentLifecycle<Row>(
            () => ({
                element: root,
                destroy: (): void => {
                    destroys++;
                },
            }),
            { api: h.api },
        );
        if (fault === 'connected') Reflect.set(root, 'isConnected', true);
        if (fault === 'foreign') Reflect.set(root, 'ownerDocument', {});
        lifecycle.bind(h.slot, row(), errors);
        if (fault === 'shared') {
            lifecycle.release(h.slot, errors);
            lifecycle.bind(h.slot, row('b'), errors);
        }
        assert.equal(errors.length, 1);
        assert.equal(Reflect.get(h.slot.contentInner!, 'children').length, 0);
        lifecycle.destroy(errors);
        assert.equal(destroys, fault === 'shared' ? 2 : 1);
    }
});

test('invalid asynchronous content is never mounted and is disposed after parent destroy', async () => {
    const h = harness();
    const errors: GridValueError[] = [];
    let resolve: (value: { element: HTMLElement; destroy(): void }) => void = (): never => {
        throw new Error('not initialized');
    };
    let destroys = 0;
    const promise = new Promise<{ element: HTMLElement; destroy(): void }>((done) => {
        resolve = done;
    });
    const lifecycle = new RowContentLifecycle<Row>(() => promise as never, { api: h.api });
    const current = row();
    lifecycle.bind(h.slot, current, errors);
    lifecycle.bind(h.slot, current, errors);
    assert.equal(errors.length, 1);
    lifecycle.destroy(errors);
    resolve({
        element: h.root(),
        destroy: (): void => {
            destroys++;
        },
    });
    await promise;
    await Promise.resolve();
    assert.equal(destroys, 1);
    assert.equal(Reflect.get(h.slot.contentInner!, 'children').length, 0);
});
