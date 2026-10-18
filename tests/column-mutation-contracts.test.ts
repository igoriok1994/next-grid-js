import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type {
    BaseColumnDef,
    CellEditParams,
    ValueChangeParams,
    ValueChangeOrigin,
} from '../src/index.ts';

interface Row {
    value: unknown;
    label: string;
}

describe('Phase 5 column value contracts', () => {
    test('disabled defaults and the utility never activate editing or mutation callbacks', () => {
        const model = new ColumnModel<Row>([{ key: 'value' }], undefined, { pinned: 'start' });
        const column = model.getColumns()[0];
        assert.equal(column.isEditable, false);
        assert.equal(model.getSelectionColumn()!.isEditable, false);
        assert.equal(column.valueParser, undefined);
        assert.equal(column.valueValidator, undefined);
        assert.equal(column.valueSetter, undefined);
        assert.equal(column.valueEquals, undefined);
    });

    test('callbacks inherit, survive column transactions, remain frozen and are absent from state', () => {
        let calls = 0;
        const fail = (): never => {
            calls++;
            throw new Error('Dormant callback was invoked');
        };
        const defaults: BaseColumnDef<Row> = {
            isEditable: fail,
            valueParser: fail,
            valueValidator: fail,
            valueSetter: fail,
            valueEquals: fail,
            cellEditor: fail,
            cellRenderer: fail,
        };
        const model = new ColumnModel<Row>(
            [{ key: 'value' }, { key: 'label', isEditable: false }],
            defaults,
        );
        const column = model.getColumns()[0];
        for (const name of [
            'isEditable',
            'valueParser',
            'valueValidator',
            'valueSetter',
            'valueEquals',
            'cellEditor',
            'cellRenderer',
        ] as const)
            assert.equal(column[name], fail);
        assert.equal(model.getColumns()[1].isEditable, false);
        assert.equal(
            new ValueService<Row>().formatValue(column, { value: 4, label: 'four' }, 0),
            '4',
        );
        const change = model.prepareColumnState({
            version: 1,
            columns: [{ colId: 'value', width: 180 }],
        })!;
        model.commitPrepared(change);
        assert.equal(model.getColumnById('value')!.valueParser, fail);
        assert.ok(Object.isFrozen(model.getColumnById('value')));
        assert.deepEqual(Object.keys(model.getColumnState().columns[0]).sort(), [
            'colId',
            'flex',
            'isVisible',
            'pinned',
            'width',
        ]);
        assert.equal(calls, 0);
    });

    test('malformed callback and editable flags reject during column normalization', () => {
        for (const name of [
            'valueParser',
            'valueValidator',
            'valueSetter',
            'valueEquals',
            'cellEditor',
            'cellRenderer',
        ] as const) {
            assert.throws(
                () =>
                    new ColumnModel<Row>([
                        { key: 'value', [name]: 'invalid' } as unknown as { key: 'value' },
                    ]),
                new RegExp(`${name} must be a function`),
            );
        }
        for (const isEditable of ['true', 1, null, {}, []])
            assert.throws(
                () =>
                    new ColumnModel<Row>([
                        { key: 'value', isEditable } as unknown as { key: 'value' },
                    ]),
                /isEditable must be a boolean or function/,
            );
    });

    test('exports synchronous shared callback contexts and keeps the legacy editor assignable', () => {
        const origin: ValueChangeOrigin = 'paste';
        const editable: CellEditParams<Row> = {
            data: { value: 2, label: 'two' },
            colId: 'value',
            rowId: 'row2',
            sourceIndex: 1,
            dataEpoch: 'epoch',
            origin,
        };
        const value: ValueChangeParams<Row> = { ...editable, oldValue: 2, newValue: '3' };
        const legacy: BaseColumnDef<Row>['editor'] = (value, row): HTMLElement => {
            void value;
            void row;
            return {} as HTMLElement;
        };
        const valid: BaseColumnDef<Row> = {
            editor: legacy,
            isEditable: () => true,
            valueValidator: () => null,
            valueEquals: ({ oldValue, newValue }) => Object.is(oldValue, newValue),
            valueSetter: ({ data }) => ({ ...data }),
        };
        // @ts-expect-error Validators must explicitly return null or an error message.
        const badValidator: BaseColumnDef<Row> = { valueValidator: () => true };
        // @ts-expect-error Editability callbacks are synchronous.
        const badEditable: BaseColumnDef<Row> = { isEditable: async () => true };
        // @ts-expect-error Setters return immutable candidate rows, not promises.
        const badSetter: BaseColumnDef<Row> = { valueSetter: async ({ data }) => data };
        assert.equal(value.newValue, '3');
        assert.equal(valid.editor, legacy);
        void [badValidator, badEditable, badSetter];
    });
});
