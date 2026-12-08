import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { columnGroups } from './column-groups';
import columnGroupsCode from './column-groups.ts?raw';
import { columnMenu } from './column-menu';
import columnMenuCode from './column-menu.ts?raw';
import { pinningAndReorder, type PinningArgs } from './pinning-and-reorder';
import pinningAndReorderCode from './pinning-and-reorder.ts?raw';
import { sizingAndFlex } from './sizing-and-flex';
import sizingAndFlexCode from './sizing-and-flex.ts?raw';

const meta: Meta = {
    title: 'Columns',
};
export default meta;

export const SizingAndFlex = {
    name: 'Sizing and flex',
    ...exampleStory(sizingAndFlex, sizingAndFlexCode),
};

export const PinningAndReorder: StoryObj<PinningArgs> = {
    name: 'Pinning and reorder',
    ...exampleStory(pinningAndReorder, pinningAndReorderCode),
    args: { totalPinned: 'end' },
    argTypes: {
        totalPinned: { control: 'inline-radio', options: ['start', 'end', 'none'] },
    },
};

export const ColumnGroups = {
    name: 'Column groups',
    ...exampleStory(columnGroups, columnGroupsCode),
};

export const ColumnMenu = {
    name: 'Column menu',
    ...exampleStory(columnMenu, columnMenuCode),
};
