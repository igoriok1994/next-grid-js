import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cpus, release, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { phase8BenchmarkPort } from '../tests/fixtures/phase8BenchmarkPort.ts';
import { cpuCases, memoryCases } from '../tests/fixtures/phase8Workloads.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidence = join(repo, 'agent_sandbox', 'wp12', 'stage-2');
const stages = [
    'offline',
    'smoke',
    'stress',
    'cpu-disabled',
    'cpu-advanced',
    'memory-disabled',
    'memory-advanced',
];
const cpuCopy = 'cpu/run.mjs';
const memoryCopy = 'memory/run-memory.mjs';
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha = (file) => hash(readFileSync(file));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

function git(...args) {
    const result = spawnSync(
        'git',
        ['-c', `safe.directory=${repo.replaceAll('\\', '/')}`, ...args],
        {
            cwd: repo,
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        },
    );
    if (result.error || result.status !== 0) throw result.error ?? new Error(result.stderr);
    return result.stdout;
}

function snapshot() {
    const paths = [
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
                'playwright',
                'tsconfig*.json',
            )
                .split('\0')
                .filter(Boolean),
        ),
    ].sort();
    const files = paths.map((path) => ({ path, sha256: sha(join(repo, path)) }));
    return { head: git('rev-parse', 'HEAD').trim(), digest: hash(JSON.stringify(files)), files };
}

function parse(args) {
    if (args.length === 1 && args[0] === '--list') return null;
    assert.deepEqual(args.slice(0, 1), ['--stage'], 'Use --list or --stage <stage>');
    const [, stage, ...flags] = args;
    assert.ok(stages.includes(stage), `Unknown benchmark stage: ${stage}`);
    const options = { stage, approved: false };
    for (let i = 0; i < flags.length; i++) {
        const key = flags[i];
        if (key === '--approved-capture') {
            assert.ok(!options.approved, 'Duplicate approval flag');
            options.approved = true;
        } else {
            const field = { '--case': 'id', '--preflight': 'preflight', '--prepared': 'prepared' }[
                key
            ];
            assert.ok(
                field && flags[i + 1] && !flags[i + 1].startsWith('--') && !options[field],
                `Invalid option ${key}`,
            );
            options[field] = flags[++i];
        }
    }
    if (!['offline', 'smoke'].includes(stage))
        assert.ok(options.approved, 'Separate owner approval and --approved-capture are required');
    if (options.id)
        assert.ok(
            stage === 'smoke' && cpuCases.includes(options.id),
            '--case is limited to known smoke cases',
        );
    if (stage.endsWith('-disabled'))
        assert.ok(options.prepared, 'Pass --prepared <directory> from the new offline preparation');
    if (stage.endsWith('-advanced')) {
        assert.ok(
            options.preflight,
            'Pass --preflight <summary.json> from the valid tool preflight',
        );
    }
    return options;
}

function controlledPath(input) {
    const target = realpathSync(resolve(input));
    const short = relative(realpathSync(evidence), target);
    assert.ok(
        short && !short.startsWith('..') && !isAbsolute(short),
        'Evidence must be within the WP12 Stage 2 directory',
    );
    return target;
}

function validatePreflight(input) {
    const path = controlledPath(input);
    const data = read(path);
    assert.equal(data.passed, true);
    assert.equal(data.captures.length, 2);
    assert.equal(data.measuredTreeCount + data.warmupTreeCount, 0);
    const headed = data.captures.find(({ policy }) => policy === 'headed');
    assert.ok(headed?.passed && headed.page?.visibility === 'visible');
    assert.equal(sha(headed.executable), headed.executableHash);
    const launch = read(join(dirname(path), 'headed', 'launch.json'));
    assert.equal(launch.executable, headed.executable);
    assert.ok(launch.args.includes('--remote-debugging-address=127.0.0.1'));
    assert.ok(
        launch.args.includes('about:blank') &&
            launch.args.some((arg) => arg.startsWith('--user-data-dir=')),
    );
    const testedHelper = join(dirname(path), 'memory-owner.py');
    const runtimeHelper = join(repo, 'scripts', 'phase8-benchmark', 'memory-owner.py');
    const normalized = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    assert.equal(sha(testedHelper), data.helperSha256);
    assert.equal(
        normalized(runtimeHelper),
        normalized(testedHelper),
        'Memory owner tool differs from preflight',
    );
    return {
        ...launch,
        browser: headed.browser,
        hash: headed.executableHash,
        evidence: path,
        evidenceHash: sha(path),
        samplerHash: sha(runtimeHelper),
    };
}

function run(command, args, cwd, env = process.env) {
    const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    if (result.error || result.status !== 0)
        throw result.error ?? new Error(`${command} stopped (${result.signal ?? result.status})`);
}

