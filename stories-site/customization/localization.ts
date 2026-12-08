import { Grid } from 'next-grid-js';
import type { GridLocaleTextOption } from 'next-grid-js';
import { ru } from 'next-grid-js/locale/ru';
import { orders, type Order } from '../data';
import type { ExampleHost } from '../story';

export interface LocalizationArgs {
    language: 'English' | 'Russian' | 'German (partial)';
}

// Every text the grid shows comes from the locale: footer, menus, announcements, errors.
const locales: Record<LocalizationArgs['language'], GridLocaleTextOption | undefined> = {
    English: undefined,
    // A complete dictionary from the package.
    Russian: ru,
    // A partial one: missing keys stay English. Values are strings, templates or functions.
    'German (partial)': {
        footerPageOf: 'Seite {page} von {pageCount}',
        footerRowRange: 'Zeilen {first}–{last} von {total}',
        footerRowsPerPage: 'Zeilen pro Seite',
        columnMenuSortAscending: 'Aufsteigend sortieren',
        columnMenuSortDescending: 'Absteigend sortieren',
    },
};

const headers: Record<LocalizationArgs['language'], readonly string[]> = {
    English: ['Order', 'Customer', 'Total', 'Status'],
    Russian: ['Заказ', 'Клиент', 'Сумма', 'Статус'],
    'German (partial)': ['Bestellung', 'Kunde', 'Summe', 'Status'],
};

export function localization({ container }: ExampleHost, args: LocalizationArgs): Grid<Order> {
    const [id, customer, total, status] = headers[args.language];
    return new Grid<Order>({
        container,
        ariaLabel: 'Orders',
        localeText: locales[args.language],
        rowData: [...orders],
        getRowId: (order) => order.id,
        defaultColDef: { isSortable: true },
        columnDefs: [
            { key: 'id', name: id, width: 130 },
            { key: 'customer', name: customer, width: 180 },
            { key: 'total', name: total, width: 110, cellDataType: 'number' },
            { key: 'status', name: status, width: 110 },
        ],
        initialState: { version: 5, pagination: { enabled: true, page: 0, pageSize: 25 } },
    });
}
