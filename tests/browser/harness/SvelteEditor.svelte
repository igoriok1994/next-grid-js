<script lang="ts">
    import { onMount } from 'svelte';
    import type { SvelteCellEditorProps } from 'next-grid-svelte';
    import { counts, editorControls } from './adapter-counts.ts';

    let { params }: SvelteCellEditorProps<{ id: string; name: string; score: number }> = $props();
    editorControls.latest = params;
    onMount(() => {
        counts.editors++;
        return () => void counts.editors--;
    });
</script>

<!-- A hidden input first: focus must skip it. -->
<input type="hidden" name="score" />
<input
    class="score-editor"
    value={String(params.value)}
    oninput={(event) => params.setValue(Number(event.currentTarget.value))}
    onkeydown={(event) => {
        if (event.key === 'F2') {
            event.stopPropagation();
            params.commit();
        }
    }}
/>