const settings = parse(process.argv.slice(2));
if (!settings) {
    console.log(stages.join('\n'));
    console.log(`\nCPU cases (${cpuCases.length}):\n${cpuCases.join('\n')}`);
    console.log(`\nAdvanced memory cases (${memoryCases.length}):\n${memoryCases.join('\n')}`);
} else {
    const requestedPort = process.env.PHASE8_BENCH_PORT;
    const fixturePort = phase8BenchmarkPort(requestedPort);
    assert.equal(new Set(cpuCases).size, cpuCases.length);
    assert.equal(memoryCases.length, 11);
    assert.equal(new Set(memoryCases).size, memoryCases.length);
    assert.ok(memoryCases.every((id) => cpuCases.includes(id)));
    const initial = snapshot();
    const verify = () => {
        const current = snapshot();
        assert.equal(current.head, initial.head, 'Candidate commit changed');
        assert.equal(current.digest, initial.digest, 'Candidate executable inputs changed');
    };
    const profile = settings.preflight ? validatePreflight(settings.preflight) : null;
    const prepared = settings.prepared ? controlledPath(settings.prepared) : null;
    const output = join(
        evidence,
        `runner-${settings.stage}-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`,
    );
    mkdirSync(evidence, { recursive: true });
    mkdirSync(output);
    const record = {
        stage: settings.stage,
        initial,
        status: 'running',
        profile,
        prepared,
        fixturePort:
            settings.stage === 'stress' && requestedPort === undefined ? undefined : fixturePort,
        node: process.version,
        platform: {
            platform: process.platform,
            release: release(),
            cpu: cpus()[0]?.model,
            cores: cpus().length,
            ramBytes: totalmem(),
        },
    };
    const save = () => write(join(output, 'summary.json'), record);
    save();
    // spawnSync children die with the terminal; record the interruption instead of leaving "running".
    for (const signal of ['SIGINT', 'SIGTERM'])
        process.once(signal, () => {
            record.status = 'interrupted';
            record.error = `Interrupted by ${signal}`;
            try {
                save();
            } finally {
                process.exit(130);
            }
        });
    console.log(`Evidence: ${output}`);
    const playwright = (...args) =>
        run(
            process.execPath,
            [join(repo, 'node_modules', '@playwright', 'test', 'cli.js'), ...args],
            repo,
            {
                ...process.env,
                PHASE8_BENCH_MODE:
                    settings.stage === 'smoke'
                        ? 'smoke'
                        : settings.stage === 'cpu-advanced'
                          ? 'capture'
                          : '',
                PHASE8_BENCH_CASE: settings.id ?? '',
                PHASE8_BENCH_EXE: profile?.executable ?? '',
                PHASE8_BENCH_VERSION: profile?.browser ?? '',
                // The stress stage covers every engine, as the former suite configs did.
                NEXTGRID_ENGINES: 'all',
            },
        );
    try {
        if (settings.stage === 'offline') {
            run(process.execPath, ['--test', 'tests/phase8-benchmark-timing.test.ts'], repo);
            playwright('test', '--config', 'playwright/phase8-benchmark.config.ts', '--list');
        } else if (settings.stage === 'smoke' || settings.stage === 'cpu-advanced') {
            playwright(
                'test',
                '--config',
                'playwright/phase8-benchmark.config.ts',
                '--output',
                join(output, 'results'),
            );
        } else if (settings.stage === 'stress') {
            playwright(
                'test',
                '--config',
                'playwright/stress.config.ts',
                'layout-stress.spec.ts',
                '--output',
                join(output, 'layout'),
            );
            playwright(
                'test',
                '--config',
                'playwright/stress.config.ts',
                'hierarchy-stress.spec.ts',
                '--output',
                join(output, 'hierarchy'),
                '--reporter',
                'line',
            );
        } else if (settings.stage === 'memory-advanced') {
            await (
                await import('./phase8-benchmark/advanced-memory.mjs')
            ).runAdvancedMemory(repo, output, profile, verify, fixturePort);
        } else {
            const manifest = read(join(prepared, 'preparation.json'));
            assert.equal(manifest.captured, false);
            assert.equal(manifest.candidate, initial.head, 'Re-prepare the disabled candidate');
            assert.equal(
                manifest.fixturePort ?? phase8BenchmarkPort(undefined),
                fixturePort,
                'Re-prepare the disabled workloads with the same PHASE8_BENCH_PORT',
            );
            for (const tool of manifest.tools)
                assert.equal(sha(join(prepared, tool.path)), tool.sha256);
            const target = join(prepared, settings.stage === 'cpu-disabled' ? cpuCopy : memoryCopy);
            const frozen = read(join(dirname(target), 'source-manifest.json'));
            assert.deepEqual(
                frozen.maintained,
                initial.files,
                'Re-prepare the disabled workloads on these executable inputs',
            );
            record.underlyingReport = join(
                dirname(target),
                settings.stage === 'cpu-disabled' ? 'summary.json' : 'results/summary.json',
            );
            save();
            run(process.execPath, [target, '--approved-capture'], dirname(target));
        }
        verify();
        record.status = 'passed';
    } catch (error) {
        record.status = 'failed';
        record.error = String(error.stack ?? error);
        process.exitCode = 1;
    } finally {
        // Persist the outcome first so a failing git snapshot cannot leave status "running".
        save();
        try {
            record.final = snapshot();
        } catch (error) {
            record.finalError = String(error.stack ?? error);
            process.exitCode = 1;
        }
        save();
        console.log(`Result: ${record.status}\nSummary: ${join(output, 'summary.json')}`);
        if (record.error) console.error(record.error);
    }
}
