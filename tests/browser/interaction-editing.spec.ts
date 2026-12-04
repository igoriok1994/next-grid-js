import { expect, test, type Page } from '@playwright/test';
import type { Grid } from '../../src/grid/Grid.ts';
import type { CellEditorInstance, GridErrorEvent } from '../../src/types.ts';

interface Row {
    id: string;
    text: string;
    value: number;
    flag: boolean;
}
interface Probe {
    grid: Grid<Row>;
    stats: {
        created: number;
        mounted: number;
        started: number;
        committed: number;
        cancelled: number;
        destroyed: number;
        failFactory: boolean;
        fault: string;
    };
    errors: string[];
}

async function setup(
    page: Page,
    mode:
        | 'builtin'
        | 'custom'
        | 'processingFailure'
        | 'legacy'
        | 'hiddenFirst'
        | 'editable'
        | 'destroyError'
        | 'checkbox'
        | 'direct'
        | 'disabled' = 'builtin',
    direction: 'ltr' | 'rtl' = 'ltr',
    rowHeight = 28,
): Promise<void> {
    await page.goto('/interaction-grid.html');
    await page.waitForFunction(() => window.nextGridInteractionFixture?.stats.frames.length > 1);
    await page.evaluate(
        ({ mode, direction, rowHeight }) => {
            const f = window.nextGridInteractionFixture;
            const Constructor = f.grid.constructor as typeof Grid;
            f.grid.destroy();
            const stats = {
                created: 0,
                mounted: 0,
                started: 0,
                committed: 0,
                cancelled: 0,
                destroyed: 0,
                failFactory: false,
                fault: '',
            };
            const create = (index: number): Row => ({
                id: `r${index}`,
                text: `Text ${index}`,
                value: index + 1,
                flag: false,
            });
            const cellEditor = (params: {
                value: unknown;
                document: Document;
            }): CellEditorInstance => {
                if (stats.failFactory) throw new Error('factory rejected');
                stats.created++;
                const input = params.document.createElement('input');
                input.value = String(params.value);
                return {
                    element: input,
                    getValue: (): string => {
                        if (stats.fault === 'getValue') throw new Error('value rejected');
                        if (stats.fault === 'asyncValue')
                            return Promise.reject(new Error('async value')) as unknown as string;
                        return input.value;
                    },
                    validate: (): string | null => {
                        if (stats.fault === 'validate') throw new Error('validation rejected');
                        if (stats.fault === 'asyncValidation')
                            return Promise.reject(new Error('async validation')) as unknown as null;
                        return null;
                    },
                    mount: (): void => {
                        stats.mounted++;
                        if (stats.fault === 'mount') throw new Error('mount rejected');
                    },
                    start: (): void => {
                        stats.started++;
                        if (stats.fault === 'start') throw new Error('start rejected');
                    },
                    commit: (): void => {
                        stats.committed++;
                        if (stats.fault === 'commit') throw new Error('commit rejected');
                    },
                    cancel: (): void => {
                        stats.cancelled++;
                        if (stats.fault === 'cancel') throw new Error('cancel rejected');
                    },
                    destroy: (): void => {
                        stats.destroyed++;
                        if (mode === 'destroyError' || stats.fault === 'destroy')
                            throw new Error('destroy rejected');
                    },
                };
            };
            const host = document.querySelector<HTMLElement>('#grid')!;
            host.style.width = '650px';
            host.style.height = '320px';
            const grid = new Constructor<Row>({
                container: host,
                direction,
                rowHeight,
                ...(mode === 'direct'
                    ? { rowSource: { getRowCount: (): number => 1_000_000, getRow: create } }
                    : { rowData: Array.from({ length: 200 }, (_, i) => create(i)) }),
                getRowId: (row): string => row.id,
                ...(mode === 'checkbox'
                    ? {
                          rowSelection: {
                              mode: 'multiple' as const,
                              showCheckbox: true,
                              checkboxColId: 'text',
                          },
                      }
                    : {}),
                columnGroups: [{ groupId: 'all', children: ['text', 'value', 'flag'] }],
                columnDefs: [
                    { key: 'text', width: 180, pinned: 'start', isEditable: mode !== 'disabled' },
                    {
                        key: 'value',
                        width: 220,
                        isEditable: mode !== 'disabled',
                        isSortable: true,
                        isFilterable: true,
                        cellDataType: 'number',
                        ...(mode === 'processingFailure'
                            ? {
                                  valueGetter: ({ data }: { data: Row }): number => {
                                      if (data.value === 13 && data.text === 'Changed')
                                          throw new Error('Processing rejected');
                                      return data.value;
                                  },
                              }
                            : {}),
                        formatter: ({ value }): string => `#${value}`,
                        valueValidator: ({ newValue }): string | null =>
                            Number(newValue) < 0 ? 'Must not be negative' : null,
                        ...(mode === 'custom' ||
                        mode === 'destroyError' ||
                        mode === 'processingFailure'
                            ? { cellEditor }
                            : {}),
                        ...(mode === 'legacy'
                            ? {
                                  editor: (value: unknown): HTMLElement => {
                                      const input = host.ownerDocument.createElement('textarea');
                                      input.value = String(value);
                                      return input;
                                  },
                              }
                            : {}),
                        ...(mode === 'editable'
                            ? {
                                  cellEditor: (params): CellEditorInstance => {
                                      const doc = params.document;
                                      const root = doc.createElement('div');
                                      const label = doc.createElement('span');
                                      label.textContent = 'Value';
                                      const field = doc.createElement('div');
                                      field.setAttribute('contenteditable', '');
                                      field.textContent = String(params.value);
                                      root.append(label, field);
                                      return {
                                          element: root,
                                          getValue: (): string => field.textContent ?? '',
                                          destroy: (): void => {},
                                      };
                                  },
                              }
                            : {}),
                        ...(mode === 'hiddenFirst'
                            ? {
                                  cellEditor: (params): CellEditorInstance => {
                                      const doc = params.document;
                                      const root = doc.createElement('div');
                                      const hidden = doc.createElement('input');
                                      hidden.type = 'hidden';
                                      const disabled = doc.createElement('input');
                                      disabled.disabled = true;
                                      const textarea = doc.createElement('textarea');
                                      textarea.value = String(params.value);
                                      const note = doc.createElement('input');
                                      note.className = 'note';
                                      root.append(hidden, disabled, textarea, note);
                                      return {
                                          element: root,
                                          getValue: (): string => textarea.value,
                                          destroy: (): void => {},
                                      };
                                  },
                              }
                            : {}),
                    },
                    {
                        key: 'flag',
                        width: 140,
                        pinned: 'end',
                        isEditable: mode !== 'disabled',
                        cellDataType: 'boolean',
                    },
                ],
            });
            const errors: string[] = [];
            grid.addEventListener('error', (event: GridErrorEvent): void => {
                errors.push(`${event.operation}:${event.message}`);
            });
            Reflect.set(window, 'editingProbe', { grid, stats, errors } satisfies Probe);
            grid.setFocusedCell({ row: { displayIndex: 0 }, colId: 'value' });
        },
        { mode, direction, rowHeight },
    );
    await expect(page.locator('.grid-interaction-root')).toBeFocused();
}

