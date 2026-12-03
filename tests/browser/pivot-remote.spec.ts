import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, parameters = ''): Promise<void> {
    await page.goto(`/pivot-remote.html${parameters ? '?' + parameters : ''}`);
    await expect(page.locator('#status')).toHaveText('ready');
}

test('server center rows stay in 2D across pivot entry and exit', async ({ page }) => {
    await open(page);
    const center = page.locator('.grid-body-center-content > .grid-row[role="row"]').first();
    const verifyRows = async (): Promise<void> => {
        await expect(center).toHaveCSS('will-change', 'auto');
        await expect
            .poll(() =>
                center.evaluate((row) => {
                    const pinned = row
                        .closest('.grid-interaction-root')
                        ?.querySelector<HTMLElement>(
                            `.grid-body-pinned-content > .grid-row[data-row-index="${row.dataset.rowIndex}"]`,
                        );
                    return {
                        center2D:
                            row.style.transform.startsWith('translateY(') &&
                            !row.style.transform.includes('translateZ('),
                        pinned3D: pinned?.style.transform.includes('translateZ('),
                        pinnedPromotion: pinned && getComputedStyle(pinned).willChange,
                        aligned:
                            pinned &&
                            Math.abs(
                                pinned.getBoundingClientRect().top -
                                    row.getBoundingClientRect().top,
                            ) <= 0.5,
                    };
                }),
            )
            .toEqual({
                center2D: true,
                pinned3D: true,
                pinnedPromotion: 'transform',
                aligned: true,
            });
    };
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    await verifyRows();
    await page.evaluate(async () => {
        const { grid, config } = await import('./pivot-remote.ts');
        grid.setPivot(config);
    });
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    await verifyRows();
    await page.evaluate(async () => (await import('./pivot-remote.ts')).grid.setPivot(false));
    await expect(page.getByRole('grid')).toHaveCount(1);
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    await verifyRows();
});

test('WP8 review: explicit null focus wins on exit while omitted focus restores the source', async ({
    page,
}) => {
    await open(page);
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    for (const [clear, activeFocus] of [
        [true, 'result'],
        [true, 'header'],
        [true, 'none'],
        [false, 'result'],
    ] as const) {
        await page.evaluate(async () => {
            const f = await import('./pivot-remote.ts');
            f.grid.setFocusedHeader('revenue');
            f.grid.setPivot(f.config);
        });
        await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
        await page.evaluate(
            async ({ clear, activeFocus }) => {
                const f = await import('./pivot-remote.ts');
                f.grid.setFocusedPivotCell(f.selectionCell(0)!);
                if (activeFocus === 'header') f.grid.setFocusedHeader(f.measureId());
                else if (activeFocus === 'none') f.grid.setFocusedPivotCell(null);
                if (clear)
                    f.grid.applyState({ version: 5, pivot: { enabled: false }, focus: null });
                else f.grid.setPivot(false);
            },
            { clear, activeFocus },
        );
        await expect(page.getByRole('grid')).toHaveCount(1);
        expect(
            await page.evaluate(async () =>
                (await import('./pivot-remote.ts')).grid.getFocusPosition(),
            ),
        ).toEqual(clear ? null : { kind: 'header', colId: 'revenue' });
    }
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`WP8 review: keyboard opens a group with estimated zero children (${direction})`, async ({
        page,
    }) => {
        await open(page, direction === 'rtl' ? 'rtl' : '');
        await page.evaluate(async () => {
            const f = await import('./pivot-remote.ts');
            f.recreate({ pivot: f.config }, (server) => {
                const original = server.datasource.getRows.bind(server.datasource);
                server.datasource.getRows = (request): ReturnType<typeof original> =>
                    original(request).then((result) =>
                        result.kind === 'pivot' && !request.groupKeys.length
                            ? {
                                  ...result,
                                  nodes: result.nodes.map((node) => ({
                                      ...node,
                                      childCount: { kind: 'estimated', count: 0 },
                                  })),
                              }
                            : result,
                    );
            });
        });
        await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
        await page.evaluate(async () => {
            const f = await import('./pivot-remote.ts');
            const row = f.grid.getDisplayedPivotNode(0)!.address;
            f.grid.setFocusedPivotCell({
                row,
                column: {
                    kind: 'pivotColumn',
                    schemaKey: row.key.schemaKey,
                    colId: JSON.stringify(['pivotGroup', row.key.schemaKey]),
                },
            });
        });
        await page
            .locator('.grid-interaction-root')
            .press(direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
        await expect(page.getByRole('button', { name: 'Collapse Region 01' })).toBeVisible();
        await expect(page.getByText('Central', { exact: true }).last()).toBeVisible();
        await page.locator('.grid-interaction-root').press(' ');
        await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    });
}

test('server pivot publishes entry, result sort, child rows and exit atomically', async ({
    page,
}) => {
    await open(page);
    await expect(page.getByRole('grid')).toHaveCount(1);
    const pending = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        const before = f.grid.getState();
        f.grid.setPivot(f.config);
        return {
            same: JSON.stringify(before) === JSON.stringify(f.grid.getState()),
            pending: f.grid.getPivotRequestState().status,
        };
    });
    expect(pending).toEqual({ same: true, pending: 'pending' });
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    await expect(page.getByRole('columnheader', { name: /Q1.*revenue/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    await page.getByRole('button', { name: 'Expand Region 01' }).click();
    await expect(page.getByText('Central', { exact: true }).last()).toBeVisible();
    const sort = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        f.grid.setSortModel([{ colId: f.measureId(), direction: 'desc' }]);
        const request = f.server.calls.filter(({ pivot }) => pivot !== undefined).at(-1);
        return { passing: request?.sort[0]?.direction, accepted: f.grid.getSortModel().length };
    });
    expect(sort).toEqual({ passing: 'desc', accepted: 0 });
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect(page.getByRole('button', { name: 'Expand Region 36' })).toBeVisible();
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        f.grid.setPivot(false);
    });
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect(page.getByRole('grid')).toHaveCount(1);
    await expect(page.getByRole('columnheader', { name: /quarter/i })).toBeVisible();
});

