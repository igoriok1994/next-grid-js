// Bundle sizes of the package entries as an application sees them (Phase 9 budgets).
//
//   node scripts/measure-package-size.mjs [--no-build] [--check] [--source <checkout>]
//
// Builds the library and the adapters (unless --no-build), packs them with `npm pack`, installs
// the archives and the adapters' frameworks into a consumer directory under
// agent_sandbox/package-size/<time>/ and builds one small application
// per scenario with this repository's Vite. For each scenario it reports the gzip size (level 9)
// of the entry chunk and of all JavaScript, and which module markers any of its JavaScript
// contains, so a consumer of `./core` can be checked for code it must not carry, including in a
// secondary or lazy chunk. Scenarios that import an entry the package does not export are
// skipped. `--source` packs another checkout, for example a worktree of an earlier commit, so
// two commits can be compared with the same Vite. Results go to sizes.json in the same directory.
//
// Costs are differences between two scenarios: a module or locale against `./core` alone, an
// adapter against an application with the same framework and `./core` but no adapter; the
// stylesheet is measured on its own. --check fails when an entry or cost exceeds its budget, or
// when a scenario without a module carries one of that module's markers.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceIndex = process.argv.indexOf('--source');
const source = sourceIndex === -1 ? repo : resolve(process.argv[sourceIndex + 1]);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const vite = join(repo, 'node_modules', 'vite', 'bin', 'vite.js');

const BASE = "container: document.getElementById('app'), columnDefs: [], rowData: []";
/** Scenario: its imports and its code. */
const SCENARIOS = {
    core: ["import { Grid } from 'next-grid-js/core';", `new Grid({ ${BASE} });`],
    'core+clipboard': [
        "import { Grid } from 'next-grid-js/core';\nimport { ClipboardModule } from 'next-grid-js/clipboard';",
        `new Grid({ ${BASE}, modules: [ClipboardModule], clipboard: {} });`,
    ],
    'core+export': [
        "import { Grid } from 'next-grid-js/core';\nimport { ExportModule } from 'next-grid-js/export';",
        `new Grid({ ${BASE}, modules: [ExportModule], dataExport: { formats: 'xlsx' } });`,
    ],
    full: ["import { Grid } from 'next-grid-js';", `new Grid({ ${BASE} });`],
    'full+core': [
        "import { Grid } from 'next-grid-js';\nimport { Grid as CoreGrid } from 'next-grid-js/core';",
        `console.log(new Grid({ ${BASE} }) instanceof CoreGrid);`,
    ],
};
const REACT_BASE =
    "import { createElement } from 'react';\nimport { createRoot } from 'react-dom/client';";
const VUE_BASE = "import { createApp, h } from 'vue';";
const SVELTE_BASE =
    "import { mount, unmount } from 'svelte';\nimport { writable } from 'svelte/store';";
