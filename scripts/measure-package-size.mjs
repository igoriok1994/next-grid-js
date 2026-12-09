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
    'core+detail': [
        "import { Grid } from 'next-grid-js/core';\nimport { DetailModule } from 'next-grid-js/detail';",
        `new Grid({ ${BASE}, modules: [DetailModule], detail: { isMaster: () => true, renderer: () => ({ element: document.createElement('div'), destroy() {} }) } });`,
    ],
    'core+full-width': [
        "import { Grid } from 'next-grid-js/core';\nimport { FullWidthModule } from 'next-grid-js/full-width';",
        `new Grid({ ${BASE}, modules: [FullWidthModule], getFullWidth: () => false, fullWidthRenderer: () => ({ element: document.createElement('div'), destroy() {} }) });`,
    ],
    'core+grouping': [
        "import { Grid } from 'next-grid-js/core';\nimport { GroupingModule } from 'next-grid-js/grouping';",
        `new Grid({ ${BASE}, modules: [GroupingModule], rowGrouping: { columns: ['a'] } });`,
    ],
    'core+pivot': [
        "import { Grid } from 'next-grid-js/core';\nimport { PivotModule } from 'next-grid-js/pivot';",
        `new Grid({ ${BASE}, modules: [PivotModule], pivot: { rowGroupColumns: [], pivotColumns: ['a'], measures: [{ measureId: 'n', colId: 'a', aggFunc: 'count' }] } });`,
    ],
    'core+remote': [
        "import { Grid } from 'next-grid-js/core';\nimport { RemoteModule } from 'next-grid-js/remote';",
        "new Grid({ container: document.getElementById('app'), columnDefs: [], modules: [RemoteModule], rowModelType: 'infinite', datasource: { getRows() {} } });",
    ],
    'core+spans': [
        "import { Grid } from 'next-grid-js/core';\nimport { SpansModule } from 'next-grid-js/spans';",
        `new Grid({ ${BASE}, modules: [SpansModule], cellSpans: [] });`,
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
// An application with no component of its own: an Angular one would need the Angular compiler.
const ANGULAR_BASE =
    "import { createComponent, provideZonelessChangeDetection } from '@angular/core';\nimport { createApplication } from '@angular/platform-browser';";
const ANGULAR_APP =
    'const app = await createApplication({ providers: [provideZonelessChangeDetection()] });';
Object.assign(SCENARIOS, {
    'core+ru': [
        `${CORE_GRID}\nimport { ru } from 'next-grid-js/locale/ru';`,
        `new Grid({ ${BASE}, localeText: ru });`,
    ],
    themes: [
        `${CORE_GRID}
import { createGridTheme } from 'next-grid-js/themes';`,
        `new Grid({ ${BASE} });
console.log(createGridTheme({ accent: '#0e9f6e' }).css);`,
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
    'angular-base': [
        `${ANGULAR_BASE}\n${CORE_GRID}`,
        `${ANGULAR_APP}\nconsole.log(createComponent, app);\nnew Grid({ ${BASE} });`,
    ],
    // `NextGrid` stands in for the renderer and editor components: the factories only keep them.
    angular: [
        `${ANGULAR_BASE}\nimport { angularCellEditor, angularCellRenderer, NextGrid } from 'next-grid-angular';`,
        `${ANGULAR_APP}\nconst ref = createComponent(NextGrid, { environmentInjector: app.injector, hostElement: document.getElementById('app') });\nref.setInput('columnDefs', [{ colId: 'a', cellRenderer: angularCellRenderer(NextGrid), cellEditor: angularCellEditor(NextGrid) }]);\nref.setInput('rowData', []);\napp.attachView(ref.hostView);`,
    ],
});
/** Costs: the entry chunk of a scenario minus that of its baseline. */
const COSTS = {
    'export module': ['core+export', 'core'],
    'detail module': ['core+detail', 'core'],
    'full-width module': ['core+full-width', 'core'],
    'grouping module': ['core+grouping', 'core'],
    'pivot module': ['core+pivot', 'core'],
    'remote module': ['core+remote', 'core'],
    'spans module': ['core+spans', 'core'],
    'clipboard module': ['core+clipboard', 'core'],
    'ru locale': ['core+ru', 'core'],
    'themes entry': ['themes', 'core'],
    'next-grid-react': ['react', 'react-base'],
    'next-grid-vue': ['vue', 'vue-base'],
    'next-grid-svelte': ['svelte', 'svelte-base'],
    'next-grid-angular': ['angular', 'angular-base'],
};
/** Budgets in KB gzip: scenarios by their entry chunk, costs by their difference. */
const BUDGETS = {
    // Confirmed by the user on 2026-12-01; `./core` raised from 265 KB on 2026-12-02 (WP7).
    core: 270,
    full: 285,
    'export module': 6,
    'clipboard module': 8,
    // Confirmed by the user on 2026-12-07 (measured 8.3 and 1.3 KB).
    'detail module': 10,
    'full-width module': 2,
    // Confirmed by the user on 2026-12-07 (pivot measured 20.8 KB). Raised twice the same day as
    // shared code left `./core`: the remote code server pivot imports (27 and 29 KB), then the
    // hierarchy index and sequences that grouping, pivot and remote share (measured 27.5, 34.1
    // and 37.2 KB).
    'grouping module': 30,
    'pivot module': 37,
    'remote module': 40,
    // Confirmed by the user on 2026-12-07 (measured 3.1 KB).
    'spans module': 5,
    // Proposed on 2026-12-09; pending the user's confirmation (themes entry measured 4.2 KB, each theme file 1.1 to 1.2 KB).
    'themes entry': 5,
    'slate.css': 2,
    'jade.css': 2,
    'fjord.css': 2,
    // Confirmed by the user on 2026-12-04 (Angular plan A3, measured 4.7 KB).
    'next-grid-angular': 6,
};
const WORKSPACE_ADAPTERS = ['next-grid-react', 'next-grid-vue', 'next-grid-svelte'];
/** ng-packagr writes a complete package to dist/: it is packed from there. */
const ANGULAR = 'next-grid-angular';
const ADAPTERS = [...WORKSPACE_ADAPTERS, ANGULAR];
const FRAMEWORKS = ['react@19', 'react-dom@19', 'vue@3', 'svelte@5'];
// The compiler CLI holds the linker, and brings Babel.
const ANGULAR_PACKAGES = [
    '@angular/core@22',
    '@angular/common@22',
    '@angular/platform-browser@22',
    '@angular/compiler-cli@22',
];

/** Strings that only the named module's code contains. */
const MARKERS = {
    // Code of the module only: since Phase 9 WP4 its English texts live in the core dictionary.
    clipboard: ['grid-clipboard-status', 'grid-cell-pasted', 'Native clipboard data unavailable'],
    export: ['grid-export-button', 'Grid dataExport formats', 'The rows changed during the export'],
    detail: [
        'Detail isMaster must return a boolean',
        'Detail update must be synchronous',
        'Unknown or unavailable detail master',
    ],
    'full-width': [
        'Full-width update must be synchronous',
        'Full-width factories must return synchronous content',
        'Full-width factory must return a fresh owned instance',
    ],
    grouping: [
        'Cannot use a destroyed client hierarchy',
        'Stale or reentrant client hierarchy preparation',
        'Tree input contains an object cycle',
    ],
    pivot: [
        'Pivot result view is disposed',
        'Reentrant pivot preparation',
        'Remote pivot matching count exceeds source count',
    ],
    spans: ['Stale or disposed span preparation', 'Unresolved span anchor', 'Missing span anchor'],
    remote: [
        'Cannot use a destroyed/transitioning remote row model',
        'Cannot use a destroyed viewport row model',
        'Cannot commit stale viewport refresh',
    ],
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
const hasAngular = existsSync(join(source, 'packages', ANGULAR));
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
if (hasAdapters)
    run(
        npm,
        [
            'pack',
            '--silent',
            '--pack-destination',
            root,
            ...WORKSPACE_ADAPTERS.flatMap((name) => ['-w', name]),
        ],
        source,
    );
if (hasAngular)
    run(
        npm,
        ['pack', '--silent', '--pack-destination', root],
        join(source, 'packages', ANGULAR, 'dist'),
    );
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
        ...(hasAngular ? ANGULAR_PACKAGES : []),
    ],
    root,
);
const exported = Object.keys(
    JSON.parse(readFileSync(join(root, 'node_modules', 'next-grid-js', 'package.json'), 'utf8'))
        .exports,
);

// Vue's compile-time flags and Angular's production flag, as an application defines them, and
// the Angular linker over the partial declarations of Angular's packages and the adapter, as an
// application built without the Angular CLI runs it.
const LINKER = `import { transformAsync } from '@babel/core';
import linker from '@angular/compiler-cli/linker/babel';

const angularLinker = {
    name: 'angular-linker',
    async transform(code, id) {
        if (!code.includes('ngDeclare')) return null;
        const result = await transformAsync(code, {
            filename: id,
            plugins: [linker],
            babelrc: false,
            configFile: false,
            compact: false,
            sourceMaps: true,
        });
        return { code: result.code, map: result.map };
    },
};
`;
const VITE_CONFIG = `${hasAngular ? LINKER : ''}
export default {
    define: {
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
        ngDevMode: 'false',
    },
    plugins: [${hasAngular ? 'angularLinker' : ''}],
};
`;

const results = [];
for (const [name, [imports, body]] of Object.entries(SCENARIOS)) {
    const entries = [...imports.matchAll(/'next-grid-js(\/[a-z/]+)?'/g)].map(
        (match) => `.${match[1] ?? ''}`,
    );
    if (!entries.every((entry) => exported.includes(entry))) continue;
    if (!hasAdapters && /'(react|vue|svelte)'/.test(imports)) continue;
    if (!hasAngular && imports.includes("'@angular/")) continue;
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
    writeFileSync(join(dir, 'vite.config.mjs'), VITE_CONFIG);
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
// Each shipped theme file, on its own: an application loads one of them after styles.css.
const themeDir = join(root, 'node_modules', 'next-grid-js', 'dist', 'themes');
if (existsSync(themeDir))
    for (const file of readdirSync(themeDir).filter((name) => name.endsWith('.css')))
        costs.push({ cost: file, 'gzip KB': kb(gzip(readFileSync(join(themeDir, file)))) });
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
