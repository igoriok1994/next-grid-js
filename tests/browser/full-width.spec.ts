import { expect, test } from '@playwright/test';
import type { FullWidthMode } from './harness/full-width-matrix';

test('WP3 replacement retires equal-height source owners and measures the new content', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-matrix.ts')).verifyFullWidthSourceReplacement(),
    );
    expect(result.heights, JSON.stringify(result)).toEqual([50, 50, 70, 40]);
    expect(result.retired).toBe(true);
    expect(result.mounted).toBe(4);
    expect(result.disposed).toBe(4);
    expect(result.errors).toEqual([]);
});

for (const direction of ['ltr', 'rtl'] as const)
    for (const enabled of [true, false])
        test(`WP3 endpoints actual lazy Grid ${direction} enabled=${enabled}`, async ({ page }) => {
            await page.goto('/advanced-layout.html?wp3=1');
            const result = await page.evaluate(
                async ({ direction, enabled }) =>
                    (await import('./full-width-matrix.ts')).verifyFullWidthLazyEndpoints(
                        direction,
                        enabled,
                    ),
                { direction, enabled },
            );
            expect(result.endpoints, JSON.stringify(result)).toEqual(
                enabled ? ['0', '1999999', '0'] : ['0', '0', '0'],
            );
            expect(result.reads).toBeLessThan(2000);
            expect(result.shells).toBeLessThan(4097);
            expect(result.shells > 0).toBe(enabled);
            expect(result.retained).toBe(true);
            expect(result.laneClear).toBe(true);
            expect(result.scaled).toBe(true);
            expect(result.observations).toBe(0);
            expect(result.mounted).toBe(result.disposed);
            expect(result.remaining).toBe(0);
            expect(result.errors).toEqual([]);
        });

test('WP3 reset reconciles hidden hierarchy cohorts and renews only the addressed measured owner', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-matrix.ts')).verifyFullWidthHierarchyReset(),
    );
    expect(result.ranges).toBe(0);
    expect(result.selected).toEqual(['a']);
    expect(result.cellError).toBe('CellEligibilityError');
    expect(result.frozen).toBe(30);
    expect(result.recovered).toBe(20);
    expect(result.focusPreserved).toBe(true);
    expect(result.modelEvents).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('correction limit');
});

test('WP3 reset prunes filtered source cohorts without materializing hidden hierarchy nodes', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-matrix.ts')).verifyFullWidthHierarchyReset(true),
    );
    expect(result.ranges, JSON.stringify(result)).toBe(0);
    expect(result.selected).toEqual(['a']);
    expect(result.cellError).toBe('CellEligibilityError');
    expect(result.focusPreserved).toBe(true);
    expect(result.recovered).toBe(20);
    expect(result.modelEvents).toBe(0);
});

for (const mode of ['infinite', 'viewport'] as const)
    test(`WP3 transition ${mode} page/query/reset never inherits old full-width pixels or flags`, async ({
        page,
    }) => {
        await page.goto('/advanced-layout.html?wp3=1');
        const result = await page.evaluate(
            async (kind) =>
                (await import('./full-width-matrix.ts')).verifyFullWidthSourceTransitions(kind),
            mode,
        );
        expect(result.page.focus, JSON.stringify(result)).toBeNull();
        expect(result.page.heights).toEqual(mode === 'infinite' ? [26, 26, 80] : [26, 26, 26]);
        expect(result.pageFocus).toEqual(
            mode === 'infinite'
                ? { kind: 'fullWidth', row: { rowId: 'f' }, preferredColId: 'team' }
                : null,
        );
        expect(result.queryClassifications).toBe(0);
        expect(result.refreshClassifications).toBe(0);
        expect(result.query.focus).toBeNull();
        expect(result.query.heights).toEqual([26, 26, 26]);
        expect(result.refresh.heights).toEqual([26, 26, 26]);
        expect(result.refresh.focus).toBeNull();
        expect(result.errors).toEqual([]);
    });

