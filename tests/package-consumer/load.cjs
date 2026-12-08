// Loads the installed package with require() in Node, without a DOM. `.` resolves to the UMD
// build; the ES-only subpaths load where Node supports require() of ES modules.
const assert = require('node:assert/strict');

const root = require('next-grid-js');
assert.equal(typeof root.Grid, 'function');
if (process.features.require_module) {
    const { ExportModule } = require('next-grid-js/export');
    const { ClipboardModule } = require('next-grid-js/clipboard');
    const { DetailModule } = require('next-grid-js/detail');
    const { FullWidthModule } = require('next-grid-js/full-width');
    const { GroupingModule } = require('next-grid-js/grouping');
    const { PivotModule } = require('next-grid-js/pivot');
    const { RemoteModule } = require('next-grid-js/remote');
    const { SpansModule } = require('next-grid-js/spans');
    assert.equal(typeof require('next-grid-js/core').Grid, 'function');
    assert.equal(ExportModule.moduleName, 'export');
    assert.equal(ClipboardModule.moduleName, 'clipboard');
    assert.equal(DetailModule.moduleName, 'detail');
    assert.equal(FullWidthModule.moduleName, 'full-width');
    assert.equal(GroupingModule.moduleName, 'grouping');
    assert.equal(PivotModule.moduleName, 'pivot');
    assert.equal(RemoteModule.moduleName, 'remote');
    assert.equal(SpansModule.moduleName, 'spans');
    console.log('CommonJS load: ok (UMD root, subpaths through require(esm))');
} else {
    console.log('CommonJS load: ok (UMD root; this Node cannot require ES subpaths)');
}
