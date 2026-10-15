import type {
    CellDataType,
    CellEditParams,
    GridErrorOperation,
    ValueChangeOrigin,
    ValueChangeParams,
} from '../types.ts';
import type { NormalizedColumn } from './ColumnModel.ts';
import { GridValueError, ValueService } from './ValueService.ts';
import {
    normalizeDateFilterOperand,
    normalizeDateTimeFilterOperand,
} from './BuiltInValueSemantics.ts';

export interface PrepareValueChange<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly data: T;
    readonly rowId: string;
    readonly sourceIndex: number;
    readonly dataEpoch: string;
    readonly origin: ValueChangeOrigin;
    readonly newValue: unknown;
    readonly mode?: 'client' | 'request';
}

export type ValueChangeCandidate<T extends object> =
    | Readonly<{ kind: 'readonly'; reason: 'disabled' | 'setter' }>
    | Readonly<{ kind: 'invalid'; message: string }>
    | Readonly<{ kind: 'unchanged' | 'request'; data: T; oldValue: unknown; value: unknown }>
    | Readonly<{ kind: 'changed'; previousData: T; data: T; oldValue: unknown; value: unknown }>;

export interface ValueMutationGuard {
    run<R>(work: () => R): R;
}

const ORIGINS = new Set<ValueChangeOrigin>([
    'edit',
    'paste',
    'cut',
    'delete',
    'fill',
    'api',
    'undo',
    'redo',
]);
const OBJECT_CONSTRUCTOR = Function.prototype.toString.call(Object);

/** Prepares one value only; identity, projection, events and commit belong to the command owner. */
export class ValueMutationService<T extends object> {
    private values: ValueService<T> | null;
    private guard: ValueMutationGuard | null;
    private preparing = false;
    private destroyed = false;

    constructor(values = new ValueService<T>(), guard?: ValueMutationGuard) {
        this.values = values;
        this.guard = guard ?? null;
    }

    prepare(input: Readonly<PrepareValueChange<T>>): ValueChangeCandidate<T> {
        if (this.destroyed)
            throw new Error('Cannot prepare a value with a destroyed mutation service');
        if (this.preparing) throw new Error('Cannot perform a reentrant value preparation');
        assertContext(input);
        const context: Readonly<CellEditParams<T>> = Object.freeze({
            data: input.data,
            colId: input.column.colId,
            rowId: input.rowId,
            sourceIndex: input.sourceIndex,
            dataEpoch: input.dataEpoch,
            origin: input.origin,
        });
        let accepting = true;
        let called = false;
        let candidate: ValueChangeCandidate<T> | undefined;
        const prepare = (): ValueChangeCandidate<T> => {
            if (!accepting || this.destroyed)
                throw new Error('Value preparation guard has expired');
            if (called) throw new Error('Value preparation guard must call its work exactly once');
            called = true;
            candidate = this.prepareUnsafe(input, context);
            return candidate;
        };
        this.preparing = true;
        try {
            const result = this.guard ? this.guard.run(prepare) : prepare();
            const synchronous = this.invoke('valueMutation', context, () => result);
            if (candidate === undefined || synchronous !== candidate)
                throw this.error(
                    'valueMutation',
                    context,
                    'guard must synchronously return its prepared candidate',
                );
            return synchronous;
        } finally {
            accepting = false;
            this.preparing = false;
        }
    }

    destroy(): void {
        if (this.preparing)
            throw new Error('Cannot destroy a mutation service while preparing a value');
        this.guard = null;
        this.values = null;
        this.destroyed = true;
    }

