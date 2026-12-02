<script lang="ts">
    import { getAllContexts, setContext } from 'svelte';
    import { writable } from 'svelte/store';
    import type { ColumnDef, Grid } from 'next-grid-js/core';
    import { nextGrid, svelteCellEditor, svelteCellRenderer } from 'next-grid-svelte';
    import Status from './Status.svelte';
    import StatusEditor from './StatusEditor.svelte';
    import { orders, type Order } from './orders';

    // Defined once: the same definition objects keep their columns across updates.
    const status = svelteCellRenderer<Order>(Status);
    const statusEditor = svelteCellEditor<Order>(StatusEditor);

    const accent = writable('#2563eb');
    setContext('accent', accent);
    // Component renderers mount with these contexts.
    const context = getAllContexts();

    // Raw state: the grid gets plain row objects, not reactive proxies.
    let rows = $state.raw(orders(1));
    let showTotal = $state(true);
    let events = $state<string[]>([]);
    let grid: Grid<Order> | null = null;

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
    const columnDefs = $derived(showTotal ? [...base, total] : base);
</script>

<div class="toolbar">
    <button type="button" onclick={() => (showTotal = !showTotal)}>
        {showTotal ? 'Remove Total column' : 'Add Total column'}
    </button>
    <button type="button" onclick={() => (rows = orders(Math.floor(Math.random() * 100)))}>
        New rows
    </button>
    <button
        type="button"
        onclick={() => accent.update((value) => (value === '#2563eb' ? '#16a34a' : '#2563eb'))}
    >
        Change accent
    </button>
    <button
        type="button"
        onclick={() => grid?.setSortModel([{ colId: 'customer', direction: 'asc' }])}
    >
        Sort by customer
    </button>
</div>
<div
    style="height: 420px; margin-top: 8px"
    use:nextGrid={{
        columnDefs,
        rowData: rows,
        getRowId: (row: Order) => row.id,
        context,
        onGrid: (created) => (grid = created),
        onSortChanged: (event) =>
            (events = [
                `sortChanged: ${event.sort.map((item) => `${item.colId} ${item.direction}`).join(', ') || 'none'}`,
                ...events,
            ].slice(0, 5)),
    }}
></div>
<ul aria-label="Events">
    {#each events as item, index (index)}
        <li>{item}</li>
    {/each}
</ul>
