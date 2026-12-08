import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { clientPivot } from './client-pivot';
import clientPivotCode from './client-pivot.ts?raw';
import { rowGrouping, type RowGroupingArgs } from './row-grouping';
import rowGroupingCode from './row-grouping.ts?raw';
import { treeData } from './tree-data';
import treeDataCode from './tree-data.ts?raw';

const meta: Meta = {
    title: 'Grouping & Pivot',
};
export default meta;

export const RowGroupingWithAggregation: StoryObj<RowGroupingArgs> = {
    name: 'Row grouping with aggregation',
    ...exampleStory(rowGrouping, rowGroupingCode),
    args: { groupTotals: false, grandTotal: true },
};

export const TreeData = {
    name: 'Tree data',
    ...exampleStory(treeData, treeDataCode),
};

export const ClientPivot = {
    name: 'Client pivot',
    ...exampleStory(clientPivot, clientPivotCode),
};
