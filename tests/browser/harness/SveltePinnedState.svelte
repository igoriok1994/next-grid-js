<script lang="ts">
    import { nextGrid } from 'next-grid-svelte';

    // Pinned rows in deep `$state`, changed in place through `onReady`.
    let {
        grid,
        onReady,
    }: {
        grid: Record<string, unknown>;
        onReady: (controls: { push(row: unknown): void; replace(rows: unknown[]): void }) => void;
    } = $props();
    const pinned = $state({ top: [] as unknown[] });
    onReady({
        push: (row) => void pinned.top.push(row),
        replace: (rows) => {
            pinned.top = rows;
        },
    });
</script>

<div style="width: 600px; height: 300px" use:nextGrid={{ ...grid, pinnedRows: pinned } as never}></div>
