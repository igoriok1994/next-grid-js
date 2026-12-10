import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { customTheme } from './custom-theme';
import customThemeCode from './custom-theme.ts?raw';

const meta: Meta = {
    title: 'Theming',
};
export default meta;

export const CustomTheme = {
    name: 'Custom theme from two colors',
    ...exampleStory(customTheme, customThemeCode),
};