test('built-in editor commits raw input through the existing value pipeline', async ({ page }) => {
    await setup(page);
    await page.keyboard.press('Enter');
    const input = page.locator('.grid-editor input');
    await expect(input).toBeVisible({ timeout: 1500 });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('1');
    await input.fill('7');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#7',
    );
    await expect(page.locator('.grid-interaction-root')).toBeFocused();
});

test('invalid Enter remains linked, Escape cancels and invalid Tab does not trap focus', async ({
    page,
}) => {
    await setup(page);
    await page.keyboard.press('F2');
    const input = page.locator('.grid-editor input');
    await input.fill('-1');
    await page.keyboard.press('Enter');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toBeFocused();
    const errorId = await input.getAttribute('aria-describedby');
    expect(errorId).toBeTruthy();
    await expect(page.locator(`[id="${errorId}"]`)).toContainText('Must not be negative');
    await page.keyboard.press('Escape');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#1',
    );
    await page.keyboard.press('Enter');
    await input.fill('-1');
    await page.keyboard.press('Tab');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('Tab and Shift+Tab navigate logical leaves and release at endpoints', async ({ page }) => {
    await setup(page);
    await page.keyboard.press('Enter');
    await page.locator('.grid-editor input').fill('8');
    await page.keyboard.press('Tab');
    await expect
        .poll(() =>
            page.evaluate(() => {
                const focus = (
                    Reflect.get(window, 'editingProbe') as Probe
                ).grid.getFocusPosition();
                return focus?.kind === 'cell' ? focus.colId : null;
            }),
        )
        .toBe('flag');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor select')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect
        .poll(() =>
            page.evaluate(() => {
                const focus = (
                    Reflect.get(window, 'editingProbe') as Probe
                ).grid.getFocusPosition();
                return focus?.kind === 'cell' ? focus.colId : null;
            }),
        )
        .toBe('value');
});

test('custom lifecycle rejects replacement factories atomically and destroys once', async ({
    page,
}) => {
    await setup(page, 'custom');
    await page.keyboard.press('F2');
    const input = page.locator('.grid-editor input');
    await expect(input).toBeFocused();
    const rejected = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const token = p.grid.getEditSession()!.token;
        p.stats.failFactory = true;
        let threw = false;
        try {
            p.grid.startEditing({ row: { displayIndex: 1 }, colId: 'value' });
        } catch {
            threw = true;
        }
        return { threw, tokenRetained: p.grid.getEditSession()?.token === token, stats: p.stats };
    });
    expect(rejected).toMatchObject({
        threw: true,
        tokenRetained: true,
        stats: { created: 1, destroyed: 0, mounted: 1, started: 1 },
    });
    await input.fill('5');
    await page.keyboard.press('Enter');
    expect(
        await page.evaluate(() => (Reflect.get(window, 'editingProbe') as Probe).stats),
    ).toMatchObject({ committed: 1, destroyed: 1, cancelled: 0 });
});

