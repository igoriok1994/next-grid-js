import type {
    CellSpan,
    CellSpanState,
    CellSpanSuppressionReason,
    RealRowAddress,
} from '../../types/layout';
import { realRowAddressKey, snapshotRealRowAddress } from '../../model/RealRowAddress.ts';
import { ClientSideRowModel, type OwnedRowModel } from '../../model/RowModel.ts';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { HierarchyAddressView } from '../../data/hierarchy/HierarchyView';
import type { RealRowParams } from '../../types/layout';
import type { RowGeometry } from '../../rendering/RowGeometry';
import type { FocusRowProjection } from '../../model/FocusModel';
import {
    createSpanProjection,
    EMPTY_CELL_SPAN_STATE,
    EMPTY_SPAN_PROJECTION,
    snapshotCellSpans,
    snapshotColumnSpans,
    type ProjectedSpan,
    type SpanPartition,
    type SpanProjection,
} from '../../model/SpanIndex.ts';

type RowSuppression = Extract<
    CellSpanSuppressionReason,
    'sourceEpoch' | 'rowMissing' | 'synthetic' | 'unloaded' | 'fullWidth' | 'detail' | 'page'
>;

interface SpanIdentityWitness {
    readonly identity: string;
    readonly sourceIndex?: number;
}

export interface StagedSpanRows<T extends object> {
    readonly getSourcePosition?: (
        rowId: string,
    ) => Readonly<{ sourceIndex: number; displayIndex?: number }> | undefined;
    readonly getSourceRow?: (sourceIndex: number) => T | undefined;
}

export type ResolvedSpanRow = Readonly<SpanIdentityWitness> &
    (
        | Readonly<{
              displayIndex: number;
              sibling?: number | null;
              geometrySlot?: number;
              focusRow?: Readonly<FocusRowProjection>;
              reason?: never;
          }>
        | Readonly<{ reason: RowSuppression }>
    );

export interface SpanRowLookup<T extends object> {
    readonly rows: OwnedRowModel<T>;
    readonly identity: RowIdentityModel<T>;
    readonly hierarchy?: HierarchyAddressView<T> | null;
    readonly displayIndex: (sourceIndex: number) => number | undefined;
    readonly isFilteredOut?: (sourceIndex: number) => boolean;
    readonly isFullWidth?: (params: Readonly<RealRowParams<T>>) => boolean;
    readonly staged?: Readonly<StagedSpanRows<T>>;
    readonly geometry?: RowGeometry;
}

