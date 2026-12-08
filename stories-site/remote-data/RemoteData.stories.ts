import type { Meta } from '@storybook/html-vite';
import { exampleStory } from '../story';
import { infiniteRows } from './infinite-rows';
import infiniteRowsCode from './infinite-rows.ts?raw';
import { liveViewport } from './live-viewport';
import liveViewportCode from './live-viewport.ts?raw';
import { serverSideRows } from './server-side-rows';
import serverSideRowsCode from './server-side-rows.ts?raw';

const meta: Meta = {
    title: 'Remote data',
};
export default meta;

export const InfiniteRows = {
    name: 'Infinite rows',
    ...exampleStory(infiniteRows, infiniteRowsCode),
};

export const ServerSideRows = {
    name: 'Server-side rows',
    ...exampleStory(serverSideRows, serverSideRowsCode),
};

export const LiveViewport = {
    name: 'Live viewport',
    ...exampleStory(liveViewport, liveViewportCode),
};