for (const shared of ['instance', 'element'] as const)
    for (const mounted of [false, true])
        test(`shared editor ${shared} rejection never destroys the accepted owner mounted=${mounted}`, async ({
            page,
        }) => {
            await setup(page);
            const result = await page.evaluate(
                async ({ shared, mounted }) => {
                    const p = Reflect.get(window, 'editingProbe') as Probe;
                    const Constructor = p.grid.constructor as typeof Grid;
                    p.grid.destroy();
                    const input = document.createElement('input');
                    input.value = '1';
                    let destroyed = 0;
                    const instance: CellEditorInstance = {
                        element: input,
                        getValue: (): string => input.value,
                        destroy: (): void => {
                            destroyed++;
                            input.remove();
                        },
                    };
                    p.grid = new Constructor<Row>({
                        container: document.querySelector<HTMLElement>('#grid')!,
                        rowData: [
                            { id: 'a', text: '', value: 1, flag: false },
                            { id: 'b', text: '', value: 2, flag: false },
                        ],
                        getRowId: (row): string => row.id,
                        columnDefs: [
                            {
                                key: 'value',
                                isEditable: true,
                                cellDataType: 'number',
                                cellEditor: (): CellEditorInstance =>
                                    shared === 'instance' ? instance : { ...instance },
                            },
                        ],
                    });
                    p.grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
                    if (mounted)
                        await new Promise<void>((resolve) =>
                            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                        );
                    const token = p.grid.getEditSession()!.token;
                    let rejected = false;
                    try {
                        p.grid.startEditing({ row: { displayIndex: 1 }, colId: 'value' });
                    } catch {
                        rejected = true;
                    }
                    const accepted = {
                        rejected,
                        retained: p.grid.getEditSession()?.token === token,
                        connected: input.isConnected,
                        destroyed,
                    };
                    input.value = '7';
                    const committed = p.grid.commitEditing(input.value);
                    p.grid.destroy();
                    return { accepted, committed: committed?.status, destroyed };
                },
                { shared, mounted },
            );
            expect(result).toEqual({
                accepted: { rejected: true, retained: true, connected: mounted, destroyed: 0 },
                committed: 'applied',
                destroyed: 1,
            });
        });

for (const fault of ['identity', 'errorObserver', 'cancelObserver'] as const)
    for (const departure of ['blur', 'Tab'] as const)
        test(`editor departure ${departure} releases after ${fault} commit failure and preserves errors`, async ({
            page,
        }) => {
            await setup(page);
            await page.evaluate((fault) => {
                const p = Reflect.get(window, 'editingProbe') as Probe;
                const Constructor = p.grid.constructor as typeof Grid;
                p.grid.destroy();
                p.grid = new Constructor<Row>({
                    container: document.querySelector<HTMLElement>('#grid')!,
                    rowData: [
                        { id: 'a', text: '', value: 1, flag: false },
                        { id: 'b', text: '', value: 2, flag: false },
                    ],
                    getRowId: (row): string => row.id,
                    columnDefs: [{ key: 'id', isEditable: true }],
                });
                if (fault === 'errorObserver')
                    p.grid.addEventListener('error', () => {
                        throw new Error('review error observer');
                    });
                if (fault === 'cancelObserver')
                    p.grid.addEventListener('editSessionChanged', (event) => {
                        if (event.reason === 'cancel') throw new Error('review cancel observer');
                    });
                const errors: string[] = [];
                const collect = (error: unknown): void => {
                    if (error instanceof Error) errors.push(error.message);
                    if (error instanceof AggregateError)
                        for (const child of error.errors) collect(child);
                };
                const capture = (event: ErrorEvent): void => {
                    collect(event.error);
                    event.preventDefault();
                };
                window.addEventListener('error', capture);
                Reflect.set(window, 'reviewDepartureErrors', errors);
                Reflect.set(window, 'releaseReviewErrorCapture', () =>
                    window.removeEventListener('error', capture),
                );
                const button = document.createElement('button');
                button.id = 'review-outside';
                button.textContent = 'Outside';
                document.body.appendChild(button);
                p.grid.startEditing({ row: { displayIndex: 0 }, colId: 'id' });
            }, fault);
            await page.locator('.grid-editor input').fill('b');
            if (departure === 'Tab') await page.keyboard.press('Tab');
            else await page.locator('#review-outside').focus();
            await expect(page.locator('.grid-editor')).toHaveCount(0, { timeout: 1500 });
            const result = await page.evaluate(() => {
                const p = Reflect.get(window, 'editingProbe') as Probe;
                const result = {
                    session: p.grid.getEditSession(),
                    errors: Reflect.get(window, 'reviewDepartureErrors') as string[],
                    value: document.querySelector(
                        '.grid-row[data-row-index="0"] [data-column-id="id"]',
                    )?.textContent,
                };
                (Reflect.get(window, 'releaseReviewErrorCapture') as () => void)();
                p.grid.destroy();
                return result;
            });
            expect(result.session).toBeNull();
            expect(result.value).toBe('a');
            expect(result.errors.length).toBeGreaterThan(0);
            if (fault === 'identity') expect(result.errors.join(' ')).toContain('Duplicate row ID');
            else
                expect(result.errors.join(' ')).toContain(
                    fault === 'errorObserver' ? 'review error observer' : 'review cancel observer',
                );
        });

test('legacy textarea keeps native Enter and commits with Control+Enter', async ({ page }) => {
    await setup(page, 'legacy');
    await page.keyboard.press('F2');
    const textarea = page.locator('.grid-editor textarea');
    await textarea.fill('9');
    await page.keyboard.press('Enter');
    await expect(textarea).toBeFocused();
    await expect(page.locator('.grid-editor')).toHaveCount(1);
    await textarea.fill('9');
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#9',
    );
});

