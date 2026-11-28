import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

test('Phase 8 type contracts preserve source/result separation and legacy generic APIs', () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const config = ts.readConfigFile(`${root}/tests/tsconfig.json`, ts.sys.readFile);
    assert.equal(config.error, undefined);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, `${root}/tests`);
    assert.deepEqual(parsed.errors, []);
    const program = ts.createProgram(
        [
            `${root}/tests/fixtures/phase8-type-contracts.ts`,
            `${root}/tests/fixtures/type-contracts.ts`,
        ],
        parsed.options,
    );
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.equal(
        diagnostics.length,
        0,
        ts.formatDiagnosticsWithColorAndContext(diagnostics, {
            getCurrentDirectory: (): string => root,
            getCanonicalFileName: (path): string => path,
            getNewLine: (): string => '\n',
        }),
    );
});
