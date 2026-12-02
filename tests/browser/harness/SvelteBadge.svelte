<script lang="ts">
    import { getContext, onMount } from 'svelte';
    import type { SvelteCellRendererProps } from 'next-grid-svelte';
    import { counts } from './adapter-counts.ts';

    let { params }: SvelteCellRendererProps<{ id: string; name: string; score: number }> = $props();
    const theme = getContext<string>('theme') ?? 'none';
    onMount(() => {
        counts.mounted++;
        return () => void counts.unmounted++;
    });
</script>

<b class="badge" data-theme={theme}>{String($params.value)}</b>
