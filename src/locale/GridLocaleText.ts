/**
 * The UI and ARIA texts of the grid and their parameters. Keys are part of the public contract:
 * adding a key is not breaking, renaming or removing one is.
 */
export interface GridLocaleParams {
    // Overlays and placeholders.
    overlayError: Record<never, never>;
    overlayLoading: Record<never, never>;
    overlayProcessing: Record<never, never>;
    overlayEmpty: Record<never, never>;
    overlayNoMatch: Record<never, never>;
    overlayRowHeightsError: Record<never, never>;
    cellLoading: Record<never, never>;
    cellLoadError: Record<never, never>;
    detailLoading: Record<never, never>;
    detailLoadError: Record<never, never>;
    rowContentError: Record<never, never>;
    // Footer.
    footerFirstPage: Record<never, never>;
    footerPreviousPage: Record<never, never>;
    footerNextPage: Record<never, never>;
    footerLastPage: Record<never, never>;
    footerRowsPerPage: Record<never, never>;
    footerPageOf: { readonly page: number; readonly pageCount: number };
    footerPageOfAbout: { readonly page: number; readonly pageCount: number };
    footerNoRows: Record<never, never>;
    footerRowRange: { readonly first: number; readonly last: number; readonly total: number };
    footerRowRangeAbout: {
        readonly first: number;
        readonly last: number;
        readonly total: number;
    };
    footerUnpinAllColumns: Record<never, never>;
    footerClearPinnedRows: Record<never, never>;
    // Export (ExportModule).
    exportButton: Record<never, never>;
    exportLoadedRowsButton: Record<never, never>;
    exportFormatButton: { readonly format: string };
    exportLoadedRowsFormatButton: { readonly format: string };
    exportFormatList: Record<never, never>;
    exportFormatCsv: Record<never, never>;
    exportFormatJson: Record<never, never>;
    exportFormatMarkdown: Record<never, never>;
    exportFormatExcel: Record<never, never>;
    exportMenuItem: { readonly format: string };
    exportLoadedRowsMenuItem: { readonly format: string };
    // Column menu.
    columnMenuSortAscending: Record<never, never>;
    columnMenuSortDescending: Record<never, never>;
    columnMenuClearSort: Record<never, never>;
    columnMenuHideColumn: Record<never, never>;
    columnMenuShowAllColumns: Record<never, never>;
    columnMenuPinStart: Record<never, never>;
    columnMenuPinEnd: Record<never, never>;
    columnMenuUnpin: Record<never, never>;
    columnMenuAutosizeColumn: Record<never, never>;
    columnMenuFitColumns: Record<never, never>;
    // Body menu (ClipboardModule).
    bodyMenuCopyCell: Record<never, never>;
    bodyMenuCopySelection: Record<never, never>;
    bodyMenuCopyRow: Record<never, never>;
    bodyMenuCopyWithHeaders: Record<never, never>;
    bodyMenuPaste: Record<never, never>;
    // Clipboard feedback (ClipboardModule).
    clipboardCopied: Record<never, never>;
    clipboardCut: Record<never, never>;
    clipboardPasted: Record<never, never>;
    clipboardCopiedCells: { readonly count: number };
    clipboardCutCells: { readonly count: number };
    clipboardPastedCells: { readonly count: number };
    clipboardPasteRejected: { readonly reason: string };
    clipboardPasteStale: Record<never, never>;
    clipboardReadBlocked: { readonly shortcut: string };
    clipboardWriteBlocked: { readonly shortcut: string };
    // Editing.
    fillHandle: Record<never, never>;
    editorTrue: Record<never, never>;
    editorFalse: Record<never, never>;
    // Labels shown as cell values and column names.
    valueGrandTotal: Record<never, never>;
    valueGroupTotal: { readonly label: string };
    valueBlank: Record<never, never>;
    pivotRowTotal: Record<never, never>;
    pivotTotalsGroup: Record<never, never>;
    columnGroup: Record<never, never>;
    columnRowSelection: Record<never, never>;
    // Refusal reasons shown to the user. The API keeps the English reason.
    reasonRowUnavailable: Record<never, never>;
    reasonIdentityUnavailable: Record<never, never>;
    reasonReadOnly: Record<never, never>;
    reasonExpectedValue: { readonly type: string };
    reasonPinnedReadOnly: Record<never, never>;
    reasonPivotReadOnly: Record<never, never>;
    reasonHierarchyUtilityReadOnly: Record<never, never>;
    reasonFillSourceUnavailable: Record<never, never>;
    // Accessible names.
    ariaGrid: Record<never, never>;
    ariaCellActions: Record<never, never>;
    ariaColumnMenu: { readonly column: string };
    ariaResizeColumn: { readonly column: string };
    ariaMoveColumn: { readonly column: string };
    ariaSelectAllLoaded: Record<never, never>;
    ariaSelectAllFiltered: Record<never, never>;
    ariaSelectRow: { readonly rowId: string };
    ariaUnavailableRow: Record<never, never>;
    ariaExpandGroup: { readonly label: string };
    ariaCollapseGroup: { readonly label: string };
    ariaDetailsForRow: { readonly row: number };
    ariaContentForRow: { readonly row: number };
    ariaExpandDetails: { readonly row: number };
    ariaCollapseDetails: { readonly row: number };
}

export type GridLocaleKey = keyof GridLocaleParams;

/** A text: a string, a template with `{param}` placeholders, or a function of the parameters. */
export type GridLocaleValue<P> = string | ((params: Readonly<P>) => string);

/** A complete dictionary. A partial one is `Partial<GridLocaleText>`. */
export type GridLocaleText = {
    readonly [K in GridLocaleKey]: GridLocaleValue<GridLocaleParams[K]>;
};

/** A resolver for the application's own i18n library. `undefined` falls back to English. */
export type GridLocaleResolver = <K extends GridLocaleKey>(
    key: K,
    params: Readonly<GridLocaleParams[K]>,
) => string | undefined;

/** The `localeText` option. */
export type GridLocaleTextOption = Readonly<Partial<GridLocaleText>> | GridLocaleResolver;
