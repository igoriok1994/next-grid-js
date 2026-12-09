// Loads every entry of the installed package as ES modules in Node, without a DOM.
import assert from 'node:assert/strict';

const root = await import('next-grid-js');
const core = await import('next-grid-js/core');
const { ExportModule } = await import('next-grid-js/export');
const { ClipboardModule } = await import('next-grid-js/clipboard');
const { DetailModule } = await import('next-grid-js/detail');
const { FullWidthModule } = await import('next-grid-js/full-width');
const { GroupingModule } = await import('next-grid-js/grouping');
const { PivotModule } = await import('next-grid-js/pivot');
const { RemoteModule } = await import('next-grid-js/remote');
const { SpansModule } = await import('next-grid-js/spans');
const { ru } = await import('next-grid-js/locale/ru');
const { createGridTheme } = await import('next-grid-js/themes');
assert.equal(typeof root.Grid, 'function');
assert.equal(Object.getPrototypeOf(root.Grid), core.Grid);
assert.equal(ExportModule.moduleName, 'export');
assert.equal(ClipboardModule.moduleName, 'clipboard');
assert.equal(DetailModule.moduleName, 'detail');
assert.equal(FullWidthModule.moduleName, 'full-width');
assert.equal(GroupingModule.moduleName, 'grouping');
assert.equal(PivotModule.moduleName, 'pivot');
assert.equal(RemoteModule.moduleName, 'remote');
assert.equal(SpansModule.moduleName, 'spans');
assert.deepEqual(Object.keys(ru).sort(), Object.keys(root.en).sort());
assert.match(createGridTheme({ accent: '#0e9f6e' }).css, /--next-grid-/);
console.log('ESM load: ok');