/** Resolve only the declared real row against a command-owned view. */
export function resolveSpanRow<T extends object>(
    address: Readonly<RealRowAddress>,
    lookup: Readonly<SpanRowLookup<T>>,
    previous?: Readonly<SpanIdentityWitness>,
): ResolvedSpanRow | undefined {
    const { rows, identity, hierarchy } = lookup;
    if (lookup.staged) return resolveStagedRow(address, lookup, lookup.staged, previous);
    const sourceOfId = (rowId: string): number | undefined => {
        if (!identity.isStable()) return undefined;
        if (hierarchy?.getSourceIndexById) return hierarchy.getSourceIndexById(rowId);
        return rows instanceof ClientSideRowModel || rows.hasRowIdLookup()
            ? identity.getSourceIndexById(rowId)
            : undefined;
    };
    const read = (sourceIndex: number): T | undefined =>
        hierarchy ? hierarchy.getSourceRow(sourceIndex) : rows.getSourceRow(sourceIndex);
    let sourceIndex: number | undefined;
    if (address.kind === 'source') {
        if (address.dataEpoch !== identity.getDataEpoch()) return undefined;
        sourceIndex = address.sourceIndex;
    } else if (address.kind === 'node') {
        if (!hierarchy) return undefined;
        const displayIndex = hierarchy.getNodeDisplayIndex(address.key);
        if (displayIndex !== undefined) {
            const node = hierarchy.getDisplayedRowNode(displayIndex);
            if (node?.kind !== 'leaf' && !(node?.kind === 'tree' && node.hasData)) {
                return { identity: realRowAddressKey(address), reason: 'synthetic' };
            }
            sourceIndex = node.sourceIndex;
        } else if (address.key.kind === 'data') {
            const member = address.key.dataIdentity;
            sourceIndex =
                member.kind === 'stable'
                    ? sourceOfId(member.rowId)
                    : member.dataEpoch === identity.getDataEpoch()
                      ? member.sourceIndex
                      : undefined;
            const key =
                sourceIndex === undefined ? undefined : hierarchy.getSourceNodeKey(sourceIndex);
            if (
                !key ||
                realRowAddressKey(snapshotRealRowAddress({ kind: 'node', key })) !==
                    realRowAddressKey(address)
            )
                return undefined;
        } else return undefined;
    } else {
        sourceIndex = sourceOfId(address.rowId);
        if (
            sourceIndex === undefined &&
            !(rows instanceof ClientSideRowModel) &&
            previous?.sourceIndex !== undefined
        ) {
            const remembered = previous.sourceIndex;
            if (remembered < rows.getSourceRowCount() && read(remembered) === undefined)
                return { ...previous, reason: 'unloaded' };
        }
    }
    if (sourceIndex === undefined || (!hierarchy && sourceIndex >= rows.getSourceRowCount()))
        return undefined;

    const data = read(sourceIndex);
    const positional = Object.freeze({
        kind: 'source' as const,
        sourceIndex,
        dataEpoch: identity.getDataEpoch(),
    });
    const rowId =
        data === undefined || !identity.isStable()
            ? undefined
            : identity.getRowId(sourceIndex, data);
    const canonical = rowId === undefined ? positional : Object.freeze({ rowId });
    const key = realRowAddressKey(canonical);
    if (data === undefined)
        return { identity: previous?.identity ?? key, sourceIndex, reason: 'unloaded' };
    const structuralKey = hierarchy?.getSourceNodeKey(sourceIndex);
    if (
        lookup.isFullWidth?.(
            Object.freeze({
                kind: 'data',
                data,
                sourceIndex,
                dataVersion: rows.getDataVersion(),
                address: structuralKey
                    ? snapshotRealRowAddress({ kind: 'node', key: structuralKey })
                    : canonical,
            }),
        )
    )
        return { identity: key, sourceIndex, reason: 'fullWidth' };
    const displayIndex = lookup.displayIndex(sourceIndex);
    return displayIndex === undefined
        ? {
              identity: key,
              sourceIndex,
              reason: lookup.isFilteredOut?.(sourceIndex) ? 'rowMissing' : 'page',
          }
        : {
              identity: key,
              sourceIndex,
              displayIndex,
              sibling: hierarchy?.getDisplayRow(displayIndex)?.node.parentHandle ?? null,
              geometrySlot: lookup.geometry?.slotOfDataRank(displayIndex),
              focusRow: Object.freeze(
                  structuralKey
                      ? { displayIndex, node: { kind: 'node' as const, key: structuralKey } }
                      : {
                            displayIndex,
                            rowId: identity.hasExplicitIdentity()
                                ? (rowId ?? null)
                                : String(sourceIndex),
                        },
              ),
          };
}

function stableMemberId(address: Readonly<RealRowAddress>): string | undefined {
    if (address.kind === undefined) return address.rowId;
    if (
        address.kind === 'node' &&
        address.key.kind === 'data' &&
        address.key.dataIdentity.kind === 'stable'
    )
        return address.key.dataIdentity.rowId;
    return undefined;
}

function resolveStagedRow<T extends object>(
    address: Readonly<RealRowAddress>,
    lookup: Readonly<SpanRowLookup<T>>,
    staged: Readonly<StagedSpanRows<T>>,
    previous?: Readonly<SpanIdentityWitness>,
): ResolvedSpanRow | undefined {
    const rowId = stableMemberId(address);
    if (rowId === undefined) return undefined;
    const position = staged.getSourcePosition?.(rowId);
    if (!position) return previous ? { ...previous, reason: 'unloaded' } : undefined;
    const { sourceIndex, displayIndex } = position;
    const canonical = Object.freeze({ rowId });
    const witness = { identity: realRowAddressKey(canonical), sourceIndex };
    const key = lookup.hierarchy?.getSourceNodeKey(sourceIndex);
    const resolved = key ? snapshotRealRowAddress({ kind: 'node', key }) : canonical;
    if (address.kind === 'node' && realRowAddressKey(resolved) !== realRowAddressKey(address))
        return { ...witness, reason: 'rowMissing' };
    const data = staged.getSourceRow?.(sourceIndex);
    if (data === undefined) return { ...witness, reason: 'unloaded' };
    if (
        lookup.isFullWidth?.(
            Object.freeze({
                kind: 'data',
                data,
                sourceIndex,
                dataVersion: lookup.rows.getDataVersion(),
                address: resolved,
            }),
        )
    )
        return { ...witness, reason: 'fullWidth' };
    return displayIndex === undefined
        ? { ...witness, reason: 'page' }
        : { ...witness, displayIndex };
}

