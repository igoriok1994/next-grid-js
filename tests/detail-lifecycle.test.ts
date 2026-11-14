import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DetailContentTask } from '../src/rendering/DetailContentTask.ts';
import { DetailContentLifecycle } from '../src/rendering/DetailContentLifecycle.ts';
import { DetailChildRegistry } from '../src/rendering/DetailChildRegistry.ts';
import type { MountedRowContent, DetailContentParams } from '../src/types/layout';
import type { RowContentSlot } from '../src/rendering/RowPool';
import type { GridApi } from '../src/types/options';
import type { GridValueError } from '../src/model/ValueService';

class ContentElement {
    parentNode: ContentElement | null = null;
    isConnected = false;
    hidden = false;
    textContent = '';
    readonly classList = { add: (): void => {}, remove: (): void => {} };
    readonly ownerDocument: object;
    constructor(ownerDocument: object) {
        this.ownerDocument = ownerDocument;
    }
    private child: ContentElement | null = null;
    replaceChildren(child?: ContentElement): void {
        if (this.child) this.child.parentNode = null;
        this.child = child ?? null;
        if (child) child.parentNode = this;
    }
    removeAttribute(): void {}
    remove(): void {
        this.parentNode?.replaceChildren();
    }
}

test('WP4 detail scheduler failure is contained instead of rejecting a promise continuation', async () => {
    let disposed = 0;
    const error = new Error('schedule failed');
    const task = new DetailContentTask<object>(
        () => ({
            element: {} as HTMLElement,
            destroy: (): void => {
                disposed++;
            },
        }),
        (): never => {
            throw error;
        },
    );
    await Promise.resolve();
    assert.deepEqual(task.consume(), { kind: 'error', error });
    task.destroy();
    assert.equal(disposed, 1);
});

test('WP4 detail observer retirement faults cannot skip owned content disposal', async () => {
    const document = { defaultView: { HTMLElement: ContentElement } } as unknown as Document;
    const slot = {
        element: new ContentElement(document),
        displayIndex: 0,
        contentHost: new ContentElement(document),
        contentInner: new ContentElement(document),
    } as unknown as RowContentSlot;
    let disposed = 0;
    const lifecycle = new DetailContentLifecycle<object>(
        {
            isMaster: (): boolean => true,
            renderer: (): { element: HTMLElement; destroy: () => void } => ({
                element: new ContentElement(document) as unknown as HTMLElement,
                destroy: (): void => {
                    disposed++;
                },
            }),
        },
        (): void => {},
        {} as GridApi<object>,
        {
            detach: (): never => {
                throw new Error('observer detach');
            },
        },
    );
    const row = {
        kind: 'data' as const,
        data: {},
        sourceIndex: 0,
        dataVersion: 0,
        address: { rowId: 'a' },
    };
    const errors: GridValueError[] = [];
    lifecycle.bind(slot, row, errors, 1);
    await Promise.resolve();
    lifecycle.bind(slot, row, errors, 1);
    assert.doesNotThrow(() => lifecycle.destroy(errors));
    assert.equal(disposed, 1);
    assert.equal(errors.length, 1);
});

test('WP4 detail updates preserve mount context and query ownership changes remount', async () => {
    const document = { defaultView: { HTMLElement: ContentElement } } as unknown as Document;
    const slot = {
        element: new ContentElement(document),
        displayIndex: 0,
        contentHost: new ContentElement(document),
        contentInner: new ContentElement(document),
    } as unknown as RowContentSlot;
    const api = {} as GridApi<{ id: string }>;
    const contexts: Readonly<DetailContentParams<{ id: string }>>[] = [];
    let factories = 0,
        disposed = 0;
    const lifecycle = new DetailContentLifecycle<{ id: string }>(
        {
            isMaster: (): boolean => true,
            renderer: (
                params,
            ): {
                element: HTMLElement;
                update: (next: Readonly<DetailContentParams<{ id: string }>>) => void;
                destroy: () => void;
            } => {
                factories++;
                contexts.push(params);
                return {
                    element: new ContentElement(document) as unknown as HTMLElement,
                    update: (next): void => {
                        contexts.push(next);
                    },
                    destroy: (): void => {
                        disposed++;
                    },
                };
            },
        },
        (): void => {},
        api,
    );
    const errors: GridValueError[] = [];
    const row = (
        version: number,
    ): {
        kind: 'data';
        data: { id: string };
        sourceIndex: number;
        dataVersion: number;
        address: { rowId: string };
    } => ({
        kind: 'data' as const,
        data: { id: 'a' },
        sourceIndex: 0,
        dataVersion: version,
        address: { rowId: 'a' },
    });
    const first = row(1);
    lifecycle.bind(slot, first, errors, 1, 'query:1:a');
    await Promise.resolve();
    lifecycle.bind(slot, first, errors, 1, 'query:1:a');
    lifecycle.bind(slot, row(2), errors, 1, 'query:1:a');
    assert.equal(factories, 1);
    assert.equal(contexts.length, 2);
    assert.equal(contexts[0].mountGeneration, contexts[1].mountGeneration);
    assert.equal(contexts[0].signal, contexts[1].signal);
    assert.equal(contexts[1].api, api);
    assert.equal(contexts[1].document, document);
    const next = row(3);
    lifecycle.bind(slot, next, errors, 1, 'query:2:a');
    assert.equal(contexts[0].signal.aborted, true);
    await Promise.resolve();
    lifecycle.bind(slot, next, errors, 1, 'query:2:a');
    assert.equal(factories, 2);
    assert.ok(contexts[2].mountGeneration > contexts[0].mountGeneration);
    lifecycle.destroy(errors);
    assert.equal(disposed, 2);
    assert.deepEqual(errors, []);
});

