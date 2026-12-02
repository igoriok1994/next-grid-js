import 'next-grid-js/styles.css';
import { Grid } from 'next-grid-js';
import type { GridRenderDiagnostics } from 'next-grid-js';

const query = new URLSearchParams(location.search);
export const rowHeight = Number(query.get('height') ?? 13.5);
export const frames: Readonly<GridRenderDiagnostics>[] = [];
export const grid = new Grid({
    container: document.querySelector<HTMLElement>('#grid')!,
    rowHeight,
    direction: query.get('direction') === 'rtl' ? 'rtl' : 'ltr',
    rowData: Array.from({ length: 1000 }, (_, id) => ({
        id,
        value: id * 10,
        extra: `Extra ${id}`,
        note: `Note ${id}`,
    })),
    getRowId: (row): string => String(row.id),
    columnDefs: [
        { key: 'id', width: 80, pinned: 'start' },
        { key: 'value', width: 180, isEditable: true },
        { key: 'extra', width: 600 },
        { key: 'note', width: 80, pinned: 'end' },
    ],
    rowSelection: false,
    cellSelection: { mode: 'range' },
    fill: {},
    diagnostics: { onFrame: (frame): number => frames.push(frame) },
});
window.addEventListener('pagehide', () => grid.destroy(), { once: true });
