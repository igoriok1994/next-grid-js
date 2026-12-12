import type { Meta, StoryObj } from '@storybook/html-vite';
import {
    createContext,
    createElement,
    useContext,
    useMemo,
    useRef,
    useState,
    type ReactElement,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
    NextGrid,
    reactCellEditor,
    reactCellRenderer,
    type CellEditorProps,
    type CellRendererProps,
} from 'next-grid-react';
import type { ColumnDef, Grid, GridDensity, GridTheme } from '../src';
import { registerStoryCleanup } from './lifecycle';

/** The React adapter (`next-grid-react`) in a small React application. */
const meta: Meta = { title: 'Adapters/React' };
export default meta;
type Story = StoryObj;

interface Order {
    id: string;
    customer: string;
    status: 'Paid' | 'Pending' | 'Refunded';
    total: number;
}

const STATUSES = ['Paid', 'Pending', 'Refunded'] as const;

const orders = (count: number, seed: number): Order[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `o${index + 1}`,
        customer: `Customer ${((index * 7 + seed) % 40) + 1}`,
        status: STATUSES[(index + seed) % 3]!,
        total: ((index * 37 + seed * 11) % 900) + 100,
    }));

/** Application context that the cell components read through the portal. */
const Accent = createContext('#2563eb');

function Status({ value }: CellRendererProps<Order>): ReactElement {
    const accent = useContext(Accent);
    return createElement(
        'span',
        {
            style: {
                padding: '0 8px',
                borderRadius: 10,
                border: `1px solid ${accent}`,
                color: value === 'Refunded' ? '#b91c1c' : accent,
            },
        },
        String(value),
    );
}

function StatusEditor({ value, setValue, commit, cancel }: CellEditorProps<Order>): ReactElement {
    return createElement(
        'select',
        {
            defaultValue: String(value),
            'aria-label': 'Status',
            onChange: (event: { target: { value: string } }) => {
                setValue(event.target.value);
                commit();
            },
            onKeyDown: (event: { key: string }) => {
                if (event.key === 'Escape') cancel();
            },
        },
        STATUSES.map((status) => createElement('option', { key: status, value: status }, status)),
    );
}

function button(label: string, onClick: () => void): ReactElement {
    return createElement('button', { type: 'button', onClick }, label);
}

function OrdersApp(): ReactElement {
    const [rows, setRows] = useState(() => orders(200, 1));
    const [showTotal, setShowTotal] = useState(true);
    const [theme, setTheme] = useState<GridTheme>('auto');
    const [density, setDensity] = useState<GridDensity>('default');
    const [accent, setAccent] = useState('#2563eb');
    const [generation, setGeneration] = useState(0);
    const [log, setLog] = useState<string[]>([]);
    const grid = useRef<Grid<Order>>(null);
    // Memoized definitions: a render that changes nothing else keeps every column.
    const columnDefs = useMemo<ColumnDef<Order>[]>(
        () => [
            { colId: 'id', key: 'id', name: 'Order', width: 90, isSortable: true },
            { colId: 'customer', key: 'customer', name: 'Customer', width: 180, isSortable: true },
            {
                colId: 'status',
                key: 'status',
                name: 'Status',
                width: 140,
                isEditable: true,
                cellRenderer: reactCellRenderer(Status),
                cellEditor: reactCellEditor(StatusEditor),
            },
            ...(showTotal
                ? [
                      {
                          colId: 'total',
                          key: 'total',
                          name: 'Total',
                          width: 120,
                          cellDataType: 'number',
                          isSortable: true,
                      } as ColumnDef<Order>,
                  ]
                : []),
        ],
        [showTotal],
    );
    const note = (text: string): void => setLog((items) => [text, ...items].slice(0, 5));
    return createElement(
        Accent.Provider,
        { value: accent },
        createElement(
            'div',
            { className: 'next-grid-story-toolbar' },
            button(showTotal ? 'Remove Total column' : 'Add Total column', () =>
                setShowTotal((value) => !value),
            ),
            button('New rows', () => setRows(orders(200, Math.floor(Math.random() * 100)))),
            button(`Theme: ${theme}`, () =>
                setTheme((value) =>
                    value === 'auto' ? 'dark' : value === 'dark' ? 'light' : 'auto',
                ),
            ),
            // The adapter applies a changed density on the live grid; nothing is remounted.
            button(`Density: ${density}`, () =>
                setDensity((value) => (value === 'default' ? 'compact' : 'default')),
            ),
            button('Change accent (context)', () =>
                setAccent((value) => (value === '#2563eb' ? '#16a34a' : '#2563eb')),
            ),
            button('Sort by total (ref)', () =>
                grid.current?.setSortModel(
                    showTotal ? [{ colId: 'total', direction: 'desc' }] : [],
                ),
            ),
            button('Remount (new key)', () => setGeneration((value) => value + 1)),
        ),
        createElement(NextGrid<Order>, {
            key: generation,
            ref: grid,
            style: { height: 420, marginTop: 8 },
            columnDefs,
            rowData: rows,
            getRowId: (row) => row.id,
            theme,
            density,
            onSortChanged: (event) =>
                note(
                    `sortChanged: ${event.sort.map((item) => `${item.colId} ${item.direction}`).join(', ') || 'none'}`,
                ),
            onColumnStateChanged: () => note('columnStateChanged'),
        }),
        createElement(
            'ul',
            { 'aria-label': 'Events', style: { fontSize: 12 } },
            log.map((item, index) => createElement('li', { key: index }, item)),
        ),
    );
}

export const ComponentRenderers: Story = {
    name: 'Components, props and ref',
    render: () => {
        const element = document.createElement('div');
        element.className = 'next-grid-showcase-story';
        const root = createRoot(element);
        root.render(createElement(OrdersApp));
        registerStoryCleanup(() => root.unmount());
        return element;
    },
};
