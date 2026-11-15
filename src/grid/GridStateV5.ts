import type { DetailState, GridState, GridStatePatch, SelectionStateV3 } from '../types';
import { materializeOwnedHierarchyExpansion } from '../data/hierarchy/HierarchyStateModel.ts';
import { normalizeFullWidthFocus, normalizeRegionFocus } from '../model/FocusModel.ts';
import type { FullWidthFocusPosition, RegionFocusPosition } from '../types/layout';
import { normalizeDetailState } from './GridDetailController.ts';
import { normalizePinnedTotals } from '../data/hierarchy/PinnedTotalsProjection.ts';
import {
    normalizePivotState,
    normalizePivotDormantColumns,
    normalizeSuspendedPivotSource,
    normalizePivotFocus,
} from './GridPivotState.ts';

export const EMPTY_DETAIL_STATE: Readonly<DetailState> = Object.freeze({
    version: 1,
    expanded: Object.freeze([]),
});

export const DISABLED_PHASE8_STATE = Object.freeze({
    pivot: Object.freeze({ enabled: false as const }),
    pinnedTotals: false as const,
    focus: null,
    dormantColumns: Object.freeze([]),
    suspended: null,
});

const EMPTY_PHASE8_SNAPSHOT = Object.freeze({
    ...DISABLED_PHASE8_STATE,
    details: EMPTY_DETAIL_STATE,
});

export const PHASE8_STATE_KEYS = [
    'pivot',
    'details',
    'pinnedTotals',
    'focus',
    'dormantColumns',
    'suspended',
] as const;

/** Validate without invoking accessors or retaining application-owned objects. */
export function assertSerializableState(value: unknown, ancestors = new Set<object>()): void {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (typeof value !== 'object' || ancestors.has(value))
        throw new Error('Grid state must contain only acyclic serializable values');
    const record = materializeOwnedHierarchyExpansion(value) ?? value;
    const prototype: unknown = Object.getPrototypeOf(record);
    if (!Array.isArray(record) && prototype !== Object.prototype && prototype !== null)
        throw new Error('Grid state cannot contain DOM or runtime objects');
    if (Array.isArray(record) && Object.keys(record).length !== record.length)
        throw new Error('Grid state arrays must be dense');
    ancestors.add(record);
    for (const key of Reflect.ownKeys(record)) {
        if (Array.isArray(record) && key === 'length') continue;
        const descriptor = Object.getOwnPropertyDescriptor(record, key)!;
        if (typeof key !== 'string' || !('value' in descriptor) || !descriptor.enumerable)
            throw new Error('Grid state cannot contain symbols, accessors or hidden properties');
        if (descriptor.value === undefined)
            throw new Error(`Supplied grid ${key} must be complete`);
        if (
            Array.isArray(record) &&
            (!Number.isSafeInteger(Number(key)) ||
                Number(key) < 0 ||
                Number(key) >= record.length ||
                String(Number(key)) !== key)
        )
            throw new Error('Grid state arrays cannot contain custom properties');
        assertSerializableState(descriptor.value, ancestors);
    }
    ancestors.delete(record);
}

export function phase8StateSnapshot(
    details: Readonly<DetailState> = EMPTY_DETAIL_STATE,
    focus: Readonly<FullWidthFocusPosition | RegionFocusPosition> | null = null,
): Pick<GridState, (typeof PHASE8_STATE_KEYS)[number]> {
    if (details === EMPTY_DETAIL_STATE && focus === null) return EMPTY_PHASE8_SNAPSHOT;
    // DetailController is the installed expansion owner, not this state adapter.
    const copy = structuredClone(details);
    freezeState(copy);
    return Object.freeze({
        ...DISABLED_PHASE8_STATE,
        details: copy,
        focus:
            focus === null
                ? null
                : focus.kind === 'region'
                  ? normalizeRegionFocus(focus)
                  : normalizeFullWidthFocus(focus),
    });
}

/** Reject until real prepared participants can publish these groups atomically. */
export function assertInstalledPhase8State(
    input: Readonly<Record<string, unknown>>,
    details: Readonly<DetailState> = EMPTY_DETAIL_STATE,
    fullWidthFocus = false,
    detailRestore = false,
    pinnedTotalsRestore = false,
    regionFocus = false,
    pivotRestore = false,
): void {
    for (const key of PHASE8_STATE_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
        const value = input[key];
        if (value === undefined) throw new Error(`Supplied grid ${key} must be complete`);
        if (key === 'pivot') {
            if (pivotRestore) {
                normalizePivotState(value);
                continue;
            }
            const pivot = record(value, ['enabled']);
            if (pivot.enabled !== false)
                throw new Error('Pivot state activation requires the WP7/WP8 runtime');
        } else if (key === 'details') {
            if (detailRestore) {
                normalizeDetailState(value as DetailState);
                continue;
            }
            const detail = record(value, ['version', 'expanded']);
            if (
                detail.version !== 1 ||
                !Array.isArray(detail.expanded) ||
                detail.expanded.length !== details.expanded.length ||
                detail.expanded.some((row: unknown, index: number) => {
                    const address = record(row, ['rowId']);
                    const accepted = details.expanded[index];
                    return !('rowId' in accepted) || address.rowId !== accepted.rowId;
                })
            )
                throw new Error(
                    'Detail state restore requires the WP4 prepared restore participant',
                );
        } else if (key === 'pinnedTotals' && pinnedTotalsRestore) {
            normalizePinnedTotals(value);
        } else if (key === 'suspended' && pivotRestore) {
            normalizeSuspendedPivotSource(value);
        } else if (
            key === 'focus' &&
            pivotRestore &&
            value !== null &&
            (value as { kind?: unknown }).kind === 'pivotResult'
        ) {
            normalizePivotFocus(value);
        } else if (key === 'focus' && (fullWidthFocus || regionFocus) && value !== null) {
            const focus = record(value, ['kind', 'row', 'preferredColId', 'colId']);
            if (focus.kind === 'region' && regionFocus)
                normalizeRegionFocus(focus as unknown as RegionFocusPosition);
            else if (focus.kind === 'fullWidth' && fullWidthFocus)
                normalizeFullWidthFocus(focus as unknown as FullWidthFocusPosition);
            else throw new Error('Advanced focus requires its installed runtime');
        } else if (key === 'dormantColumns') {
            if (pivotRestore) {
                normalizePivotDormantColumns(value);
                continue;
            }
            if (!Array.isArray(value) || value.length !== 0)
                throw new Error('Dormant pivot columns require the WP7 runtime');
        } else if (value !== DISABLED_PHASE8_STATE[key]) {
            throw new Error(`Grid ${key} restore requires its Phase 8 runtime participant`);
        }
    }
}