test('autosize measures loaded pivot values without requesting missing blocks', async ({
    page,
}) => {
    await open(page);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.recreate({ pivot: f.config }, (server) => {
            const original = server.datasource.getRows.bind(server.datasource);
            server.datasource.getRows = async (request): ReturnType<typeof original> => {
                const result = await original(request);
                if (result.kind !== 'pivot') return result;
                server.hold();
                return {
                    ...result,
                    nodes: result.nodes.map((node) => ({
                        ...node,
                        values: Object.fromEntries(
                            Object.keys(node.values).map((id) => [id, 123456789012345670000]),
                        ),
                    })),
                };
            };
        });
    });
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    const sample = await page
        .getByText('123456789012345670000', { exact: true })
        .first()
        .evaluate((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return range.getBoundingClientRect().width;
        });
    const result = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const id = f.measureId();
        const column = (): number =>
            f.grid.getColumnState().columns.find((col) => col.colId === id)!.width!;
        const before = column();
        const calls = f.server.calls.length;
        const loaded = Boolean(f.grid.getDisplayedPivotNode(0));
        const missing = !f.grid.getDisplayedPivotNode(4);
        const count = f.grid.getServerPivotCounts()?.rootRows.count;
        const held = f.server.counts().held;
        f.grid.autoSizeColumns([id]);
        return {
            before,
            after: column(),
            requests: f.server.calls.length - calls,
            loaded,
            missing,
            count,
            held,
        };
    });
    expect(result).toMatchObject({ loaded: true, missing: true, count: 36, requests: 0 });
    expect(result.held).toBeGreaterThan(0);
    expect(result.after).toBeGreaterThan(result.before);
    expect(result.after).toBeGreaterThanOrEqual(sample);
});

