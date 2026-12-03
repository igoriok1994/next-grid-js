import type { Grid } from 'next-grid-js/core';
import {
    copyPlain,
    GRID_PROPS,
    GridBinding,
    REFERENCE_PROPS,
    type NextGridOptions,
    type Props,
} from './binding.js';
import { MountHost } from './renderers.js';

export type { NextGridOptions } from './binding.js';

/** What `use:nextGrid` takes besides the grid options. */
export interface NextGridActionExtras<T extends object> {
    /**
     * The context component renderers and editors mount with: pass `getAllContexts()` from the
     * component that uses the action so they see its `setContext` values. Read once.
     */
    readonly context?: Map<unknown, unknown>;
    /**
     * Called with the grid once it exists, and with `null` when the action is destroyed. Read
     * once: the callback that received the grid gets the `null`, also after the argument changes.
     */
    readonly onGrid?: (grid: Grid<T> | null) => void;
}

export type NextGridActionOptions<T extends object> = NextGridOptions<T> & NextGridActionExtras<T>;

const read = (options: object): Props => {
    const values: Record<string, unknown> = {};
    for (const key of GRID_PROPS) {
        const value = (options as Record<string, unknown>)[key];
        // Props compared by value are copied: Svelte passes the same state object after a change
        // made in place (`pinned.top.push(row)`), and a copy keeps the previous contents to compare.
        if (value !== undefined) values[key] = REFERENCE_PROPS.has(key) ? value : copyPlain(value);
    }
    return values;
};

/**
 * A Svelte action that creates the grid in its element: `<div use:nextGrid={options}>`. Options
 * with a grid setter update the live grid when the action's argument changes; the others are read
 * once. `destroy` destroys the grid.
 */
export function nextGrid<T extends object>(
    node: HTMLElement,
    options: NextGridActionOptions<T>,
): { update(options: NextGridActionOptions<T>): void; destroy(): void } {
    // The callback that received the grid is the one told it is gone.
    const onGrid = options.onGrid;
    let snapshot = read(options);
    const host = new MountHost(options.context);
    const binding = new GridBinding<T>(
        'next-grid-svelte',
        'for example inside a `{#key}` block',
        () => snapshot,
    );
    const grid = binding.create(node, host);
    try {
        onGrid?.(grid);
    } catch (error) {
        // Svelte gets no `destroy` from an action that throws, so the grid goes now.
        binding.destroy();
        throw error;
    }
    return {
        update(next): void {
            snapshot = read(next);
            binding.update();
        },
        destroy(): void {
            binding.destroy();
            onGrid?.(null);
        },
    };
}