test('WP3 admission height correction cannot acknowledge newer viewport availability', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-matrix.ts')).verifyFullWidthAvailability(true),
    );
    expect(result.injected, JSON.stringify(result)).toBe(true);
    expect(result.pendingAtInjection).not.toBeNull();
    expect(result.pendingAfterCorrection, JSON.stringify(result)).toBe(true);
    expect(result.newerEvents).toBe(1);
    expect(result.focus).toEqual({
        kind: 'fullWidth',
        row: { rowId: 'b' },
        preferredColId: 'team',
    });
    expect(result.height).toBeGreaterThanOrEqual(70);
    expect(result.height).toBeLessThan(75);
    expect(result.errors).toEqual([]);
});

test('WP3 admission reconciles focus and ranges with asynchronous row-kind availability', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-matrix.ts')).verifyFullWidthAvailability(),
    );
    expect(result.focus).toEqual({
        kind: 'fullWidth',
        row: { rowId: 'b' },
        preferredColId: 'team',
    });
    expect(result.ranges).toBe(0);
    expect(result.selected).toEqual(['b']);
    expect(result.events).toBe(1);
    expect(result.height).toBeGreaterThanOrEqual(50);
    expect(result.height).toBeLessThan(55);
    expect(result.errors).toEqual([]);
});

for (const mode of [
    'flat',
    'grouped',
    'path',
    'nested',
    'direct',
    'infinite',
    'serverSide',
    'viewport',
    'server-grouped',
] satisfies FullWidthMode[]) {
    for (const measured of [true, false])
        test(`WP3 admission real Grid matrix: ${mode} (measured=${measured})`, async ({ page }) => {
            await page.goto('/advanced-layout.html?wp3=1');
            const result = await page.evaluate(
                async ({ kind, measured }) =>
                    (await import('./full-width-matrix.ts')).verifyFullWidthMatrix(kind, measured),
                { kind: mode, measured },
            );
            expect(result.heights, JSON.stringify(result)).toEqual([measured ? 50 : 26]);
            expect(result.observations > 0).toBe(measured);
            expect(result.remainingObservations).toBe(0);
            expect(result.focused).toBe(true);
            expect(result.cellFocused).toBe(false);
            expect(result.cellError).toBe('CellEligibilityError');
            expect(result.selected).toEqual(['b']);
            expect(result.errors).toEqual([]);
            expect(new Set(result.classified)).toEqual(new Set(['a', 'b', 'c']));
            expect(result.addresses.every((address) => !address.includes('displayIndex'))).toBe(
                true,
            );
            expect(result.reads).toBeLessThan(500);
            expect(result.requests).toBeLessThan(8);
            expect(result.live).toBe(result.disposed);
            expect(result.remaining).toBe(0);
        });
}

test('WP3 admission guards source callbacks at pixel acceptance but not event reads', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifySourceHeightAcceptanceGuard(),
    );
    expect(result.messages.length).toBeGreaterThan(0);
    expect(
        result.messages.every((message) =>
            message.includes('Cannot mutate grid during value processing'),
        ),
        JSON.stringify(result),
    ).toBe(true);
    expect(result.eventsReadable).toBe(true);
    expect(result.rows).toBe(20);
});

for (const measured of [true, false]) {
    test(`WP3 measurement clamps intrinsic height without changing the model (enabled=${measured})`, async ({
        page,
    }) => {
        await page.goto('/advanced-layout.html?wp3=1');
        const result = await page.evaluate(
            async (enabled) =>
                (await import('./full-width-measurements.ts')).verifyIntrinsicMeasurement(enabled),
            measured,
        );
        expect(result.heights).toEqual(measured ? [100, 100] : [80, 80]);
        expect(result.overflow).toBe(true);
        expect(result.focused).toBe(true);
        expect(result.contentObservers).toBe(measured ? 2 : 0);
        expect(result.remainingObservers).toBe(0);
        expect(result.events).toEqual([]);
        expect(result.frames).toBeLessThan(9);
    });
}

