// Loads the installed package with require() in Node, without a DOM. `.` resolves to the UMD
// build; the ES-only subpaths load where Node supports require() of ES modules.
const assert = require('node:assert/strict');

const root = require('next-grid-js');
assert.equal(typeof root.Grid, 'function');
if (process.features.require_module) {
    const { ExportModule } = require('next-grid-js/export');
    const { ClipboardModule } = require('next-grid-js/clipboard');
    assert.equal(typeof require('next-grid-js/core').Grid, 'function');
    assert.equal(ExportModule.moduleName, 'export');
    assert.equal(ClipboardModule.moduleName, 'clipboard');
    console.log('CommonJS load: ok (UMD root, subpaths through require(esm))');
} else {
    console.log('CommonJS load: ok (UMD root; this Node cannot require ES subpaths)');
}