test('unavailable copy preserves the clipboard payload and never requests data', async ({
    page,
}) => {
    await open(page, 'initial');
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.setUnknownCounts(true);
        f.server.setPartial(true);
        f.grid.refreshRows();
    });
    await expect
        .poll(async () =>
            page.evaluate(
                async () => (await import('./pivot-remote.ts')).grid.getPivotRequestState().status,
            ),
        )
        .toBe('idle');
    await expect(page.getByText('—', { exact: true }).first()).toBeVisible();
    const copy = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const cell = f.selectionCell(0)!;
        f.grid.setFocusedPivotCell(cell);
        const calls = f.server.calls.length;
        const copyText = (): string => {
            const clipboard = new DataTransfer();
            clipboard.setData('text/plain', 'existing');
            const event = new ClipboardEvent('copy', {
                clipboardData: clipboard,
                bubbles: true,
                cancelable: true,
            });
            document.querySelector('.grid-interaction-root')!.dispatchEvent(event);
            return clipboard.getData('text/plain');
        };
        const focusedContent = copyText();
        const selected = f.grid.setPivotCellRange(cell, cell);
        return {
            focusedContent,
            selected,
            selectedContent: copyText(),
            sent: f.server.calls.length - calls,
            counts: f.grid.getServerPivotCounts(),
        };
    });
    expect(copy.focusedContent).toBe('existing');
    expect(copy.selected).toBe(true);
    expect(copy.selectedContent).toBe('existing');
    expect(copy.sent).toBe(0);
    expect(copy.counts?.sourceRows).toBeNull();
    await page.evaluate(async () =>
        (await import('./pivot-remote.ts')).grid.setQuickFilter('no rows match'),
    );
    await expect
        .poll(async () =>
            page.evaluate(
                async () =>
                    (await import('./pivot-remote.ts')).grid.getServerPivotCounts()?.rootRows.count,
            ),
        )
        .toBe(0);
    await expect(page.getByRole('columnheader', { name: /Q1.*revenue/ })).toHaveCount(1);
});

test('failed staging preserves the view, retries a raised limit and keeps one source owner', async ({
    page,
}) => {
    await open(page);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.grid.setPivotColumnLimit(1);
        f.grid.setPivot(f.config);
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const state = (await import('./pivot-remote.ts')).grid.getPivotRequestState();
                return state.status === 'error' ? state.code : state.status;
            }),
        )
        .toBe('columnLimit');
    await expect(page.getByRole('grid')).toHaveCount(1);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.grid.setPivotColumnLimit(8);
        f.grid.retryFailedRows();
    });
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    const destroys = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const before = f.server.counts().destroys;
        f.grid.destroy();
        return [before, f.server.counts().destroys];
    });
    expect(destroys).toEqual([0, 1]);
});

test('server pivot rejects a pending schema above a newly lowered column limit', async ({
    page,
}) => {
    await open(page);
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    const lowered = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        f.grid.setPivot(f.config);
        return {
            pending: f.grid.getPivotRequestState().status,
            changed: f.grid.setPivotColumnLimit(1),
        };
    });
    expect(lowered).toEqual({ pending: 'pending', changed: true });
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                const request = f.grid.getPivotRequestState();
                return [
                    request.status === 'error' ? request.code : request.status,
                    f.grid.getPivotState().enabled,
                ];
            }),
        )
        .toEqual(['columnLimit', false]);
    await expect(page.getByRole('grid')).toHaveCount(1);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.grid.setPivotColumnLimit(8);
        f.grid.retryFailedRows();
    });
    await expect(page.getByRole('treegrid')).toHaveCount(1);
});

test('staging cannot evict a required accepted block to make room for itself', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.recreate({
            remoteOptions: { blockSize: 128, maxBlocks: 1, prefetchBlocks: 0, retryCount: 0 },
        });
    });
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    const before = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const calls = f.server.calls.length;
        f.grid.setPivot(f.config);
        return calls;
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                const status = f.grid.getPivotRequestState();
                return {
                    error: status.status === 'error' ? status.code : null,
                    calls: f.server.calls.length,
                };
            }),
        )
        .toEqual({ error: 'cacheBudget', calls: before });
    await expect(page.getByText('Region 01', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('grid')).toHaveCount(1);
});

test('an accepted revision conflict stays held until refresh replaces the generation', async ({
    page,
}) => {
    await open(page, 'initial');
    const expand = page.getByRole('button', { name: 'Expand Region 01' });
    await expect(expand).toBeVisible();
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.fail('conflict'));
    await expand.click();
    await expect(page.getByText('Unable to load', { exact: true }).first()).toBeVisible();
    const attempts = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const before = f.server.calls.length;
        f.grid.retryFailedRows();
        return f.server.calls.length - before;
    });
    expect(attempts).toBe(0);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.setRevision('schema-2');
        f.grid.refreshRows();
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const state = (await import('./pivot-remote.ts')).grid.getPivotState();
                return state.enabled ? state.schema.schemaRevision : null;
            }),
        )
        .toBe('schema-2');
    await expect(page.getByText('Central', { exact: true }).first()).toBeVisible();
});

