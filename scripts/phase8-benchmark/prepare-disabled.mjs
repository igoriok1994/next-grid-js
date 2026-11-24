import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phase8BenchmarkPort } from '../../tests/fixtures/phase8BenchmarkPort.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixturePort = phase8BenchmarkPort(process.env.PHASE8_BENCH_PORT);
const work = join(repo, 'agent_sandbox', 'wp12', 'stage-2');
const archive = join(repo, 'agent_sandbox', 'wp0');
assert.equal(
    process.argv.length,
    3,
    'Pass the local WP12 preflight summary path; this script cannot capture',
);
const preflightPath = realpathSync(resolve(process.argv[2]));
const child = relative(realpathSync(work), preflightPath);
assert.ok(child && !child.startsWith('..') && !isAbsolute(child), 'Use WP12 Stage 2 evidence');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fileHash = (file) => sha(readFileSync(file));
const put = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const git = (...args) =>
    execFileSync('git', ['-c', `safe.directory=${repo.replaceAll('\\', '/')}`, ...args], {
        cwd: repo,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });
const preflight = read(preflightPath);
assert.equal(preflight.passed, true, 'Both policies must pass tool preflight');
assert.equal(preflight.measuredTreeCount + preflight.warmupTreeCount, 0);

const archiveManifest = join(archive, 'manifest.json');
assert.equal(
    fileHash(archiveManifest),
    'cf5ad53c1f8d65a1d220bc417986244db95f944d7f4fe45ae5a025865caf254e',
);
const historical = read(archiveManifest);
const sealPath = join(archive, 'r7/evidence-open.json');
assert.equal(
    fileHash(sealPath),
    '1d9adc23b4de966e002b54326de62bb16e9c215e793f9dbc70a6a42c3712a390',
);
const seal = read(sealPath);
const r7FreezePath = join(archive, 'r7/source-manifest.json');
assert.equal(
    fileHash(r7FreezePath),
    'dcd11e577d001b99b8dc318b647771d83218e8280a8185067dbc58990ab24cfe',
);
const oldMeasurementHelper = read(r7FreezePath).maintained.find(
    ({ path }) => path === 'tests/browser/benchmarkMeasurements.ts',
).sha256;
const cpuReference = read(join(archive, 'r7/manifest.json'));
const headless = read(join(archive, 'r7/reference-browser-launch.json')).actualExecutable;
assert.equal(fileHash(headless), cpuReference.binarySha256);
assert.equal(
    preflight.captures.find(({ policy }) => policy === 'headless')?.executableHash,
    cpuReference.binarySha256,
);

