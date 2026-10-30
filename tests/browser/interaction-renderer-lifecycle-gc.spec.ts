import { expect, test } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { CellRendererInstance } from '../../src/index.ts';

// Trace caches retain detached child nodes; collection must exclude that observer-owned graph.
test.use({ trace: 'off' });

test('recycled and destroyed renderers release instances, roots and old row graphs while Grid stays reachable', async ({
    page,
    browserName,
}) => {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(async () => {
        const f = window.nextGridInteractionFixture;
        const Constructor = f.grid.constructor as typeof Grid;
        f.grid.destroy();
        const row = { id: 'old', value: 1, payload: new Array(1000).fill('old') };
        const weak: WeakRef<object>[] = [new WeakRef(row)];
        const grid = new Constructor<typeof row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [row],
            columnDefs: [
                {
                    key: 'value',
                    cellRenderer: (params): CellRendererInstance<typeof row> => {
                        const element = params.document.createElement('span');
                        const instance = { element, destroy: (): void => {} };
                        weak.push(new WeakRef(instance), new WeakRef(element));
                        return instance;
                    },
                },
            ],
        });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        grid.setRowData([{ id: 'new', value: 2, payload: [] }]);
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        Reflect.set(window, 'rendererGc', { grid, weak });
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() =>
                (Reflect.get(window, 'rendererGc') as { weak: WeakRef<object>[] }).weak.map((ref) =>
                    Boolean(ref.deref()),
                ),
            ),
        ).toEqual([false, false, false, true, true]);
    }
    expect(
        await page.evaluate(async () => {
            const p = Reflect.get(window, 'rendererGc') as {
                grid: Grid<{ id: string; value: number; payload: unknown[] }>;
            };
            const rowRenderer = Reflect.get(p.grid, 'rowRenderer') as object;
            const registry = Reflect.get(
                Reflect.get(rowRenderer, 'rendererLifecycle'),
                'renderers',
            ) as Map<object, object>;
            if (!(registry instanceof Map)) throw new Error('Missing renderer ownership registry');
            p.grid.destroy();
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            return {
                remaining: registry.size,
                ownerReleased: Reflect.get(rowRenderer, 'rendererLifecycle') === null,
            };
        }),
    ).toEqual({ remaining: 0, ownerReleased: true });
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() =>
                (Reflect.get(window, 'rendererGc') as { weak: WeakRef<object>[] }).weak.map((ref) =>
                    Boolean(ref.deref()),
                ),
            ),
        ).toEqual([false, false, false, false, false]);
        await session.detach();
    }
});