test('WP3 measurement preserves quotas through reflow and renews only external epochs', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyMeasurementEpochs(),
    );
    expect(result.steps, JSON.stringify(result)).toEqual([150, 100, 60, 60, 60, 30, 20, 10, 9, 8]);
    expect(result.errors).toBe(1);
    expect(result.events).toEqual([]);
    expect(result.factories).toBe(2);
    expect(result.metadata?.causal).toBe(2);
    expect(result.metadata?.measurementEpochs).toBe(2);
    expect(result.metadata?.pending).toBe(0);
});

test('WP3 measurement ignores stale observer box data after content replacement', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyLateMeasurements(),
    );
    expect(result.heights).toEqual([40, 150]);
    expect(result.errors).toEqual([]);
    expect(result.events).toContain('modelUpdated');
});

test('WP3 measurement keeps clamped content keyboard-scrollable', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).mountMeasurementKeyboard(),
    );
    const content = page
        .locator('[data-wp3-measurement] .grid-row-content-shell:not([hidden])')
        .first();
    await content.focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(content).toHaveCSS('height', '100px');
    await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).destroyMeasurementKeyboard(),
    );
});

test('WP3 measurement retires old tickets on real shell reuse', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyRecycledMeasurement(),
    );
    expect(result.reused).toBe(true);
    expect(result.heights.length).toBeGreaterThan(0);
    expect(result.heights).toContain(40);
    expect(
        result.heights.every((height) => height === 40 || height === 150),
        JSON.stringify(result),
    ).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.events).toEqual([]);
});

test('WP3 measurement repairs native failure without replaying corrections', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyMeasurementRepair(),
    );
    expect(result.steps, JSON.stringify(result)).toEqual([100, 60, 60]);
    expect(result.writes).toBe(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain('injected native offset failure');
    expect(result.errors[1]).toContain('correction limit');
    expect(result.events).toEqual([]);
});

test('WP3 measurement rejects candidates and explicit resets atomically', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyMeasurementRejection(),
    );
    expect(result.rejected, JSON.stringify(result)).toEqual([150, 150]);
    expect(result.recovered).toEqual([90, 95]);
    expect(result.frozen).toEqual([60, 95]);
    expect(result.resetRejected).toBe(true);
    expect(result.errors).toHaveLength(2);
    expect(result.events).toEqual([]);
});

test('WP3 measurement bounds metadata pressure and cleans late callbacks', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyMeasurementPressure(),
    );
    expect(result.fallback.length).toBeGreaterThan(0);
    expect(
        result.fallback.every((height) => height === 80),
        JSON.stringify(result),
    ).toBe(true);
    expect(result.restored.every((height) => height === 150)).toBe(true);
    expect(result.metadata?.causal).toBeLessThan(2048);
    expect(result.metadata?.pending).toBe(0);
    expect(result.pressureErrors).toBe(1);
    expect(result.cleaned).toBe(true);
});

test('WP3 measurement includes shell chrome once', async ({ page }) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).verifyMeasurementChrome(),
    );
    expect(result).toEqual([56, 56]);
});

for (const stable of [false, true]) {
    test(`WP3 measurement resets off-page rows (stable=${stable})`, async ({ page }) => {
        await page.goto('/advanced-layout.html?wp3=1');
        const result = await page.evaluate(
            async (stable) =>
                (await import('./full-width-measurements.ts')).verifyOffpageMeasurementReset(
                    stable,
                ),
            stable,
        );
        expect(result.hidden).toBe(true);
        expect(result.heights, JSON.stringify(result)).toEqual([150]);
        expect(result.errors).toEqual([]);
    });
}

