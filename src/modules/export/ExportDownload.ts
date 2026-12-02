import type { DataExportResult } from '../../types/export.ts';

/** How long the object URL stays valid; some browsers start the download asynchronously. */
const REVOKE_DELAY_MS = 10_000;

/**
 * Saves an export result through a temporary download link. Formatting stays in the export
 * command; this is the only part that touches the browser's download machinery.
 */
export function downloadExportResult(document: Document, result: Readonly<DataExportResult>): void {
    const view = document.defaultView;
    if (!view) throw new Error('Downloads need a browser window');
    const content = result.format === 'xlsx' ? (result.bytes as BlobPart) : result.text;
    const url = view.URL.createObjectURL(new view.Blob([content], { type: result.mimeType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = result.fileName;
    link.hidden = true;
    (document.body ?? document.documentElement).appendChild(link);
    try {
        link.click();
    } finally {
        link.remove();
        view.setTimeout(() => view.URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    }
}
