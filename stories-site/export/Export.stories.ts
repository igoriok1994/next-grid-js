import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { exportData } from './export-data';
import exportDataCode from './export-data.ts?raw';

const meta: Meta = {
    title: 'Export',
};
export default meta;

export const CsvExcelAndJson = {
    name: 'CSV, Excel and JSON',
    ...exampleStory(exportData, exportDataCode),
};
