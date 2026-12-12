import {
    createContext,
    createElement,
    StrictMode,
    useContext,
    useEffect,
    useState,
    type ReactElement,
} from 'react';
import { flushSync } from 'react-dom';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import {
    NextGrid,
    reactCellEditor,
    reactCellRenderer,
    type CellEditorProps,
    type CellRendererProps,
} from 'next-grid-react';
import 'next-grid-js/styles.css';
import { GroupingModule } from 'next-grid-js/grouping';
import * as fixture from './react-adapter.ts';

/**
 * The React adapter on the public entries: `next-grid-react` and `next-grid-js/core` resolve to
 * the sources, or to the installed archives under `npm run test:package`.
 */

/** For a grid that groups its rows: the core entry has no grouping of its own. */
export const groupingModules = [GroupingModule];

export interface Row {
    id: string;
    name: string;
    score: number;
}

export const rows = (count = 5, offset = 0): Row[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `r${index}`,
        name: `Name ${index}`,
        score: (index + offset) * 10,
    }));

/** Application context the portal renderers must see. */
const Theme = createContext('none');

/** Lifecycle counts of the component renderers and editors. */
export const counts = { mounted: 0, unmounted: 0, rendered: 0, editors: 0 };

function Badge({ value }: CellRendererProps<Row>): ReactElement {
    const theme = useContext(Theme);
    counts.rendered++;
    useEffect(() => {
        counts.mounted++;
        return (): void => void counts.unmounted++;
    }, []);
    return createElement('b', { className: 'badge', 'data-theme': theme }, String(value));
}

function ScoreEditor({ value, setValue, commit }: CellEditorProps<Row>): ReactElement {
    const [text, setText] = useState(String(value));
    useEffect(() => {
        counts.editors++;
        return (): void => void counts.editors--;
    }, []);
    return createElement('input', {
        className: 'score-editor',
        value: text,
        onChange: (event: { target: { value: string } }) => {
            setText(event.target.value);
            setValue(Number(event.target.value));
        },
        onKeyDown: (event: { key: string; stopPropagation(): void }) => {
            if (event.key === 'F2') {
                event.stopPropagation();
                commit();
            }
        },
    });
}

export const badge = reactCellRenderer(Badge);
export const scoreEditor = reactCellEditor(ScoreEditor);

let root: Root | null = null;
const app = (): HTMLElement => document.querySelector<HTMLElement>('#app')!;

/** Props for `<NextGrid>`; the ref and the context come from the fixture. */
export type Props = Record<string, unknown>;

export const handle: { current: unknown } = { current: null };

function element(props: Props, theme: string, strict: boolean): ReactElement {
    const grid = createElement(NextGrid as never, {
        style: { width: '600px', height: '300px' },
        ref: handle,
        ...props,
    });
    const tree = createElement(Theme.Provider, { value: theme }, grid);
    return strict ? createElement(StrictMode, null, tree) : tree;
}

/** Renders synchronously, so a test can check the DOM right after. */
export function render(props: Props, options: { theme?: string; strict?: boolean } = {}): void {
    root ??= createRoot(app());
    flushSync(() => root!.render(element(props, options.theme ?? 'light', !!options.strict)));
}

export function unmount(): void {
    flushSync(() => root?.unmount());
    root = null;
}

/** Server markup, then hydration on the client. */
export function hydrate(props: Props): string {
    const html = renderToString(element(props, 'light', false));
    app().innerHTML = html;
    flushSync(() => {
        root = hydrateRoot(app(), element(props, 'light', false));
    });
    return html;
}

export { flushSync };

declare global {
    interface Window {
        reactAdapter: typeof import('./react-adapter.ts');
    }
}

window.reactAdapter = fixture;
