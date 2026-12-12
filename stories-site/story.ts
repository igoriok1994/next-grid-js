import type { StoryObj } from '@storybook/html-vite';

/** Where an example mounts: a toolbar for its own controls and a sized grid container. */
export interface ExampleHost {
    readonly toolbar: HTMLElement;
    readonly container: HTMLElement;
}

/** What an example returns: the grid itself, or an object that destroys everything it made. */
export interface Mounted {
    destroy(): void;
}

export type Example<Args> = (host: ExampleHost, args: Args) => Mounted;

export interface ExampleOptions {
    /** Grid container height in CSS pixels. */
    readonly height?: number;
}

const mounted = new Map<string, Mounted>();

/** Destroys what the story with this id mounted; the preview calls it when the story leaves. */
export function unmountStory(id: string): void {
    const current = mounted.get(id);
    mounted.delete(id);
    current?.destroy();
}

/**
 * A story that mounts an example and shows the example's file in the Code panel. Pass the file
 * itself, imported with `?raw`, so the code shown is the code that runs.
 */
export function exampleStory<Args = Record<string, never>>(
    example: Example<Args>,
    code: string,
    options: ExampleOptions = {},
): StoryObj<Args> {
    return {
        render: (args, context): HTMLElement => {
            // Changing a control renders the story again without leaving it.
            unmountStory(context.id);
            const root = document.createElement('div');
            root.className = 'site-story';
            const toolbar = document.createElement('div');
            toolbar.className = 'site-story-toolbar';
            const container = document.createElement('div');
            container.style.height = `${options.height ?? 400}px`;
            root.append(toolbar, container);
            // A grid reads the theme's row height token only from a connected container, so
            // the example mounts inside the canvas. Storybook then appends the same root again.
            context.canvasElement.replaceChildren(root);
            mounted.set(context.id, example({ toolbar, container }, args));
            toolbar.hidden = toolbar.childElementCount === 0;
            return root;
        },
        parameters: {
            docs: { source: { code: code.trim(), language: 'ts' } },
        },
    };
}
