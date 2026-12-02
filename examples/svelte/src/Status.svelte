<script lang="ts">
    import { getContext } from 'svelte';
    import type { Readable } from 'svelte/store';
    import type { SvelteCellRendererProps } from 'next-grid-svelte';
    import type { Order } from './orders';

    // The renderer parameters arrive as a store.
    let { params }: SvelteCellRendererProps<Order> = $props();
    // Set by the application: renderers mount with the contexts the action is given.
    const accent = getContext<Readable<string>>('accent');
</script>

<span class="status" style:color={$accent}>{String($params.value)}</span>