    private prepareUnsafe(
        input: Readonly<PrepareValueChange<T>>,
        context: Readonly<CellEditParams<T>>,
    ): ValueChangeCandidate<T> {
        const { column, data } = input;
        if (column.kind === 'selection')
            return Object.freeze({ kind: 'readonly', reason: 'disabled' });
        const isEditable = column.isEditable;
        const editable =
            typeof isEditable === 'function'
                ? this.invoke('isEditable', context, () => isEditable(context))
                : isEditable;
        if (typeof editable !== 'boolean')
            throw this.error('isEditable', context, 'must return a boolean');
        if (!editable) return Object.freeze({ kind: 'readonly', reason: 'disabled' });
        if (input.mode !== 'request' && column.key === undefined && !column.valueSetter)
            return Object.freeze({ kind: 'readonly', reason: 'setter' });

        const oldValue = this.read(column, data, context);
        let value: unknown;
        if (column.valueParser)
            value = this.invoke('valueParser', context, () =>
                column.valueParser!(
                    Object.freeze({ ...context, oldValue, newValue: input.newValue }),
                ),
            );
        else {
            try {
                value = parseBuiltIn(column.cellDataType, input.newValue, oldValue);
            } catch (error) {
                if (!(error instanceof TypeError)) throw error;
                return Object.freeze({ kind: 'invalid', message: error.message });
            }
            value = this.invoke('valueParser', context, () => value);
        }
        if (!matchesType(column.cellDataType, value))
            return Object.freeze({
                kind: 'invalid',
                message: `Expected a ${column.cellDataType} value or blank`,
            });
        const params: Readonly<ValueChangeParams<T>> = Object.freeze({
            ...context,
            oldValue,
            newValue: value,
        });
        if (this.equal(column, params))
            return Object.freeze({ kind: 'unchanged', data, oldValue, value: oldValue });
        if (column.valueValidator) {
            const message = this.invoke('valueValidator', context, () =>
                column.valueValidator!(params),
            );
            if (message !== null) {
                if (typeof message !== 'string' || !message.trim())
                    throw this.error(
                        'valueValidator',
                        context,
                        'must return null or a nonblank error message',
                    );
                return Object.freeze({ kind: 'invalid', message });
            }
        }
        if (input.mode === 'request')
            return Object.freeze({ kind: 'request', data, oldValue, value });

        const candidate = this.invoke('valueSetter', context, () =>
            column.valueSetter ? column.valueSetter(params) : cloneKeyed(data, column.key!, value),
        );
        if (!isObject(candidate) || candidate === data)
            throw this.error('valueSetter', context, 'must return a new row object');
        const resolved = this.read(column, candidate, context);
        if (
            !this.equal(
                column,
                Object.freeze({ ...params, data: candidate, oldValue: value, newValue: resolved }),
            )
        )
            throw this.error(
                'valueSetter',
                context,
                'candidate does not resolve to the requested value',
            );
        if (this.equal(column, Object.freeze({ ...params, data: candidate, newValue: resolved })))
            return Object.freeze({ kind: 'unchanged', data, oldValue, value: oldValue });
        return Object.freeze({
            kind: 'changed',
            previousData: data,
            data: candidate,
            oldValue,
            value: resolved,
        });
    }

    private read(
        column: Readonly<NormalizedColumn<T>>,
        data: T,
        context: Readonly<CellEditParams<T>>,
    ): unknown {
        return this.invoke('valueGetter', context, () =>
            this.values!.getValue(column, data, context.sourceIndex),
        );
    }

    private equal(
        column: Readonly<NormalizedColumn<T>>,
        params: Readonly<ValueChangeParams<T>>,
    ): boolean {
        if (!column.valueEquals) return Object.is(params.oldValue, params.newValue);
        const result = this.invoke('valueEquals', params, () => column.valueEquals!(params));
        if (typeof result !== 'boolean')
            throw this.error('valueEquals', params, 'must return a boolean');
        return result;
    }

    private invoke<R>(
        operation: GridErrorOperation,
        context: Readonly<CellEditParams<T>>,
        callback: () => R,
    ): R {
        try {
            const result = callback();
            if (isObject(result) && typeof Reflect.get(result, 'then') === 'function') {
                // Consume native Promise rejection without invoking arbitrary thenable methods.
                try {
                    Promise.prototype.then.call(result, undefined, (): undefined => undefined);
                } catch {
                    /* not a native Promise */
                }
                throw new TypeError('Mutation callbacks must be synchronous');
            }
            return result;
        } catch (error) {
            if (
                error instanceof GridValueError &&
                error.operation === operation &&
                error.colId === context.colId &&
                error.sourceIndices.length === 1 &&
                error.sourceIndices[0] === context.sourceIndex
            )
                throw error;
            throw new GridValueError(
                operation,
                context.colId,
                [context.sourceIndex],
                error instanceof Error ? error.message : String(error),
                error,
            );
        }
    }