export function readSpanRowAddress<T extends object>(
    displayIndex: number,
    rows: OwnedRowModel<T>,
    identity: RowIdentityModel<T>,
    hierarchy: HierarchyAddressView<T> | null,
): Readonly<RealRowAddress> | null {
    if (!Number.isSafeInteger(displayIndex) || displayIndex < 0) return null;
    if (hierarchy) {
        const node = hierarchy.getDisplayedRowNode(displayIndex);
        return node?.kind === 'leaf' || (node?.kind === 'tree' && node.hasData)
            ? snapshotRealRowAddress({ kind: 'node', key: node.key })
            : null;
    }
    const sourceIndex = rows.getSourceIndex(displayIndex);
    if (sourceIndex === undefined) return null;
    const data = rows.getSourceRow(sourceIndex);
    if (data === undefined) return null;
    const rowId =
        identity.isStable() && (rows instanceof ClientSideRowModel || rows.hasRowIdLookup())
            ? identity.getRowId(sourceIndex, data)
            : undefined;
    return rowId === undefined
        ? Object.freeze({ kind: 'source', sourceIndex, dataEpoch: identity.getDataEpoch() })
        : Object.freeze({ rowId });
}

export interface ResolvedSpanColumn {
    readonly partition: SpanPartition;
    readonly index: number;
    readonly order: number;
    readonly offset: number;
    readonly width: number;
}

export interface SpanPreparationContext {
    readonly allowRowSpans?: boolean;
    readonly rowSpansSupported?: boolean;
    readonly sourceEpoch: string;
    readonly pivot: boolean;
    readonly resumeStableMembers?: boolean;
    readonly checkboxColId: string | null;
    readonly resolveRow: (
        address: Readonly<RealRowAddress>,
        previous?: Readonly<SpanIdentityWitness>,
    ) => ResolvedSpanRow | undefined;
    readonly resolveColumn: (colId: string) => Readonly<ResolvedSpanColumn> | undefined;
    readonly assertCanCommit?: () => void;
}

export interface PreparedSpanChange {
    readonly previousState: Readonly<CellSpanState>;
    readonly previousProjection: Readonly<SpanProjection>;
    readonly state: Readonly<CellSpanState>;
    readonly projection: Readonly<SpanProjection>;
    assertCanCommit(): void;
    accept(): void;
    dispose(): void;
}

interface SpanSnapshot {
    readonly epoch: string;
    readonly declarations: readonly Readonly<CellSpan>[];
    readonly identities: ReadonlyMap<string, Readonly<SpanIdentityWitness>>;
    readonly intervals: readonly Readonly<ProjectedSpan>[];
    readonly state: Readonly<CellSpanState>;
    readonly projection: Readonly<SpanProjection>;
}

const EMPTY: Readonly<SpanSnapshot> = Object.freeze({
    epoch: '',
    declarations: snapshotCellSpans([]),
    identities: new Map<string, Readonly<SpanIdentityWitness>>(),
    intervals: Object.freeze([]),
    state: EMPTY_CELL_SPAN_STATE,
    projection: EMPTY_SPAN_PROJECTION,
});

/** Prepares runtime span metadata alongside the existing command participants. */
export class GridSpanCommands {
    private accepted = EMPTY;
    private revision = 0;

    get state(): Readonly<CellSpanState> {
        return this.accepted.state;
    }

    get projection(): Readonly<SpanProjection> {
        return this.accepted.projection;
    }

    /** The accepted span declarations. */
    get declarations(): readonly Readonly<CellSpan>[] {
        return this.accepted.declarations;
    }

    get hasDeclarations(): boolean {
        return this.accepted !== EMPTY;
    }

    get sourceEpoch(): string {
        return this.accepted.epoch;
    }

    prepare(
        declarations: readonly Readonly<CellSpan>[] | undefined,
        context: Readonly<SpanPreparationContext>,
    ): Readonly<PreparedSpanChange> {
        const base = this.accepted;
        const revision = this.revision;
        const sameEpoch = base.epoch === context.sourceEpoch;
        const resuming = declarations === undefined && !sameEpoch && context.resumeStableMembers;
        const proposed =
            declarations === undefined
                ? sameEpoch
                    ? base.declarations
                    : resuming
                      ? Object.freeze(
                            base.declarations.filter(
                                ({ anchor }) => stableMemberId(anchor.row) !== undefined,
                            ),
                        )
                      : EMPTY.declarations
                : context.allowRowSpans
                  ? snapshotCellSpans(declarations)
                  : snapshotColumnSpans(declarations);
        if (context.rowSpansSupported === false && proposed.some(({ rows }) => rows.length > 1))
            throw new Error(
                'Multi-row cell spans require local real rows; remote row spans are unsupported',
            );
        const sameDeclarations =
            sameEpoch &&
            (proposed === base.declarations ||
                JSON.stringify(proposed) === JSON.stringify(base.declarations));
        if (declarations !== undefined && sameDeclarations)
            return this.preparePublication(base, revision, context.assertCanCommit);
        const next =
            proposed.length === 0
                ? EMPTY
                : this.project(
                      sameDeclarations ? base.declarations : proposed,
                      context,
                      sameDeclarations || Boolean(resuming),
                  );
        return this.preparePublication(next, revision, context.assertCanCommit);
    }

