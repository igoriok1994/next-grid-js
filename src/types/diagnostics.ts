export interface IndexRange {
    first: number;
    last: number;
}

export interface ViewportSnapshot {
    scrollTop: number;
    scrollLeft: number;
    width: number;
    height: number;
}

export interface VerticalScrollState {
    logicalScrollTop: number;
    physicalScrollTop: number;
}

export interface GridRenderWrites {
    canvasHeight: number;
    headerOffset: number;
    rowLayout: number;
    cellLayout: number;
    cellContent: number;
    headerBindings: number;
}

export interface GridDomDiagnostics {
    allocatedRows: number;
    allocatedCells: number;
    allocatedHeaders: number;
    allocatedHeaderGroups?: number;
    activeHeaderGroups?: number;
    activeRows: number;
    activeCells: number;
    activeHeaders: number;
}

export interface GridRenderDiagnostics {
    frame: number;
    viewport: ViewportSnapshot;
    rowRange: IndexRange;
    columnRange: IndexRange;
    dom: GridDomDiagnostics;
    writes: GridRenderWrites;
    renderDurationMs: number;
}

export interface GridDiagnosticsOptions {
    onFrame(diagnostics: Readonly<GridRenderDiagnostics>): void;
}
