import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { basicGrid } from './basic-grid';
import basicGridCode from './basic-grid.ts?raw';

const meta: Meta = {
    title: 'Getting started',
};
export default meta;

export const BasicGrid = {
    name: 'Basic grid',
    ...exampleStory(basicGrid, basicGridCode),
};
