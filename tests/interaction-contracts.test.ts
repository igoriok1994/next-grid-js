import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { normalizeGridOptions } from '../src/grid/GridOptionsModel.ts';
import type { GridOptions } from '../src/types.ts';
import type {
    RowAddress,
    CellAddress,
    FocusPosition,
    FocusOptions,
    ScrollAlignment,
} from '../src/index.ts';

interface Row {
    id: number;
    name: string;
}

function container(): HTMLElement {
    class Element {}
    const element = new Element();
    Object.defineProperty(element, 'ownerDocument', {
        value: { defaultView: { HTMLElement: Element } },
    });
    return element as unknown as HTMLElement;
}

function normalize(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return normalizeGridOptions({
        container: container(),
        columnDefs: [{ key: 'id' }],
        rowData: [{ id: 1, name: 'one' }],
        ...extra,
    } as unknown as GridOptions<Row>) as unknown as Record<string, unknown>;
}

describe('Phase 4 interaction option contracts', () => {
    test('exports approved address/focus shapes and exclusive row addressing', () => {
        const row: RowAddress = { displayIndex: 0 };
        const byId: RowAddress = { rowId: 'one' };
        const cell: CellAddress = { row, colId: 'id' };
        const focus: FocusPosition = { kind: 'cell', rowId: 'one', displayIndex: 0, colId: 'id' };
        const options: FocusOptions = { focusDom: false, ensureVisible: true };
        const alignment: ScrollAlignment = 'nearest';
        // @ts-expect-error An address cannot silently choose between conflicting coordinates.
        const conflicting: RowAddress = { displayIndex: 0, rowId: 'one' };
        // @ts-expect-error A body focus needs both its identity/placeholder and display rank.
        const incomplete: FocusPosition = { kind: 'cell', colId: 'id', displayIndex: 0 };
        assert.ok(
            row && byId && cell && focus && options && alignment && conflicting && incomplete,
        );
    });
    test('TypeScript requires identity only with selection and rejects conflicting strategies', () => {
        const base = {
            container: container(),
            columnDefs: [{ key: 'id' as const }],
            rowData: [{ id: 1, name: 'one' }],
        };
        const disabled: GridOptions<Row> = base;
        const optionalGetter: GridOptions<Row> = { ...base, getRowId: undefined };
        const keyed: GridOptions<Row> = {
            ...base,
            rowKey: ['id', 'name'],
            cellSelection: { mode: 'range' },
        };
        const generated: GridOptions<Row> = {
            ...base,
            generateRowId: 'index',
            rowSelection: { mode: 'single' },
        };
        const supplied: GridOptions<Row> = {
            container: base.container,
            columnDefs: base.columnDefs,
            rowSource: {
                getRowCount: () => 1,
                getRow: () => base.rowData[0],
                getRowId: () => 'one',
            },
            rowSelection: { mode: 'multiple' },
        };
        // @ts-expect-error Enabled selection cannot silently use positional fallback.
        const missing: GridOptions<Row> = { ...base, cellSelection: { mode: 'single' } };
        // @ts-expect-error A strategy must be chosen, not combined.
        const conflict: GridOptions<Row> = { ...base, rowKey: 'id', getRowId: () => 'one' };
        assert.ok(
            disabled && optionalGetter && keyed && generated && supplied && missing && conflict,
        );
    });
    test('selection is disabled by default without requiring an identity strategy', () => {
        const value = normalize();
        assert.equal(value.rowSelection, false);
        assert.equal(value.cellSelection, false);
        assert.equal(value.rowIdentity, null);
    });

    test('either selection mode requires identity even without checkboxes/row clicks', () => {
        for (const extra of [
            { rowSelection: { mode: 'single', showCheckbox: false, selectOnRowClick: false } },
            { cellSelection: { mode: 'range' } },
        ]) {
            assert.throws(() => normalize(extra), /selection requires.*identity/i);
        }
    });

    test('normalizes and freezes independent row/cell defaults and placement', () => {
        const rowSelection = {
            mode: 'multiple',
            showCheckbox: true,
            checkboxPlacement: 'selectionColumn',
        };
        const value = normalize({ rowKey: 'id', rowSelection, cellSelection: { mode: 'range' } });
        assert.deepEqual(value.rowSelection, {
            mode: 'multiple',
            selectOnRowClick: true,
            showCheckbox: true,
            checkboxPlacement: 'selectionColumn',
            checkboxPinned: 'start',
            retainHiddenSelection: false,
        });
        assert.deepEqual(value.cellSelection, { mode: 'range', maxRanges: 64 });
        assert.ok(Object.isFrozen(value.rowSelection));
        assert.ok(Object.isFrozen(value.cellSelection));
        assert.notEqual(value.rowSelection, rowSelection);
        assert.deepEqual(
            normalize({ rowKey: 'id', rowSelection: { mode: 'single' } }).rowSelection,
            {
                mode: 'single',
                selectOnRowClick: true,
                showCheckbox: false,
                checkboxPlacement: 'column',
                retainHiddenSelection: false,
            },
        );
    });

    test('accepts getter, composite key, explicit generation and source-provided IDs', () => {
        for (const strategy of [
            { getRowId: (row: Row): string => String(row.id) },
            { rowKey: ['id', 'name'] },
            { generateRowId: 'index' },
            { generateRowId: 'uuid' },
        ]) {
            assert.ok(normalize({ ...strategy, cellSelection: { mode: 'single' } }).rowIdentity);
        }
        const value = normalize({
            rowData: undefined,
            rowSource: {
                getRowCount: () => 1,
                getRow: () => ({ id: 1, name: 'one' }),
                getRowId: () => 'one',
            },
            rowSelection: { mode: 'multiple' },
        });
        assert.ok(value.rowIdentity);
        const keys = ['id', 'name'];
        const copied = normalize({ rowKey: keys }).rowIdentity as { keys: readonly string[] };
        keys[0] = 'changed';
        assert.deepEqual(copied.keys, ['id', 'name']);
        assert.ok(Object.isFrozen(copied.keys));
    });

    test('rejects ambiguous or malformed identity strategies and direct UUID generation', () => {
        for (const extra of [
            { getRowId: 1 },
            { rowKey: [] },
            { rowKey: '' },
            { rowKey: ['id', 'id'] },
            { rowKey: ['id', 1] },
            { generateRowId: true },
            { generateRowId: 'random' },
            { rowKey: 'id', generateRowId: 'index' },
            { rowKey: 'id', getRowId: (): string => 'id' },
            {
                rowData: undefined,
                rowSource: { getRowCount: (): number => 0, getRow: (): undefined => undefined },
                generateRowId: 'uuid',
            },
        ]) {
            assert.throws(() => normalize(extra), /identity|rowKey|getRowId|generateRowId|UUID/i);
        }
    });

    test('rejects invalid modes, booleans, limits, placement and option keys', () => {
        for (const rowSelection of [
            true,
            null,
            [],
            { mode: 'other' },
            { mode: 'single', showCheckbox: 1 },
            { mode: 'multiple', checkboxPlacement: 'other' },
            { mode: 'multiple', checkboxPinned: 'start' },
            { mode: 'multiple', checkboxPlacement: 'selectionColumn', checkboxColId: 'id' },
            { mode: 'multiple', checkboxColId: '' },
            { mode: 'multiple', typo: true },
        ])
            assert.throws(() => normalize({ rowKey: 'id', rowSelection }), /selection|checkbox/i);
        for (const cellSelection of [
            true,
            null,
            [],
            { mode: 'other' },
            { mode: 'range', maxRanges: 0 },
            { mode: 'range', maxRanges: Infinity },
            { mode: 'range', maxRanges: 1.5 },
            { mode: 'single', typo: 1 },
        ]) {
            assert.throws(() => normalize({ rowKey: 'id', cellSelection }), /selection|maxRanges/i);
        }
    });

    test('validates explicit root labels without interpreting text as markup', () => {
        assert.equal(normalize({ ariaLabel: '<b>Orders</b>' }).ariaLabel, '<b>Orders</b>');
        assert.equal(
            normalize({ ariaLabelledBy: 'title description' }).ariaLabelledBy,
            'title description',
        );
        for (const extra of [
            { ariaLabel: '' },
            { ariaLabel: 1 },
            { ariaLabelledBy: ' ' },
            { ariaLabel: 'Orders', ariaLabelledBy: 'title' },
        ]) {
            assert.throws(() => normalize(extra), /ariaLabel/i);
        }
    });
});
