import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { cellRanges } from './cell-ranges';
import cellRangesCode from './cell-ranges.ts?raw';
import { cellRenderers } from './cell-renderers';
import cellRenderersCode from './cell-renderers.ts?raw';
import { clipboardFillUndo } from './clipboard-fill-undo';
import clipboardFillUndoCode from './clipboard-fill-undo.ts?raw';
import { customEditors } from './custom-editors';
import customEditorsCode from './custom-editors.ts?raw';
import { editingValidation } from './editing-validation';
import editingValidationCode from './editing-validation.ts?raw';
import { rowSelection, type RowSelectionArgs } from './row-selection';
import rowSelectionCode from './row-selection.ts?raw';

const meta: Meta = {
    title: 'Selection & Editing',
};
export default meta;

export const RowSelection: StoryObj<RowSelectionArgs> = {
    name: 'Row selection',
    ...exampleStory(rowSelection, rowSelectionCode),
    args: { mode: 'multiple', showCheckbox: true, selectOnRowClick: false },
    argTypes: { mode: { control: 'inline-radio', options: ['single', 'multiple'] } },
};

export const CellRanges = {
    name: 'Cell ranges',
    ...exampleStory(cellRanges, cellRangesCode),
};

export const EditingAndValidation = {
    name: 'Editing and validation',
    ...exampleStory(editingValidation, editingValidationCode),
};

export const CustomEditors = {
    name: 'Custom editors',
    ...exampleStory(customEditors, customEditorsCode),
};

export const CellRenderers = {
    name: 'Cell renderers',
    ...exampleStory(cellRenderers, cellRenderersCode),
};

export const ClipboardFillAndUndo = {
    name: 'Clipboard, fill and undo',
    ...exampleStory(clipboardFillUndo, clipboardFillUndoCode),
};
