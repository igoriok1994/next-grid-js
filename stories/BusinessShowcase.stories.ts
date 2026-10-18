import type { Meta, StoryObj } from '@storybook/html-vite';
import type { ColumnDef } from '../src';
import {
    badge,
    bar,
    choices,
    choiceValidation,
    closeTicket,
    dateEditor,
    dateText,
    day,
    departments,
    flag,
    id,
    label,
    money,
    numberEditor,
    numeric,
    palette,
    people,
    percentage,
    person,
    rangeEditor,
    renderShowcase,
} from './showcase/common';

const meta: Meta = { title: 'Grid/Showcase' };
export default meta;
type Story = StoryObj;
const count = 80;

interface Order {
    id: string;
    customer: string;
    item: string;
    quantity: number;
    price: number;
    discount: number;
    payment: string;
    delivery: string;
}
const payments = ['Pending', 'Paid', 'Refunded'];
const deliveries = ['Processing', 'Shipped', 'Delivered'];
function orderRows(): Order[] {
    const customers = ['Northstar Studio', 'Acme Commerce', 'Evergreen Works', 'Meridian Labs'];
    const items = ['Ergonomic chair', 'Standing desk', 'Monitor arm', 'Desk lamp'];
    return Array.from(
        { length: count },
        (_, i): Order => ({
            id: id('ORD', i),
            customer: customers[i % 4],
            item: items[i % 4],
            quantity: i === 0 ? 2 : 1 + (i % 8),
            price: i === 0 ? 149.5 : 39.5 + (i % 10) * 25,
            discount: i === 0 ? 10 : (i % 4) * 5,
            payment: payments[i % 3],
            delivery: deliveries[i % 3],
        }),
    );
}
function renderOrders(): HTMLElement {
    const columns: ColumnDef<Order>[] = [
        { key: 'customer', name: 'Customer', width: 200, pinned: 'start', cellRenderer: label() },
        { key: 'item', name: 'Item', width: 180, minWidth: 180, flex: 1 },
        {
            key: 'quantity',
            name: 'Qty',
            width: 90,
            cellDataType: 'number',
            isEditable: true,
            cellEditor: numberEditor('Quantity'),
            valueValidator: numeric('Quantity', 1, 1000, true),
        },
        {
            key: 'price',
            name: 'Unit price',
            width: 120,
            cellDataType: 'number',
            isEditable: true,
            formatter: ({ value }): string => money(value),
            cellEditor: numberEditor('Unit price', '$'),
            valueValidator: numeric('Unit price', 0, 1_000_000),
        },
        {
            key: 'discount',
            name: 'Discount',
            width: 110,
            cellDataType: 'number',
            isEditable: true,
            formatter: ({ value }): string => percentage(value),
            cellEditor: numberEditor('Discount'),
            valueValidator: numeric('Discount', 0, 100),
        },
        {
            key: 'payment',
            name: 'Payment',
            width: 120,
            isEditable: true,
            cellRenderer: badge(),
            cellEditor: choices(payments),
            valueValidator: choiceValidation(payments),
        },
        {
            key: 'delivery',
            name: 'Delivery',
            width: 140,
            isEditable: true,
            cellRenderer: badge(),
            cellEditor: choices(deliveries),
            valueValidator: choiceValidation(deliveries),
        },
        {
            colId: 'total',
            name: 'Total',
            width: 130,
            cellDataType: 'number',
            valueGetter: ({ data }): number =>
                data.quantity * data.price * (1 - data.discount / 100),
            formatter: ({ value }): string => money(value),
        },
    ];
    return renderShowcase({
        title: 'Orders',
        noun: 'orders',
        rows: orderRows,
        columns: () => columns,
        filter: { key: 'payment', label: 'Payment', values: payments },
    });
}