test('editor focus, label, error and multiline skip hidden and disabled fields', async ({
    page,
}) => {
    await setup(page, 'hiddenFirst');
    await page.keyboard.press('F2');
    const textarea = page.locator('.grid-editor textarea');
    await expect(textarea).toBeFocused();
    await expect(textarea).toHaveAttribute('aria-label', /.+/);
    await expect(page.locator('.grid-editor input[aria-label]')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor')).toHaveCount(1);
    await textarea.fill('-1');
    await page.keyboard.press('Control+Enter');
    await expect(textarea).toHaveAttribute('aria-invalid', 'true');
    await expect(textarea).toHaveAttribute('aria-describedby', /error/);
    await expect(page.locator('.grid-editor input[aria-invalid]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('Enter follows the control that has focus inside a composite editor', async ({ page }) => {
    await setup(page, 'hiddenFirst');
    await page.keyboard.press('F2');
    const textarea = page.locator('.grid-editor textarea');
    await expect(textarea).toBeFocused();
    await textarea.fill('5');
    await page.locator('.grid-editor .note').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#5',
    );
});

test('an editor focuses a contenteditable written without a value', async ({ page }) => {
    await setup(page, 'editable');
    await page.keyboard.press('F2');
    const field = page.locator('.grid-editor [contenteditable]');
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('aria-label', /.+/);
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`editor disposes before recycled slots and accepted hide (${direction})`, async ({
        page,
    }) => {
        await setup(page, 'custom', direction);
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor input')).toBeFocused();
        await page.evaluate(() => {
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            viewport.scrollTop = 3000;
            viewport.dispatchEvent(new Event('scroll'));
        });
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        expect(
            await page.evaluate(() => (Reflect.get(window, 'editingProbe') as Probe).stats),
        ).toMatchObject({ cancelled: 1, destroyed: 1 });
        await page.evaluate(() => {
            const p = Reflect.get(window, 'editingProbe') as Probe;
            p.grid.startEditing({ row: { displayIndex: 100 }, colId: 'value' });
        });
        await expect(page.locator('.grid-editor input')).toBeFocused();
        await page.evaluate(() =>
            (Reflect.get(window, 'editingProbe') as Probe).grid.setColumnVisibility('value', false),
        );
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        expect(
            await page.evaluate(
                () => (Reflect.get(window, 'editingProbe') as Probe).stats.destroyed,
            ),
        ).toBe(2);
    });
}

test('checkbox F2 keeps control mode, Enter/double-click edit and IME stays native', async ({
    page,
}) => {
    await setup(page, 'checkbox');
    await page.evaluate(() =>
        (Reflect.get(window, 'editingProbe') as Probe).grid.setFocusedCell({
            row: { displayIndex: 0 },
            colId: 'text',
        }),
    );
    await page.keyboard.press('F2');
    await expect(page.locator('.grid-row-checkbox:focus')).toHaveCount(1);
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    const input = page.locator('.grid-editor input');
    await expect(input).toBeFocused();
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]').dblclick();
    await expect(page.locator('.grid-editor input')).toBeFocused();
});

test('throwing destroy hook cannot leave detached editors or abort Grid teardown', async ({
    page,
}) => {
    await setup(page, 'destroyError');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        p.grid.destroy();
        return {
            stats: p.stats,
            errors: p.errors,
            session: p.grid.getEditSession(),
            grids: document.querySelectorAll('.grid-container').length,
        };
    });
    expect(result).toMatchObject({ stats: { destroyed: 1 }, session: null, grids: 0 });
    expect(result.errors.some((error) => error.includes('editorDestroy'))).toBe(true);
});

test('external blur commits valid input and cancels invalid drafts without stealing focus', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const button = document.createElement('input');
        button.id = 'external';
        button.setAttribute('aria-label', 'Outside');
        document.body.appendChild(button);
    });
    await page.keyboard.press('Enter');
    await page.locator('.grid-editor input').fill('6');
    await page.locator('#external').click();
    await expect(page.locator('#external')).toBeFocused();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#6',
    );
    await page.evaluate(() =>
        (Reflect.get(window, 'editingProbe') as Probe).grid.startEditing({
            row: { displayIndex: 0 },
            colId: 'value',
        }),
    );
    await page.locator('.grid-editor input').fill('-1');
    await page.locator('#external').click();
    await expect(page.locator('#external')).toBeFocused();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    await expect(page.locator('.grid-row[data-row-index="0"] [data-column-id="value"]')).toHaveText(
        '#6',
    );
});

