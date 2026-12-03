import {
    createElement,
    forwardRef,
    Fragment,
    useEffect,
    useImperativeHandle,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type ForwardedRef,
    type ReactElement,
    type RefAttributes,
} from 'react';
import type { Grid } from 'next-grid-js/core';
import { GridBinding, type NextGridOptions, type Props } from './binding.js';
import { PortalHost, PortalOutlet } from './portals.js';

export type { NextGridOptions } from './binding.js';

/** Props of the element the grid mounts in. */
export interface NextGridElementProps {
    readonly className?: string;
    readonly style?: CSSProperties;
    readonly id?: string;
}

export type NextGridProps<T extends object> = NextGridOptions<T> & NextGridElementProps;

// Effects do not run on the server; this avoids React 18's layout effect warning there.
const useIsomorphicLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

function NextGridInner<T extends object>(
    props: NextGridProps<T>,
    ref: ForwardedRef<Grid<T> | null>,
): ReactElement {
    const container = useRef<HTMLDivElement>(null);
    const [host] = useState(() => new PortalHost());
    // The latest props: event and callback wrappers read them, so new functions never resubscribe.
    const latest = useRef(props as unknown as Props);
    latest.current = props as unknown as Props;
    const [binding] = useState(
        () =>
            new GridBinding<T>(
                'next-grid-react',
                'for example with a new `key`',
                () => latest.current,
            ),
    );

    // The grid lives as long as the component; props reach it through the effect below.
    useIsomorphicLayoutEffect(() => {
        binding.create(container.current!, host);
        return (): void => binding.destroy();
    }, []);

    useIsomorphicLayoutEffect(() => binding.update());

    // The grid stays the same for the component's life: a callback ref is called once.
    useImperativeHandle(ref, () => binding.grid as Grid<T>, []);

    const element = props as NextGridElementProps;
    return createElement(
        Fragment,
        null,
        createElement('div', {
            ref: container,
            className: element.className,
            style: element.style,
            id: element.id,
        }),
        createElement(PortalOutlet, { host }),
    );
}

/**
 * The grid as a React component. Props with a grid setter update the live grid; the others are
 * read once when it is created. A `ref` gives the grid's API. Unmounting destroys the grid.
 */
export const NextGrid = forwardRef(NextGridInner) as unknown as <T extends object>(
    props: NextGridProps<T> & RefAttributes<Grid<T> | null>,
) => ReactElement;