test('datasource replacement abandons a pending query and releases the retired source once', async ({
    page,
}) => {
    await open(page, 'initial');
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        f.grid.setQuickFilter('region 01');
        f.replaceServer(6, 'replacement');
        f.server.release();
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                const state = f.grid.getPivotState();
                return {
                    revision: state.enabled ? state.schema.schemaRevision : '',
                    roots: f.grid.getServerPivotCounts()?.rootRows.count,
                    destroys: f.server.counts().destroys,
                    filter: f.grid.getState().quickFilter,
                };
            }),
        )
        .toEqual({ revision: 'replacement', roots: 6, destroys: 1, filter: '' });
});

test('whole-state restore waits through resize and newer authored state cancels an ignored abort', async ({
    page,
}) => {
    await open(page, 'initial');
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        const state = f.grid.getState();
        f.restore({
            ...state,
            quickFilter: 'region 01',
            columns: {
                ...state.columns,
                columns: state.columns.columns.map((column) => ({ ...column, width: 300 })),
            },
        });
        document.querySelector<HTMLElement>('#grid')!.style.width = '800px';
    });
    await expect
        .poll(async () =>
            page.evaluate(
                async () => (await import('./pivot-remote.ts')).grid.getPivotRequestState().status,
            ),
        )
        .toBe('pending');
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.grid.setColumnWidth(f.measureId(), 204);
        f.server.release();
    });
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                return {
                    query: f.grid.getState().quickFilter,
                    status: f.grid.getPivotRequestState().status,
                    width: f.grid.getState().columns.columns.find((c) => c.colId === f.measureId())
                        ?.width,
                    aborts: f.server.counts().aborts,
                };
            }),
        )
        .toEqual({ query: '', status: 'idle', width: 204, aborts: 1 });
});

test('constructor restore holds the accepted empty view until one complete state can publish', async ({
    page,
}) => {
    await open(page, 'initial');
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    const pending = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const state = f.grid.getState();
        const cols = {
            ...state.columns,
            columns: state.columns.columns.map((column) => ({ ...column, width: 210 })),
        };
        f.recreate(
            { initialState: { ...state, quickFilter: 'region 01', columns: cols } },
            (server) => server.hold(),
        );
        return {
            status: f.grid.getPivotRequestState().status,
            filter: f.grid.getState().quickFilter,
            rows: document.querySelectorAll('.grid-body-viewport [role=row]').length,
        };
    });
    expect(pending).toEqual({ status: 'pending', filter: '', rows: 0 });
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                return {
                    filter: f.grid.getState().quickFilter,
                    roots: f.grid.getServerPivotCounts()?.rootRows.count,
                    width: f.grid
                        .getState()
                        .columns.columns.find((c) => c.colId.startsWith('["pivotColumn"'))?.width,
                };
            }),
        )
        .toEqual({ filter: 'region 01', roots: 1, width: 210 });
});

test('WP11 remote schema acceptance retires the previous source measurement owner', async ({
    page,
}) => {
    await open(page, 'measured');
    const source = page.locator('.grid-row-content-shell').filter({ hasText: 'Measured source' });
    // The measured shell includes the row separator.
    await expect(source).toHaveCSS('height', '65px');
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.hold();
        f.measured.height = 180;
        f.measured.element!.style.height = '180px';
        f.grid.setPivot(f.config);
    });
    await expect
        .poll(() =>
            page.evaluate(
                async () => (await import('./pivot-remote.ts')).grid.getPivotRequestState().status,
            ),
        )
        .toBe('pending');
    // A source resize can be pending when the new schema takes over. The
    // retired source's measurement must not carry into result-row geometry.
    await expect(source.getByText('Measured source', { exact: true })).toHaveCSS('height', '180px');
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        f.server.setRevision('wp11-measured-schema');
        f.server.release();
    });
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    await expect(source).toHaveCount(0);
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                const state = f.grid.getState();
                const row = document.querySelector('.grid-body-viewport .grid-row[role="row"]');
                return {
                    revision: state.pivot.enabled ? state.pivot.schema.schemaRevision : null,
                    mounted: f.measured.mounts > 0,
                    live: f.measured.mounts - f.measured.disposals,
                    height: row?.getBoundingClientRect().height,
                };
            }),
        )
        .toEqual({ revision: 'wp11-measured-schema', mounted: true, live: 0, height: 26 });
});