test('outer Tab endpoints leave the grid rather than cycling internal controls', async ({
    page,
}) => {
    await setup(page);
    await page.evaluate(() => {
        const host = document.querySelector('#grid')!;
        const before = document.createElement('button');
        before.id = 'editor-before';
        before.textContent = 'Before';
        host.before(before);
        const after = document.createElement('button');
        after.id = 'editor-after';
        after.textContent = 'After';
        host.after(after);
        (Reflect.get(window, 'editingProbe') as Probe).grid.startEditing({
            row: { displayIndex: 0 },
            colId: 'text',
        });
    });
    await expect(page.locator('.grid-editor input')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#editor-before')).toBeFocused();
    await page.evaluate(() =>
        (Reflect.get(window, 'editingProbe') as Probe).grid.startEditing({
            row: { displayIndex: 199 },
            colId: 'flag',
        }),
    );
    await expect(page.locator('.grid-editor select')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#editor-after')).toBeFocused({ timeout: 1500 });
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('native text editing and blank editor clicks do not enter grid focus/selection handlers', async ({
    page,
}) => {
    await setup(page, 'custom');
    await page.keyboard.press('Enter');
    const input = page.locator('.grid-editor input');
    await expect(input).toBeFocused();
    await input.fill('123');
    await page.keyboard.press('Control+A');
    expect(
        await input.evaluate((element: HTMLInputElement) => [
            element.selectionStart,
            element.selectionEnd,
        ]),
    ).toEqual([0, 3]);
    await page.evaluate(() =>
        document
            .querySelector('.grid-editor')!
            .dispatchEvent(new MouseEvent('click', { bubbles: true })),
    );
    await expect(input).toBeFocused({ timeout: 1500 });
    await input.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
});

test('a legacy factory can reuse its detached native element without stale error links', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const probe = Reflect.get(window, 'editingProbe') as Probe;
        const Constructor = probe.grid.constructor as typeof Grid;
        probe.grid.destroy();
        const input = document.createElement('input');
        input.setAttribute('aria-describedby', 'consumer-help');
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value: 1 }],
            columnDefs: [
                {
                    key: 'value',
                    isEditable: true,
                    cellDataType: 'number',
                    editor: (): HTMLElement => input,
                    valueValidator: (): string => 'Invalid',
                },
            ],
        });
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        try {
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
            await settle();
            input.value = '7';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            const activeDescribedBy = input.getAttribute('aria-describedby');
            grid.cancelEditing();
            const after = {
                parent: input.parentElement?.className ?? null,
                describedBy: input.getAttribute('aria-describedby'),
                invalid: input.hasAttribute('aria-invalid'),
            };
            const reopened = grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
            await settle();
            return {
                activeDescribedBy,
                after,
                reopened,
                count: document.querySelectorAll('.grid-editor input').length,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result.after).toEqual({ parent: null, describedBy: 'consumer-help', invalid: false });
    expect(result.activeDescribedBy).toContain('consumer-help');
    expect(result.reopened).toBe(true);
    expect(result.count).toBe(1);
});

for (const fault of ['mount', 'start', 'getValue', 'validate', 'commit', 'cancel'] as const) {
    test(`lifecycle ${fault} failure is contextual and retains cleanup ownership`, async ({
        page,
    }) => {
        await setup(page, 'custom');
        await page.evaluate((fault) => {
            (Reflect.get(window, 'editingProbe') as Probe).stats.fault = fault;
        }, fault);
        await page.keyboard.press('Enter');
        if (fault === 'mount' || fault === 'start') {
            await expect(page.locator('.grid-editor')).toHaveCount(0);
        } else {
            await expect(page.locator('.grid-editor input')).toBeFocused();
            await page.locator('.grid-editor input').fill('8');
            await page.keyboard.press(fault === 'cancel' ? 'Escape' : 'Enter');
            if (fault === 'getValue' || fault === 'validate') {
                await expect(page.locator('.grid-editor input')).toBeFocused();
                await page.keyboard.press('Escape');
            }
        }
        await expect
            .poll(() =>
                page.evaluate(() => (Reflect.get(window, 'editingProbe') as Probe).errors.length),
            )
            .toBeGreaterThan(0);
        expect(
            await page.evaluate(
                () => (Reflect.get(window, 'editingProbe') as Probe).stats.destroyed,
            ),
        ).toBe(1);
        expect(
            await page.evaluate(() =>
                (Reflect.get(window, 'editingProbe') as Probe).grid.getEditSession(),
            ),
        ).toBeNull();
    });
}

test('throwing error listeners still cannot abort teardown or retain editor resources', async ({
    page,
}) => {
    await setup(page, 'destroyError');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        p.grid.addEventListener('error', (): never => {
            throw new Error('error listener rejected');
        });
        let threw = false;
        try {
            p.grid.destroy();
        } catch (error) {
            threw = error instanceof AggregateError;
        }
        return {
            threw,
            grids: document.querySelectorAll('.grid-container').length,
            session: p.grid.getEditSession(),
            destroyed: p.stats.destroyed,
        };
    });
    expect(result).toEqual({ threw: true, grids: 0, session: null, destroyed: 1 });
});

test('disabled editing creates no controller or editor controls while scrolling', async ({
    page,
}) => {
    await setup(page, 'disabled');
    await page.keyboard.press('Enter');
    await page.keyboard.press('F2');
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = 3000;
        viewport.dispatchEvent(new Event('scroll'));
        return {
            controller: Reflect.get(p.grid, 'editController'),
            session: p.grid.getEditSession(),
            created: p.stats.created,
        };
    });
    expect(result).toEqual({ controller: null, session: null, created: 0 });
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('unsettled geometry cannot publish a replacement session or destroy its active editor', async ({
    page,
}) => {
    await setup(page, 'custom');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const token = p.grid.getEditSession()!.token;
        document.querySelector<HTMLElement>('#grid')!.style.width = '660px';
        const accepted = p.grid.startEditing({ row: { displayIndex: 1 }, colId: 'value' });
        return {
            accepted,
            retained: p.grid.getEditSession()?.token === token,
            editorCount: document.querySelectorAll('.grid-editor').length,
            destroyed: p.stats.destroyed,
        };
    });
    expect(result).toEqual({ accepted: false, retained: true, editorCount: 1, destroyed: 1 });
});