    clear(): void {
        this.accepted = EMPTY;
        this.revision++;
    }

    private preparePublication(
        next: Readonly<SpanSnapshot>,
        revision: number,
        assertContext: (() => void) | undefined,
    ): Readonly<PreparedSpanChange> {
        let pending = true;
        const assertCanCommit = (): void => {
            if (!pending || this.revision !== revision)
                throw new Error('Stale or disposed span preparation');
            assertContext?.();
        };
        return Object.freeze({
            previousState: this.accepted.state,
            previousProjection: this.accepted.projection,
            state: next.state,
            projection: next.projection,
            assertCanCommit,
            accept: (): void => {
                if (!pending || this.revision !== revision)
                    throw new Error('Stale or disposed span preparation');
                pending = false;
                if (next === this.accepted) return;
                this.accepted = next;
                this.revision++;
            },
            dispose: (): void => {
                pending = false;
            },
        });
    }

    private project(
        declarations: readonly Readonly<CellSpan>[],
        context: Readonly<SpanPreparationContext>,
        retained: boolean,
    ): Readonly<SpanSnapshot> {
        const base = this.accepted;
        const identities = new Map<string, Readonly<SpanIdentityWitness>>();
        const covered = new Map<string, ReadonlySet<string>[]>();
        const intervals: Readonly<ProjectedSpan>[] = [];
        const suppressed: CellSpanState['suppressed'][number][] = [];
        for (const declaration of declarations) {
            const { spanId, colIds } = declaration;
            const columns = new Set(colIds);
            const resolved: ResolvedSpanRow[] = [];
            let reason: CellSpanSuppressionReason | undefined;
            for (const address of declaration.rows) {
                const rowKey = realRowAddressKey(address);
                const previous =
                    base.epoch === context.sourceEpoch || context.resumeStableMembers
                        ? base.identities.get(rowKey)
                        : undefined;
                const addressEpoch = getAddressEpoch(address);
                const stale = addressEpoch !== undefined && addressEpoch !== context.sourceEpoch;
                const row =
                    stale || context.pivot ? undefined : context.resolveRow(address, previous);
                const identity = previous?.identity ?? row?.identity;
                if (identity !== undefined)
                    identities.set(rowKey, {
                        identity,
                        sourceIndex:
                            row?.identity === identity
                                ? (row?.sourceIndex ?? previous?.sourceIndex)
                                : previous?.sourceIndex,
                    });
                const key = identity ?? rowKey;
                let owners = covered.get(key);
                if (!owners) covered.set(key, (owners = []));
                if (owners.some((previous) => colIds.some((colId) => previous.has(colId))))
                    throw new Error(`Cell spans overlap at "${spanId}"`);
                // Each declared row references one shared column set. Never materialize
                // rows x columns just to detect an overlap, including suppressed spans.
                owners.push(columns);

                const rowReason = stale
                    ? 'sourceEpoch'
                    : context.pivot
                      ? 'synthetic'
                      : !row || row.identity !== identity
                        ? 'rowMissing'
                        : row.reason;
                reason = preferredReason(reason, rowReason);
                if (row && row.reason === undefined) resolved.push(row);
            }
            if (reason !== undefined || resolved.length !== declaration.rows.length) {
                suppressed.push(Object.freeze({ spanId, reason: reason ?? 'rowMissing' }));
                continue;
            }
            const first = resolved[0];
            if (first.reason !== undefined) throw new Error('Unresolved span anchor');
            for (const [index, member] of resolved.entries()) {
                if (member.reason !== undefined) continue;
                const rankDelta = member.displayIndex - first.displayIndex;
                if (rankDelta !== index) reason = preferredReason(reason, 'rowOrder');
                if (member.sibling !== first.sibling) reason = preferredReason(reason, 'sibling');
                if (
                    first.geometrySlot !== undefined &&
                    member.geometrySlot !== first.geometrySlot + rankDelta
                )
                    reason = preferredReason(reason, 'detail');
            }
            const interval =
                reason ?? projectSpan(declaration, first.displayIndex, context, first.focusRow);
            if (typeof interval === 'string')
                suppressed.push(Object.freeze({ spanId, reason: interval }));
            else intervals.push(interval);
        }
        if (!retained && suppressed.length) {
            const { spanId, reason } = suppressed[0];
            throw new Error(`Cell span "${spanId}" is ineligible (${reason})`);
        }

        const active = intervals.map(({ spanId }) => spanId);
        const state =
            retained &&
            JSON.stringify([active, suppressed]) ===
                JSON.stringify([base.state.active, base.state.suppressed])
                ? base.state
                : Object.freeze({
                      active: Object.freeze(active),
                      suppressed: Object.freeze(suppressed),
                  });
        const sameIntervals = retained && sameGeometry(base.intervals, intervals);
        if (
            sameIntervals &&
            base.epoch === context.sourceEpoch &&
            state === base.state &&
            [...identities].every(
                ([key, witness]) => witness.sourceIndex === base.identities.get(key)?.sourceIndex,
            )
        )
            return base;
        const projection = sameIntervals
            ? base.projection
            : createSpanProjection(this.revision + 1, intervals);
        return Object.freeze({
            epoch: context.sourceEpoch,
            declarations,
            state,
            projection,
            identities,
            intervals: Object.freeze(intervals),
        });
    }
}