interface Ticket {
    id: string;
    subject: string;
    priority: string;
    assignee: string;
    status: string;
    due: Date;
    opened: Date;
}
const priorities = ['Critical', 'High', 'Normal', 'Low'];
const ticketStatuses = ['Open', 'In review', 'Closed'];
const snapshot = Date.UTC(2026, 9, 18, 12);
function ticketRows(): Ticket[] {
    const subjects = [
        'Export job stuck',
        'Invoice mismatch',
        'Login assistance',
        'Workspace access',
    ];
    return Array.from(
        { length: count },
        (_, i): Ticket => ({
            id: id('TKT', i),
            subject: `${subjects[i % 4]}${i < 4 ? '' : ` / ${1 + Math.floor(i / 4)}`}`,
            priority: priorities[i % 4],
            assignee: people[i % 5],
            status: i === 0 ? 'Open' : ticketStatuses[i % 3],
            due: new Date(snapshot + (i === 0 ? -45 : 30 + i * 12) * 60_000),
            opened: new Date(snapshot - (90 + i * 30) * 60_000),
        }),
    );
}
function sla(value: unknown): string {
    if (!(value instanceof Date)) return 'Closed';
    const minutes = Math.round((value.getTime() - snapshot) / 60_000);
    const duration = Math.abs(minutes);
    const text =
        duration >= 60 ? `${Math.floor(duration / 60)}h ${duration % 60}m` : `${duration}m`;
    return minutes < 0 ? `${text} overdue` : text;
}
function renderSupport(): HTMLElement {
    return renderShowcase<Ticket>({
        title: 'Support queue',
        noun: 'tickets',
        rows: ticketRows,
        snapshot: 'Snapshot: 18 Oct 2026, 12:00 UTC',
        filter: { key: 'priority', label: 'Priority', values: priorities },
        columns: (notify) => [
            { key: 'subject', name: 'Ticket', width: 240, pinned: 'start', cellRenderer: label() },
            {
                key: 'priority',
                name: 'Priority',
                width: 110,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(priorities),
                valueValidator: choiceValidation(priorities),
            },
            {
                key: 'assignee',
                name: 'Assignee',
                width: 170,
                minWidth: 170,
                flex: 1,
                isEditable: true,
                cellRenderer: person(),
                cellEditor: choices(people),
                valueValidator: choiceValidation(people),
            },
            {
                key: 'status',
                name: 'Status',
                width: 130,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(ticketStatuses),
                valueValidator: choiceValidation(ticketStatuses),
            },
            {
                colId: 'sla',
                name: 'SLA',
                width: 140,
                cellDataType: 'dateTime',
                valueGetter: ({ data }): Date | null =>
                    data.status === 'Closed' ? null : data.due,
                formatter: ({ value }): string => sla(value),
                cellRenderer: badge((p) =>
                    p.value instanceof Date
                        ? p.value.getTime() < snapshot
                            ? 'rose'
                            : p.value.getTime() - snapshot < 7_200_000
                              ? 'amber'
                              : 'green'
                        : 'neutral',
                ),
            },
            {
                key: 'opened',
                name: 'Opened',
                width: 150,
                cellDataType: 'dateTime',
                formatter: ({ value }): string =>
                    value instanceof Date
                        ? `${value.toISOString().slice(5, 10)} ${value.toISOString().slice(11, 16)} UTC`
                        : '',
            },
            {
                colId: 'action',
                name: 'Action',
                width: 100,
                isSortable: false,
                isFilterable: false,
                valueGetter: ({ data }): string => data.status,
                cellRenderer: closeTicket(notify),
            },
        ],
    });
}

