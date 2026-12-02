<script lang="ts">
    import { getAllContexts } from 'svelte';
    import type { Readable } from 'svelte/store';
    import { nextGrid, type NextGridActionOptions } from 'next-grid-svelte';

    let {
        options,
        onGrid,
    }: {
        options: Readable<NextGridActionOptions<object>>;
        onGrid: (grid: unknown) => void;
    } = $props();
    // Renderers mount with the contexts this component sees.
    const context = getAllContexts();
</script>

<div style="width: 600px; height: 300px" use:nextGrid={{ ...$options, context, onGrid } as never}></div>