const SUPPRESSION_ORDER: readonly CellSpanSuppressionReason[] = [
    'sourceEpoch',
    'rowMissing',
    'synthetic',
    'unloaded',
    'fullWidth',
    'detail',
    'page',
    'sibling',
    'rowOrder',
    'columnMissing',
    'columnOrder',
    'partition',
    'checkbox',
];

function preferredReason(
    previous: CellSpanSuppressionReason | undefined,
    next: CellSpanSuppressionReason | undefined,
): CellSpanSuppressionReason | undefined {
    return next === undefined ||
        (previous !== undefined &&
            SUPPRESSION_ORDER.indexOf(previous) <= SUPPRESSION_ORDER.indexOf(next))
        ? previous
        : next;
}

function getAddressEpoch(address: Readonly<RealRowAddress>): string | undefined {
    if (address.kind === 'source') return address.dataEpoch;
    if (address.kind === 'node' && address.key.kind === 'data') {
        const identity = address.key.dataIdentity;
        if (identity.kind === 'source') return identity.dataEpoch;
    }
    return undefined;
}

function projectSpan(
    declaration: Readonly<CellSpan>,
    displayIndex: number,
    context: Readonly<SpanPreparationContext>,
    anchorRow?: Readonly<FocusRowProjection>,
): Readonly<ProjectedSpan> | CellSpanSuppressionReason {
    const columns = declaration.colIds.map(context.resolveColumn);
    if (columns.some((column) => column === undefined)) return 'columnMissing';
    const first = columns[0]!;
    if (columns.some((column, index) => column!.order !== first.order + index))
        return 'columnOrder';
    if (columns.some((column) => column!.partition !== first.partition)) return 'partition';
    if (
        context.checkboxColId &&
        declaration.colIds.indexOf(context.checkboxColId) >= (declaration.rows.length > 1 ? 0 : 1)
    )
        return 'checkbox';
    const last = columns[columns.length - 1]!;
    return Object.freeze({
        ...declaration,
        displayIndex,
        lastDisplayIndex: displayIndex + declaration.rows.length - 1,
        ...(anchorRow ? { anchorRow } : {}),
        partition: first.partition,
        firstColumn: first.index,
        lastColumn: last.index,
        logicalStart: first.offset,
        logicalEnd: last.offset + last.width,
    });
}

function sameGeometry(
    a: readonly Readonly<ProjectedSpan>[],
    b: readonly Readonly<ProjectedSpan>[],
): boolean {
    return (
        a.length === b.length &&
        a.every((previous, index) => {
            const next = b[index];
            return (
                previous.spanId === next.spanId &&
                previous.displayIndex === next.displayIndex &&
                previous.lastDisplayIndex === next.lastDisplayIndex &&
                previous.partition === next.partition &&
                previous.firstColumn === next.firstColumn &&
                previous.lastColumn === next.lastColumn &&
                previous.logicalStart === next.logicalStart &&
                previous.logicalEnd === next.logicalEnd
            );
        })
    );
}