test('WP4 detail cleanup continues when a child and its diagnostic both throw', () => {
    const children = new DetailChildRegistry();
    let next = 0;
    children.register({
        destroy: (): never => {
            throw new Error('child');
        },
    });
    children.register({
        destroy: (): void => {
            next++;
        },
    });
    assert.doesNotThrow(() =>
        children.destroy((): never => {
            throw new Error('diagnostic');
        }),
    );
    assert.equal(next, 1);
    assert.equal(children.getCleanupFailureCount(), 2);
});

test('WP4 detail child registration outlives retirement without repeated cleanup', () => {
    let register: DetailContentParams<object>['registerChild'] = (): never => {
        throw new Error('missing renderer');
    };
    const lifecycle = new DetailContentLifecycle<object>(
        {
            isMaster: (): boolean => true,
            renderer: (params): Promise<never> => {
                register = params.registerChild;
                return new Promise<never>(() => {});
            },
        },
        (): void => {},
        {} as GridApi<object>,
    );
    // Ownership doubles only; actual DOM/document/child input is a final browser gate.
    const slot = {
        element: { ownerDocument: {} },
        displayIndex: 0,
        contentInner: { textContent: '', replaceChildren: (): void => {} },
        contentHost: {
            hidden: false,
            classList: { remove: (): void => {} },
            removeAttribute: (): void => {},
        },
    } as unknown as RowContentSlot;
    const errors: GridValueError[] = [];
    lifecycle.bind(
        slot,
        { kind: 'data', data: {}, sourceIndex: 0, dataVersion: 0, address: { rowId: 'a' } },
        errors,
        1,
    );
    let disposed = 0;
    const child = {
        destroy: (): void => {
            disposed++;
        },
    };
    register(child);
    register(child);
    lifecycle.destroy(errors);
    register(child);
    assert.equal(disposed, 1);
    assert.deepEqual(errors, []);
});

test('WP4 detail late duplicate results are claimed and disposed once across mount generations', async () => {
    let resolve!: (value: MountedRowContent<object>) => void;
    const pending = new Promise<MountedRowContent<object>>((done) => {
        resolve = done;
    });
    const registry = { instances: new WeakSet<object>(), roots: new WeakSet<object>() };
    let disposed = 0;
    const content: MountedRowContent<object> = {
        element: {} as HTMLElement,
        destroy: (): void => {
            disposed++;
        },
    };
    const first = new DetailContentTask(
        () => pending,
        (): never => {
            throw new Error('retired frame');
        },
        registry,
    );
    const second = new DetailContentTask(
        () => pending,
        (): never => {
            throw new Error('retired frame');
        },
        registry,
    );
    first.destroy();
    second.destroy();
    resolve(content);
    await pending;
    assert.equal(disposed, 1);
    assert.equal(first.consume(), null);
    assert.equal(second.consume(), null);
});

test('WP4 detail duplicate ownership never disposes another active mount', async () => {
    const registry = { instances: new WeakSet<object>(), roots: new WeakSet<object>() };
    let disposed = 0;
    const content: MountedRowContent<object> = {
        element: {} as HTMLElement,
        destroy: (): void => {
            disposed++;
        },
    };
    const first = new DetailContentTask(
        () => content,
        (): void => {},
        registry,
    );
    await Promise.resolve();
    assert.equal(first.consume()?.kind, 'ready');
    const second = new DetailContentTask(
        () => content,
        (): void => {},
        registry,
    );
    await Promise.resolve();
    assert.equal(second.consume()?.kind, 'error');
    second.destroy();
    assert.equal(disposed, 0);
    first.destroy();
    assert.equal(disposed, 1);
});
