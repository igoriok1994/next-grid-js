import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import {
    isKernelEligible,
    prepareClientData,
} from '../src/data/client/ClientProcessingPreparation.ts';
import { processClientData } from '../src/data/client/ClientProcessingKernel.ts';
import { createClientFilterMapping } from '../src/data/client/ClientSideFilter.ts';
import { sortClientMapping } from '../src/data/client/ClientSideSort.ts';
import { createClientDataView } from '../src/data/client/ClientDataPipeline.ts';
import { ClientSideRowModel } from '../src/model/RowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { LegacyGridState as GridState } from '../src/types.ts';
import type { FilterModel } from '../src/types.ts';

interface KernelRow {
    id: number;
    name: string;
    score: number | null;
    active: boolean;
    created: Date;
}

const rows: readonly KernelRow[] = [
    { id: 0, name: 'Beta', score: 2, active: true, created: new Date('2026-01-02T10:00:00Z') },
    { id: 1, name: 'alpha', score: null, active: false, created: new Date('2026-01-01T12:00:00Z') },
    { id: 2, name: 'Alpha beta', score: 1, active: true, created: new Date('2026-01-01T08:00:00Z') },
];

function state(patch: Partial<GridState> = {}): Readonly<GridState> {
    return {
        version: 1,
        filters: {},
        quickFilter: '',
        sort: [],
        pagination: { enabled: false, page: 0, pageSize: 100 },
        ...patch,
    };
}

function createBuiltInColumns(): ColumnModel<KernelRow> {
    return new ColumnModel<KernelRow>([
        { key: 'name', cellDataType: 'text', isFilterable: true, isSortable: true },
        { key: 'score', cellDataType: 'number', isFilterable: true, isSortable: true },
        { key: 'active', cellDataType: 'boolean', isFilterable: true, isSortable: true },
        { key: 'created', cellDataType: 'date', isFilterable: true, isSortable: true },
    ]);
}

function kernelFilterMapping(filters: FilterModel, quickFilter = ''): number[] {
    const rowModel = new ClientSideRowModel(rows);
    const columnModel = createBuiltInColumns();
    const valueService = new ValueService<KernelRow>();
    const activeState = state({ filters, quickFilter });
    const prepared = prepareClientData(rowModel, columnModel, valueService, activeState);
    const mapping = processClientData(prepared, activeState);
    return mapping ? Array.from(mapping) : [];
}

function fallbackFilterMapping(filters: FilterModel, quickFilter = ''): number[] {
    const rowModel = new ClientSideRowModel(rows);
    const columnModel = createBuiltInColumns();
    const mapping = createClientFilterMapping(
        rowModel,
        columnModel,
        new ValueService<KernelRow>(),
        filters,
        quickFilter,
    );
    return mapping ? Array.from(mapping) : [];
}

function kernelMapping(activeState: Readonly<GridState>): number[] | null {
    const rowModel = new ClientSideRowModel(rows);
    const columns = createBuiltInColumns();
    const prepared = prepareClientData(
        rowModel,
        columns,
        new ValueService<KernelRow>(),
        activeState,
    );
    const mapping = processClientData(prepared, activeState);
    return mapping ? Array.from(mapping) : null;
}

function fallbackMapping(activeState: Readonly<GridState>): number[] | null {
    const rowModel = new ClientSideRowModel(rows);
    const columns = createBuiltInColumns();
    const valueService = new ValueService<KernelRow>();
    let mapping = createClientFilterMapping(
        rowModel,
        columns,
        valueService,
        activeState.filters,
        activeState.quickFilter,
    );
    if (activeState.sort.length > 0) {
        mapping ??= Uint32Array.from({ length: rows.length }, (_, index) => index);
        mapping = sortClientMapping(
            mapping,
            rowModel,
            columns,
            valueService,
            activeState.sort,
        );
    }
    return mapping ? Array.from(mapping) : null;
}

describe('Client processing kernel preparation', () => {
    test('decides eligibility before reading row values', () => {
        let getterReads = 0;
        const builtInColumns = new ColumnModel<KernelRow>([
            { key: 'name', cellDataType: 'text', isFilterable: true },
            { key: 'score', cellDataType: 'number', isSortable: true },
        ]);
        const callbackColumns = new ColumnModel<KernelRow>([
            {
                key: 'name',
                cellDataType: 'text',
                isFilterable: true,
                valueGetter: ({ data }): string => {
                    getterReads++;
                    return data.name;
                },
            },
        ]);
        const autoColumns = new ColumnModel<KernelRow>([
            { key: 'name', cellDataType: 'auto', isFilterable: true },
        ]);
        const activeState = state({ quickFilter: 'alpha' });

        assert.equal(isKernelEligible(builtInColumns, activeState), true);
        assert.equal(isKernelEligible(callbackColumns, activeState), false);
        assert.equal(isKernelEligible(autoColumns, activeState), false);
        assert.equal(getterReads, 0);

        const prepared = prepareClientData(
            new ClientSideRowModel(rows),
            builtInColumns,
            new ValueService<KernelRow>(),
            activeState,
        );
        assert.equal(prepared.rowCount, rows.length);
        assert.equal(prepared.columns.length, 1);
        assert.ok(prepared.ownedBytes > 0);
    });
});