test('editor root is captured once during guarded preparation', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const input = document.createElement('input');
        let reads = 0;
        let destroyed = 0;
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value: 1 }],
            columnDefs: [
                {
                    key: 'value',
                    isEditable: true,
                    cellEditor: (): CellEditorInstance => ({
                        get element(): HTMLElement {
                            reads++;
                            return input;
                        },
                        getValue: (): number => 1,
                        destroy: (): void => {
                            destroyed++;
                        },
                    }),
                },
            ],
        });
        try {
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            const focused = document.activeElement === input;
            grid.cancelEditing();
            return { reads, destroyed, focused, detached: input.parentElement === null };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({ reads: 1, destroyed: 1, focused: true, detached: true });
});

test('editor value-read failure on Tab releases focus instead of trapping it', async ({ page }) => {
    await setup(page, 'custom');
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    await page.evaluate(() => {
        (Reflect.get(window, 'editingProbe') as Probe).stats.fault = 'getValue';
    });
    await page.keyboard.press('Tab');
    expect(
        await page.evaluate(() =>
            (Reflect.get(window, 'editingProbe') as Probe).grid.getEditSession(),
        ),
    ).toBeNull();
    await expect(page.locator('.grid-editor')).toHaveCount(0);
});

test('untouched built-ins preserve undefined and Date identity while boolean select is nullable', async ({
    page,
}) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const date = new Date('2026-01-02T03:04:05.000Z');
        const row = { value: undefined, date, flag: null as boolean | null };
        const changes: unknown[] = [];
        const grid = new Constructor<typeof row>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [row],
            columnDefs: [
                { key: 'value', isEditable: true },
                { key: 'date', isEditable: true, cellDataType: 'date' },
                { key: 'flag', isEditable: true, cellDataType: 'boolean', pinned: 'end' },
            ],
        });
        grid.addEventListener('cellValuesChanged', (event): void => {
            changes.push(...event.changes);
        });
        const settle = (): Promise<void> =>
            new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
        try {
            const initial: unknown[] = [];
            for (const colId of ['value', 'date']) {
                grid.startEditing({ row: { displayIndex: 0 }, colId });
                initial.push(grid.getEditSession()?.initialValue);
                await settle();
                document
                    .querySelector<HTMLInputElement>('.grid-editor input')!
                    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            }
            const noops = changes.length;
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'flag' });
            await settle();
            const select = document.querySelector<HTMLSelectElement>('.grid-editor select')!;
            const initialBoolean = select.value;
            select.value = 'true';
            select.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            return {
                undefinedPreserved: initial[0] === undefined,
                datePreserved: initial[1] === date,
                noops,
                initialBoolean,
                changes,
                originalFlag: row.flag,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toMatchObject({
        undefinedPreserved: true,
        datePreserved: true,
        noops: 0,
        initialBoolean: '',
        originalFlag: null,
        changes: [{ oldValue: null, newValue: true }],
    });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`direct million-row editor reaches final scaled row without local writes (${direction})`, async ({
        page,
    }) => {
        await setup(page, 'direct', direction, 41);
        await page.evaluate(() => {
            const p = Reflect.get(window, 'editingProbe') as Probe;
            const requests: unknown[] = [];
            Reflect.set(window, 'editorRequests', requests);
            p.grid.addEventListener('cellEditRequest', (event): void => {
                requests.push(...event.changes);
            });
            p.grid.startEditing({ row: { displayIndex: 999_999 }, colId: 'value' });
        });
        const input = page.locator('.grid-editor input');
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('1000000');
        const geometry = await input.evaluate((element) => {
            const cell = element.closest<HTMLElement>('.grid-cell')!.getBoundingClientRect();
            const row = element.closest<HTMLElement>('.grid-row')!;
            const viewport = document
                .querySelector<HTMLElement>('.grid-body-viewport')!
                .getBoundingClientRect();
            return {
                height: cell.height,
                rowHeight: row.getBoundingClientRect().height,
                rowBorder: parseFloat(getComputedStyle(row).borderBottomWidth),
                top: cell.top - viewport.top,
                bottom: viewport.bottom - cell.bottom,
            };
        });
        expect(geometry.rowHeight).toBe(41);
        expect(geometry.height).toBe(41 - geometry.rowBorder);
        expect(geometry.top).toBeGreaterThanOrEqual(0);
        expect(geometry.bottom).toBeGreaterThanOrEqual(0);
        await input.fill('7');
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        expect(await page.evaluate(() => Reflect.get(window, 'editorRequests'))).toMatchObject([
            { rowId: 'r999999', sourceIndex: 999_999, oldValue: 1_000_000, newValue: 7 },
        ]);
        await expect(
            page.locator('.grid-row[data-row-index="999999"] [data-column-id="value"]'),
        ).toHaveText('#1000000');
    });
}