interface Member {
    id: string;
    name: string;
    department: string;
    role: string;
    capacity: number;
    allocated: number;
    rate: number;
}
function memberRows(): Member[] {
    const roles = [
        'Principal engineer',
        'Brand designer',
        'Account manager',
        'People partner',
        'Finance analyst',
    ];
    return Array.from(
        { length: count },
        (_, i): Member => ({
            id: id('EMP', i),
            name: people[i % 5],
            department: departments[i % 5],
            role: roles[i % 5],
            capacity: i === 0 ? 40 : [40, 32, 24, 40][i % 4],
            allocated: i === 0 ? 48 : 12 + (i % 65),
            rate: 65 + (i % 12) * 5,
        }),
    );
}
function renderTeam(): HTMLElement {
    const columns: ColumnDef<Member>[] = [
        {
            key: 'name',
            name: 'Team member',
            width: 220,
            pinned: 'start',
            cellRenderer: person(true),
        },
        {
            key: 'department',
            name: 'Department',
            width: 140,
            isEditable: true,
            cellRenderer: badge(),
            cellEditor: choices(departments),
            valueValidator: choiceValidation(departments),
        },
        { key: 'role', name: 'Role', width: 200, minWidth: 170, flex: 1 },
        {
            key: 'capacity',
            name: 'Capacity h',
            width: 110,
            cellDataType: 'number',
            isEditable: true,
            cellEditor: numberEditor('Capacity'),
            valueValidator: numeric('Capacity', 8, 80),
        },
        {
            key: 'allocated',
            name: 'Allocated h',
            width: 110,
            cellDataType: 'number',
            isEditable: true,
            cellEditor: numberEditor('Allocated hours'),
            valueValidator: numeric('Allocated hours', 0, 80),
        },
        {
            colId: 'load',
            name: 'Workload',
            width: 180,
            cellDataType: 'number',
            valueGetter: ({ data }): number => (data.allocated / data.capacity) * 100,
            formatter: ({ value }): string => percentage(value),
            cellRenderer: bar(
                (p) => (Number(p.value) > 100 ? 'rose' : Number(p.value) >= 90 ? 'amber' : 'green'),
                true,
            ),
        },
        {
            key: 'rate',
            name: 'Hourly rate',
            width: 130,
            cellDataType: 'number',
            isEditable: true,
            formatter: ({ value }): string => money(value),
            cellEditor: numberEditor('Hourly rate', '$'),
            valueValidator: numeric('Hourly rate', 0, 1000),
        },
    ];
    return renderShowcase({
        title: 'Team capacity',
        noun: 'people',
        rows: memberRows,
        columns: () => columns,
        filter: { key: 'department', label: 'Department', values: departments },
    });
}

interface Budget {
    id: string;
    category: string;
    owner: string;
    department: string;
    planned: number;
    actual: number;
    period: Date;
}
function budgetRows(): Budget[] {
    const categories = [
        'Cloud infrastructure',
        'Campaign spend',
        'Customer research',
        'Office operations',
        'Learning and development',
    ];
    return Array.from(
        { length: count },
        (_, i): Budget => ({
            id: id('BUD', i),
            category: categories[i % 5],
            owner: people[i % 5],
            department: departments[i % 5],
            planned: i === 0 ? 100000 : i % 11 === 0 ? 0 : 12000 + (i % 20) * 2500,
            actual: i === 0 ? 112500 : 9000 + (i % 23) * 2750,
            period: new Date(Date.UTC(2026, 9 + Math.floor(i / 20), 1)),
        }),
    );
}
function renderBudgets(): HTMLElement {
    const columns: ColumnDef<Budget>[] = [
        {
            key: 'category',
            name: 'Cost centre',
            width: 230,
            pinned: 'start',
            cellRenderer: label((p) => `${p.rowId} / ${p.data.department}`),
        },
        { key: 'department', name: 'Department', width: 130, cellRenderer: badge() },
        {
            key: 'owner',
            name: 'Owner',
            width: 140,
            minWidth: 140,
            flex: 1,
            isEditable: true,
            cellRenderer: person(),
            cellEditor: choices(people),
            valueValidator: choiceValidation(people),
        },
        {
            key: 'planned',
            name: 'Planned',
            width: 130,
            cellDataType: 'number',
            isEditable: true,
            formatter: ({ value }): string => money(value, true),
            cellEditor: numberEditor('Planned budget', '$'),
            valueValidator: numeric('Planned budget', 0, 10_000_000),
        },
        {
            key: 'actual',
            name: 'Actual',
            width: 130,
            cellDataType: 'number',
            isEditable: true,
            formatter: ({ value }): string => money(value, true),
            cellEditor: numberEditor('Actual expense', '$'),
            valueValidator: numeric('Actual expense', 0, 10_000_000),
        },
        {
            colId: 'variance',
            name: 'Variance',
            width: 130,
            cellDataType: 'number',
            valueGetter: ({ data }): number => data.actual - data.planned,
            formatter: ({ value }): string =>
                `${Number(value) > 0 ? '+' : ''}${money(value, true)}`,
            cellRenderer: badge((p) =>
                Number(p.value) > 0 ? 'rose' : Number(p.value) < 0 ? 'green' : 'neutral',
            ),
        },
        {
            colId: 'used',
            name: 'Budget used',
            width: 140,
            cellDataType: 'number',
            valueGetter: ({ data }): number | null =>
                data.planned === 0 ? null : (data.actual / data.planned) * 100,
            formatter: ({ value }): string => (value === null ? 'Unplanned' : percentage(value)),
            cellRenderer: badge((p) =>
                p.value === null ? 'neutral' : Number(p.value) > 100 ? 'rose' : 'green',
            ),
        },
        {
            key: 'period',
            name: 'Period',
            width: 120,
            cellDataType: 'date',
            formatter: ({ value }): string =>
                value instanceof Date
                    ? `${value.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${value.getUTCFullYear()}`
                    : '',
        },
    ];
    return renderShowcase({
        title: 'Budget planner',
        noun: 'budgets',
        rows: budgetRows,
        columns: () => columns,
        filter: { key: 'department', label: 'Department', values: departments },
    });
}