    private error(
        operation: GridErrorOperation,
        context: Readonly<CellEditParams<T>>,
        message: string,
    ): GridValueError {
        return new GridValueError(operation, context.colId, [context.sourceIndex], message);
    }
}

function assertContext<T extends object>(input: Readonly<PrepareValueChange<T>>): void {
    if (!Number.isSafeInteger(input.sourceIndex) || input.sourceIndex < 0)
        throw new TypeError('sourceIndex must be a nonnegative safe integer');
    if (typeof input.rowId !== 'string' || !input.rowId.trim())
        throw new TypeError('rowId must be a nonblank string');
    if (typeof input.dataEpoch !== 'string' || !input.dataEpoch.trim())
        throw new TypeError('dataEpoch must be a nonblank string');
    if (!ORIGINS.has(input.origin)) throw new TypeError('Unknown value change origin');
    if (input.mode !== undefined && input.mode !== 'client' && input.mode !== 'request')
        throw new TypeError('Unknown value preparation mode');
    if (!isObject(input.data)) throw new TypeError('Mutation data must be a row object');
}

function isObject(value: unknown): value is object {
    return value !== null && (typeof value === 'object' || typeof value === 'function');
}

function cloneKeyed<T extends object>(data: T, key: keyof T & string, value: unknown): T {
    const prototype: object | null = Object.getPrototypeOf(data) as object | null;
    const constructor: unknown =
        prototype === null
            ? undefined
            : Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    if (
        prototype !== null &&
        (Object.getPrototypeOf(prototype) !== null ||
            typeof constructor !== 'function' ||
            Function.prototype.toString.call(constructor) !== OBJECT_CONSTRUCTOR)
    )
        throw new TypeError('Non-plain rows require an explicit valueSetter');
    const descriptors = Object.getOwnPropertyDescriptors(data);
    const previous = Object.getOwnPropertyDescriptor(data, key);
    // Define on the descriptor map as data, including the literal __proto__ key.
    Object.defineProperty(descriptors, key, {
        value: {
            value,
            writable: previous && 'writable' in previous ? previous.writable : true,
            enumerable: previous?.enumerable ?? true,
            configurable: previous?.configurable ?? true,
        },
        enumerable: true,
        configurable: true,
        writable: true,
    });
    return Object.create(prototype, descriptors) as T;
}

function parseBuiltIn(type: CellDataType, input: unknown, oldValue: unknown): unknown {
    if (input === null || input === undefined) return input;
    const effective = type === 'auto' ? inferType(oldValue) : type;
    if (input === '' && effective !== 'text' && effective !== 'auto') return null;
    if (effective === 'auto') return input;
    if (effective === 'text') {
        if (typeof input !== 'string') throw new TypeError('Expected text');
        return input;
    }
    if (effective === 'number') {
        const number =
            typeof input === 'number'
                ? input
                : typeof input === 'string' && input.trim()
                  ? Number(input)
                  : NaN;
        if (!Number.isFinite(number)) throw new TypeError('Expected a finite number');
        return number;
    }
    if (effective === 'boolean') {
        if (typeof input === 'boolean') return input;
        const text = typeof input === 'string' ? input.trim().toLowerCase() : '';
        if (text !== 'true' && text !== 'false') throw new TypeError('Expected true or false');
        return text === 'true';
    }
    const timestamp =
        input instanceof Date
            ? input.getTime()
            : effective === 'date'
              ? normalizeDateFilterOperand(input)
              : normalizeDateTimeFilterOperand(input);
    if (!Number.isFinite(timestamp)) throw new TypeError('Expected a valid Date');
    return oldValue instanceof Date && oldValue.getTime() === timestamp
        ? oldValue
        : new Date(timestamp);
}

function inferType(value: unknown): CellDataType {
    if (value instanceof Date) return 'dateTime';
    if (typeof value === 'string') return 'text';
    if (typeof value === 'number') return 'number';
    if (typeof value === 'boolean') return 'boolean';
    return 'auto';
}

function matchesType(type: CellDataType, value: unknown): boolean {
    if (value === null || value === undefined || type === 'auto') return true;
    if (type === 'text') return typeof value === 'string';
    if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
    if (type === 'boolean') return typeof value === 'boolean';
    return value instanceof Date && Number.isFinite(value.getTime());
}
