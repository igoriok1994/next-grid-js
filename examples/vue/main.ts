import {
    computed,
    createApp,
    defineComponent,
    h,
    inject,
    provide,
    ref,
    shallowRef,
    type PropType,
    type VNode,
} from 'vue';
import type { CellRendererParams, ColumnDef, Grid } from 'next-grid-js/core';
import { NextGrid, vueCellEditor, vueCellRenderer, type VueCellEditorParams } from 'next-grid-vue';
import 'next-grid-js/styles.css';

// A small Vue application with next-grid-vue. Render functions keep the example free of a build
// plugin; single-file components work the same way.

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

/** A cell renderer: the renderer parameters arrive as the `params` prop. */
const Status = defineComponent({
    props: { params: { type: Object as PropType<CellRendererParams<Order>>, required: true } },
    setup(props) {
        // Provided by the application: renderers live inside its component tree.
        const accent = inject('accent', ref('#2563eb'));
        return (): VNode =>
            h(
                'span',
                { class: 'status', style: { color: accent.value } },
                String(props.params.value),
            );
    },
});

/** A cell editor: `setValue` reports the value, `commit` ends the edit. */
const StatusEditor = defineComponent({
    props: { params: { type: Object as PropType<VueCellEditorParams<Order>>, required: true } },
    setup(props) {
        return (): VNode =>
            h(
                'select',
                {
                    'aria-label': 'Status',
                    value: String(props.params.value),
                    onChange: (event: Event) => {
                        props.params.setValue((event.target as HTMLSelectElement).value);
                        props.params.commit();
                    },
                },
                STATUSES.map((status) => h('option', { value: status }, status)),
            );
    },
});

// Defined once: the same definition objects keep their columns across renders.
const status = vueCellRenderer<Order>(Status);
const statusEditor = vueCellEditor<Order>(StatusEditor);

const base: ColumnDef<Order>[] = [
    { colId: 'id', key: 'id', name: 'Order', width: 90, isSortable: true },
    { colId: 'customer', key: 'customer', name: 'Customer', width: 180, isSortable: true },
    {
        colId: 'status',
        key: 'status',
        name: 'Status',
        width: 140,
        isEditable: true,
        cellRenderer: status,
        cellEditor: statusEditor,
    },
];
const total: ColumnDef<Order> = {
    colId: 'total',
    key: 'total',
    name: 'Total',
    width: 120,
    isSortable: true,
};

const App = defineComponent({
    setup() {
        // A shallow ref: the grid gets plain row objects, not reactive proxies.
        const rows = shallowRef(orders(1));
        const showTotal = ref(true);
        const accent = ref('#2563eb');
        provide('accent', accent);
        const events = ref<string[]>([]);
        const grid = ref<{ grid: Grid<Order> | null } | null>(null);
        const columnDefs = computed(() => (showTotal.value ? [...base, total] : base));
        const button = (label: string, onClick: () => void): VNode =>
            h('button', { type: 'button', onClick }, label);
        return (): VNode =>
            h('div', [
                h('div', { class: 'toolbar' }, [
                    button(showTotal.value ? 'Remove Total column' : 'Add Total column', () => {
                        showTotal.value = !showTotal.value;
                    }),
                    button('New rows', () => {
                        rows.value = orders(Math.floor(Math.random() * 100));
                    }),
                    button('Change accent', () => {
                        accent.value = accent.value === '#2563eb' ? '#16a34a' : '#2563eb';
                    }),
                    button('Sort by customer', () =>
                        grid.value?.grid?.setSortModel([{ colId: 'customer', direction: 'asc' }]),
                    ),
                ]),
                h(NextGrid as never, {
                    ref: grid,
                    style: { height: '420px', marginTop: '8px' },
                    columnDefs: columnDefs.value,
                    rowData: rows.value,
                    getRowId: (row: Order) => row.id,
                    onSortChanged: (event: { sort: { colId: string; direction: string }[] }) => {
                        events.value = [
                            `sortChanged: ${event.sort.map((item) => `${item.colId} ${item.direction}`).join(', ') || 'none'}`,
                            ...events.value,
                        ].slice(0, 5);
                    },
                }),
                h(
                    'ul',
                    { 'aria-label': 'Events' },
                    events.value.map((item) => h('li', item)),
                ),
            ]);
    },
});

createApp(App).mount('#app');