for (const theme of ['light', 'dark', 'forced'] as const) {
    test(`validation editor stays inside custom-height cell with ${theme} tokens`, async ({
        page,
    }, testInfo) => {
        await page.emulateMedia({ forcedColors: theme === 'forced' ? 'active' : 'none' });
        await setup(page, 'builtin', 'rtl', 43);
        await page.locator('.grid-container').evaluate((element, theme) => {
            element.classList.add(`next-grid-theme-${theme === 'dark' ? 'dark' : 'light'}`);
        }, theme);
        await page.keyboard.press('Enter');
        const input = page.locator('.grid-editor input');
        await input.fill('-3');
        await page.keyboard.press('Enter');
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        const geometry = await input.evaluate((element) => {
            const cell = element.closest<HTMLElement>('.grid-cell')!.getBoundingClientRect();
            const row = element.closest<HTMLElement>('.grid-row')!;
            const editor = element.getBoundingClientRect();
            const style = getComputedStyle(element.parentElement!);
            return {
                height: cell.height,
                rowHeight: row.getBoundingClientRect().height,
                rowBorder: parseFloat(getComputedStyle(row).borderBottomWidth),
                dx: Math.abs(cell.left - editor.left),
                dy: Math.abs(cell.top - editor.top),
                overflowX: editor.right - cell.right,
                overflowY: editor.bottom - cell.bottom,
                outline: style.outlineStyle,
                shadow: style.boxShadow,
            };
        });
        expect(geometry.rowHeight).toBe(43);
        expect(geometry.height).toBe(43 - geometry.rowBorder);
        expect(geometry.dx).toBeLessThanOrEqual(1);
        expect(geometry.dy).toBeLessThanOrEqual(1);
        expect(geometry.overflowX).toBeLessThanOrEqual(1);
        expect(geometry.overflowY).toBeLessThanOrEqual(1);
        if (theme === 'forced') expect(geometry.outline).toBe('solid');
        else expect(geometry.shadow).toContain('inset');
        await page
            .locator('.grid-container')
            .screenshot({ path: testInfo.outputPath(`editor-${theme}.png`) });
        await page.keyboard.press('Escape');
    });
}

test('retained Grid releases editor closures, nodes and values on teardown', async ({
    page,
    browserName,
}) => {
    await setup(page);
    await page.evaluate(async () => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        const value = { payload: new Array(1000).fill('editor-value') };
        const node = document.createElement('input');
        const instance: CellEditorInstance = {
            element: node,
            getValue: (): object => value,
            destroy: (): void => {},
        };
        const grid = new Constructor<{ value: object }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value }],
            columnDefs: [
                { key: 'value', isEditable: true, cellEditor: (): CellEditorInstance => instance },
            ],
        });
        grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
        await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        grid.destroy();
        Reflect.set(window, 'editorRetention', {
            grid,
            value: new WeakRef(value),
            node: new WeakRef(node),
            instance: new WeakRef(instance),
        });
    });
    const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (session) {
        await session.send('HeapProfiler.collectGarbage');
        await session.send('HeapProfiler.collectGarbage');
        expect(
            await page.evaluate(() => {
                const probe = Reflect.get(window, 'editorRetention') as {
                    value: WeakRef<object>;
                    node: WeakRef<object>;
                    instance: WeakRef<object>;
                };
                return [probe.value, probe.node, probe.instance].map((reference) =>
                    Boolean(reference.deref()),
                );
            }),
        ).toEqual([false, false, false]);
    }
    expect(
        await page.evaluate(() => {
            const probe = Reflect.get(window, 'editorRetention') as { grid: Grid<object> };
            return {
                session: probe.grid.getEditSession(),
                controller: Reflect.get(probe.grid, 'editController'),
                nodes: document.querySelectorAll('.grid-container,.grid-editor').length,
            };
        }),
    ).toEqual({ session: null, controller: null, nodes: 0 });
    await session?.detach();
});

for (const fault of ['asyncValue', 'asyncValidation'] as const) {
    test(`asynchronous ${fault} is rejected contextually without unhandled rejection`, async ({
        page,
    }) => {
        const errors: string[] = [];
        page.on('pageerror', (error): void => {
            errors.push(error.message);
        });
        await setup(page, 'custom');
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor input')).toBeFocused();
        await page.evaluate((fault) => {
            (Reflect.get(window, 'editingProbe') as Probe).stats.fault = fault;
        }, fault);
        await page.keyboard.press('Enter');
        await expect(page.locator('.grid-editor input')).toBeFocused();
        expect(
            await page.evaluate(() => (Reflect.get(window, 'editingProbe') as Probe).errors),
        ).toEqual([
            expect.stringContaining(fault === 'asyncValue' ? 'editorGetValue' : 'editorValidate'),
        ]);
        await page.keyboard.press('Escape');
        expect(errors).toEqual([]);
        expect(
            await page.evaluate(
                () => (Reflect.get(window, 'editingProbe') as Probe).stats.destroyed,
            ),
        ).toBe(1);
    });
}