const CORE_GRID = "import { Grid } from 'next-grid-js/core';";
Object.assign(SCENARIOS, {
    'core+ru': [
        `${CORE_GRID}\nimport { ru } from 'next-grid-js/locale/ru';`,
        `new Grid({ ${BASE}, localeText: ru });`,
    ],
    'react-base': [
        `${REACT_BASE}\n${CORE_GRID}`,
        `createRoot(document.getElementById('root')).render(createElement('div'));\nnew Grid({ ${BASE} });`,
    ],
    react: [
        `${REACT_BASE}\nimport { NextGrid, reactCellEditor, reactCellRenderer } from 'next-grid-react';`,
        "createRoot(document.getElementById('root')).render(createElement(NextGrid, { columnDefs: [{ colId: 'a', cellRenderer: reactCellRenderer(() => null), cellEditor: reactCellEditor(() => null) }], rowData: [] }));",
    ],
    'vue-base': [
        `${VUE_BASE}\n${CORE_GRID}`,
        `createApp({ render: () => h('div') }).mount('#root');\nnew Grid({ ${BASE} });`,
    ],
    vue: [
        `${VUE_BASE}\nimport { NextGrid, vueCellEditor, vueCellRenderer } from 'next-grid-vue';`,
        "createApp({ render: () => h(NextGrid, { columnDefs: [{ colId: 'a', cellRenderer: vueCellRenderer({ render: () => null }), cellEditor: vueCellEditor({ render: () => null }) }], rowData: [] }) }).mount('#root');",
    ],
    'svelte-base': [
        `${SVELTE_BASE}\n${CORE_GRID}`,
        `console.log(mount, unmount, writable);\nnew Grid({ ${BASE} });`,
    ],
    svelte: [
        `${SVELTE_BASE}\nimport { nextGrid, svelteCellEditor, svelteCellRenderer } from 'next-grid-svelte';`,
        "console.log(mount, unmount, writable);\nnextGrid(document.getElementById('app'), { columnDefs: [{ colId: 'a', cellRenderer: svelteCellRenderer(() => ({})), cellEditor: svelteCellEditor(() => ({})) }], rowData: [] });",
    ],
});
/** Costs: the entry chunk of a scenario minus that of its baseline. */
const COSTS = {
    'export module': ['core+export', 'core'],
    'clipboard module': ['core+clipboard', 'core'],
    'ru locale': ['core+ru', 'core'],
    'next-grid-react': ['react', 'react-base'],
    'next-grid-vue': ['vue', 'vue-base'],
    'next-grid-svelte': ['svelte', 'svelte-base'],
};
/** Budgets in KB gzip: scenarios by their entry chunk, costs by their difference. */
const BUDGETS = {
    // Confirmed by the user on 2026-12-01; `./core` raised from 265 KB on 2026-12-02 (WP7).
    core: 270,
    full: 285,
    'export module': 6,
    'clipboard module': 8,
};
const ADAPTERS = ['next-grid-react', 'next-grid-vue', 'next-grid-svelte'];
const FRAMEWORKS = ['react@19', 'react-dom@19', 'vue@3', 'svelte@5'];

/** Strings that only the named module's code contains. */
const MARKERS = {
    // Code of the module only: since Phase 9 WP4 its English texts live in the core dictionary.
    clipboard: ['grid-clipboard-status', 'grid-cell-pasted', 'Native clipboard data unavailable'],
    export: ['grid-export-button', 'Grid dataExport formats', 'The rows changed during the export'],
};

function run(command, args, cwd) {
    const result = spawnSync(command, args, {
        cwd,
        encoding: 'utf8',
        shell: process.platform === 'win32' && command === npm,
    });
    if (result.status !== 0)
        throw new Error(
            `${command} ${args.join(' ')} stopped (${result.status})\n${result.stderr}`,
        );
    return result.stdout;
}

const kb = (bytes) => +(bytes / 1024).toFixed(1);
const gzip = (text) => gzipSync(text, { level: 9 }).length;

// Checkouts from before the adapters have no workspaces; their adapter scenarios are skipped.
const hasAdapters = existsSync(join(source, 'packages', 'next-grid-react'));
if (!process.argv.includes('--no-build')) {
    run(npm, ['run', 'build'], source);
    if (hasAdapters) run(npm, ['run', 'build:packages'], source);
}
const root = join(
    repo,
    'agent_sandbox',
    'package-size',
    new Date().toISOString().replace(/[:.]/g, '-'),
);
mkdirSync(root, { recursive: true });
const archive = run(npm, ['pack', '--silent', '--pack-destination', root], source)
    .trim()
    .split(/\r?\n/)
    .pop();
if (hasAdapters) run(npm, ['pack', '--workspaces', '--silent', '--pack-destination', root], source);
const adapterArchives = readdirSync(root).filter((file) =>
    ADAPTERS.some((name) => file.startsWith(`${name}-`)),
);
writeFileSync(join(root, 'package.json'), '{ "name": "size-consumer", "private": true }\n');
run(
    npm,
    [
        'install',
        '--no-audit',
        '--no-fund',
        `./${archive}`,
        ...adapterArchives.map((file) => `./${file}`),
        ...(hasAdapters ? FRAMEWORKS : []),
    ],
    root,
);
const exported = Object.keys(
    JSON.parse(readFileSync(join(root, 'node_modules', 'next-grid-js', 'package.json'), 'utf8'))
        .exports,
);

