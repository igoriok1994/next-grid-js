import type { FocusPosition } from '../types.ts';
import { normalizeResultSelectionState } from '../grid/GridStateV5.ts';
import type { FullWidthFocusPosition, RealRowAddress, RegionFocusPosition } from '../types/layout';
import {
    snapshotPinnedRegionAddress,
    pinnedRegionAddressKey,
    type PinnedRegionAddress,
} from './PinnedRegionAddress.ts';
import { resolveNearestLeaf } from './GridNavigation.ts';
import {
    snapshotHierarchyNodeKey,
    hierarchyNodeKeysEqual,
} from '../data/hierarchy/HierarchyKey.ts';

export type FocusRowProjection =
    | { readonly displayIndex: number; readonly rowId: string | null; readonly node?: never }
    | {
          readonly displayIndex: number;
          readonly node: NonNullable<Extract<NonNullable<FocusPosition>, { kind: 'cell' }>['node']>;
          readonly rowId?: never;
      };

export interface FocusChange {
    readonly previousFocus: Readonly<FocusPosition>;
    readonly focus: Readonly<FocusPosition>;
    readonly previousVersion: number;
}

export interface FocusReconciliation {
    readonly rowCount: number;
    readonly colIds: readonly string[];
    readonly previousColIds?: readonly string[];
    // The command owner resolves identity/fallback rank before any participant commits.
    readonly row: Readonly<FocusRowProjection> | null;
    readonly fullWidthRow?: Readonly<RealRowAddress> | null;
    readonly regionRow?: PinnedRegionAddress | null;
}

export class FocusModel {
    private focus: Readonly<FocusPosition> = null;
    private version = 0;
    private candidates = new WeakSet<FocusChange>();
    private destroyed = false;

    getCommittedFocus(): Readonly<FocusPosition> {
        return this.focus;
    }

    getVersion(): number {
        return this.version;
    }

    prepareFocus(position: Readonly<FocusPosition>): Readonly<FocusChange> | null {
        this.assertActive();
        const focus = normalizeFocus(position);
        if (focusPositionsEqual(this.focus, focus)) return null;
        const change = Object.freeze({
            previousFocus: this.focus,
            focus,
            previousVersion: this.version,
        });
        this.candidates.add(change);
        return change;
    }

    prepareReconcile(context: Readonly<FocusReconciliation>): Readonly<FocusChange> | null {
        this.assertActive();
        if (!Number.isSafeInteger(context.rowCount) || context.rowCount < 0)
            throw new Error('Focus reconciliation requires a safe row count');
        assertColumns(context.colIds);
        if (context.previousColIds) assertColumns(context.previousColIds);
        if (context.row) {
            normalizeFocus({ kind: 'cell', colId: 'projection', ...context.row });
            if (context.row.displayIndex >= context.rowCount)
                throw new Error('Focus row projection is outside the final displayed page');
        }
        if (this.focus === null) return null;
        if (this.focus.kind === 'pivotResult') return this.prepareFocus(null);
        if (this.focus.kind === 'region') {
            const colId = resolveNearestLeaf(
                this.focus.colId,
                context.colIds,
                context.previousColIds,
            );
            if (!colId) return this.prepareFocus(null);
            if (context.regionRow)
                return this.prepareFocus({ kind: 'region', row: context.regionRow, colId });
            return this.prepareFocus(context.row ? { kind: 'cell', ...context.row, colId } : null);
        }
        if (this.focus.kind === 'fullWidth') {
            if (!context.fullWidthRow || context.colIds.length === 0)
                return this.prepareFocus(null);
            const preferredColId =
                this.focus.preferredColId === null
                    ? null
                    : (resolveNearestLeaf(
                          this.focus.preferredColId,
                          context.colIds,
                          context.previousColIds,
                      ) ?? null);
            return this.prepareFocus({
                kind: 'fullWidth',
                row: context.fullWidthRow,
                preferredColId,
            });
        }
        const colId = resolveNearestLeaf(this.focus.colId, context.colIds, context.previousColIds);
        if (colId === undefined) return this.prepareFocus(null);
        if (this.focus.kind === 'cell' && this.focus.node && context.row === null)
            return this.prepareFocus(null);
        if (this.focus.kind === 'header' || context.rowCount === 0)
            return this.prepareFocus({ kind: 'header', colId });
        const row = context.row ?? {
            displayIndex: Math.min(this.focus.displayIndex, context.rowCount - 1),
            rowId: null,
        };
        return this.prepareFocus({ kind: 'cell', colId, ...row });
    }

