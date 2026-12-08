import type { ColumnModel, NormalizedColumn } from '../model/ColumnModel';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { ProjectedSpan, SpanProjection } from '../model/SpanIndex';
import type { RowSurface } from './RowPool';

export interface RowBinding<T extends object> {
    readonly column: Readonly<NormalizedColumn<T>>;
    readonly columnIndex: number;
    readonly visualIndex: number;
    readonly logicalIndex: number;
    readonly surface: RowSurface;
    readonly left: number;
    readonly span?: Readonly<ProjectedSpan>;
}

/** Single-row scratch space. RowRenderer owns all underlying cell slots. */
export class SpanCellBinding<T extends object> {
    readonly bindings: RowBinding<T>[] = [];
    readonly desired = new Set<number>();
    private readonly anchors = new WeakMap<Readonly<ProjectedSpan>, RowBinding<T>>();
    private readonly columns: ColumnModel<T>;

    constructor(columns: ColumnModel<T>) {
        this.columns = columns;
    }

    prepare(
        projection: Readonly<SpanProjection>,
        displayIndex: number,
        ordinary: readonly RowBinding<T>[],
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        centerCanvasWidth: number,
        anchorOnly = false,
    ): void {
        this.clear();
        let previous: Readonly<ProjectedSpan> | undefined;
        for (const binding of ordinary) {
            const span = projection.getSpanForCell(displayIndex, binding.column.colId);
            if (span && span.displayIndex !== displayIndex) continue;
            if (anchorOnly && !span) continue;
            if (span && span === previous) continue;
            previous = span;
            const next = span ? this.anchor(span, layout, centerCanvasWidth, binding) : binding;
            this.bindings.push(next);
            this.desired.add(next.columnIndex);
        }
    }

    clear(): void {
        this.bindings.length = 0;
        this.desired.clear();
    }

    private anchor(
        span: Readonly<ProjectedSpan>,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        centerCanvasWidth: number,
        intersection: RowBinding<T>,
    ): RowBinding<T> {
        const partition = layout[span.partition];
        const column = partition.columns[span.firstColumn];
        const left =
            layout.context.direction === 'ltr'
                ? span.logicalStart
                : (span.partition === 'center' ? centerCanvasWidth : partition.totalWidth) -
                  span.logicalEnd;
        const logicalIndex =
            intersection.logicalIndex - intersection.visualIndex + span.firstColumn;
        const cached = this.anchors.get(span);
        if (
            cached?.column === column &&
            cached.left === left &&
            cached.logicalIndex === logicalIndex
        )
            return cached;
        const columnIndex = this.columns.getRenderIndex(column.colId);
        if (columnIndex === undefined) throw new Error(`Missing span anchor "${column.colId}"`);
        const anchor = {
            column,
            columnIndex,
            visualIndex: span.firstColumn,
            logicalIndex,
            surface: span.partition,
            left,
            span,
        };
        this.anchors.set(span, anchor);
        return anchor;
    }
}
