import { Grid } from '../../../src/grid/FullGrid';
import type {
    ColumnDef,
    ColumnGroupDef,
    ColumnMenuItem,
    ColumnMenuOptions,
    GridErrorEvent,
    GridEventSource,
    GridRenderDiagnostics,
    GridState,
} from '../../../src/types';
import '../../../src/styles/grid.scss';

interface TestRow {
    index: number;
    value: number;
}
interface CreateOptions {
    foreign?: boolean;
    longHeader?: boolean;
    groups?: boolean;
    groupDefinitions?: readonly ColumnGroupDef[];
    pinned?: boolean;
    direction?: 'ltr' | 'rtl';
    lazy?: boolean;
    rows?: number;
    columns?: number;
    instrument?: boolean;
    locked?: boolean;
    menu?:
        | false
        | 'custom'
        | 'throwProvider'
        | 'mutateProvider'
        | 'asyncProvider'
        | 'throwAction'
        | 'asyncAction'
        | 'destroyAction'
        | 'tooMany'
        | 'malformed'
        | 'complete'
        | 'empty'
        | 'emptyItems'
        | 'shrinking';
    initialState?: Readonly<GridState>;
}
const host = document.querySelector<HTMLElement>('#grid');
if (!host) throw new Error('Missing production pinned host');
let calls = 0;
let frames: Readonly<GridRenderDiagnostics>[] = [];
const trace: string[] = [];
const sources: GridEventSource[] = [];
const errors: GridErrorEvent[] = [];
let customCalls = 0;
let menuOpens = 0;
let frozenParams = false;
let failFormatter = false;
let destroyFromFormatter = false;
let getterCalls = 0;
let sourceCalls = 0;
let rows: readonly TestRow[] | null = null;
let grid: Grid<TestRow>;
let foreignFrame: HTMLIFrameElement | null = null;
function create(options: CreateOptions = {}): string | null {
    grid?.destroy();
    foreignFrame?.remove();
    foreignFrame = null;
    let container = host!;
    if (options.foreign) {
        foreignFrame = document.createElement('iframe');
        foreignFrame.id = 'foreign-grid';
        foreignFrame.style.cssText = 'width: 950px; height: 550px; border: 0';
        document.body.appendChild(foreignFrame);
        const doc = foreignFrame.contentDocument;
        if (!doc) throw new Error('Missing foreign grid document');
        for (const stylesheet of document.querySelectorAll('style, link[rel="stylesheet"]'))
            doc.head.appendChild(stylesheet.cloneNode(true));
        container = doc.createElement('div');
        container.style.cssText = 'width: 900px; height: 500px';
        doc.body.appendChild(container);
    }
    frames = [];
    trace.length = 0;
    sources.length = 0;
    errors.length = 0;
    customCalls = 0;
    menuOpens = 0;
    frozenParams = false;
    failFormatter = false;
    destroyFromFormatter = false;
    calls = 0;
    getterCalls = 0;
    sourceCalls = 0;
    const columnCount = options.columns ?? 100;
    const rowCount = options.rows ?? 1000;
    rows = options.lazy
        ? null
        : Array.from({ length: rowCount }, (_, index) => ({ index, value: rowCount - index }));
    const definitions: readonly ColumnDef<TestRow>[] = Array.from(
        { length: columnCount },
        (_, index) => ({
            key: 'value',
            colId: `c${index}`,
            name: options.longHeader && index === 0 ? 'W'.repeat(200) : `Column ${index}`,
            cellDataType: 'number',
            width: 100,
            pinned: options.pinned
                ? index === 0
                    ? 'start'
                    : index === columnCount - 1
                      ? 'end'
                      : null
                : null,
            isSortable: !options.locked,
            isFilterable: true,
            isResizable: !options.locked,
            isMovable: !options.locked,
            valueGetter:
                options.instrument && index < 2
                    ? ({ data }): number => {
                          getterCalls++;
                          return data.value;
                      }
                    : undefined,
            formatter: ({ data }): string => {
                if (destroyFromFormatter && index === 0) grid.destroy();
                if (failFormatter && index === 0)
                    throw new Error('menu measurement formatter failed');
                calls++;
                return `${data.index}:c${index}`;
            },
        }),
    );
    const menu: false | Readonly<ColumnMenuOptions<TestRow>> | undefined =
        options.menu === false
            ? false
            : options.menu === 'emptyItems'
              ? { getItems: (): readonly ColumnMenuItem<TestRow>[] => [] }
              : options.menu === 'shrinking'
                ? {
                      // The first open shows every built-in; later opens keep only Hide.
                      getMenuItems: ({ defaultItems }) =>
                          menuOpens++ === 0
                              ? defaultItems
                              : defaultItems.filter((item) => item.id === 'hide'),
                  }
                : options.menu === 'complete' || options.menu === 'empty'
                  ? {
                        getMenuItems: ({ params, defaultItems }) =>
                            options.menu === 'empty'
                                ? []
                                : [
                                      {
                                          kind: 'custom',
                                          name: 'Count',
                                          action: (): void => {
                                              customCalls++;
                                          },
                                      },
                                      { kind: 'separator' },
                                      { kind: 'builtin', id: 'hide', name: `Hide ${params.name}` },
                                      ...defaultItems.filter(
                                          (item) => item.id === 'clear-sort' || item.id === 'reset',
                                      ),
                                      { kind: 'separator' },
                                  ],
                    }
                  : options.menu
                    ? {
                          getItems: (params): readonly ColumnMenuItem<TestRow>[] => {
                              frozenParams =
                                  Object.isFrozen(params) && Object.isFrozen(params.column);
                              if (options.menu === 'throwProvider')
                                  throw new Error('provider failed');
                              if (options.menu === 'mutateProvider')
                                  params.api.setColumnVisibility(params.colId, false);
                              if (options.menu === 'asyncProvider')
                                  return Promise.reject(
                                      new Error('async provider'),
                                  ) as unknown as readonly ColumnMenuItem<TestRow>[];
                              if (options.menu === 'malformed')
                                  return [
                                      {
                                          name: '<img src=x>',
                                          html: 'bad',
                                          action: (): void => undefined,
                                      },
                                  ] as unknown as readonly ColumnMenuItem<TestRow>[];
                              const action = (): unknown => {
                                  customCalls++;
                                  if (options.menu === 'throwAction')
                                      throw new Error('action failed');
                                  if (options.menu === 'asyncAction')
                                      return Promise.reject(new Error('async action'));
                                  if (options.menu === 'destroyAction') params.api.destroy();
                                  else params.api.setColumnVisibility(params.colId, false);
                                  return undefined;
                              };
                              return Array.from(
                                  { length: options.menu === 'tooMany' ? 33 : 1 },
                                  () => ({
                                      name: '<img src=x onerror=bad()> Custom',
                                      action,
                                  }),
                              );
                          },
                      }
                    : undefined;
    try {
        grid = new Grid({
            container,
            columnDefs: definitions,
            direction: options.direction,
            columnMenu: menu,
            columnGroups:
                options.groupDefinitions ??
                (options.groups
                    ? [
                          {
                              groupId: 'all',
                              name: 'All values',
                              children: [
                                  'c0',
                                  {
                                      groupId: 'middle',
                                      name: 'Details',
                                      children: [
                                          'c1',
                                          'c2',
                                          {
                                              groupId: 'nested',
                                              name: 'Nested',
                                              children: ['c3', 'c4'],
                                          },
                                      ],
                                  },
                                  ...Array.from(
                                      { length: columnCount - 5 },
                                      (_, index) => `c${index + 5}`,
                                  ),
                              ],
                          },
                      ]
                    : undefined),
            ...(options.lazy
                ? {
                      rowSource: {
                          getRowCount: (): number => 1_000_000,
                          getRow: (index: number): TestRow => {
                              sourceCalls++;
                              return { index, value: rowCount - index };
                          },
                      },
                  }
                : {
                      rowData: rows!,
                  }),
            initialState: options.initialState,
            diagnostics: {
                onFrame: (frame): void => {
                    frames.push(frame);
                },
            },
            onColumnStateChanged: (event): void => {
                trace.push('column');
                sources.push(event.source);
            },
            onStateChanged: (): void => {
                trace.push('state');
            },
            onModelUpdated: (): void => {
                trace.push('model');
            },
            onError: (event): void => {
                errors.push(event);
            },
        });
        return null;
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}
create();
window.nextGridPinnedFixture = {
    create,
    get grid(): Grid<TestRow> {
        return grid;
    },
    get calls(): number {
        return calls;
    },
    get frames(): readonly Readonly<GridRenderDiagnostics>[] {
        return frames;
    },
    get trace(): readonly string[] {
        return trace;
    },
    get sources(): readonly GridEventSource[] {
        return sources;
    },
    get errors(): readonly GridErrorEvent[] {
        return errors;
    },
    get customCalls(): number {
        return customCalls;
    },
    get frozenParams(): boolean {
        return frozenParams;
    },
    get getterCalls(): number {
        return getterCalls;
    },
    get sourceCalls(): number {
        return sourceCalls;
    },
    get rows(): readonly TestRow[] | null {
        return rows;
    },
    failFormatting(): void {
        failFormatter = true;
    },
    destroyDuringFormatting(): void {
        destroyFromFormatter = true;
    },
    clear(): void {
        calls = 0;
        getterCalls = 0;
        sourceCalls = 0;
        trace.length = 0;
        sources.length = 0;
        errors.length = 0;
        frames.length = 0;
    },
};
declare global {
    interface Window {
        nextGridPinnedFixture: {
            create(options?: CreateOptions): string | null;
            readonly grid: Grid<TestRow>;
            readonly calls: number;
            readonly frames: readonly Readonly<GridRenderDiagnostics>[];
            readonly trace: readonly string[];
            readonly sources: readonly GridEventSource[];
            readonly errors: readonly GridErrorEvent[];
            readonly customCalls: number;
            readonly frozenParams: boolean;
            readonly getterCalls: number;
            readonly sourceCalls: number;
            readonly rows: readonly TestRow[] | null;
            failFormatting(): void;
            destroyDuringFormatting(): void;
            clear(): void;
        };
    }
}