/** Pure result-range validation. It does not install pivot selection in SelectionModel. */
export function normalizeResultSelectionState(
    input: unknown,
    allowEmpty = false,
): Readonly<SelectionStateV3> {
    assertSerializableState(input);
    const state = record(input, ['version', 'ranges']);
    if (
        state.version !== 3 ||
        !Array.isArray(state.ranges) ||
        (!allowEmpty && state.ranges.length === 0)
    )
        throw new Error('Selection v3 requires pivot-result ranges');
    const ids = new Set<string>();
    for (const item of state.ranges) {
        const range = record(item, ['rangeId', 'rows', 'columns', 'anchor', 'focus']);
        id(range.rangeId);
        if (ids.has(range.rangeId as string)) throw new Error('Duplicate result range ID');
        ids.add(range.rangeId as string);
        if (
            !Array.isArray(range.rows) ||
            !range.rows.length ||
            !Array.isArray(range.columns) ||
            !range.columns.length
        )
            throw new Error('Result ranges require row and column cohorts');
        let schema: unknown;
        let epoch: unknown;
        const rows = new Set<string>();
        const columns = new Set<string>();
        for (const row of range.rows) {
            const address = record(row, ['kind', 'key']);
            const key = record(address.key, ['dataEpoch', 'schemaKey', 'groupPath', 'totalKind']);
            if (
                address.kind !== 'pivotResult' ||
                !['none', 'groupTotal', 'grandTotal'].includes(String(key.totalKind))
            )
                throw new Error('Invalid pivot result row');
            id(key.dataEpoch);
            id(key.schemaKey);
            path(key.groupPath);
            schema ??= key.schemaKey;
            epoch ??= key.dataEpoch;
            if (schema !== key.schemaKey || epoch !== key.dataEpoch)
                throw new Error('Result range cannot mix schemas or data epochs');
            const encoded = JSON.stringify([
                key.dataEpoch,
                key.schemaKey,
                key.groupPath,
                key.totalKind,
            ]);
            if (rows.has(encoded)) throw new Error('Duplicate result row');
            rows.add(encoded);
        }
        for (const column of range.columns) {
            const address = record(column, ['kind', 'schemaKey', 'colId']);
            if (address.kind !== 'pivotColumn' || address.schemaKey !== schema)
                throw new Error('Result column must use the result schema');
            id(address.colId);
            if (columns.has(address.colId as string)) throw new Error('Duplicate result column');
            columns.add(address.colId as string);
        }
        for (const endpoint of [range.anchor, range.focus]) {
            const cell = record(endpoint, ['row', 'column']);
            const row = record(cell.row, ['kind', 'key']);
            const key = record(row.key, ['dataEpoch', 'schemaKey', 'groupPath', 'totalKind']);
            const column = record(cell.column, ['kind', 'schemaKey', 'colId']);
            if (
                row.kind !== 'pivotResult' ||
                column.kind !== 'pivotColumn' ||
                column.schemaKey !== schema ||
                !columns.has(column.colId as string) ||
                !rows.has(
                    JSON.stringify([key.dataEpoch, key.schemaKey, key.groupPath, key.totalKind]),
                )
            )
                throw new Error('Result endpoint must belong to its row and column cohorts');
        }
    }
    const copy = structuredClone(input) as SelectionStateV3;
    freezeState(copy);
    return copy;
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).some((key) => !keys.includes(key))
    )
        throw new Error('Invalid grid state group or unknown property');
    return value as Record<string, unknown>;
}

function id(value: unknown): asserts value is string {
    if (typeof value !== 'string' || !value.trim()) throw new Error('State ID must be nonempty');
}

function path(value: unknown): void {
    if (!Array.isArray(value)) throw new Error('Result path must be an array');
    value.forEach(id);
}

function freezeState(value: object): void {
    for (const child of Object.values(value)) {
        if (child !== null && typeof child === 'object') freezeState(child);
    }
    Object.freeze(value);
}

export function snapshotGridRestoreIntent(
    input: Readonly<GridStatePatch>,
): Readonly<GridStatePatch> {
    assertSerializableState(input);
    const snapshot = JSON.parse(JSON.stringify(input)) as GridStatePatch;
    freezeState(snapshot);
    return snapshot;
}
