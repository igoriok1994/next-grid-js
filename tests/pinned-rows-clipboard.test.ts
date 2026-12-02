import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridClipboardController } from '../src/modules/clipboard/GridClipboardController.ts';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';

interface Row {
    id: string;
    amount: number;
}
const top = { kind: 'pinned', region: 'top', id: 'same' } as const;
const bottom = { kind: 'pinned', region: 'bottom', id: 'same' } as const;

function harness(): {
    commands: GridCommandPipeline<Row>;
    clipboard: GridClipboardController<Row>;
    calls: { reads: number; writes: number; setters: number; formats: number };
    budget: {
        topClip: number;
        bottomClip: number;
        bodyHeight: number;
        recoveryHeight: number;
        recoveryVisible: boolean;
        pinBudgetExceeded: boolean;
    };
    setRead(next: () => Promise<string>): void;
} {
    const calls = { reads: 0, writes: 0, setters: 0, formats: 0 };
    const columns = new ColumnModel<Row>([
        {
            key: 'amount',
            isEditable: true,
            formatter: ({ value }): string => {
                calls.formats++;
                return `$${String(value)}`;
            },
            valueSetter: ({ data, newValue }): Row => {
                calls.setters++;
                return { ...data, amount: Number(newValue) };
            },
        },
    ]);
    const values = new ValueService<Row>();
    const budget = {
        topClip: 26,
        bottomClip: 26,
        bodyHeight: 100,
        recoveryHeight: 0,
        recoveryVisible: false,
        pinBudgetExceeded: false,
    };
    const commands = new GridCommandPipeline<Row>({
        columnModel: columns,
        stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
        eventService: new GridEventService(),
        valueService: values,
        rowModel: new ClientSideRowModel([{ id: 'same', amount: 1 }]),
        rowIdGetter: (row): string => row.id,
        cellSelection: { mode: 'range' },
        fill: {},
        pinnedRows: {
            top: [{ id: 'same', data: { id: 'same', amount: 99 } }],
            bottom: [{ id: 'same', data: { id: 'same', amount: 77 } }],
        },
        hooks: {
            resetScrollTop: (): void => {},
            scheduleRender: (): void => {},
            updatePresentation: (): void => {},
            canFocus: (): boolean => true,
            captureColumnContext: (): import('../src/model/ColumnLayout').ColumnLayoutContext => ({
                availableWidth: 400,
                minCenterWidth: 80,
                isMeasurable: true,
                direction: 'ltr',
            }),
            ensureVisible: (request): boolean => {
                if (commands.getFocusPosition()?.kind === 'region')
                    assert.equal(request.displayIndex, undefined);
                return true;
            },
            getPinnedBudget: (): typeof budget => budget,
        },
    });
    commands.initialize();
    let read = (): Promise<string> => Promise.resolve('5');
    const root = Object.assign(new EventTarget(), {
        ownerDocument: {
            defaultView: {
                navigator: {
                    clipboard: {
                        readText: (): Promise<string> => {
                            calls.reads++;
                            return read();
                        },
                        writeText: async (): Promise<void> => {
                            calls.writes++;
                        },
                    },
                },
            },
        },
    }) as unknown as HTMLElement;
    const clipboard = new GridClipboardController({
        root,
        commands,
        columns,
        values,
        config: { maxCells: 100, maxTextLength: 1000, copyMode: 'formatted' },
    });
    return {
        commands,
        clipboard,
        calls,
        budget,
        setRead: (next: () => Promise<string>): void => {
            read = next;
        },
    };
}

test('WP5 pinned copy overrides a retained body range and read-only commands perform no IO or setters', async () => {
    const h = harness();
    const cell = { row: { displayIndex: 0 }, colId: 'amount' };
    h.commands.setCellRange(cell, cell);
    assert.equal(h.commands.getSelectionState().ranges.length, 1);
    assert.equal(h.commands.setFocusedRegionCell(top, 'amount', { focusDom: false }), true);
    assert.equal(h.clipboard.getText(), '$99');
    const formats = h.calls.formats;
    assert.equal(h.clipboard.getText({ raw: true }), '99');
    assert.equal(h.calls.formats, formats);
    assert.equal(h.commands.getSelectionState().ranges.length, 1);
    const versions = h.commands.getVersions();
    assert.equal((await h.clipboard.cut())?.status, 'readonly');
    assert.equal((await h.clipboard.paste())?.status, 'readonly');
    assert.equal(h.clipboard.pasteText('5')?.status, 'readonly');
    assert.equal(h.clipboard.delete()?.status, 'readonly');
    h.commands.fillSelectionFromKeyboard('down');
    assert.equal(h.calls.reads + h.calls.writes + h.calls.setters, 0);
    assert.deepEqual(h.commands.getVersions(), versions);
    assert.equal(h.commands.setFocusedRegionCell(bottom, 'amount', { focusDom: false }), true);
    assert.equal(h.clipboard.getText(), '$77');
    const saved = h.commands.getState();
    assert.equal(saved.focus?.kind, 'region');
    assert.equal('pinnedRows' in saved, false);
    h.commands.clearPinnedRows();
    h.commands.applyStatePatch(saved, 'stateRestore');
    assert.equal(
        h.commands.getFocusPosition(),
        null,
        'restore cannot invent missing supplied rows',
    );
    h.clipboard.destroy();
    h.commands.destroy();
});

test('WP5 async body paste becomes stale on region focus and clipped or unknown targets do not change focus', async () => {
    const h = harness();
    h.commands.setFocusedCell({ row: { displayIndex: 0 }, colId: 'amount' }, { focusDom: false });
    let finish: ((text: string) => void) | undefined;
    h.setRead(
        () =>
            new Promise<string>((resolve) => {
                finish = resolve;
            }),
    );
    const result = h.clipboard.paste();
    assert.equal(h.calls.reads, 1);
    assert.equal(h.commands.setFocusedRegionCell(top, 'amount', { focusDom: false }), true);
    finish!('500');
    assert.equal((await result)?.status, 'stale');
    assert.equal(h.calls.setters, 0);
    const before = h.commands.getFocusPosition();
    h.budget.topClip = 13;
    assert.equal(h.commands.ensureRegionCellVisible(top, 'amount'), false);
    assert.equal(h.commands.setFocusedRegionCell({ ...top, id: 'missing' }, 'amount'), false);
    assert.equal(h.commands.getFocusPosition(), before);
    h.commands.reconcilePinnedRegionFocus();
    assert.equal(h.commands.getFocusPosition()?.kind, 'cell');
    h.clipboard.destroy();
    h.commands.destroy();
});