interface Release {
    id: string;
    service: string;
    version: string;
    environment: string;
    owner: string;
    status: string;
    rollout: number;
    enabled: boolean;
    target: Date;
}
const environments = ['Production', 'Staging', 'Development'];
const releaseStatuses = ['Rolling out', 'Paused', 'Complete', 'Planned'];
function releaseRows(): Release[] {
    const services = [
        'Checkout API',
        'Identity service',
        'Search platform',
        'Billing worker',
        'Customer portal',
    ];
    return Array.from(
        { length: count },
        (_, i): Release => ({
            id: id('REL', i),
            service: services[i % 5],
            version: `${2 + Math.floor(i / 25)}.${8 + (i % 3)}.${1 + (i % 7)}`,
            environment: environments[i % 3],
            owner: people[i % 5],
            status: releaseStatuses[i % 4],
            rollout: i === 0 ? 35 : i % 4 === 2 ? 100 : (i * 11) % 100,
            enabled: i % 3 === 1,
            target: day(i % 28),
        }),
    );
}
function renderReleases(): HTMLElement {
    return renderShowcase<Release>({
        title: 'Release control',
        noun: 'releases',
        rows: releaseRows,
        filter: { key: 'environment', label: 'Environment', values: environments },
        columns: (notify) => [
            { key: 'service', name: 'Service', width: 200, pinned: 'start', cellRenderer: label() },
            { key: 'version', name: 'Version', width: 100, cellRenderer: badge(() => 'neutral') },
            {
                key: 'environment',
                name: 'Environment',
                width: 125,
                isEditable: true,
                cellRenderer: badge((p) => palette(p.value)),
                cellEditor: choices(environments),
                valueValidator: choiceValidation(environments),
            },
            {
                key: 'owner',
                name: 'Owner',
                width: 140,
                minWidth: 140,
                flex: 1,
                isEditable: true,
                cellRenderer: person(),
                cellEditor: choices(people),
                valueValidator: choiceValidation(people),
            },
            {
                key: 'status',
                name: 'Status',
                width: 135,
                isEditable: true,
                cellRenderer: badge(),
                cellEditor: choices(releaseStatuses),
                valueValidator: choiceValidation(releaseStatuses),
            },
            {
                key: 'rollout',
                name: 'Rollout',
                width: 155,
                cellDataType: 'number',
                isEditable: true,
                formatter: ({ value }): string => percentage(value),
                cellRenderer: bar((p) => (Number(p.value) === 100 ? 'green' : 'blue')),
                cellEditor: rangeEditor('Rollout'),
                valueValidator: numeric('Rollout', 0, 100, true),
            },
            {
                key: 'enabled',
                name: 'Flag',
                width: 90,
                cellDataType: 'boolean',
                isEditable: true,
                cellRenderer: flag(notify),
                valueValidator: ({ newValue }): string | null =>
                    typeof newValue === 'boolean' ? null : 'Flag must be on or off',
            },
            {
                key: 'target',
                name: 'Target date',
                width: 145,
                cellDataType: 'date',
                isEditable: true,
                formatter: ({ value }): string => dateText(value),
                cellEditor: dateEditor(),
            },
        ],
    });
}

export const Orders: Story = { render: renderOrders };
export const SupportQueue: Story = { render: renderSupport };
export const TeamCapacity: Story = { render: renderTeam };
export const BudgetPlanner: Story = { render: renderBudgets };
export const ReleaseControl: Story = { render: renderReleases };
