import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { filtersOwnUi } from './filters-own-ui';
import filtersOwnUiCode from './filters-own-ui.ts?raw';
import { pagination, type PaginationArgs } from './pagination';
import paginationCode from './pagination.ts?raw';
import { quickFilter } from './quick-filter';
import quickFilterCode from './quick-filter.ts?raw';
import { sorting } from './sorting';
import sortingCode from './sorting.ts?raw';

const meta: Meta = {
    title: 'Sorting & Filtering',
};
export default meta;

export const Sorting = {
    name: 'Sorting',
    ...exampleStory(sorting, sortingCode),
};

export const FiltersWithOwnUi = {
    name: 'Filters with own UI',
    ...exampleStory(filtersOwnUi, filtersOwnUiCode),
};

export const QuickFilter = {
    name: 'Quick filter',
    ...exampleStory(quickFilter, quickFilterCode),
};

export const Pagination: StoryObj<PaginationArgs> = {
    name: 'Pagination',
    ...exampleStory(pagination, paginationCode),
    args: { pageSize: 25 },
    argTypes: {
        pageSize: { control: 'select', options: [25, 50, 100, 250] },
    },
};