test('a rejected processing candidate retains editor DOM and accepted filtering disposes it', async ({
    page,
}) => {
    await setup(page, 'processingFailure');
    await page.evaluate(() =>
        (Reflect.get(window, 'editingProbe') as Probe).grid.setSortModel([
            { colId: 'value', direction: 'asc' },
        ]),
    );
    await page.keyboard.press('Enter');
    await expect(page.locator('.grid-editor input')).toBeFocused();
    await page.locator('.grid-editor input').fill('8');
    const result = await page.evaluate(() => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const token = p.grid.getEditSession()!.token;
        const input = document.querySelector('.grid-editor input');
        let rejected = false;
        try {
            p.grid.applyRowTransaction({
                update: [
                    { rowId: 'r0', data: { id: 'r0', text: 'Changed', value: 13, flag: false } },
                ],
            });
        } catch {
            rejected = true;
        }
        return {
            rejected,
            retained: p.grid.getEditSession()?.token === token,
            sameNode: input === document.querySelector('.grid-editor input'),
            destroyed: p.stats.destroyed,
            errors: [...p.errors],
        };
    });
    expect(result).toEqual({
        rejected: true,
        retained: true,
        sameNode: true,
        destroyed: 0,
        errors: [expect.stringContaining('valueGetter:')],
    });
    await expect(page.locator('.grid-editor input')).toHaveValue('8');
    await page.evaluate(() =>
        (Reflect.get(window, 'editingProbe') as Probe).grid.setFilterModel({
            value: { type: 'number', operator: 'greaterThan', value: 100 },
        }),
    );
    await expect(page.locator('.grid-editor')).toHaveCount(0);
    expect(
        await page.evaluate(() => (Reflect.get(window, 'editingProbe') as Probe).stats.destroyed),
    ).toBe(1);
});

test('unsupported legacy elements reject before replacing the mounted editor', async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
        const p = Reflect.get(window, 'editingProbe') as Probe;
        const Constructor = p.grid.constructor as typeof Grid;
        p.grid.destroy();
        let invalid = false;
        const grid = new Constructor<{ value: number }>({
            container: document.querySelector<HTMLElement>('#grid')!,
            rowData: [{ value: 1 }, { value: 2 }],
            columnDefs: [
                {
                    key: 'value',
                    isEditable: true,
                    editor: (): HTMLElement => document.createElement(invalid ? 'div' : 'input'),
                },
            ],
        });
        try {
            grid.startEditing({ row: { displayIndex: 0 }, colId: 'value' });
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            const token = grid.getEditSession()!.token;
            const input = document.querySelector('.grid-editor input');
            invalid = true;
            let rejected = false;
            try {
                grid.startEditing({ row: { displayIndex: 1 }, colId: 'value' });
            } catch {
                rejected = true;
            }
            return {
                rejected,
                retained: grid.getEditSession()?.token === token,
                sameNode: input === document.querySelector('.grid-editor input'),
                focused: document.activeElement === input,
            };
        } finally {
            grid.destroy();
        }
    });
    expect(result).toEqual({ rejected: true, retained: true, sameNode: true, focused: true });
});

for (const direction of ['ltr', 'rtl'] as const) {
    test(`horizontal column recycling disposes the mounted editor before slot reuse (${direction})`, async ({
        page,
    }) => {
        await setup(page);
        await page.evaluate((direction) => {
            const p = Reflect.get(window, 'editingProbe') as Probe;
            const Constructor = p.grid.constructor as typeof Grid;
            p.grid.destroy();
            p.grid = new Constructor<Row>({
                container: document.querySelector<HTMLElement>('#grid')!,
                direction,
                rowData: [{ id: 'a', text: 'A', value: 1, flag: false }],
                getRowId: (row): string => row.id,
                columnDefs: Array.from({ length: 100 }, (_, index) => ({
                    key: 'value' as const,
                    colId: `c${index}`,
                    width: 100,
                    isEditable: index === 0,
                    cellEditor: (): CellEditorInstance => {
                        const input = document.createElement('input');
                        input.value = '1';
                        p.stats.created++;
                        return {
                            element: input,
                            getValue: (): string => input.value,
                            destroy: (): void => {
                                p.stats.destroyed++;
                            },
                        };
                    },
                })),
            });
            p.grid.startEditing({ row: { displayIndex: 0 }, colId: 'c0' });
        }, direction);
        await expect(page.locator('.grid-editor input')).toBeFocused();
        await page.evaluate(() => {
            const viewport = document.querySelector<HTMLElement>('.grid-body-viewport')!;
            const maximum = viewport.scrollWidth - viewport.clientWidth;
            viewport.scrollLeft = viewport.scrollLeft < maximum / 2 ? maximum : 0;
            viewport.dispatchEvent(new Event('scroll'));
        });
        await expect(page.locator('.grid-editor')).toHaveCount(0);
        await expect(page.locator('.grid-cell[data-column-id="c0"]')).toHaveCount(0);
        expect(
            await page.evaluate(() => {
                const p = Reflect.get(window, 'editingProbe') as Probe;
                return {
                    session: p.grid.getEditSession(),
                    created: p.stats.created,
                    destroyed: p.stats.destroyed,
                    dirty: document.querySelectorAll('.grid-cell-editing').length,
                };
            }),
        ).toEqual({ session: null, created: 1, destroyed: 1, dirty: 0 });
    });
}
