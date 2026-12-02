// Svelte components imported by the fixtures; the fixture server compiles them.
declare module '*.svelte' {
    import type { Component } from 'svelte';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const component: Component<any>;
    export default component;
}