test('WP3 interaction navigates full-width targets and preserves native content keys', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).mountFullWidthInteraction(),
    );
    expect(result).toEqual({ accepted: true, cellRejected: true });
    const root = page.locator('[data-wp3-measurement] .grid-interaction-root');
    await expect(root).toBeFocused();
    await page.keyboard.press('ArrowUp');
    const focus = (): Promise<unknown> =>
        page.evaluate(async () =>
            (await import('./full-width-measurements.ts')).interactionFocus(),
        );
    await expect
        .poll(focus)
        .toEqual({ kind: 'fullWidth', row: { rowId: 'b' }, preferredColId: 'label' });
    await page.keyboard.press('ArrowLeft');
    expect(await focus()).toEqual({
        kind: 'fullWidth',
        row: { rowId: 'b' },
        preferredColId: 'label',
    });
    await page.keyboard.press('Enter');
    const content = root.getByRole('gridcell', { name: 'Content for row 2', exact: true });
    await expect(content).toBeFocused();
    const button = content.getByRole('button', { name: 'Two', exact: true });
    await button.focus();
    await button.evaluate((button) => {
        button.dataset.consume = 'true';
    });
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await button.evaluate((button) => {
        button.dataset.consume = 'false';
    });
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect.poll(focus).toEqual({ kind: 'cell', displayIndex: 2, rowId: 'c', colId: 'label' });
    await page.evaluate(async () =>
        (await import('./full-width-measurements.ts')).destroyMeasurementKeyboard(),
    );
});

test('WP3 interaction rejects cell commands and publishes kind-reset selection once', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).mountFullWidthCommands(),
    );
    const rejected = await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).verifyFullWidthCommandRejection(),
    );
    expect(rejected.rejected).toBe(4);
    expect([rejected.copy, rejected.cut, rejected.deleted]).toEqual([null, null, null]);
    expect([rejected.parses, rejected.writes]).toEqual([0, 0]);
    expect(rejected.selection).toHaveLength(40);
    expect(rejected.checkboxCount).toBe(0);
    expect(rejected.selected).toBe(true);
    const selectAll = page
        .locator('[data-wp3-commands]')
        .getByRole('checkbox', { name: 'Select all filtered rows', exact: true });
    await selectAll.uncheck();
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().selected,
        ),
    ).toEqual([]);
    await selectAll.check();
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().selected,
        ),
    ).toHaveLength(40);
    const result = await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).verifyFullWidthKindReset(),
    );
    expect([result.before, result.after]).toEqual([2, 1]);
    expect(result.focus).toEqual({
        kind: 'fullWidth',
        row: { rowId: 'a' },
        preferredColId: 'value',
    });
    expect(result.restoredFocus).toEqual({
        kind: 'cell',
        rowId: 'a',
        displayIndex: 0,
        colId: 'value',
    });
    expect(result.ordinary).toBe(true);
    expect(result.events).toEqual(['selection', 'focus', 'focus']);
    expect(errors).toEqual([]);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).destroyFullWidthCommands(),
    );
});

test('WP3 interaction restores state, keeps content Tab/Space local and clears hidden ownership', async ({
    page,
}) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/advanced-layout.html?wp3=1');
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).mountFullWidthCommands(),
    );
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).prepareFullWidthNative(),
    );
    const root = page.locator('[data-wp3-commands] .grid-interaction-root');
    await page.keyboard.press('Space');
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().selected,
        ),
    ).toEqual(['b']);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).prepareFullWidthNative(),
    );
    await page.keyboard.press('Shift+ArrowDown');
    await expect
        .poll(() =>
            page.evaluate(
                async () =>
                    (await import('./full-width-commands.ts')).fullWidthCommandState().focus?.kind,
            ),
        )
        .toBe('fullWidth');
    await page.keyboard.press('F2');
    const content = root.getByRole('gridcell', { name: 'Content for row 2', exact: true });
    await expect(content).toBeFocused();
    await page.keyboard.press('Tab');
    const button = content.getByRole('button', { name: 'Inspect b' });
    await expect(button).toBeFocused();
    await page.keyboard.press('Space');
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().selected,
        ),
    ).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
    const saved = await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).restoreFullWidthState(),
    );
    expect(saved?.kind).toBe('fullWidth');
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).hideFullWidthPreferredColumn(),
    );
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().focus,
        ),
    ).toEqual({ kind: 'fullWidth', row: { rowId: 'b' }, preferredColId: 'id' });
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).setAllColumnsHidden(true),
    );
    await expect(root).not.toHaveAttribute('aria-activedescendant');
    await expect(root.locator('.grid-row-content-shell:not([hidden])')).toHaveCount(0);
    await expect(root.getByRole('gridcell')).toHaveCount(0);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).setAllColumnsHidden(false),
    );
    await expect(
        root.getByRole('gridcell', { name: 'Content for row 2', exact: true }),
    ).toBeVisible();
    expect(errors).toEqual([]);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).destroyFullWidthCommands(),
    );
});