    assertCanCommit(change: Readonly<FocusChange>): void {
        this.assertActive();
        if (!this.candidates.has(change)) throw new Error('Invalid or foreign focus candidate');
        if (change.previousVersion !== this.version || change.previousFocus !== this.focus)
            throw new Error('Prepared focus candidate is stale');
    }

    commitPrepared(change: Readonly<FocusChange>): void {
        this.assertCanCommit(change);
        this.focus = change.focus;
        this.version++;
    }

    destroy(): void {
        this.destroyed = true;
        this.focus = null;
        this.candidates = new WeakSet();
    }

    private assertActive(): void {
        if (this.destroyed) throw new Error('Cannot use a destroyed focus model');
    }
}

function normalizeFocus(value: Readonly<FocusPosition>): Readonly<FocusPosition> {
    if (value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value))
        throw new Error('Focus must be a cell, leaf header or null');
    if (value.kind === 'fullWidth') return normalizeFullWidthFocus(value);
    if (value.kind === 'region') return normalizeRegionFocus(value);
    if (value.kind === 'pivotResult') {
        if (Object.keys(value).some((key) => key !== 'kind' && key !== 'cell'))
            throw new Error('Unknown pivot focus property');
        const selection = normalizeResultSelectionState({
            version: 3,
            ranges: [
                {
                    rangeId: 'focus',
                    rows: [value.cell.row],
                    columns: [value.cell.column],
                    anchor: value.cell,
                    focus: value.cell,
                },
            ],
        });
        return Object.freeze({ kind: 'pivotResult', cell: selection.ranges[0].anchor });
    }
    if (value.kind !== 'cell' && value.kind !== 'header') throw new Error('Invalid focus kind');
    if (typeof value.colId !== 'string' || value.colId.length === 0)
        throw new Error('Focus requires a nonempty column ID');
    const keys =
        value.kind === 'cell'
            ? [
                  'kind',
                  Object.prototype.hasOwnProperty.call(value, 'node') ? 'node' : 'rowId',
                  'displayIndex',
                  'colId',
              ]
            : ['kind', 'colId'];
    if (Object.keys(value).some((key) => !keys.includes(key)))
        throw new Error('Unknown focus property');
    if (value.kind === 'header') return Object.freeze({ kind: 'header', colId: value.colId });
    if (!Number.isSafeInteger(value.displayIndex) || value.displayIndex < 0)
        throw new Error('Focus requires a non-negative safe display index');
    if (Object.prototype.hasOwnProperty.call(value, 'node')) {
        const node = value.node;
        if (
            !node ||
            typeof node !== 'object' ||
            Array.isArray(node) ||
            node.kind !== 'node' ||
            Object.keys(node).some((key) => key !== 'kind' && key !== 'key')
        )
            throw new Error('Structural focus requires a node address');
        return Object.freeze({
            kind: 'cell',
            colId: value.colId,
            displayIndex: value.displayIndex,
            node: Object.freeze({ kind: 'node', key: snapshotHierarchyNodeKey(node.key) }),
        });
    }
    if (value.rowId !== null && (typeof value.rowId !== 'string' || value.rowId.length === 0))
        throw new Error('Focus row identity must be a nonempty ID or null');
    return Object.freeze({
        kind: 'cell',
        rowId: value.rowId,
        displayIndex: value.displayIndex,
        colId: value.colId,
    });
}

function assertColumns(ids: readonly string[]): void {
    if (
        !Array.isArray(ids) ||
        ids.some((id) => typeof id !== 'string' || !id) ||
        new Set(ids).size !== ids.length
    )
        throw new Error('Focus reconciliation requires unique nonempty leaf IDs');
}

