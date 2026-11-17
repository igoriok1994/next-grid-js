import type * as Public from '../../src/index.ts';
import type * as Facade from '../../src/types.ts';

type Equal<A, B> =
    (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

interface Invoice {
    invoiceId: string;
    amount: number;
}

export type SpanContracts = [
    Assert<
        Equal<
            Public.GridApi<Invoice>['setCellSpans'],
            (spans: readonly Readonly<Public.CellSpan>[]) => void
        >
    >,
    Assert<
        Equal<Public.GridApi<Invoice>['getCellSpanState'], () => Readonly<Public.CellSpanState>>
    >,
    Assert<
        Equal<
            Public.GridApi<Invoice>['getRowAddress'],
            (displayIndex: number) => Readonly<Public.RealRowAddress> | null
        >
    >,
    Assert<
        Equal<
            Public.GridOptions<Invoice>['cellSpans'],
            readonly Readonly<Public.CellSpan>[] | undefined
        >
    >,
    Assert<Equal<Public.CellSpansChangedEvent, Facade.CellSpansChangedEvent>>,
    Assert<Equal<Extract<keyof Public.GridState, 'cellSpans'>, never>>,
    Assert<Equal<Extract<keyof Public.CellSpanState, 'declarations'>, never>>,
];

export function verifySpanSourceIsolation(
    result: Public.PivotResultRowAddress,
    region: Public.RegionRowAddress,
): void {
    // @ts-expect-error Pivot results cannot be span members.
    const resultMember: Public.RealRowAddress = result;
    // @ts-expect-error Pinned rows cannot be span members.
    const regionMember: Public.RealRowAddress = region;
    void [resultMember, regionMember];
}

export type FacadeContracts = [
    Assert<Equal<Public.DisplayNodeOrRowAddress, Facade.DisplayNodeOrRowAddress>>,
    Assert<Equal<Public.SourceRowAddress, Facade.SourceRowAddress>>,
    Assert<Equal<Public.RealRowAddress, Facade.RealRowAddress>>,
    Assert<Equal<Public.RegionRowAddress, Facade.RegionRowAddress>>,
    Assert<Equal<Public.RegionTotalAddress, Facade.RegionTotalAddress>>,
    Assert<Equal<Public.DisplayRowAddress, Facade.DisplayRowAddress>>,
    Assert<Equal<Public.LayoutCellAddress, Facade.LayoutCellAddress>>,
    Assert<Equal<Public.RowLayoutSlot, Facade.RowLayoutSlot>>,
    Assert<Equal<Public.RealRowParams<Invoice>, Facade.RealRowParams<Invoice>>>,
    Assert<Equal<Public.HeightParams<Invoice>, Facade.HeightParams<Invoice>>>,
    Assert<Equal<Public.RowHeightCallback<Invoice>, Facade.RowHeightCallback<Invoice>>>,
    Assert<Equal<Public.RowContentParams<Invoice>, Facade.RowContentParams<Invoice>>>,
    Assert<Equal<Public.DetailContentParams<Invoice>, Facade.DetailContentParams<Invoice>>>,
    Assert<Equal<Public.FullWidthRenderer<Invoice>, Facade.FullWidthRenderer<Invoice>>>,
    Assert<Equal<Public.DetailRenderer<Invoice>, Facade.DetailRenderer<Invoice>>>,
    Assert<Equal<Public.PinnedRow<Invoice>, Facade.PinnedRow<Invoice>>>,
    Assert<Equal<Public.PinnedRowRegion, Facade.PinnedRowRegion>>,
    Assert<Equal<Public.PinnedTotalsOptions, Facade.PinnedTotalsOptions>>,
    Assert<Equal<Public.FullWidthFocusPosition, Facade.FullWidthFocusPosition>>,
    Assert<Equal<Public.RegionFocusPosition, Facade.RegionFocusPosition>>,
    Assert<Equal<Public.PivotResultFocusPosition, Facade.PivotResultFocusPosition>>,
    Assert<Equal<Public.PivotMeasure, Facade.PivotMeasure>>,
    Assert<Equal<Public.PivotOptions, Facade.PivotOptions>>,
    Assert<Equal<Public.PivotConfig, Facade.PivotConfig>>,
    Assert<Equal<Public.PivotKeyParams<Invoice>, Facade.PivotKeyParams<Invoice>>>,
    Assert<Equal<Public.PivotAggregateContext, Facade.PivotAggregateContext>>,
    Assert<Equal<Public.PivotState, Facade.PivotState>>,
    Assert<Equal<Public.PivotSchemaIdentity, Facade.PivotSchemaIdentity>>,
    Assert<Equal<Public.PivotResultRowKey, Facade.PivotResultRowKey>>,
    Assert<Equal<Public.PivotResultRowAddress, Facade.PivotResultRowAddress>>,
    Assert<Equal<Public.PivotResultColumnKey, Facade.PivotResultColumnKey>>,
    Assert<Equal<Public.PivotResultColumnAddress, Facade.PivotResultColumnAddress>>,
    Assert<Equal<Public.PivotResultCellAddress, Facade.PivotResultCellAddress>>,
    Assert<Equal<Public.PivotResultColumn, Facade.PivotResultColumn>>,
    Assert<Equal<Public.PivotResultNode, Facade.PivotResultNode>>,
    Assert<Equal<Public.PivotDormantColumnState, Facade.PivotDormantColumnState>>,
    Assert<Equal<Public.RemotePivotQuery, Facade.RemotePivotQuery>>,
    Assert<Equal<Public.RemotePivotResult, Facade.RemotePivotResult>>,
    Assert<Equal<Public.RemotePivotNode, Facade.RemotePivotNode>>,
    Assert<Equal<Public.RemotePivotTotal, Facade.RemotePivotTotal>>,
    Assert<Equal<Public.ServerPivotCounts, Facade.ServerPivotCounts>>,
    Assert<Equal<Public.PivotRequestState, Facade.PivotRequestState>>,
    Assert<Equal<Public.RealCellAddress, Facade.RealCellAddress>>,
    Assert<Equal<Public.CellSpan, Facade.CellSpan>>,
    Assert<Equal<Public.CellSpanState, Facade.CellSpanState>>,
    Assert<Equal<Public.CellSpanSuppressionReason, Facade.CellSpanSuppressionReason>>,
];

export function verifyPivotSourceIsolation(
    node: Public.PivotResultNode,
    getSourceKey: (params: Public.PivotKeyParams<Invoice>) => Public.HierarchyKeyValue,
): void {
    // @ts-expect-error A result has no application data.
    void node.data;
    // @ts-expect-error A result has no source index.
    void node.sourceIndex;
    // @ts-expect-error A pivot address cannot address source rows.
    const source: Public.RowAddress = node.address;
    // @ts-expect-error A result cannot substitute for T.
    const invoice: Invoice = node;
    // @ts-expect-error A result cannot enter a source-only getter.
    getSourceKey(node);
    void [source, invoice];
}

export const legacyAggregate: Public.AggregateDefinition = {
    compute: ({ colId, node, values }) => (node === null ? colId : Array.from(values).length),
};

export const reservedPivotKeyGetter: NonNullable<Public.GridOptions<Invoice>['pivotKeyGetter']> = ({
    axis,
    colId,
    data,
}) => (axis === 'rowGroup' ? data.invoiceId : colId);

export function verifyAddressNamespaces(
    api: Public.GridApi<Invoice>,
    source: Public.SourceRowAddress,
    real: Public.RealRowAddress,
    region: Public.RegionRowAddress,
    result: Public.PivotResultRowAddress,
    resultCell: Public.PivotResultCellAddress,
): void {
    const display: readonly Public.DisplayRowAddress[] = [source, real, region, result];
    const content: Public.FullWidthFocusPosition = {
        kind: 'fullWidth',
        row: { rowId: 'invoice-1' },
        preferredColId: 'amount',
    };
    const pinnedFocus: Public.RegionFocusPosition = {
        kind: 'region',
        row: region,
        colId: 'amount',
    };
    const resultFocus: Public.PivotResultFocusPosition = { kind: 'pivotResult', cell: resultCell };
    // @ts-expect-error Pinned records are not source mutation operands.
    api.startEditing({ row: region, colId: 'amount' });
    // @ts-expect-error Pivot results are not source mutation operands.
    api.applyCellChanges([{ cell: { row: result, colId: 'amount' }, newValue: 5 }]);
    // @ts-expect-error Result cells require a result-column namespace, not a source colId.
    const mixed: Public.PivotResultCellAddress = { row: result, colId: 'amount' };
    // @ts-expect-error General display addressing must retain the result-column namespace too.
    const mixedLayout: Public.LayoutCellAddress = { row: result, colId: 'amount' };
    // @ts-expect-error Pinned rows cannot own body detail slots.
    const detail: Public.RowLayoutSlot = { kind: 'detail', parent: region };
    // @ts-expect-error Positional display indices cannot persist real membership.
    const unstable: Public.RealRowAddress = { displayIndex: 1 };
    // @ts-expect-error A source-index address must include its accepted epoch.
    const unqualified: Public.SourceRowAddress = { kind: 'source', sourceIndex: 1 };
    const group: Public.RealRowAddress = {
        kind: 'node',
        // @ts-expect-error A group is not a real source row, even though it is a display node.
        key: { mode: 'group', kind: 'branch', columns: ['amount'], path: [] },
    };
    const details: Public.DetailState = { version: 1, expanded: [source, real] };
    // @ts-expect-error Expanded masters must have stable/epoch-qualified real membership.
    const indexedDetails: Public.DetailState = { version: 1, expanded: [{ displayIndex: 2 }] };
    void [
        display,
        content,
        pinnedFocus,
        resultFocus,
        mixed,
        mixedLayout,
        detail,
        unstable,
        unqualified,
        group,
        details,
        indexedDetails,
    ];
}

export function verifyHeightSourceIsolation(
    api: Public.GridApi<Invoice>,
    source: Public.SourceRowAddress,
): void {
    api.resetRowHeights([source]);
    if ('kind' in source && source.kind === 'source') {
        // @ts-expect-error Height source coordinates do not widen legacy mutation addresses.
        const legacy: Public.RowAddress = source;
        void legacy;
    }
}

export function verifyHeightDiscrimination(params: Public.HeightParams<Invoice>): number {
    if (params.kind === 'data') {
        const row: Invoice = params.data;
        const address: Public.RowHeightAddress = params.address;
        void address;
        return row.amount + params.sourceIndex;
    }
    if (params.kind === 'pinned') {
        const row: Invoice = params.data;
        const address: Public.RegionRowAddress = params.address;
        // @ts-expect-error Region rows do not invent body source indices.
        const index: number = params.sourceIndex;
        void [address, index];
        return row.amount;
    }
    // @ts-expect-error Synthetic rows never masquerade as application data.
    const row: Invoice = params.data;
    // @ts-expect-error Synthetic rows have no source index.
    const index: number = params.sourceIndex;
    void [row, index];
    return params.node.displayIndex;
}

export const fullWidthRenderer: Public.FullWidthRenderer<Invoice> = (params) => {
    const api: Public.GridApi<Invoice> = params.api;
    const generation: number = params.mountGeneration;
    const address: Public.RowHeightAddress = params.address;
    void [api, generation, address];
    return {
        element: params.document.createElement('div'),
        update: (next): void => {
            next.api.ensureColumnVisible('amount');
        },
        destroy: (): void => {},
    };
};

export const legacyFullWidthCallback: NonNullable<
    Public.GridOptions<Invoice>['fullWidthRenderer']
> = (params: Readonly<Public.FullWidthParams<Invoice>>): Public.MountedRowContent<Invoice> => ({
    element: params.document.createElement('div'),
    destroy: (): void => {},
});

export const detailRenderer: Public.DetailRenderer<Invoice> = async (params) => {
    const signal: AbortSignal = params.signal;
    const unregister = params.registerChild({ destroy: (): void => {} });
    void signal;
    return { element: params.document.createElement('div'), destroy: unregister };
};

export function verifyRealCallbackSourceAddress(api: Public.GridApi<Invoice>): void {
    const address = { kind: 'source', sourceIndex: 3, dataEpoch: 'accepted:1' } as const;
    const params: Public.RealRowParams<Invoice> = {
        kind: 'data',
        address,
        data: { invoiceId: 'invoice-3', amount: 42 },
        sourceIndex: 3,
        dataVersion: 0,
    };
    // @ts-expect-error Epoch-qualified callback addresses do not widen editing operands.
    api.setFocusedCell({ row: address, colId: 'amount' });
    void params;
}

// @ts-expect-error Full-width factories stay synchronous; only detail may be async.
export const asyncFullWidth: Public.FullWidthRenderer<Invoice> = async (params) => ({
    element: params.document.createElement('div'),
    destroy: (): void => {},
});

export function verifyPivotAndSpans(
    node: Public.PivotResultNode,
    result: Public.RemotePivotResult,
    state: Public.PivotState,
    span: Public.CellSpan,
): void {
    // @ts-expect-error Pivot results expose values/keys, not T.
    const data: Invoice = node.data;
    // @ts-expect-error Pivot results have no source indices.
    const index: number = node.sourceIndex;
    const remote: Public.RemoteRowsResult<Invoice> = result;
    // @ts-expect-error A pivot response cannot also contain application rows.
    const mixed: Public.RemoteRowsResult<Invoice> = { ...result, rows: [] };
    // @ts-expect-error Compact wire nodes do not expose application data.
    const wireData: Invoice = result.nodes[0].data;
    // @ts-expect-error Pinned payloads do not belong to authored pivot state.
    const payload: Public.PivotState = { enabled: false, rows: [{ id: 'a', data: {} }] };
    if (state.enabled) {
        // @ts-expect-error Runtime limits are not serialized pivot state.
        const limit: number = state.pivotColumnLimit;
        // @ts-expect-error Authored measure collections are immutable.
        state.measures.push({ measureId: 'x', colId: 'amount', aggFunc: 'sum' });
        void limit;
    }
    // @ts-expect-error Span members cannot be retargeted by editing the snapshot.
    span.rows[0] = { rowId: 'different' };
    // @ts-expect-error Pivot results cannot be explicit span anchors.
    const anchor: Public.RealCellAddress = { row: node.address, colId: 'amount' };
    const rectangle: Public.CellSpan = {
        spanId: 'invoice-span',
        anchor: { row: { rowId: 'invoice-1' }, colId: 'amount' },
        rows: [{ rowId: 'invoice-1' }, { kind: 'source', sourceIndex: 2, dataEpoch: 'epoch-1' }],
        colIds: ['amount'],
    };
    void [data, index, remote, mixed, wireData, payload, anchor, rectangle];
}

export const pivotOptions: Public.PivotOptions = {
    pivotColumns: ['invoiceId'],
    rowGroupColumns: [],
    measures: [{ measureId: 'sum-amount', colId: 'amount', aggFunc: 'sum' }],
};
export const pinnedTotals: Public.PinnedTotalsOptions = { grand: 'bottom', placement: 'copy' };
