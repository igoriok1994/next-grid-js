import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { reactGrid } from './react-grid';
import reactGridCode from './react-grid.ts?raw';

const meta: Meta = {
    title: 'Frameworks',
};
export default meta;

export const React = {
    name: 'React',
    // The component sizes its own grid.
    ...exampleStory(reactGrid, reactGridCode, { height: 400 }),
};
