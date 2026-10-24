import type { FocusPosition } from '../types.ts';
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
