import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { basicGrid } from './basic-grid';
import basicGridCode from './basic-grid.ts?raw';
import { columnDefinitions } from './column-definitions';
import columnDefinitionsCode from './column-definitions.ts?raw';
import { dataFromArray } from './data-from-array';
import dataFromArrayCode from './data-from-array.ts?raw';
import { oneMillionRows } from './one-million-rows';
import oneMillionRowsCode from './one-million-rows.ts?raw';

const meta: Meta = {
    title: 'Getting started',
};
export default meta;

export const BasicGrid = {
    name: 'Basic grid',
    ...exampleStory(basicGrid, basicGridCode),
};

export const ColumnDefinitions = {
    name: 'Column definitions',
    ...exampleStory(columnDefinitions, columnDefinitionsCode),
};

export const DataFromAnArray = {
    name: 'Data from an array',
    ...exampleStory(dataFromArray, dataFromArrayCode, { height: 360 }),
};

export const OneMillionRows = {
    name: 'One million rows',
    ...exampleStory(oneMillionRows, oneMillionRowsCode),
};
