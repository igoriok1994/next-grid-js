<script lang="ts">
    import type { SvelteCellEditorProps } from 'next-grid-svelte';
    import { STATUSES, type Order } from './orders';

    let { params }: SvelteCellEditorProps<Order> = $props();
</script>

<select
    aria-label="Status"
    value={String(params.value)}
    onchange={(event) => {
        params.setValue(event.currentTarget.value);
        params.commit();
    }}
>
    {#each STATUSES as status (status)}
        <option value={status}>{status}</option>
    {/each}
</select>