const root = join(
    work,
    `disabled-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`,
);
mkdirSync(root);
console.log(`Evidence and frozen inputs: ${root}`);
const inputs = [
    ...new Set(
        git(
            'ls-files',
            '-z',
            '--cached',
            '--others',
            '--exclude-standard',
            '--',
            'src',
            'tests',
            'stories',
            '.storybook',
            '.storybook-deploy',
            'scripts',
            'package.json',
            'package-lock.json',
            'playwright*.ts',
            'tsconfig*.json',
        )
            .split('\0')
            .filter(Boolean),
    ),
].sort();
const freeze = {
    at: new Date().toISOString(),
    head: git('rev-parse', 'HEAD').trim(),
    historicalManifestSha256: fileHash(archiveManifest),
    maintained: inputs.map((path) => ({ path, sha256: fileHash(join(repo, path)) })),
};
function copy(source, target, expected) {
    const bytes = readFileSync(source);
    assert.equal(sha(bytes), expected, `Hash mismatch: ${source}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
}
copy(archiveManifest, join(root, 'manifest.json'), freeze.historicalManifestSha256);
for (const entry of historical.files)
    copy(join(archive, entry.path), join(root, entry.path), entry.sha256);

const archivedTools = {
    cpu: [
        'run.mjs',
        'fixture.ts',
        'fixture.html',
        'flat-grid-benchmark.ts',
        'benchmarkMeasurements.ts',
        'reference-browser-launch.json',
    ],
    memory: [
        'run-memory.mjs',
        'memory-owner.py',
        'cdp-heaps.mjs',
        'memory-fixture.html',
        'memory-fixture.ts',
        'benchmarkMeasurements.ts',
        'reference-browser-launch.json',
    ],
};
function replaceOnce(text, needle, replacement) {
    assert.equal(text.split(needle).length, 2, `Expected one patch target: ${needle}`);
    return text.replace(needle, replacement);
}
for (const [stage, names] of Object.entries(archivedTools)) {
    const version = stage === 'cpu' ? 'r7' : 'r6';
    const folder = join(root, stage);
    mkdirSync(folder);
    const executable = stage === 'cpu' ? 'run.mjs' : 'run-memory.mjs';
    for (const name of names) {
        const source = join(archive, version, name);
        const sealKey = version === 'r7' ? name : `../${version}/${name}`;
        const expected =
            seal.evidence.find(({ path }) => path === sealKey)?.sha256 ??
            (stage === 'memory' && name === 'benchmarkMeasurements.ts'
                ? oldMeasurementHelper
                : undefined);
        assert.ok(expected, `No archived tool hash: ${sealKey}`);
        if (name !== executable) {
            copy(source, join(folder, name), expected);
            continue;
        }
        assert.equal(fileHash(source), expected);
        let code = readFileSync(source, 'utf8');
        code = replaceOnce(code, 'port: 6014', `port: ${fixturePort}`);
        code = replaceOnce(code, 'http://127.0.0.1:6014/', `http://127.0.0.1:${fixturePort}/`);
        code = replaceOnce(
            code,
            "const repo = path.resolve('../../..');",
            `const repo = ${JSON.stringify(repo)};
if (path.resolve(process.cwd()) !== ${JSON.stringify(folder)})
    throw new Error('Run in the prepared Stage 2 directory');
if (process.argv.length !== 3 || process.argv[2] !== '--approved-capture')
    throw new Error('Explicit owner approval and --approved-capture are required');`,
        );
        if (stage === 'memory') {
            // Chromium writes locked profile files beneath the results directory in the Vite root.
            code = replaceOnce(
                code,
                'strictPort: true, fs:',
                "strictPort: true, watch: { ignored: '**/results/**' }, fs:",
            );
            code = replaceOnce(
                code,
                "path.resolve(process.argv[2] ?? 'memory')",
                "path.resolve('results')",
            );
            code = replaceOnce(
                code,
                "    await capture('preflight', null, null, false);",
                '    // The separate WP12 headless tool preflight is recorded in preparation.json.',
            );
        }
        const verifyLaunch =
            "const reference = JSON.parse(fs.readFileSync('reference-browser-launch.json'));";
        code = replaceOnce(
            code,
            verifyLaunch,
            `${verifyLaunch}
if (hash(reference.actualExecutable) !== ${JSON.stringify(cpuReference.binarySha256)})
    throw new Error('Reference browser binary mismatch');`,
        );
        const verifyCandidate =
            "const freeze = JSON.parse(fs.readFileSync('source-manifest.json'));";
        code = replaceOnce(
            code,
            verifyCandidate,
            `${verifyCandidate}
if (hash('source-manifest.json') !== ${JSON.stringify(sha(JSON.stringify(freeze, null, 2) + '\n'))})
    throw new Error('Candidate manifest drift');
for (const item of freeze.maintained)
    if (item.path.startsWith('src/') && hash(path.join('candidate', item.path)) !== item.sha256)
        throw new Error(\`Frozen candidate drift \${item.path}\`);`,
        );
        writeFileSync(join(folder, executable), code, { flag: 'wx' });
    }
    for (const entry of freeze.maintained.filter(({ path }) => path.startsWith('src/')))
        copy(join(repo, entry.path), join(folder, 'candidate', entry.path), entry.sha256);
    put(join(folder, 'source-manifest.json'), freeze);
    execFileSync(process.execPath, ['--check', executable], { cwd: folder });
    const guard = (() => {
        try {
            execFileSync(process.execPath, [executable], { cwd: folder, stdio: 'pipe' });
        } catch (error) {
            return String(error.stderr);
        }
    })();
    assert.match(guard, /Explicit owner approval and --approved-capture/);
}
for (const entry of freeze.maintained)
    assert.equal(fileHash(join(repo, entry.path)), entry.sha256, `Source drift: ${entry.path}`);
put(join(root, 'preparation.json'), {
    baseline: historical.baseline,
    candidate: freeze.head,
    archivedFiles: historical.files.length,
    executableInputs: freeze.maintained.length,
    preflight: relative(work, preflightPath),
    preflightSha256: fileHash(preflightPath),
    fixturePort,
    captured: false,
    runners: [
        { stage: 'cpu-disabled', directory: 'cpu', command: 'node run.mjs --approved-capture' },
        {
            stage: 'memory-disabled',
            directory: 'memory',
            command: 'node run-memory.mjs --approved-capture',
        },
    ],
    tools: Object.entries(archivedTools).flatMap(([stage, names]) =>
        names.map((name) => ({
            path: `${stage}/${name}`,
            sha256: fileHash(join(root, stage, name)),
        })),
    ),
});
console.log(
    `Verified ${historical.files.length} archive inputs and ${inputs.length} candidate inputs; no launch.`,
);
