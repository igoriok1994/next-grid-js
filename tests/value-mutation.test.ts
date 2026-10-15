import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { GridValueError, ValueService } from '../src/model/ValueService.ts';
import { ValueMutationService } from '../src/model/ValueMutationService.ts';
import type { PrepareValueChange } from '../src/model/ValueMutationService.ts';
import type { BaseColumnDef, DataColumnDef } from '../src/types.ts';

interface Row {
    value: unknown;
    label: string;
}
function column(
    extra: Partial<BaseColumnDef<Row>> & Pick<Partial<DataColumnDef<Row>>, 'valueGetter'> = {},
): ReturnType<ColumnModel<Row>['getColumns']>[number] {
    return new ColumnModel<Row>([{ key: 'value', isEditable: true, ...extra }]).getColumns()[0];
}
function input(
    data: Row,
    newValue: unknown,
    extra: Partial<PrepareValueChange<Row>> = {},
): PrepareValueChange<Row> {
    return {
        column: column(),
        data,
        newValue,
        rowId: 'row5',
        sourceIndex: 4,
        dataEpoch: 'epoch1',
        origin: 'api',
        ...extra,
    };
}

describe('ValueMutationService', () => {
    test('request input cannot smuggle asynchronous values past parsing', () => {
        const service = new ValueMutationService<Row>();
        const row = { value: null, label: '' };
        let assimilated = false;
        const thenable = {
            then: (): void => {
                assimilated = true;
            },
        };
        for (const value of [Promise.resolve(2), thenable])
            assert.throws(
                () => service.prepare(input(row, value, { mode: 'request' })),
                /synchronous/,
            );
        assert.equal(assimilated, false);
    });

    test('an asynchronous owner guard rejects before it can run callbacks after release', async () => {
        let callbacks = 0;
        const service = new ValueMutationService<Row>(new ValueService<Row>(), {
            run<R>(work: () => R): R {
                return Promise.resolve().then(work) as unknown as R;
            },
        });
        assert.throws(
            () =>
                service.prepare(
                    input({ value: 1, label: '' }, 2, {
                        column: column({
                            valueParser: () => {
                                callbacks++;
                                return 2;
                            },
                        }),
                    }),
                ),
            /synchronous/,
        );
        service.destroy();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(callbacks, 0);
    });

    test('native rejected promises are consumed without assimilating user thenables', async () => {
        const service = new ValueMutationService<Row>();
        const row = { value: 1, label: '' };
        for (const promise of [
            Promise.reject(new Error('local')),
            runInNewContext('Promise.reject(new Error("foreign"))') as Promise<unknown>,
        ]) {
            assert.throws(
                () =>
                    service.prepare(
                        input(row, 2, { column: column({ valueParser: () => promise }) }),
                    ),
                /synchronous/,
            );
        }
        let assimilated = false;
        assert.throws(
            () =>
                service.prepare(
                    input(row, 2, {
                        column: column({
                            valueParser: () => ({
                                then: (): void => {
                                    assimilated = true;
                                },
                            }),
                        }),
                    }),
                ),
            /synchronous/,
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(assimilated, false);
    });

    test('plain foreign-realm records and editable callbacks retain their prototype and raw value', () => {
        const data = runInNewContext('({ value: 1, label: "foreign" })') as Row;
        const isEditable = runInNewContext('() => true') as NonNullable<
            BaseColumnDef<Row>['isEditable']
        >;
        const result = new ValueMutationService<Row>().prepare(
            input(data, '3', { column: column({ isEditable }) }),
        );
        assert.ok(result.kind === 'changed');
        assert.equal(Object.getPrototypeOf(result.data), Object.getPrototypeOf(data));
        assert.equal(result.value, 3);
    });

    test('prepares a frozen immutable keyed candidate without formatting or changing its source', () => {
        const row = Object.freeze({ value: 7, label: 'seven' });
        const service = new ValueMutationService<Row>();
        const result = service.prepare(
            input(row, '8', {
                column: column({
                    formatter: () => {
                        throw new Error('Must not format');
                    },
                }),
            }),
        );
        assert.ok(result.kind === 'changed');
        assert.notEqual(result.data, row);
        assert.equal(result.previousData, row);
        assert.equal(result.oldValue, 7);
        assert.equal(result.value, 8);
        assert.deepEqual(result.data, { value: 8, label: 'seven' });
        assert.equal(row.value, 7);
        assert.ok(Object.isFrozen(result));
    });

    test('disabled and computed readonly candidates do not read data or invoke mutation callbacks', () => {
        const service = new ValueMutationService<Row>();
        const fail = (): never => {
            throw new Error('Readonly work');
        };
        const row = { value: 1, label: 'one' };
        assert.deepEqual(
            service.prepare(
                input(row, 2, {
                    column: column({ isEditable: false, valueGetter: fail, valueParser: fail }),
                }),
            ),
            { kind: 'readonly', reason: 'disabled' },
        );
        const computed = new ColumnModel<Row>([
            { colId: 'double', valueGetter: fail, isEditable: true },
        ]).getColumns()[0];
        assert.deepEqual(service.prepare(input(row, 2, { column: computed })), {
            kind: 'readonly',
            reason: 'setter',
        });
        const utility = new ColumnModel<Row>([{ key: 'value' }], undefined, {
            pinned: 'start',
        }).getSelectionColumn()!;
        assert.deepEqual(
            service.prepare(
                input(row, 2, { column: Object.freeze({ ...utility, isEditable: fail }) }),
            ),
            { kind: 'readonly', reason: 'disabled' },
        );
    });

    test('a faulty owner guard cannot duplicate work, replace a candidate or skip preparation', () => {
        let callbacks = 0;
        const target = input({ value: 1, label: '' }, 2, {
            column: column({
                valueParser: () => {
                    callbacks++;
                    return 2;
                },
            }),
        });
        const duplicate = new ValueMutationService<Row>(new ValueService<Row>(), {
            run<R>(work: () => R): R {
                work();
                return work();
            },
        });
        assert.throws(() => duplicate.prepare(target), /exactly once/);
        assert.equal(callbacks, 1);
        const skipped = new ValueMutationService<Row>(new ValueService<Row>(), {
            run<R>(): R {
                return undefined as R;
            },
        });
        assert.throws(() => skipped.prepare(target), /synchronously/);
        assert.equal(callbacks, 1);
        const replaced = new ValueMutationService<Row>(new ValueService<Row>(), {
            run<R>(work: () => R): R {
                work();
                return { kind: 'invalid', message: 'fake' } as R;
            },
        });
        assert.throws(() => replaced.prepare(target), /prepared candidate/);
    });

    test('accessor failures and promise-like getter failures retain the actual cell context', () => {
        const service = new ValueMutationService<Row>();
        const misleading = new GridValueError('valueGetter', 'value', [999], 'wrong row');
        const row = {
            get value(): unknown {
                throw misleading;
            },
            label: '',
        };
        assert.throws(
            () => service.prepare(input(row, 2)),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'valueGetter' &&
                error.sourceIndices[0] === 4 &&
                error.originalError === misleading,
        );
        const original = new Error('then accessor');
        const thenable = {
            get then(): unknown {
                throw original;
            },
        };
        assert.throws(
            () => service.prepare(input({ value: null, label: '' }, thenable, { mode: 'request' })),
            (error: unknown) =>
                error instanceof GridValueError &&
                error.operation === 'valueParser' &&
                error.originalError === original,
        );
    });

    test('semantic no-op reuses accepted data and skips validation and setter', () => {
        const row = { value: 'Hello', label: 'greeting' };
        let comparisons = 0;
        const fail = (): never => {
            throw new Error('No-op work');
        };
        const result = new ValueMutationService<Row>().prepare(
            input(row, 'HELLO', {
                column: column({
                    cellDataType: 'text',
                    valueEquals: (params) => {
                        assert.ok(Object.isFrozen(params));
                        comparisons++;
                        return (
                            String(params.oldValue).toLowerCase() ===
                            String(params.newValue).toLowerCase()
                        );
                    },
                    valueValidator: fail,
                    valueSetter: fail,
                }),
            }),
        );
        assert.ok(result.kind === 'unchanged');
        assert.equal(result.data, row);
        assert.equal(result.value, 'Hello');
        assert.equal(comparisons, 1);
    });

    test('built-in coercion preserves text whitespace, finite numbers, booleans and real blanks', () => {
        for (const [type, oldValue, raw, expected] of [
            ['number', 1, ' 12.5 ', 12.5],
            ['number', 1, '', null],
            ['boolean', false, ' TRUE ', true],
            ['boolean', false, '', null],
            ['text', 'old', '   ', '   '],
            ['auto', 1, '2', 2],
            ['auto', null, '2', '2'],
            ['number', 1, undefined, undefined],
        ] as const) {
            const result = new ValueMutationService<Row>().prepare(
                input({ value: oldValue, label: '' }, raw, {
                    column: column({ cellDataType: type }),
                }),
            );
            assert.ok(result.kind === 'changed');
            assert.equal(result.value, expected);
        }
        for (const [type, value] of [
            ['number', ' '],
            ['number', 'Infinity'],
            ['number', NaN],
            ['boolean', '1'],
            ['text', 2],
        ] as const) {
            const result = new ValueMutationService<Row>().prepare(
                input({ value: 0, label: '' }, value, { column: column({ cellDataType: type }) }),
            );
            assert.equal(result.kind, 'invalid');
        }
    });

    test('date parsing reuses strict date/time semantics and canonicalizes equal dates', () => {
        const date = new Date('2024-02-29T00:00:00.000Z');
        const service = new ValueMutationService<Row>();
        const same = service.prepare(
            input({ value: date, label: '' }, '2024-02-29', {
                column: column({ cellDataType: 'date' }),
            }),
        );
        assert.ok(same.kind === 'unchanged');
        assert.equal(same.value, date);
        for (const [type, value] of [
            ['date', '2026-02-29'],
            ['date', '2026-13-01'],
            ['dateTime', '2026-01-01T12:00'],
            ['dateTime', '2026-01-01T25:00:00Z'],
        ] as const) {
            assert.equal(
                service.prepare(
                    input({ value: date, label: '' }, value, {
                        column: column({ cellDataType: type }),
                    }),
                ).kind,
                'invalid',
            );
        }
        const changed = service.prepare(
            input({ value: date, label: '' }, '2026-01-01T12:00:00+02:00', {
                column: column({ cellDataType: 'dateTime' }),
            }),
        );
        assert.ok(changed.kind === 'changed');
        assert.deepEqual(changed.value, new Date('2026-01-01T10:00:00Z'));
    });

    test('parser and validation share parsed context; ordinary invalid input prepares no candidate row', () => {
        const row = Object.freeze({ value: 2, label: 'two' });
        let sets = 0;
        const result = new ValueMutationService<Row>().prepare(
            input(row, '8', {
                column: column({
                    cellDataType: 'number',
                    valueParser: (p) => {
                        assert.equal(p.newValue, '8');
                        return Number(p.newValue) * 2;
                    },
                    valueValidator: (p) => {
                        assert.equal(p.oldValue, 2);
                        assert.equal(p.newValue, 16);
                        return 'Too large';
                    },
                    valueSetter: ({ data, newValue }) => {
                        sets++;
                        return { ...data, value: newValue };
                    },
                }),
            }),
        );
        assert.deepEqual(result, { kind: 'invalid', message: 'Too large' });
        assert.ok(Object.isFrozen(result));
        assert.equal(sets, 0);
        assert.equal(row.value, 2);
        assert.equal(
            new ValueMutationService<Row>().prepare(
                input(row, 3, {
                    column: column({ cellDataType: 'number', valueParser: () => 'wrong type' }),
                }),
            ).kind,
            'invalid',
        );
    });

    test('computed setters must return a new row and resolve the requested parsed value', () => {
        const row = Object.freeze({ value: 2, label: 'two' });
        const make = (
            valueSetter: NonNullable<BaseColumnDef<Row>['valueSetter']>,
        ): ReturnType<typeof column> =>
            new ColumnModel<Row>([
                {
                    colId: 'double',
                    isEditable: true,
                    valueGetter: ({ data }) => Number(data.value) * 2,
                    valueSetter,
                },
            ]).getColumns()[0];
        const service = new ValueMutationService<Row>();
        const result = service.prepare(
            input(row, 8, {
                column: make(({ data, newValue }) => ({ ...data, value: Number(newValue) / 2 })),
            }),
        );
        assert.ok(result.kind === 'changed');
        assert.equal(result.value, 8);
        assert.equal(result.data.value, 4);
        assert.throws(() => service.prepare(input(row, 8, { column: make(() => row) })), /new row/);
        assert.throws(
            () => service.prepare(input(row, 8, { column: make(({ data }) => ({ ...data })) })),
            /requested value/,
        );
    });

    test('direct/read-only request mode validates but never invokes a setter or publishes new data', () => {
        const row = Object.freeze({ value: 2, label: 'two' });
        const result = new ValueMutationService<Row>().prepare(
            input(row, '9', {
                mode: 'request',
                column: column({
                    valueSetter: () => {
                        throw new Error('Must not set');
                    },
                }),
            }),
        );
        assert.ok(result.kind === 'request');
        assert.equal(result.data, row);
        assert.equal(result.value, 9);
        assert.equal(row.value, 2);
        const computed = new ColumnModel<Row>([
            { colId: 'computed', isEditable: true, valueGetter: ({ data }): unknown => data.value },
        ]).getColumns()[0];
        assert.equal(
            new ValueMutationService<Row>().prepare(
                input(row, '7', { mode: 'request', column: computed }),
            ).kind,
            'request',
        );
    });

    test('descriptor cloning does not read unrelated accessors or invoke __proto__ setters', () => {
        const row = {
            value: 1,
            get label(): string {
                throw new Error('Unrelated read');
            },
        };
        const result = new ValueMutationService<Row>().prepare(input(row, 2));
        assert.ok(result.kind === 'changed');
        assert.equal(result.data.value, 2);
        assert.equal(
            Object.getOwnPropertyDescriptor(result.data, 'label')!.get,
            Object.getOwnPropertyDescriptor(row, 'label')!.get,
        );
        for (const prototype of [null, Object.prototype]) {
            const special = Object.create(prototype) as Record<string, unknown>;
            Object.defineProperty(special, '__proto__', { value: 'before', enumerable: true });
            const col = new ColumnModel<Record<string, unknown>>([
                { key: '__proto__', isEditable: true },
            ]).getColumns()[0];
            const next = new ValueMutationService<Record<string, unknown>>().prepare({
                column: col,
                data: special,
                newValue: 'after',
                rowId: 'special',
                dataEpoch: 'epoch',
                sourceIndex: 0,
                origin: 'api',
            });
            assert.ok(next.kind === 'changed');
            assert.equal(Object.getPrototypeOf(next.data), prototype);
            assert.equal(next.data.__proto__, 'after');
            assert.equal(special.__proto__, 'before');
        }
    });

    test('non-plain rows require an explicit immutable setter to preserve their internal state', () => {
        class DomainRow implements Row {
            value: unknown;
            label = 'domain';
            #token = 17;
            constructor(value: unknown) {
                this.value = value;
            }
            token(): number {
                return this.#token;
            }
        }
        const row = new DomainRow(1);
        assert.throws(
            () => new ValueMutationService<Row>().prepare(input(row, 2)),
            /plain.*valueSetter/,
        );
        const result = new ValueMutationService<Row>().prepare(
            input(row, 2, {
                column: column({ valueSetter: ({ newValue }) => new DomainRow(newValue) }),
            }),
        );
        assert.ok(result.kind === 'changed');
        assert.ok(result.data instanceof DomainRow);
        assert.equal(result.data.token(), 17);
    });

    test('callback failures, invalid return values and thenables retain operation and column context', () => {
        const row = Object.freeze({ value: 1, label: 'one' });
        for (const operation of [
            'isEditable',
            'valueParser',
            'valueValidator',
            'valueSetter',
            'valueEquals',
        ] as const) {
            const original = new Error(`failure-${operation}`);
            const col = column({
                [operation]: (): never => {
                    throw original;
                },
            });
            assert.throws(
                () => new ValueMutationService<Row>().prepare(input(row, 2, { column: col })),
                (e: unknown) =>
                    e instanceof GridValueError &&
                    e.operation === operation &&
                    e.colId === 'value' &&
                    e.sourceIndices[0] === 4 &&
                    e.originalError === original,
            );
            const asyncCol = column({
                [operation]: () => Promise.resolve(null),
            } as unknown as Partial<BaseColumnDef<Row>>);
            assert.throws(
                () => new ValueMutationService<Row>().prepare(input(row, 2, { column: asyncCol })),
                /synchronous/,
            );
        }
        for (const bad of [
            { isEditable: (): string => 'yes' },
            { valueValidator: (): undefined => undefined },
            { valueEquals: (): number => 1 },
            { valueSetter: (): null => null },
        ])
            assert.throws(
                () =>
                    new ValueMutationService<Row>().prepare(
                        input(row, 2, {
                            column: column(bad as unknown as Partial<BaseColumnDef<Row>>),
                        }),
                    ),
                GridValueError,
            );
    });

    test('the owner guard covers reads and callbacks, rejects reentrancy, and is released on failure/destroy', () => {
        let active = false;
        const service = new ValueMutationService<Row>(new ValueService<Row>(), {
            run<R>(work: () => R): R {
                assert.equal(active, false);
                active = true;
                try {
                    return work();
                } finally {
                    active = false;
                }
            },
        });
        const row = {
            get value(): unknown {
                assert.ok(active);
                return 1;
            },
            label: 'one',
        };
        const result = service.prepare(
            input(row, 2, {
                column: column({
                    isEditable: () => {
                        assert.ok(active);
                        return true;
                    },
                    valueValidator: () => {
                        assert.ok(active);
                        return null;
                    },
                }),
            }),
        );
        assert.equal(result.kind, 'changed');
        assert.equal(active, false);
        const plain = { value: 1, label: '' };
        assert.throws(
            () =>
                service.prepare(
                    input(plain, 2, {
                        column: column({ valueParser: () => service.prepare(input(plain, 3)) }),
                    }),
                ),
            /reentrant/,
        );
        assert.throws(
            () =>
                service.prepare(
                    input(plain, 2, { column: column({ valueParser: () => service.destroy() }) }),
                ),
            /preparing/,
        );
        assert.equal(active, false);
        assert.equal(service.prepare(input(plain, 2)).kind, 'changed');
        service.destroy();
        service.destroy();
        assert.equal(Reflect.get(service, 'guard'), null);
        assert.equal(Reflect.get(service, 'values'), null);
        assert.throws(() => service.prepare(input(plain, 2)), /destroyed/);
    });

    test('bad addresses and modes reject before application callbacks', () => {
        const fail = (): never => {
            throw new Error('Should not call');
        };
        const service = new ValueMutationService<Row>();
        const base = input({ value: 1, label: '' }, 2, { column: column({ isEditable: fail }) });
        for (const patch of [
            { sourceIndex: -1 },
            { sourceIndex: 0.5 },
            { sourceIndex: Number.MAX_SAFE_INTEGER + 1 },
            { rowId: ' ' },
            { dataEpoch: '' },
            { origin: 'other' },
            { mode: 'other' },
        ])
            assert.throws(
                () => service.prepare({ ...base, ...patch } as PrepareValueChange<Row>),
                /sourceIndex|rowId|dataEpoch|origin|mode/,
            );
    });
});
