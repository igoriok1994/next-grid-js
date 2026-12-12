import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { brandTheme } from './brand-theme';
import brandThemeCode from './brand-theme.ts?raw';
import { localization, type LocalizationArgs } from './localization';
import localizationCode from './localization.ts?raw';
import { themesDensity } from './themes-density';
import themesDensityCode from './themes-density.ts?raw';

const meta: Meta = {
    title: 'Customization',
};
export default meta;

export const ThemesAndDensity = {
    name: 'Density and row height on a live grid',
    ...exampleStory(themesDensity, themesDensityCode),
};

export const BrandTheme = {
    name: 'Brand theme with CSS tokens',
    ...exampleStory(brandTheme, brandThemeCode),
};

export const Localization: StoryObj<LocalizationArgs> = {
    name: 'Localization',
    ...exampleStory(localization, localizationCode),
    args: { language: 'Russian' },
    argTypes: {
        language: { control: 'inline-radio', options: ['English', 'Russian', 'German (partial)'] },
    },
};
