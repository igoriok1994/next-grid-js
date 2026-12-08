import type { Meta, StoryObj } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { cellSpans } from './cell-spans';
import cellSpansCode from './cell-spans.ts?raw';
import { fullWidthRows } from './full-width-rows';
import fullWidthRowsCode from './full-width-rows.ts?raw';
import { masterDetail } from './master-detail';
import masterDetailCode from './master-detail.ts?raw';
import { pinnedRowsTotals } from './pinned-rows-totals';
import pinnedRowsTotalsCode from './pinned-rows-totals.ts?raw';
import { rtl, type RtlArgs } from './rtl';
import rtlCode from './rtl.ts?raw';

const meta: Meta = {
    title: 'Layout',
};
export default meta;

export const MasterDetail = {
    name: 'Master/detail',
    ...exampleStory(masterDetail, masterDetailCode, { height: 450 }),
};

export const FullWidthRows = {
    name: 'Full-width rows',
    ...exampleStory(fullWidthRows, fullWidthRowsCode),
};

export const PinnedRowsAndTotals = {
    name: 'Pinned rows and totals',
    ...exampleStory(pinnedRowsTotals, pinnedRowsTotalsCode, { height: 360 }),
};

export const CellSpans = {
    name: 'Cell spans',
    ...exampleStory(cellSpans, cellSpansCode, { height: 330 }),
};

export const RightToLeft: StoryObj<RtlArgs> = {
    name: 'RTL',
    ...exampleStory(rtl, rtlCode),
    args: { direction: 'rtl' },
    argTypes: { direction: { control: 'inline-radio', options: ['ltr', 'rtl'] } },
};
