import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installGridModules, type GridModuleServices } from '../src/grid/modules/GridModules.ts';
import { ExportModule } from '../src/modules/export/ExportModule.ts';
import { requiredMenuModule } from '../src/grid/modules/ModuleRequirements.ts';
import { DEFAULT_GRID_TEXT } from '../src/locale/GridText.ts';
import type { DataExportResult, GridOptions } from '../src/types.ts';

/** A document whose download link records the file it saves. */
function createDownloadDocument(saved: string[]): Document {
    const view = {
        URL: { createObjectURL: (): string => 'blob:export', revokeObjectURL: (): void => {} },
        Blob: class {},
        setTimeout: (): number => 0,
    };
    const link = {
        href: '',
        download: '',
        hidden: false,
        click(): void {
            saved.push(this.download);
        },
        remove(): void {},
    };
    return {
        defaultView: view,
        createElement: () => link,
        body: { appendChild: (): void => {} },
    } as unknown as Document;
}

test('downloadExport saves a finished export when the grid is destroyed before the wait ends', async () => {
    const [instance] = installGridModules(
        {},
        {},
        { modules: [ExportModule] } as unknown as GridOptions<object>,
        { text: DEFAULT_GRID_TEXT },
    );
    const saved: string[] = [];
    instance.connect!({
        document: createDownloadDocument(saved),
    } as unknown as GridModuleServices<object>);
    const result = Object.freeze({
        format: 'csv',
        fileName: 'members.csv',
        mimeType: 'text/csv',
        text: 'Name',
    }) as unknown as DataExportResult;
    let finish!: (value: DataExportResult) => void;
    // The export finishes, then the grid goes before `downloadExport` resumes.
    (instance as unknown as { exporter: object }).exporter = {
        export: (): Promise<DataExportResult> => new Promise((resolve) => (finish = resolve)),
        destroy: (): void => {},
    };
    const download = instance.api!.downloadExport!({ format: 'csv' });
    finish(result);
    instance.destroy!();
    assert.equal(await download, result);
    assert.deepEqual(saved, ['members.csv']);
});

test('only the reserved export ids name ExportModule as missing', () => {
    for (const format of ['csv', 'xlsx', 'json', 'markdown'])
        assert.equal(requiredMenuModule(`export-${format}`), 'ExportModule');
    assert.equal(requiredMenuModule('export-pdf'), undefined);
    assert.equal(requiredMenuModule('copy'), 'ClipboardModule');
});
