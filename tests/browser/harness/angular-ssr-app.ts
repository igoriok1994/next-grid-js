import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import type { Grid } from 'next-grid-js/core';
import { angularCellRenderer, NextGrid } from 'next-grid-angular';

/**
 * The application `angular-ssr-server.ts` renders on the server and `angular-ssr-client.ts`
 * hydrates in the page (Angular plan A3): a grid with a component renderer next to static
 * content.
 */

export interface Row {
    id: string;
    name: string;
    score: number;
}

@Component({
    selector: 'ssr-badge',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `<b class="badge">{{ params.value }}</b>`,
})
class Badge {
    @Input() params!: { value: unknown };
}

@Component({
    selector: 'app-root',
    imports: [NextGrid],
    template: `<h1 id="title">Orders</h1>
        <next-grid
            style="height: 240px; width: 500px"
            [columnDefs]="columns"
            [rowData]="rows"
            [getRowId]="rowId"
            (gridReady)="grid = $event"
        />`,
})
export class App {
    readonly columns = [
        { colId: 'name', key: 'name' as const, name: 'Name' },
        {
            colId: 'score',
            key: 'score' as const,
            name: 'Score',
            cellRenderer: angularCellRenderer<Row>(Badge),
        },
    ];
    readonly rows: Row[] = Array.from({ length: 3 }, (_, index) => ({
        id: `r${index}`,
        name: `Name ${index}`,
        score: index * 10,
    }));
    readonly rowId = (row: Row): string => row.id;
    grid: Grid<Row> | null = null;
}