describe('Client processing kernel filtering', () => {
    test('matches built-in, compound, and quick-filter fallback mappings', () => {
        const cases: readonly [FilterModel, string][] = [
            [{ name: { type: 'text', operator: 'contains', value: 'alpha' } }, ''],
            [{ score: { type: 'number', operator: 'blank' } }, ''],
            [{ active: { type: 'boolean', operator: 'equals', value: true } }, ''],
            [{ created: { type: 'date', operator: 'equals', value: '2026-01-01' } }, ''],
            [{
                score: {
                    type: 'compound',
                    operator: 'or',
                    conditions: [
                        { type: 'number', operator: 'lessThan', value: 2 },
                        { type: 'number', operator: 'blank' },
                    ],
                },
            }, ''],
            [{ active: { type: 'boolean', operator: 'equals', value: true } }, 'alpha beta'],
            [{}, 'alpha beta'],
        ];

        for (const [filters, quickFilter] of cases) {
            assert.deepEqual(
                kernelFilterMapping(filters, quickFilter),
                fallbackFilterMapping(filters, quickFilter),
            );
        }
    });

    test('preserves lazy quick-filter validation across later columns', () => {
        const invalidRows = [{
            ...rows[0],
            name: 'alpha',
            score: 'invalid-number',
        }] as unknown as readonly KernelRow[];
        const rowModel = new ClientSideRowModel(invalidRows);
        const columns = createBuiltInColumns();
        const valueService = new ValueService<KernelRow>();
        const activeState = state({ quickFilter: 'alpha' });
        const fallback = createClientFilterMapping(
            rowModel,
            columns,
            valueService,
            activeState.filters,
            activeState.quickFilter,
        );

        const prepared = prepareClientData(rowModel, columns, valueService, activeState);
        const kernel = processClientData(prepared, activeState);
        assert.deepEqual(Array.from(kernel ?? []), Array.from(fallback ?? []));
    });
});

describe('Client processing kernel sorting', () => {
    test('matches fallback sorting and combined operation order', () => {
        const cases: readonly Readonly<GridState>[] = [
            state({ sort: [{ colId: 'score', direction: 'asc' }] }),
            state({ sort: [{ colId: 'score', direction: 'desc' }] }),
            state({
                sort: [
                    { colId: 'active', direction: 'desc' },
                    { colId: 'name', direction: 'asc' },
                ],
            }),
            state({
                filters: { active: { type: 'boolean', operator: 'equals', value: true } },
                quickFilter: 'alpha',
                sort: [
                    { colId: 'created', direction: 'asc' },
                    { colId: 'name', direction: 'desc' },
                ],
            }),
        ];

        for (const activeState of cases) {
            assert.deepEqual(kernelMapping(activeState), fallbackMapping(activeState));
        }
    });

    test('keeps seeded randomized combined mappings identical to fallback', () => {
        let seed = 0x1234_abcd;
        const random = (): number => {
            seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
            return seed / 0x1_0000_0000;
        };
        const randomRows: KernelRow[] = Array.from({ length: 257 }, (_, index) => ({
            id: index,
            name: `group ${Math.floor(random() * 8)} item ${Math.floor(random() * 30)}`,
            score: random() < 0.12 ? null : Math.floor(random() * 100),
            active: random() >= 0.5,
            created: new Date(Date.UTC(2026, 0, 1 + Math.floor(random() * 20), index % 24)),
        }));
        const activeState = state({
            filters: {
                score: { type: 'number', operator: 'inRange', value: 10, valueTo: 80 },
                active: { type: 'boolean', operator: 'equals', value: true },
            },
            quickFilter: 'group 1',
            sort: [
                { colId: 'created', direction: 'desc' },
                { colId: 'score', direction: 'asc' },
                { colId: 'name', direction: 'desc' },
            ],
        });
        const columnModel = createBuiltInColumns();
        const rowModel = new ClientSideRowModel(randomRows);
        const valueService = new ValueService<KernelRow>();
        const prepared = prepareClientData(rowModel, columnModel, valueService, activeState);
        const kernel = processClientData(prepared, activeState);
        let fallback = createClientFilterMapping(
            rowModel,
            columnModel,
            valueService,
            activeState.filters,
            activeState.quickFilter,
        );
        fallback ??= Uint32Array.from({ length: randomRows.length }, (_, index) => index);
        sortClientMapping(
            fallback,
            rowModel,
            columnModel,
            valueService,
            activeState.sort,
        );

        assert.deepEqual(Array.from(kernel ?? []), Array.from(fallback));
    });
});

describe('Client data pipeline kernel selection', () => {
    test('uses the kernel only for active eligible built-in operations', () => {
        const rowModel = new ClientSideRowModel(rows);
        const builtInColumns = createBuiltInColumns();
        const valueService = new ValueService<KernelRow>();
        const activeState = state({ sort: [{ colId: 'score', direction: 'asc' }] });

        const kernelResult = createClientDataView(
            rowModel,
            builtInColumns,
            valueService,
            activeState,
        );
        const identityResult = createClientDataView(
            rowModel,
            builtInColumns,
            valueService,
            state(),
        );
        const callbackColumns = new ColumnModel<KernelRow>([
            {
                key: 'score',
                cellDataType: 'number',
                isSortable: true,
                comparator: ({ valueA, valueB }): number => Number(valueA) - Number(valueB),
            },
        ]);
        const fallbackResult = createClientDataView(
            rowModel,
            callbackColumns,
            valueService,
            activeState,
        );

        assert.equal(kernelResult.processingPath, 'kernel');
        assert.equal(identityResult.processingPath, 'identity');
        assert.equal(fallbackResult.processingPath, 'fallback');
        assert.deepEqual(
            Array.from(kernelResult.view.mapping ?? []),
            Array.from(fallbackResult.view.mapping ?? []),
        );
    });
});
