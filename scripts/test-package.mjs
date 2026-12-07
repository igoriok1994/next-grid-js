// Checks the built package as an application installs it.
//
//   node scripts/test-package.mjs [--skip-browser] [--skip-webpack] [--peers=lowest]
//                                 [test-browser options]
//
// Builds the library and the adapter workspaces, packs each with `npm pack` and installs the
// archives into a fresh consumer directory under agent_sandbox/package-check/<time>/, together
// with webpack and the adapters' frameworks, so nothing resolves through workspace links. Then,
// with the consumer files from tests/package-consumer:
// - the adapter archives hold their build, README and manifest, not their sources; the Angular
//   adapter is packed from the Angular Package Format output that ng-packagr writes to its dist/;
// - every relative link in the packed README.md and docs/ points to a file in the archive;
// - strict TypeScript (`skipLibCheck: false`) under the `bundler`, `node10`, `node16` (ES) and
//   `nodenext` (ES and CommonJS) module resolutions;
// - strict TypeScript of the adapters' types against the installed core (`bundler`, `nodenext`);
// - loading every entry in Node as ES modules and with require();
// - Vite and webpack builds of an application that imports every entry and the stylesheet, and a
//   webpack build of the Angular adapter with the Angular linker, which the `package` suite runs;
// - Vite builds of the Vue and Svelte examples in examples/ and an Angular CLI build of the
//   Angular example, against the installed adapters;
// - unless --skip-browser, the `package` suite plus the public layout scenarios with
//   NEXTGRID_PACKAGE_DIR pointing at the consumer, so the fixture server resolves the package
//   names through the installed `exports`. Tests tagged @internal build or patch `src` classes
//   directly, so they would test `src` again (or nothing) and are left out.
// --peers=lowest installs the lowest framework versions the adapters' peer ranges allow (React
// 18, Vue 3.4, Svelte 5.46, Angular 21.0) instead of the versions the workspaces develop against.
// Other arguments go to scripts/test-browser.mjs, for example --engines=all.
import { spawnSync } from 'node:child_process';
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const args = process.argv.slice(2);
const skipBrowser = args.includes('--skip-browser');
const skipWebpack = args.includes('--skip-webpack');
const lowestPeers = args.includes('--peers=lowest');
const browserArgs = args.filter(
    (arg) => arg !== '--skip-browser' && arg !== '--skip-webpack' && arg !== '--peers=lowest',
);
// Public-API fixtures that import the package by name.
const SCENARIOS = [
    'package',
    'layout',
    'package-entries',
    'locale',
    'theme',
    'column-definitions',
    'react-adapter',
    'angular-adapter',
    'adapters',
    'examples',
    'advanced-layout',
    'full-width',
    'row-geometry',
];
const WEBPACK = ['webpack@5', 'webpack-cli@6', 'css-loader@7', 'style-loader@4'];
/** The adapters' framework peers, at the versions the workspaces develop against. */
const FRAMEWORKS = lowestPeers
    ? [
          // The lowest versions the adapters' peer ranges allow.
          'react@18',
          'react-dom@18',
          '@types/react@18',
          '@types/react-dom@18',
          'vue@~3.4.0',
          'svelte@~5.46.4',
          '@angular/core@~21.0.0',
          '@angular/common@~21.0.0',
          '@angular/compiler@~21.0.0',
          '@angular/platform-browser@~21.0.0',
          '@angular/platform-server@~21.0.0',
          'zone.js@~0.16.0',
      ]
    : [
          'react@19',
          'react-dom@19',
          '@types/react@19',
          '@types/react-dom@19',
          'vue@3',
          'svelte@5',
          '@angular/core@22',
          '@angular/common@22',
          '@angular/compiler@22',
          '@angular/platform-browser@22',
          '@angular/platform-server@22',
          'zone.js@~0.16.0',
      ];