const results = [];
for (const [name, [imports, body]] of Object.entries(SCENARIOS)) {
    const entries = [...imports.matchAll(/'next-grid-js(\/[a-z/]+)?'/g)].map(
        (match) => `.${match[1] ?? ''}`,
    );
    if (!entries.every((entry) => exported.includes(entry))) continue;
    if (!hasAdapters && /'(react|vue|svelte)'/.test(imports)) continue;
    const dir = join(root, name.replace('+', '-'));
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(
        join(dir, 'index.html'),
        '<!doctype html><html><body><div id="root"></div><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n',
    );
    writeFileSync(
        join(dir, 'src', 'main.js'),
        `${imports}\nimport 'next-grid-js/styles.css';\n${body}\n`,
    );
    // Vue's compile-time flags, as an application defines them.
    writeFileSync(
        join(dir, 'vite.config.mjs'),
        "export default { define: { __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' } };\n",
    );
    run(process.execPath, [vite, 'build', '--logLevel', 'warn'], dir);
    const assets = join(dir, 'dist', 'assets');
    const scripts = readdirSync(assets).filter((file) => file.endsWith('.js'));
    const entry = scripts.find((file) => file.startsWith('index-'));
    const texts = scripts.map((file) => readFileSync(join(assets, file), 'utf8'));
    const entryText = texts[scripts.indexOf(entry)];
    const total = texts.reduce((sum, text) => sum + gzip(text), 0);
    results.push({
        scenario: name,
        'entry gzip KB': kb(gzip(entryText)),
        'all JS gzip KB': kb(total),
        chunks: scripts.length,
        ...Object.fromEntries(
            Object.entries(MARKERS).map(([module, markers]) => [
                module,
                `${markers.filter((marker) => texts.some((text) => text.includes(marker))).length}/${markers.length}`,
            ]),
        ),
    });
}
console.table(results);
const entrySize = (scenario) =>
    results.find((item) => item.scenario === scenario)?.['entry gzip KB'];
const costs = [];
for (const [name, [scenario, baseline]] of Object.entries(COSTS)) {
    const [measured, base] = [entrySize(scenario), entrySize(baseline)];
    if (measured !== undefined && base !== undefined)
        costs.push({ cost: name, 'gzip KB': +(measured - base).toFixed(1) });
}
const css = join(root, 'node_modules', 'next-grid-js', 'dist', 'next-grid-js.css');
if (existsSync(css)) costs.push({ cost: 'styles.css', 'gzip KB': kb(gzip(readFileSync(css))) });
console.table(costs);
const over = Object.entries(BUDGETS).flatMap(([name, budget]) => {
    const size = entrySize(name) ?? costs.find((item) => item.cost === name)?.['gzip KB'];
    if (size === undefined) return [`${name}: not measured (budget ${budget} KB)`];
    return size > budget ? [`${name}: ${size} KB, budget ${budget} KB`] : [];
});
// A scenario carries a module's code only when it imports the module: `full*` imports both,
// `core+<module>` the one it names. A marker anywhere else is optional code that leaked in.
for (const item of results)
    for (const module of Object.keys(MARKERS)) {
        const expected =
            item.scenario.startsWith('full') || item.scenario.split('+').includes(module);
        const found = Number(String(item[module]).split('/')[0]);
        if (!expected && found > 0)
            over.push(`${item.scenario}: ${item[module]} ${module} markers without the module`);
    }
const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: source,
    encoding: 'utf8',
});
writeFileSync(
    join(root, 'sizes.json'),
    JSON.stringify(
        {
            commit: commit.stdout.trim(),
            dirty:
                spawnSync('git', ['status', '--porcelain', '--', 'src'], {
                    cwd: source,
                    encoding: 'utf8',
                }).stdout.trim() !== '',
            vite: JSON.parse(
                readFileSync(join(repo, 'node_modules', 'vite', 'package.json'), 'utf8'),
            ).version,
            measuredAt: new Date().toISOString(),
            results,
            costs,
            budgets: BUDGETS,
        },
        null,
        2,
    ) + '\n',
);
console.log(`Sizes: ${join(root, 'sizes.json')}`);
if (over.length) {
    console.log(`Failed checks:\n${over.map((line) => `- ${line}`).join('\n')}`);
    if (process.argv.includes('--check')) process.exitCode = 1;
} else console.log('Every budget holds, and no scenario carries a module it does not import.');
