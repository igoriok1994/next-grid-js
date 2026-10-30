import type { RowSlot } from '../rendering/RowPool';

/** Pointer-only decoration, shared by every physical fragment of a logical row. */
export class RowHoverController {
    private hovered: RowSlot | null = null;

    constructor(
        private root: HTMLElement | null,
        private rows: ReadonlyMap<number, RowSlot> | null,
    ) {
        if (!root) throw new Error('Row hover requires a grid root');
        root.addEventListener('pointermove', this.onMove, { passive: true });
        root.addEventListener('pointerleave', this.clear);
    }

    private paint(row: RowSlot, active: boolean): void {
        row.element.classList.toggle('grid-row-hover', active);
        row.fragments?.start.classList.toggle('grid-row-hover', active);
        row.fragments?.end.classList.toggle('grid-row-hover', active);
    }

    readonly clear = (): void => {
        if (this.hovered) this.paint(this.hovered, false);
        this.hovered = null;
    };

    private readonly onMove = (event: PointerEvent): void => {
        const root = this.root;
        const ElementClass = root?.ownerDocument.defaultView?.Element;
        if (
            !ElementClass ||
            !(event.target instanceof ElementClass) ||
            event.pointerType === 'touch'
        )
            return;
        const element = event.target.closest<HTMLElement>('.grid-row');
        const row =
            element && element.closest('.grid-interaction-root') === root
                ? (this.rows?.get(Number(element.dataset.rowIndex)) ?? null)
                : null;
        if (row === this.hovered && (!row || row.element.classList.contains('grid-row-hover')))
            return;
        this.clear();
        this.hovered = row;
        if (row) this.paint(row, true);
    };

    destroy(): void {
        this.clear();
        this.root?.removeEventListener('pointermove', this.onMove);
        this.root?.removeEventListener('pointerleave', this.clear);
        this.root = null;
        this.rows = null;
    }
}
