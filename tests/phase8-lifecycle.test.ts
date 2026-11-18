import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridCommandPipeline } from '../src/grid/GridCommandPipeline.ts';
import { GridStateModel } from '../src/grid/GridStateModel.ts';
import { GridEventService } from '../src/grid/GridEventService.ts';
import { ColumnModel } from '../src/model/ColumnModel.ts';
import { ServerSideRowModel } from '../src/model/RemoteRowModel.ts';
import { ValueService } from '../src/model/ValueService.ts';
import type { RemoteRowsRequest, RemoteRowsResult } from '../src/types.ts';

test('WP11 ten pending remote lifecycles abort requests, dispose once and ignore late completion', async () => {
    interface Row {
        id: string;
    }
    const retained: GridCommandPipeline<Row>[] = [];
    for (let cycle = 0; cycle < 10; cycle++) {
        let resolve: ((value: RemoteRowsResult<Row>) => void) | undefined;
        let request: Readonly<RemoteRowsRequest> | undefined;
        let requests = 0;
        let disposals = 0;
        let deliveries = 0;
        const rows = new ServerSideRowModel<Row>({
            initialRowCount: { kind: 'known', count: 10 },
            blockSize: 2,
            prefetchBlocks: 0,
            maxBlocks: 2,
            retryCount: 0,
            datasource: {
                getRows: (value): Promise<RemoteRowsResult<Row>> => {
                    requests++;
                    request = value;
                    return new Promise((done) => {
                        resolve = done;
                    });
                },
                destroy: (): void => {
                    disposals++;
                },
            },
        });
        const columns = new ColumnModel<Row>([{ key: 'id' }]);
        const events = new GridEventService();
        events.addEventListener('modelUpdated', () => {
            deliveries++;
        });
        const pipeline = new GridCommandPipeline({
            rowModel: rows,
            columnModel: columns,
            eventService: events,
            stateModel: new GridStateModel(undefined, (id) => columns.hasColumn(id)),
            valueService: new ValueService<Row>(),
            hooks: {
                resetScrollTop(): void {},
                updatePresentation(): void {},
                scheduleRender(): void {},
            },
        });
        pipeline.initialize();
        retained.push(pipeline);
        try {
            rows.setRange({ first: 0, last: 1 });
            await Promise.resolve();
            assert.equal(requests, 1);
            assert.ok(request);
            assert.ok(resolve);
            pipeline.destroy();
            pipeline.destroy();
            assert.equal(disposals, 1);
            assert.equal(request.signal.aborted, true);
            resolve({
                startRow: 0,
                rows: [{ id: 'late-a' }, { id: 'late-b' }],
                rowCount: { kind: 'final', count: 2 },
            });
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            assert.equal(requests, 1);
            assert.equal(deliveries, 0);
            assert.equal(disposals, 1);
        } finally {
            pipeline.destroy();
        }
    }
    assert.equal(retained.length, 10);
});
