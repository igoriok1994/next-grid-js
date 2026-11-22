import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GridDetailGeometryController } from '../src/grid/GridDetailGeometryController.ts';
import type { PreparedRowHeights } from '../src/grid/GridRowHeightController.ts';
import { UniformRowGeometry } from '../src/rendering/RowGeometry.ts';
import { ViewportModel } from '../src/rendering/ViewportModel.ts';

function controller(): GridDetailGeometryController {
    const viewport = new ViewportModel(26, 0);
    viewport.update({ width: 400, height: 1000, scrollTop: 0, scrollLeft: 0 });
    return new GridDetailGeometryController({
        viewport,
        estimate: 200,
        min: 8,
        max: 1000,
        getOffsets: (): { scrollTop: number; scrollLeft: number } => ({
            scrollTop: 0,
            scrollLeft: 0,
        }),
        writeOffsets: (): void => {},
    });
}

const base = (revision: number): PreparedRowHeights => ({
    geometry: new UniformRowGeometry(3, 26, revision),
    commit: (): void => {},
});

test('published geometry revisions never decrease when the last detail collapses', () => {
    const details = controller();
    const expanded = details.prepare(base(0), [{ key: 'a', rank: 1 }], 'owner');
    expanded.accept!();
    expanded.commit(1000);
    const expandedRevision = expanded.getCommittedGeometry!().revision;
    const collapsed = details.prepare(base(0), [], 'owner');
    collapsed.accept!();
    collapsed.commit(1000);
    assert.ok(
        collapsed.getCommittedGeometry!().revision >= expandedRevision,
        'a stale-revision cache could otherwise be reused',
    );
    details.destroy();
});
