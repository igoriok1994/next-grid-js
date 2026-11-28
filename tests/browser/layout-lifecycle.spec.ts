import { expect, test } from '@playwright/test';

// The Playwright trace caches detached DOM nodes, which invalidates WeakRef evidence.
test.use({ trace: 'off' });

test('WP11 ten processed lifecycles and ignored-abort completion release content and children', async ({
    page,
    browserName,
}) => {
    await page.goto('/layout-integration.html');
    for (let cycle = 0; cycle < 10; cycle++) {
        await page.evaluate(async () => {
            const f = await import('./layout-integration.ts');
            f.retainLifecycleEvents();
            f.grid.setDetailExpanded({ rowId: 'r6' }, true);
        });
        await expect(page.getByRole('grid', { name: 'WP11 child' })).toBeVisible();
        await page.evaluate(async () => (await import('./layout-integration.ts')).recreate());
        await expect(page.getByRole('grid', { name: 'WP11 child' })).toHaveCount(0);
    }
    await page.evaluate(async () => {
        const f = await import('./layout-integration.ts');
        f.holdDetails();
        f.grid.setDetailExpanded({ rowId: 'r6' }, true);
    });
    await expect
        .poll(() =>
            page.evaluate(async () => (await import('./layout-integration.ts')).pendingDetails()),
        )
        .toBe(1);
    await page.evaluate(async () => {
        const f = await import('./layout-integration.ts');
        f.grid.destroy();
        f.grid.destroy();
        f.releaseDetails();
    });
    await expect(page.locator('#grid .grid-container')).toHaveCount(0);
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const f = await import('./layout-integration.ts');
                return f.stats.mounts - f.stats.disposals;
            }),
        )
        .toBe(0);
    const counts = await page.evaluate(async () => {
        const f = await import('./layout-integration.ts');
        return {
            children: f.stats.childDisposals,
            retained: f.retained.length,
            aborts: f.stats.aborts,
            expandedSnapshots: f.retainedEvents
                .filter((event) => event.state.details.expanded.length > 0)
                .map((event) => ({ type: event.type, expanded: event.state.details.expanded })),
            childHosts: f.retiredObjects.filter(({ label }) => label === 'child:host').length,
            childRows: f.retiredObjects.filter(({ label }) => label === 'child:data').length,
        };
    });
    expect(counts.children).toBe(10);
    expect(counts.retained).toBe(10);
    expect(counts.aborts).toBeGreaterThanOrEqual(11);
    for (const type of ['detailChanged', 'stateChanged'])
        expect(counts.expandedSnapshots.filter((event) => event.type === type)).toEqual(
            Array.from({ length: 10 }, () => ({ type, expanded: [{ rowId: 'r6' }] })),
        );
    expect(counts.childHosts).toBe(10);
    expect(counts.childRows).toBe(10);
    const stable = await page.evaluate(async () => {
        const f = await import('./layout-integration.ts');
        const frames = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        await frames();
        const before = f.stats.frames;
        await frames();
        return { before, after: f.stats.frames, observers: f.activeObservers.size };
    });
    expect(stable.after).toBe(stable.before);
    expect(stable.observers).toBe(0);
    if (browserName === 'chromium') {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('HeapProfiler.collectGarbage');
        await cdp.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(async () =>
                (await import('./layout-integration.ts')).retiredObjects.flatMap(
                    ({ label, ref }) => (ref.deref() === undefined ? [] : [label]),
                ),
            ),
        ).toEqual([]);
        await cdp.detach();
    }
});
