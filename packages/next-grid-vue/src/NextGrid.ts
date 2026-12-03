import {
    defineComponent,
    Fragment,
    h,
    onBeforeUnmount,
    onMounted,
    shallowRef,
    toRaw,
    watch,
    type AllowedComponentProps,
    type VNode,
    type VNodeProps,
} from 'vue';
import type { Grid } from 'next-grid-js/core';
import {
    copyPlain,
    GRID_PROPS,
    GridBinding,
    REFERENCE_PROPS,
    type NextGridOptions,
    type Props,
} from './binding.js';
import { TeleportHost, TeleportOutlet } from './teleports.js';

export type { NextGridOptions } from './binding.js';

/**
 * Reads every plain object and array in a prop value through Vue's proxies, so a watcher that
 * calls it tracks changes made in place (`state.top.push(row)`), also inside a plain literal that
 * holds a reactive value (`{ top: state.top }`).
 */
function track(value: unknown, depth = 0): void {
    if (depth > 8 || typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
        for (const item of value) track(item, depth + 1);
        return;
    }
    const proto = Object.getPrototypeOf(toRaw(value));
    if (proto !== Object.prototype && proto !== null) return;
    for (const key of Object.keys(value)) track((value as Record<string, unknown>)[key], depth + 1);
}

/** What a template ref to `NextGrid` exposes. */
export interface NextGridExposed<T extends object> {
    /** The grid with its whole API; `null` before mount and after unmount. */
    readonly grid: Grid<T> | null;
}

/**
 * The grid as a Vue component. Props with a grid setter update the live grid; the others are
 * read once when it is created. Events are `on*` props (`@sort-changed` in templates). Other
 * attributes (`class`, `style`, `id`) go to the element the grid mounts in. A template ref
 * exposes `grid`. Unmounting destroys the grid.
 */
const component = defineComponent({
    name: 'NextGrid',
    inheritAttrs: false,
    props: GRID_PROPS as unknown as string[],
    setup(props, { attrs, expose }) {
        const container = shallowRef<HTMLDivElement | null>(null);
        const host = new TeleportHost();
        const read = (): Props => {
            const values: Record<string, unknown> = {};
            for (const key of GRID_PROPS) {
                const value = (props as Record<string, unknown>)[key];
                // Grid data must not be Vue proxies: the grid reads it outside Vue's tracking.
                // Props compared by value are copied, so a change made in place is a change.
                if (value !== undefined)
                    values[key] = REFERENCE_PROPS.has(key) ? toRaw(value) : copyPlain(value, toRaw);
            }
            return values;
        };
        // A snapshot per render keeps the comparison with the previous render exact.
        let snapshot = read();
        const binding = new GridBinding<object>(
            'next-grid-vue',
            'for example with a new `key`',
            () => snapshot,
        );
        onMounted(() => binding.create(container.value!, host));
        // A new prop value and a change made in place inside a prop compared by value both reach
        // the grid after the render, where `onUpdated` would see only new values.
        watch(
            () => {
                const record = props as Record<string, unknown>;
                for (const key of GRID_PROPS) if (!REFERENCE_PROPS.has(key)) track(record[key]);
                return GRID_PROPS.map((key) => record[key]);
            },
            () => {
                snapshot = read();
                binding.update();
            },
            { flush: 'post' },
        );
        onBeforeUnmount(() => binding.destroy());
        expose({
            get grid(): Grid<object> | null {
                return binding.grid;
            },
        });
        return (): VNode =>
            h(Fragment, [h('div', { ...attrs, ref: container }), h(TeleportOutlet, { host })]);
    },
});

/**
 * The grid as a Vue component. Props with a grid setter update the live grid; the others are
 * read once when it is created. Events are `on*` props (`@sort-changed` in templates). Other
 * attributes (`class`, `style`, `id`) go to the element the grid mounts in. A template ref
 * exposes `grid`. Unmounting destroys the grid.
 */
export const NextGrid = component as unknown as new <T extends object>() => NextGridExposed<T> & {
    $props: NextGridOptions<T> & AllowedComponentProps & VNodeProps;
};
