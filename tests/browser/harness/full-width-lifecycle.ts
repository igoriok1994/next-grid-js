import 'next-grid-js/styles.css';
import { Grid } from 'next-grid-js';
import type { GridApi, MountedRowContent, RowContentParams } from 'next-grid-js';

interface Row {
    id: string;
    label: string;
}

export async function verifyFullWidthLifecycle(): Promise<{
    factories: number;
    updates: number;
    destroys: number;
    generations: number[];
    readonlyContext: boolean;
    guardedWrites: number;
    focusRecovered: boolean;
    errors: string[];
}> {
    const host = document.createElement('div');
    host.style.cssText = 'width:600px;height:240px';
    document.body.append(host);
    const counters = {
        factories: 0,
        updates: 0,
        destroys: 0,
        generations: [] as number[],
        readonlyContext: true,
        guardedWrites: 0,
        focusRecovered: false,
        errors: [] as string[],
    };
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: String(i), label: 'Original' }));
    const apis: GridApi<Row>[] = [];
    const inspect = (params: Readonly<RowContentParams<Row>>): void => {
        apis.push(params.api);
        counters.readonlyContext &&=
            params.document === document &&
            Object.isFrozen(params) &&
            JSON.stringify(params.address) === JSON.stringify({ rowId: '1' });
        params.api.getState();
        for (const write of [
            (): void => params.api.resetRowHeights(),
            (): void => params.api.destroy(),
        ]) {
            try {
                write();
            } catch {
                counters.guardedWrites++;
            }
        }
    };
    const grid = new Grid<Row>({
        container: host,
        columnDefs: [
            { key: 'id', width: 80 },
            { key: 'label', width: 1000 },
        ],
        rowData: rows,
        getRowId: (row): string => row.id,
        cellSelection: false,
        rowSelection: false,
        variableRowHeights: false,
        getFullWidth: (params): boolean => params.data.id === '1',
        fullWidthHeight: { estimatedHeight: 80, measureHeight: false },
        fullWidthRenderer: (params): MountedRowContent<Row, RowContentParams<Row>> => {
            counters.factories++;
            counters.generations.push(params.mountGeneration);
            inspect(params);
            const element = document.createElement('button');
            element.textContent = params.data.label;
            return {
                element,
                update: (next): void => {
                    counters.updates++;
                    inspect(next);
                    element.textContent = next.data.label;
                    if (next.data.label === 'Fail') throw new Error('WP3 update failure');
                },
                destroy: (): void => {
                    counters.destroys++;
                },
            };
        },
    });
    grid.addEventListener('error', (event) => counters.errors.push(String(event.message)));
    const frame = async (): Promise<void> => {
        for (let i = 0; i < 3; i++)
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    try {
        await frame();
        const button = host.querySelector<HTMLButtonElement>('.grid-row-content-inner button')!;
        if (!button) throw new Error('Full-width content did not mount');
        host.querySelector<HTMLElement>('.grid-body-viewport')!.scrollLeft = 200;
        await frame();
        if (counters.factories !== 1 || counters.updates !== 0)
            throw new Error('Geometry movement remounted content');
        grid.applyRowTransaction({ update: [{ rowId: '1', data: { id: '1', label: 'Updated' } }] });
        await frame();
        if (
            host.querySelector('.grid-row-content-inner button') !== button ||
            button.textContent !== 'Updated'
        )
            throw new Error('Same-owner update replaced its adopted root');
        button.focus();
        grid.applyRowTransaction({ update: [{ rowId: '1', data: { id: '1', label: 'Fail' } }] });
        await frame();
        counters.focusRecovered =
            document.activeElement === host.querySelector('.grid-interaction-root');
        const errorCount = counters.errors.length;
        host.querySelector<HTMLElement>('.grid-body-viewport')!.scrollLeft = 210;
        await frame();
        if (counters.errors.length !== errorCount)
            throw new Error('Stable error was retried without content invalidation');
        grid.applyRowTransaction({
            update: [{ rowId: '1', data: { id: '1', label: 'Recovered' } }],
        });
        await frame();
        if (host.querySelector('.grid-row-content-inner button')?.textContent !== 'Recovered')
            throw new Error('Content did not recover');
        const viewport = host.querySelector<HTMLElement>('.grid-body-viewport')!;
        viewport.scrollTop = 100_000;
        await frame();
        if (
            counters.factories !== counters.destroys ||
            host.querySelector('.grid-row-content-inner button')
        )
            throw new Error('Offscreen content was not disposed');
        viewport.scrollTop = 0;
        await frame();
        if (host.querySelector('.grid-row-content-inner button')?.textContent !== 'Recovered')
            throw new Error('Returning content did not remount');
    } finally {
        grid.destroy();
        host.remove();
    }
    counters.readonlyContext &&= apis.every((api) => api === grid);
    return counters;
}

export async function verifyInvalidFullWidthContent(): Promise<
    {
        mode: string;
        errors: number;
        destroys: number;
        survivingExternalRoot: boolean;
    }[]
> {
    const results = [];
    for (const mode of ['connected', 'foreign', 'shared', 'async', 'rejected', 'asyncUpdate']) {
        const host = document.createElement('div');
        host.style.cssText = 'width:400px;height:240px';
        document.body.append(host);
        const external = document.createElement('section');
        if (mode === 'connected') document.body.append(external);
        const root =
            mode === 'foreign'
                ? document.implementation.createHTMLDocument().createElement('section')
                : external;
        let errors = 0,
            destroys = 0;
        const resolvers: ((value: MountedRowContent<Row>) => void)[] = [];
        const instance = {
            element: root,
            destroy: (): void => {
                destroys++;
            },
        };
        const grid = new Grid<Row>({
            container: host,
            columnDefs: [{ key: 'id' }],
            rowData: [
                { id: 'a', label: '' },
                { id: 'b', label: '' },
            ],
            getRowId: (row): string => row.id,
            cellSelection: false,
            rowSelection: false,
            getFullWidth: (): boolean => true,
            fullWidthHeight: { estimatedHeight: 50, measureHeight: false },
            onError: (): void => {
                errors++;
            },
            fullWidthRenderer: (): MountedRowContent<Row> => {
                if (mode === 'asyncUpdate')
                    return {
                        element: document.createElement('section'),
                        update: async (): Promise<void> => {
                            throw new Error('Invalid asynchronous update');
                        },
                        destroy: (): void => {
                            destroys++;
                        },
                    };
                if (mode === 'rejected')
                    return Promise.reject(new Error('Invalid asynchronous factory')) as never;
                if (mode === 'async')
                    return new Promise<MountedRowContent<Row>>((done) => {
                        resolvers.push(done);
                    }) as never;
                return instance;
            },
        });
        await new Promise<void>((done) => requestAnimationFrame(() => done()));
        if (mode === 'asyncUpdate') {
            grid.applyRowTransaction({
                update: [{ rowId: 'a', data: { id: 'a', label: 'next' } }],
            });
            await new Promise<void>((done) => requestAnimationFrame(() => done()));
        }
        grid.destroy();
        for (const resolve of resolvers)
            resolve({
                element: document.createElement('section'),
                destroy: (): void => {
                    destroys++;
                },
            });
        await Promise.resolve();
        await Promise.resolve();
        results.push({
            mode,
            errors,
            destroys,
            survivingExternalRoot: mode !== 'connected' || external.isConnected,
        });
        host.remove();
        external.remove();
    }
    return results;
}