test('WP3 interaction chains native content wheel to the sole parent scroll owner', async ({
    page,
    browserName,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).mountFullWidthCommands(),
    );
    const content = page.locator('[data-wp3-commands] .grid-row-content-shell:not([hidden])');
    const viewport = page.locator('[data-wp3-commands] .grid-body-viewport');
    const rect = await content.boundingBox();
    expect(rect).not.toBeNull();
    await page.mouse.move(rect!.x + 10, rect!.y + 30);
    await page.mouse.wheel(0, 30);
    await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(0);
    await page.mouse.wheel(0, 180);
    await expect
        .poll(() =>
            content.evaluate(
                (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
            ),
        )
        .toBeLessThanOrEqual(1);
    // A fresh wheel gesture, not a forced transfer during an active native transaction.
    if (browserName === 'firefox') await page.waitForTimeout(1600);
    await page.mouse.wheel(0, 180);
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).destroyFullWidthCommands(),
    );
});

test('WP3 interaction retires focused full-width content without restoring a removed row', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).mountFullWidthCommands(),
    );
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).prepareFullWidthNative(),
    );
    await page.keyboard.press('Enter');
    await page.locator('[data-wp3-commands]').getByRole('button', { name: 'Inspect b' }).focus();
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).removeFocusedFullWidth(),
    );
    await expect(page.locator('[data-wp3-commands] .grid-interaction-root')).toBeFocused();
    await expect(
        page.locator('[data-wp3-commands]').getByRole('button', { name: 'Inspect b' }),
    ).toHaveCount(0);
    const result = await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).fullWidthCommandState(),
    );
    expect(result.focus).toBeNull();
    expect(result.errors).toEqual([]);
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).destroyFullWidthCommands(),
    );
});

test('WP3 interaction pixel paging skips detail and keeps the owned master toggle reachable', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).mountFullWidthCommands(true),
    );
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).prepareFullWidthNative(),
    );
    const root = page.locator('[data-wp3-commands] .grid-interaction-root');
    const content = root.getByRole('gridcell', { name: 'Content for row 2', exact: true });
    await page.keyboard.press('F2');
    await expect(content).toBeFocused();
    await page.keyboard.press('Tab');
    const toggle = content.getByRole('button', { name: 'Expand details for row 2' });
    await expect(toggle).toBeFocused();
    const dimensions = await content.evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        flow: element.querySelector('.grid-detail-toggle')!.getBoundingClientRect().height,
    }));
    expect(dimensions.height).toBeGreaterThanOrEqual(150 + dimensions.flow - 1);
    await page.keyboard.press('Enter');
    const child = root.getByRole('button', { name: 'Detail child', exact: true });
    await expect(child).toBeVisible();
    await child.focus();
    await page.keyboard.press('Escape');
    await expect(content.getByRole('button', { name: 'Collapse details for row 2' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(root).toBeFocused();
    await page.keyboard.press('PageDown');
    const focus = await page.evaluate(
        async () => (await import('./full-width-commands.ts')).fullWidthCommandState().focus,
    );
    expect(focus?.kind).toBe('cell');
    if (focus?.kind !== 'cell') throw new Error('Expected ordinary row after detail');
    expect(focus.displayIndex).toBe(2);
    await page.keyboard.press('PageUp');
    expect(
        await page.evaluate(
            async () => (await import('./full-width-commands.ts')).fullWidthCommandState().focus,
        ),
    ).toEqual({ kind: 'fullWidth', row: { rowId: 'b' }, preferredColId: 'id' });
    await page.evaluate(async () =>
        (await import('./full-width-commands.ts')).destroyFullWidthCommands(),
    );
});

test('WP3 lifecycle uses actual contexts, updates, guards and focused failure recovery', async ({
    page,
}) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.goto('/advanced-layout.html?wp3=1');
    const result = await page.evaluate(async () =>
        (await import('./full-width-lifecycle.ts')).verifyFullWidthLifecycle(),
    );
    expect(result.factories).toBe(3);
    expect(result.updates).toBe(2);
    expect(result.destroys).toBe(3);
    expect(result.generations[1]).toBeGreaterThan(result.generations[0]);
    expect(result.readonlyContext).toBe(true);
    expect(result.guardedWrites).toBe(10);
    expect(result.focusRecovered).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(failures).toEqual([]);
});