test('WP11 newer whole-state restore supersedes the older restore without publishing it', async ({
    page,
}) => {
    await open(page, 'initial');
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    const staged = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const before = f.grid.getState();
        f.events.length = 0;
        f.server.hold();
        f.restore({ ...before, quickFilter: 'region 01' });
        f.restore({ ...before, quickFilter: 'region 02' });
        return { before, after: f.grid.getState(), events: [...f.events] };
    });
    expect(staged.after).toEqual(staged.before);
    expect(staged.events.filter((event) => event === 'stateChanged')).toEqual([]);
    await page.evaluate(async () => (await import('./pivot-remote.ts')).server.release());
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                return {
                    query: f.grid.getState().quickFilter,
                    rows: f.grid.getServerPivotCounts()?.rootRows.count,
                    stateEvents: f.events.filter((event) => event === 'stateChanged').length,
                };
            }),
        )
        .toEqual({ query: 'region 02', rows: 1, stateEvents: 1 });
    await expect(page.getByRole('button', { name: 'Expand Region 02' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toHaveCount(0);
});

for (const mode of ['fixed', 'fractional&rtl', 'scaled&rtl']) {
    test(`server pivot uses the native viewport and reaches bounded final rows (${mode})`, async ({
        page,
    }) => {
        await open(page, `initial&${mode}`);
        await expect(page.getByRole('treegrid')).toHaveCount(1);
        const scroll = page.locator('.grid-body-viewport');
        await scroll.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
        });
        const name = mode.startsWith('scaled') ? 'Region 135' : 'Region 36';
        await expect(page.getByRole('button', { name: `Expand ${name}` })).toBeVisible();
        await expect(page.locator('.grid-body-viewport')).toHaveCount(1);
        expect(await page.locator('.grid-body-viewport .grid-row').count()).toBeLessThan(40);
        expect(await page.locator('.grid-body .grid-row').count()).toBeLessThan(120);
        const cycles = await page.evaluate(async () => {
            const f = await import('./pivot-remote.ts');
            const values: number[] = [];
            for (let i = 0; i < 10; i++) {
                f.recreate();
                f.grid.destroy();
                values.push(f.server.counts().destroys);
            }
            return { values, viewports: document.querySelectorAll('.grid-body-viewport').length };
        });
        expect(cycles.values).toEqual(Array.from({ length: 10 }, () => 1));
        expect(cycles.viewports).toBe(0);
    });
}

test('accepted server pivot repairs one bind without replaying logical publication', async ({
    page,
}) => {
    await open(page);
    await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const renderer = Reflect.get(f.grid, 'renderPipeline') as {
            render: (...args: unknown[]) => unknown;
        };
        const render = renderer.render.bind(renderer);
        let failed = false;
        renderer.render = (...args: unknown[]): unknown => {
            if (!failed && f.grid.getPivotState().enabled) {
                failed = true;
                throw new Error('Controlled render binding failure');
            }
            return render(...args);
        };
        f.grid.setPivot(f.config);
    });
    await expect(page.getByRole('button', { name: 'Expand Region 01' })).toBeVisible();
    const counts = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        return {
            logical: f.events.filter((type) => type === 'pivotChanged').length,
            calls: f.server.calls.filter((request) => request.pivot && !request.pivotSchemaRevision)
                .length,
        };
    });
    expect(counts).toEqual({ logical: 1, calls: 1 });
});

test('pinned rows replaced in server pivot are no row change', async ({ page }) => {
    await open(page);
    await page.evaluate(async () =>
        (await import('./pivot-remote.ts')).grid.setPivot(
            (await import('./pivot-remote.ts')).config,
        ),
    );
    await expect(page.getByRole('treegrid')).toHaveCount(1);
    // Loaded blocks are committed on the next frame, and a command issued before that frame
    // takes their data with it. Wait until two frames pass without a model update.
    await expect
        .poll(() =>
            page.evaluate(async () => {
                const f = await import('./pivot-remote.ts');
                let updates = 0;
                const count = (): void => void updates++;
                f.grid.addEventListener('modelUpdated', count);
                for (let frame = 0; frame < 2; frame++)
                    await new Promise((done) => requestAnimationFrame(done));
                f.grid.removeEventListener('modelUpdated', count);
                return updates;
            }),
        )
        .toBe(0);
    const events = await page.evaluate(async () => {
        const f = await import('./pivot-remote.ts');
        const seen: string[] = [];
        f.grid.addEventListener('modelUpdated', () => seen.push('modelUpdated'));
        f.grid.setPinnedRows('top', [{ id: 'p', data: {} as never }]);
        return seen;
    });
    expect(events).toEqual([]);
});
