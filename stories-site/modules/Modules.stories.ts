import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { coreWithModules } from './core-with-modules';
import coreWithModulesCode from './core-with-modules.ts?raw';

const meta: Meta = {
    title: 'Modules',
};
export default meta;

export const CoreWithModules = {
    name: 'Core with modules',
    ...exampleStory(coreWithModules, coreWithModulesCode),
};