test('WP3 lifecycle rejects invalid DOM and asynchronous factories without unhandled rejections', async ({
    page,
}) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.goto('/advanced-layout.html?wp3=1');
    const results = await page.evaluate(async () =>
        (await import('./full-width-lifecycle.ts')).verifyInvalidFullWidthContent(),
    );
    expect(results.map((r) => [r.mode, r.errors, r.destroys])).toEqual([
        ['connected', 2, 1],
        ['foreign', 2, 1],
        ['shared', 1, 1],
        ['async', 2, 2],
        ['rejected', 2, 0],
        ['asyncUpdate', 2, 2],
    ]);
    expect(results.every((r) => r.survivingExternalRoot)).toBe(true);
    expect(failures).toEqual([]);
});

test('WP3 classification publishes bounded accepted demand and reuses it on horizontal scroll', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    await expect(page.getByRole('button', { name: 'Inspect 2', exact: true })).toBeVisible();
    const before = await page.evaluate(async () =>
        (await import('./advanced-layout.ts')).wp3ContentSnapshot(),
    );
    expect(before.size).toBe(1);
    await page.locator('.grid-body-viewport').evaluate((element) => {
        element.scrollLeft = 300;
    });
    await expect
        .poll(() => page.locator('.grid-body-viewport').evaluate((element) => element.scrollLeft))
        .toBe(300);
    const after = await page.evaluate(async () =>
        (await import('./advanced-layout.ts')).wp3ContentSnapshot(),
    );
    expect(after.size).toBe(1);
    expect(after.same).toBe(true);
    expect(after.keys).toEqual(before.keys);
});

test('WP3 classification reconciles an explicit row-kind reset without changing data', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const content = page.locator('.grid-row-content-shell:not([hidden])');
    await expect(content).toHaveCount(1);
    await page.evaluate(async () => (await import('./advanced-layout.ts')).setWp3RowKind(false));
    await expect(content).toHaveCount(0);
    await expect(
        page.locator('.grid-body-center-content > .grid-row[data-row-index="1"] .grid-cell'),
    ).toHaveCount(1);
    await page.evaluate(async () => (await import('./advanced-layout.ts')).setWp3RowKind(true));
    await expect(content).toHaveCount(1);
    await expect(page.locator('.grid-interaction-root')).toHaveAttribute('aria-rowcount', '9');
});

