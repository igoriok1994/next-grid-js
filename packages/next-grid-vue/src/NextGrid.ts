import {
    defineComponent,
    Fragment,
    h,
    onBeforeUnmount,
    onMounted,
    onUpdated,
    shallowRef,
    toRaw,
    type AllowedComponentProps,
    type VNode,
    type VNodeProps,
} from 'vue';
import type { Grid } from 'next-grid-js/core';
import { GRID_PROPS, GridBinding, type NextGridOptions, type Props } from './binding.js';
import { TeleportHost, TeleportOutlet } from './teleports.js';

export type { NextGridOptions } from './binding.js';

/** Props the binding compares by reference: a copy of them would be a change in every render. */
const REFERENCE_PROPS: ReadonlySet<string> = new Set([
    'columnDefs',
    'rowData',
    'rowSource',
    'datasource',
    'viewportDatasource',
]);

/**
 * The value without Vue proxies, also inside plain objects and arrays (`{ top: state.top }`).
 * Objects and arrays without one inside stay the same object.
 */
function unwrap(value: unknown, depth = 0): unknown {
    const plain = toRaw(value);
    if (depth > 8 || typeof plain !== 'object' || plain === null) return plain;
    if (Array.isArray(plain)) {
        let copy: unknown[] | null = null;
        plain.forEach((item, index) => {
            const next = unwrap(item, depth + 1);
            if (next !== item) (copy ??= [...plain])[index] = next;
        });
        return copy ?? plain;
    }
    const proto = Object.getPrototypeOf(plain);
    if (proto !== Object.prototype && proto !== null) return plain;
    let copy: Record<string, unknown> | null = null;
    for (const [key, item] of Object.entries(plain)) {
        const next = unwrap(item, depth + 1);
        if (next !== item) (copy ??= { ...plain })[key] = next;
    }
    return copy ?? plain;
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
                if (value !== undefined)
                    values[key] = REFERENCE_PROPS.has(key) ? toRaw(value) : unwrap(value);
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
        onUpdated(() => {
            snapshot = read();
            binding.update();
        });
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