export function focusPositionsEqual(
    a: Readonly<FocusPosition>,
    b: Readonly<FocusPosition>,
): boolean {
    if (a === null || b === null) return a === b;
    if (a.kind === 'pivotResult' || b.kind === 'pivotResult')
        return (
            a.kind === 'pivotResult' &&
            b.kind === 'pivotResult' &&
            JSON.stringify(a.cell) === JSON.stringify(b.cell)
        );
    if (a.kind === 'region' || b.kind === 'region')
        return (
            a.kind === 'region' &&
            b.kind === 'region' &&
            a.colId === b.colId &&
            pinnedRegionAddressKey(a.row) === pinnedRegionAddressKey(b.row)
        );
    if (a.kind === 'fullWidth' || b.kind === 'fullWidth')
        return (
            a.kind === 'fullWidth' &&
            b.kind === 'fullWidth' &&
            a.preferredColId === b.preferredColId &&
            JSON.stringify(a.row) === JSON.stringify(b.row)
        );
    if (a.kind !== b.kind || a.colId !== b.colId) return false;
    return (
        a.kind === 'header' ||
        (b.kind === 'cell' &&
            a.displayIndex === b.displayIndex &&
            (a.node
                ? b.node !== undefined && hierarchyNodeKeysEqual(a.node.key, b.node.key)
                : b.node === undefined && a.rowId === b.rowId))
    );
}

export function normalizeRegionFocus(
    value: Readonly<RegionFocusPosition>,
): Readonly<RegionFocusPosition> {
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        value.kind !== 'region' ||
        typeof value.colId !== 'string' ||
        !value.colId ||
        Object.keys(value).some((key) => !['kind', 'row', 'colId'].includes(key))
    )
        throw new Error('Invalid region focus');
    return Object.freeze({
        kind: 'region',
        row: snapshotPinnedRegionAddress(value.row),
        colId: value.colId,
    });
}

export function normalizeFullWidthFocus(
    value: Readonly<FullWidthFocusPosition>,
): Readonly<FullWidthFocusPosition> {
    if (
        Object.keys(value).some((key) => !['kind', 'row', 'preferredColId'].includes(key)) ||
        (value.preferredColId !== null &&
            (typeof value.preferredColId !== 'string' || !value.preferredColId))
    )
        throw new Error('Invalid full-width focus');
    const row = value.row;
    if (!row || typeof row !== 'object' || Array.isArray(row))
        throw new Error('Full-width focus requires a real row');
    let address: Readonly<RealRowAddress>;
    if (row.kind === 'node') {
        if (Object.keys(row).some((key) => key !== 'kind' && key !== 'key'))
            throw new Error('Invalid full-width node');
        const key = snapshotHierarchyNodeKey(row.key);
        if (key.kind !== 'data' && !(key.kind === 'branch' && key.mode === 'tree'))
            throw new Error('Full-width focus requires a real node');
        address =
            key.kind === 'data'
                ? Object.freeze({ kind: 'node', key })
                : Object.freeze({
                      kind: 'node',
                      key: Object.freeze({ ...key, kind: 'branch' as const }),
                  });
    } else if (row.kind === 'source') {
        if (
            Object.keys(row).some((key) => !['kind', 'sourceIndex', 'dataEpoch'].includes(key)) ||
            !Number.isSafeInteger(row.sourceIndex) ||
            row.sourceIndex < 0 ||
            typeof row.dataEpoch !== 'string' ||
            !row.dataEpoch
        )
            throw new Error('Invalid full-width source address');
        address = Object.freeze({
            kind: 'source',
            sourceIndex: row.sourceIndex,
            dataEpoch: row.dataEpoch,
        });
    } else {
        if (
            Object.keys(row).some((key) => key !== 'rowId') ||
            typeof row.rowId !== 'string' ||
            !row.rowId
        )
            throw new Error('Invalid full-width row identity');
        address = Object.freeze({ rowId: row.rowId });
    }
    return Object.freeze({ kind: 'fullWidth', row: address, preferredColId: value.preferredColId });
}