for (const direction of ['ltr', 'rtl']) {
    test(`WP3 shell ${direction}: single owner, fixed geometry and retained pool`, async ({
        page,
    }) => {
        const failures: string[] = [];
        page.on('pageerror', (error) => failures.push(error.message));
        await page.goto(`/advanced-layout.html?wp3=1${direction === 'rtl' ? '&rtl=1' : ''}`);
        const content = page.locator('.grid-row-content-shell:not([hidden])');
        await expect(content).toHaveCount(1);
        await expect(content).toHaveAttribute('role', 'gridcell');
        await expect(content).toHaveAttribute('aria-colspan', '3');
        await expect(content).toHaveCSS('height', '120px');
        await expect(page.locator('.grid-interaction-root')).toHaveAttribute('aria-rowcount', '9');
        const owner = page.locator('.grid-body-center-content > .grid-row[data-row-index="1"]');
        await expect(owner).toHaveAttribute('aria-owns', (await content.getAttribute('id'))!);
        await expect(owner).toHaveAttribute('role', 'row');
        await expect(page.getByRole('button', { name: 'Inspect 2', exact: true })).toHaveCount(1);
        const viewport = page.locator('.grid-body-viewport');
        const before = await content.boundingBox();
        const shells = await page.locator('.grid-row-content-shell').count();
        const retainedShells = await page.locator('.grid-row-content-shell').elementHandles();
        const lifecycle = await page.locator('#lifecycle').textContent();
        await viewport.evaluate((element) => {
            element.scrollLeft = 300;
        });
        await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBe(300);
        await expect
            .poll(async () => Math.abs((await content.boundingBox())!.x - before!.x))
            .toBeLessThanOrEqual(1);
        expect(await page.locator('#lifecycle').textContent()).toBe(lifecycle);
        await page.evaluate(async () => {
            const fixture = await import('./advanced-layout.ts');
            fixture.setWp3Host(180);
        });
        await expect.poll(async () => (await content.boundingBox())!.width).toBeLessThan(181);
        const hit = await content.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            return (
                document
                    .elementFromPoint(rect.right - 2, rect.top + 2)
                    ?.closest('.grid-row-content-shell') === element
            );
        });
        expect(hit).toBe(true);
        await page.evaluate(async () => {
            const fixture = await import('./advanced-layout.ts');
            fixture.setWp3Host(900, true);
        });
        await expect(content).toBeHidden();
        await page.evaluate(async () => {
            const fixture = await import('./advanced-layout.ts');
            fixture.setWp3Host(900);
        });
        await expect(content).toBeVisible();
        await expect.poll(async () => (await content.boundingBox())!.width).toBeGreaterThan(850);
        await expect(page.locator('.grid-row-content-shell')).toHaveCount(shells);
        expect(
            await Promise.all(
                retainedShells.map((shell) => shell.evaluate((element) => element.isConnected)),
            ),
        ).not.toContain(false);
        expect(failures).toEqual([]);
    });
}

for (const direction of ['ltr', 'rtl'] as const) {
    test(`WP3 shell ${direction}: million-position scaled fractional prototype`, async ({
        page,
    }) => {
        await page.goto('/advanced-layout.html?wp3=1');
        const result = await page.evaluate(
            async (dir) => (await import('./full-width-shell.ts')).verifyScaledFullWidthShell(dir),
            direction,
        );
        expect(result.samples.map((sample) => sample.visible)).toEqual([1, 1, 1]);
        expect(result.samples[1].last).toBe(999_999);
        expect(
            result.samples.every(
                (sample) => sample.alignment <= 1 && sample.laneClear && sample.width > 800,
            ),
        ).toBe(true);
        expect(result.newShells).toBe(0);
        expect(result.reads).toBeLessThan(300);
        expect(result.mounted).toBe(result.disposed);
        expect(result.remaining).toBe(0);
    });
}

test('WP3 shell all-hidden columns retire content and restore semantic ownership', async ({
    page,
}) => {
    await page.goto('/advanced-layout.html?wp3=1');
    const content = page.locator('.grid-row-content-shell:not([hidden])');
    await expect(content).toHaveCount(1);
    const shells = await page.locator('.grid-row-content-shell').count();
    await page.evaluate(async () =>
        (await import('./advanced-layout.ts')).setWp3ColumnsVisible(false),
    );
    await expect(content).toHaveCount(0);
    await expect(page.locator('.grid-body [role="gridcell"]')).toHaveCount(0);
    await expect(page.locator('.grid-body [role="row"]')).toHaveCount(0);
    await page.evaluate(async () =>
        (await import('./advanced-layout.ts')).setWp3ColumnsVisible(true),
    );
    await expect(content).toHaveCount(1);
    await expect(content).toHaveAttribute('role', 'gridcell');
    await expect(page.locator('.grid-row-content-shell')).toHaveCount(shells);
});