/** The examples' build tooling besides Vite: the Angular CLI with its compiler and TypeScript. */
const EXAMPLE_TOOLS = [
    '@sveltejs/vite-plugin-svelte@7',
    ...(lowestPeers
        ? [
              '@angular/cli@~21.0.0',
              '@angular/build@~21.0.0',
              '@angular/compiler-cli@~21.0.0',
              'typescript@~5.9.0',
          ]
        : [
              '@angular/cli@22',
              '@angular/build@22',
              '@angular/compiler-cli@22',
              'typescript@~6.0.0',
          ]),
];
/** The adapter examples in `examples/`, built from the installed archives. */
const EXAMPLES = ['vue', 'svelte', 'angular'];
/** Adapters packed from their workspace folder by `npm pack`. */
const WORKSPACE_ADAPTERS = ['next-grid-react', 'next-grid-vue', 'next-grid-svelte'];
/** ng-packagr writes a complete package, manifest included, to dist/: it is packed from there. */
const ANGULAR = 'next-grid-angular';
const ADAPTERS = [...WORKSPACE_ADAPTERS, ANGULAR];
/** What each adapter archive holds at its top level. */
const ARCHIVE_FILES = {
    [ANGULAR]: ['LICENSE.txt', 'README.md', 'fesm2022', 'package.json', 'types'],
};
const WORKSPACE_ARCHIVE_FILES = ['LICENSE.txt', 'README.md', 'dist', 'package.json'];
/** TypeScript modes: [name, module, moduleResolution, file]. */
const TYPESCRIPT_MODES = [
    ['bundler', 'ESNext', 'Bundler', 'check.ts'],
    ['node10', 'CommonJS', 'Node10', 'check.ts'],
    ['node16', 'Node16', 'Node16', 'check.mts'],
    ['nodenext', 'NodeNext', 'NodeNext', 'check.mts'],
    ['nodenext-cjs', 'NodeNext', 'NodeNext', 'check.cts'],
];

function run(command, commandArgs, cwd, env = process.env) {
    const result = spawnSync(command, commandArgs, {
        cwd,
        env,
        stdio: 'inherit',
        windowsHide: true,
        shell: process.platform === 'win32' && command === npm,
    });
    if (result.error || result.status !== 0)
        throw (
            result.error ??
            new Error(`${command} ${commandArgs.join(' ')} stopped (${result.status})`)
        );
}

const consumer = join(
    repo,
    'agent_sandbox',
    'package-check',
    new Date().toISOString().replace(/[:.]/g, '-'),
);
mkdirSync(consumer, { recursive: true });
run(npm, ['run', 'build'], repo);
// The adapters type-check against the built core, so they build after it.
run(npm, ['run', 'build:packages'], repo);
run(npm, ['pack', '--ignore-scripts', '--pack-destination', consumer], repo);
run(
    npm,
    [
        'pack',
        ...WORKSPACE_ADAPTERS.flatMap((name) => ['-w', name]),
        '--ignore-scripts',
        '--pack-destination',
        consumer,
    ],
    repo,
);
run(npm, ['pack', '--pack-destination', consumer], join(repo, 'packages', ANGULAR, 'dist'));
const archives = readdirSync(consumer).filter((name) => name.endsWith('.tgz'));
const archive = archives.find((name) => /^next-grid-js-\d/.test(name));
if (!archive) throw new Error('npm pack wrote no core archive');
const adapterArchives = ADAPTERS.map((name) => {
    const found = archives.find((file) => file.startsWith(`${name}-`));
    if (!found) throw new Error(`npm pack wrote no ${name} archive`);
    return found;
});
writeFileSync(
    join(consumer, 'package.json'),
    JSON.stringify({ name: 'next-grid-js-package-check', private: true, type: 'module' }) + '\n',
);
run(
    npm,
    [
        'install',
        '--no-audit',
        '--no-fund',
        `./${archive}`,
        ...adapterArchives.map((name) => `./${name}`),
        ...FRAMEWORKS,
        ...EXAMPLE_TOOLS,
        ...(skipWebpack ? [] : WEBPACK),
    ],
    consumer,
);
console.log(`Installed ${[archive, ...adapterArchives].join(', ')} in ${consumer}`);

// Installed from archives: real folders with the build, no workspace links or sources.
for (const name of ADAPTERS) {
    const folder = join(consumer, 'node_modules', name);
    if (lstatSync(folder).isSymbolicLink()) throw new Error(`${name} is a link`);
    const files = readdirSync(folder).sort();
    const expected = ARCHIVE_FILES[name] ?? WORKSPACE_ARCHIVE_FILES;
    if (files.join() !== expected.join())
        throw new Error(
            `${name} archive holds ${files.join(', ')}, expected ${expected.join(', ')}`,
        );
}

