import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
    Input,
    NgZone,
    type OnDestroy,
} from '@angular/core';
import { Grid, type ColumnDef } from 'next-grid-js/core';

/**
 * A0 toolchain stub: the smallest component that creates a grid, so the build, the packing and
 * the linking can be checked. A1 replaces it with the full component.
 */
@Component({
    selector: 'next-grid',
    standalone: true,
    template: '',
    styles: [':host { display: block; }'],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NextGrid<T extends object = object> implements OnDestroy {
    @Input() columnDefs: ColumnDef<T>[] = [];
    @Input() rowData: T[] = [];

    /** The grid; `null` until it is created after the first render. */
    grid: Grid<T> | null = null;

    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private readonly zone = inject(NgZone);
    private destroyed = false;

    constructor() {
        afterNextRender(() => {
            if (this.destroyed) return;
            this.grid = this.zone.runOutsideAngular(
                () =>
                    new Grid<T>({
                        container: this.host.nativeElement,
                        columnDefs: this.columnDefs,
                        rowData: this.rowData,
                    } as never),
            );
        });
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        this.grid?.destroy();
        this.grid = null;
    }
}
