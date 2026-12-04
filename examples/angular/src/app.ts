import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    Injectable,
    Input,
    signal,
} from '@angular/core';
import type { CellRendererParams, ColumnDef, Grid, SortChangedEvent } from 'next-grid-js/core';
import {
    angularCellEditor,
    angularCellRenderer,
    NextGrid,
    type AngularCellEditorParams,
} from 'next-grid-angular';

// A small Angular application with next-grid-angular: inputs, an output, the grid API, a
// component renderer that reads a service of the application and a component editor.

interface Order {
    id: string;
    customer: string;
    status: string;
    total: number;
}

const STATUSES = ['Paid', 'Pending', 'Refunded'];

const orders = (seed: number): Order[] =>
    Array.from({ length: 200 }, (_, index) => ({
        id: `o${index + 1}`,
        customer: `Customer ${((index * 7 + seed) % 40) + 1}`,
        status: STATUSES[(index + seed) % 3]!,
        total: ((index * 37 + seed * 11) % 900) + 100,
    }));

/** Provided by the application component: renderers get it from the components around the grid. */
@Injectable()
class Accent {
    readonly color = signal('#2563eb');

    toggle(): void {
        this.color.update((color) => (color === '#2563eb' ? '#16a34a' : '#2563eb'));
    }
}

/** A cell renderer: the renderer parameters arrive as the `params` input. */
@Component({
    selector: 'order-status',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<span class="status" [style.color]="accent.color()">{{ params.value }}</span>`,
})
class StatusComponent {
    @Input({ required: true }) params!: CellRendererParams<Order>;
    readonly accent = inject(Accent);
}

/** A cell editor: `setValue` reports the value, `commit` ends the edit. */
@Component({
    selector: 'order-status-editor',
    template: `<select aria-label="Status" (change)="choose($any($event.target).value)">
        @for (status of statuses; track status) {
            <option [value]="status" [selected]="status === params.value">{{ status }}</option>
        }
    </select>`,
})
class StatusEditorComponent {
    @Input({ required: true }) params!: AngularCellEditorParams<Order>;
    readonly statuses = STATUSES;

    choose(status: string): void {
        this.params.setValue(status);
        this.params.commit();
    }
}

// Defined once: the same definition objects keep their columns when the list changes.
const base: ColumnDef<Order>[] = [
    { colId: 'id', key: 'id', name: 'Order', width: 90, isSortable: true },
    { colId: 'customer', key: 'customer', name: 'Customer', width: 180, isSortable: true },
    {
        colId: 'status',
        key: 'status',
        name: 'Status',
        width: 140,
        isEditable: true,
        cellRenderer: angularCellRenderer<Order>(StatusComponent),
        cellEditor: angularCellEditor<Order>(StatusEditorComponent),
    },
];
const total: ColumnDef<Order> = {
    colId: 'total',
    key: 'total',
    name: 'Total',
    width: 120,
    isSortable: true,
};

@Component({
    selector: 'app-root',
    imports: [NextGrid],
    providers: [Accent],
    template: `
        <div class="toolbar">
            <button type="button" (click)="showTotal.set(!showTotal())">
                {{ showTotal() ? 'Remove Total column' : 'Add Total column' }}
            </button>
            <button type="button" (click)="newRows()">New rows</button>
            <button type="button" (click)="accent.toggle()">Change accent</button>
            <button type="button" (click)="sortByCustomer()">Sort by customer</button>
        </div>
        <next-grid
            style="height: 420px; margin-top: 8px"
            [columnDefs]="columnDefs()"
            [rowData]="rows()"
            [getRowId]="rowId"
            (sortChanged)="onSort($event)"
            (gridReady)="grid = $event"
        />
        <ul aria-label="Events">
            @for (item of events(); track $index) {
                <li>{{ item }}</li>
            }
        </ul>
    `,
})
export class App {
    readonly accent = inject(Accent);
    readonly rows = signal(orders(1));
    readonly showTotal = signal(true);
    readonly columnDefs = computed(() => (this.showTotal() ? [...base, total] : base));
    readonly events = signal<string[]>([]);
    readonly rowId = (row: Order): string => row.id;
    /** Set by `(gridReady)`: the grid is created after the first render. */
    grid: Grid<Order> | null = null;

    newRows(): void {
        this.rows.set(orders(Math.floor(Math.random() * 100)));
    }

    sortByCustomer(): void {
        this.grid?.setSortModel([{ colId: 'customer', direction: 'asc' }]);
    }

    onSort(event: SortChangedEvent): void {
        const sort = event.sort.map((item) => `${item.colId} ${item.direction}`).join(', ');
        this.events.update((events) => [`sortChanged: ${sort || 'none'}`, ...events].slice(0, 5));
    }
}