// Relative links in the packed documentation must point into the archive.
const installed = join(consumer, 'node_modules', 'next-grid-js');
const documents = [
    'README.md',
    ...readdirSync(join(installed, 'docs'))
        .filter((name) => name.endsWith('.md'))
        .map((name) => join('docs', name)),
];
const broken = [];
for (const document of documents) {
    const text = readFileSync(join(installed, document), 'utf8');
    for (const [, target] of text.matchAll(/\]\((\.{1,2}\/[^)#\s]*)/g))
        if (!existsSync(join(installed, dirname(document), target)))
            broken.push(`${document}: ${target}`);
}
if (broken.length) throw new Error(`Links outside the archive:\n${broken.join('\n')}`);
console.log(`Documentation links: ${documents.length} files checked`);

const template = join(repo, 'tests', 'package-consumer');
cpSync(template, consumer, { recursive: true });
copyFileSync(join(template, 'check.ts'), join(consumer, 'check.mts'));
copyFileSync(join(template, 'check.ts'), join(consumer, 'check.cts'));
copyFileSync(join(template, 'adapters.ts'), join(consumer, 'adapters.mts'));
const tsc = join(repo, 'node_modules', 'typescript', 'bin', 'tsc');
/** Strict TypeScript (`skipLibCheck: false`) of one consumer file under one module mode. */
function checkTypes(label, config, module, moduleResolution, file) {
    const options = {
        target: 'ES2020',
        module,
        moduleResolution,
        lib: ['ES2021', 'DOM', 'DOM.Iterable'],
        strict: true,
        skipLibCheck: false,
        noEmit: true,
        types: [],
    };
    const text = JSON.stringify({ compilerOptions: options, files: [file] }, null, 4);
    writeFileSync(join(consumer, config), `${text}\n`);
    console.log(`TypeScript ${label}`);
    run(process.execPath, [tsc, '-p', config], consumer);
}
for (const [name, module, moduleResolution, file] of TYPESCRIPT_MODES)
    checkTypes(name, `tsconfig.${name}.json`, module, moduleResolution, file);
// The adapters' types against the installed core archive.
checkTypes('adapters bundler', 'tsconfig.adapters.json', 'ESNext', 'Bundler', 'adapters.ts');
checkTypes(
    'adapters nodenext',
    'tsconfig.adapters-nodenext.json',
    'NodeNext',
    'NodeNext',
    'adapters.mts',
);
run(process.execPath, ['load.mjs'], consumer);
run(process.execPath, ['load.cjs'], consumer);
console.log('Vite build');
run(
    process.execPath,
    [join(repo, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', 'app', '--logLevel', 'warn'],
    consumer,
);
// The adapter examples, built from the installed archives as an application would.
for (const example of EXAMPLES) {
    const target = join(consumer, 'examples', example);
    cpSync(join(repo, 'examples', example), target, {
        recursive: true,
        filter: (source) => !/[\\/](node_modules|dist)([\\/]|$)/.test(source),
    });
    if (example === 'angular') {
        // The Angular CLI compiles the example ahead of time and links the installed archive.
        console.log('Angular CLI build of the angular example');
        run(
            process.execPath,
            [join(consumer, 'node_modules', '@angular', 'cli', 'bin', 'ng.js'), 'build'],
            target,
            { ...process.env, NG_CLI_ANALYTICS: 'false' },
        );
        continue;
    }
    console.log(`Vite build of the ${example} example`);
    run(
        process.execPath,
        [
            join(repo, 'node_modules', 'vite', 'bin', 'vite.js'),
            'build',
            join('examples', example),
            '--logLevel',
            'warn',
        ],
        consumer,
    );
}
if (!skipWebpack) {
    console.log('webpack build');
    run(
        process.execPath,
        [
            join(consumer, 'node_modules', 'webpack-cli', 'bin', 'cli.js'),
            '--config',
            'webpack.config.cjs',
            '--stats',
            'errors-warnings',
        ],
        consumer,
    );
}
console.log('Consumer checks passed');

if (!skipBrowser)
    run(
        process.execPath,
        [
            join(repo, 'scripts', 'test-browser.mjs'),
            ...SCENARIOS,
            '--grep-invert',
            '@internal',
            ...browserArgs,
        ],
        repo,
        { ...process.env, NEXTGRID_PACKAGE_DIR: consumer },
    );
