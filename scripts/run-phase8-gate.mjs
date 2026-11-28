import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { finished } from 'node:stream/promises';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const engines = ['chromium', 'firefox', 'webkit'];
const stages = [
    {
        name: 'static',
        commands: [
            'typecheck',
            'typecheck:browser',
            'typecheck:test',
            'typecheck:stories',
            'lint',
        ].map((name) => ['run', name]),
    },
    { name: 'unit', commands: [['run', 'test:unit']] },
    ...engines.map((engine) => ({
        name: `smoke-${engine}`,
        optional: true,
        commands: [
            [
                'run',
                'test:browser:layout',
                '--',
                'layout-integration.spec.ts',
                'layout-lifecycle.spec.ts',
                'pivot-remote.spec.ts',
                '--project',
                engine,
                '--workers',
                '1',
                '--retries',
                '0',
                '--reporter=line,json',
                '--grep',
                'WP11',
                '--batch=0',
            ],
        ],
    })),
    ...['layout', 'columns', 'interaction', 'hierarchy', 'remote', 'stress'].flatMap((suite) =>
        engines.map((engine) => ({
            name: `${suite}-${engine}`,
            commands: [
                [
                    'run',
                    `test:browser:${suite}`,
                    '--',
                    '--project',
                    engine,
                    '--workers',
                    '1',
                    '--retries',
                    '0',
                    '--reporter=line,json',
                    '--batch=0',
                ],
            ],
        })),
    ),
    {
        name: 'browser',
        commands: [
            [
                'run',
                'test:browser:regression',
                '--',
                '--workers',
                '1',
                '--retries',
                '0',
                '--reporter=line,json',
                '--batch=0',
            ],
        ],
    },
];

function git(...args) {
    const result = spawnSync(
        'git',
        ['-c', `safe.directory=${root.replaceAll('\\', '/')}`, ...args],
        { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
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
    const files = Object.fromEntries(
        paths.map((path) => [
            path,
            createHash('sha256')
                .update(readFileSync(join(root, path)))
                .digest('hex'),
        ]),
    );
    return { digest: createHash('sha256').update(JSON.stringify(files)).digest('hex'), files };
}

function parse() {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--list') return null;
    if (!args.length) return stages.filter((stage) => !stage.optional);
    if (args.length !== 2 || args[0] !== '--stage')
        throw new Error(
            'Usage: npm run verify:phase8 -- [--list | --stage static,unit,layout-chromium,...]',
        );
    const names = args[1].split(',');
    if (
        !names.length ||
        new Set(names).size !== names.length ||
        names.some((name) => !stages.some((stage) => stage.name === name))
    )
        throw new Error('Unknown or duplicate stage; use --list');
    return names.map((name) => stages.find((stage) => stage.name === name));
}

async function main() {
    const selected = parse();
    if (!selected) {
        console.log(stages.map((stage) => stage.name).join('\n'));
        return;
    }
    const npm = process.env.npm_execpath;
    if (!npm)
        throw new Error(
            'Start through npm run verify:phase8 so the packaged npm CLI is used without shell quoting.',
        );
    const stamp = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${process.pid}`;
    const directory = join(root, 'agent_sandbox', 'wp11', 'user-gate', stamp);
    mkdirSync(directory, { recursive: true });
    const initial = snapshot();
    const record = {
        startedAt: new Date().toISOString(),
        node: process.version,
        head: git('rev-parse', 'HEAD').trim(),
        branch: git('branch', '--show-current').trim(),
        initialDigest: initial.digest,
        requestedStages: selected.map((stage) => stage.name),
        stages: [],
        status: 'running',
    };
    const save = () =>
        writeFileSync(join(directory, 'summary.json'), JSON.stringify(record, null, 2) + '\n');
    writeFileSync(join(directory, 'source-before.json'), JSON.stringify(initial, null, 2) + '\n');
    writeFileSync(join(directory, 'worktree-status.txt'), git('status', '--short', '--branch'));
    save();
    console.log(
        `Evidence: ${directory}\nFrozen source: ${initial.digest}\nRun suites serially; keep source files unchanged. Ctrl+C interrupts, never passes, the stage.`,
    );
    let active;
    let interrupted = false;
    const interrupt = () => {
        interrupted = true;
        if (!active?.pid) return;
        // Only the npm process tree started by this runner; never kill by name/port.
        if (process.platform === 'win32')
            spawnSync('taskkill.exe', ['/PID', String(active.pid), '/T', '/F'], {
                windowsHide: true,
            });
        else active.kill('SIGINT');
    };
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    try {
        for (const stage of selected) {
            if (snapshot().digest !== initial.digest) {
                record.status = 'source-changed';
                break;
            }
            const entry = {
                name: stage.name,
                startedAt: new Date().toISOString(),
                commands: [],
                status: 'running',
            };
            record.stages.push(entry);
            save();
            const commands = [...stage.commands];
            if (stage.name === 'static') {
                const changed = [
                    ...new Set(
                        (
                            git('diff', '--name-only', '-z', 'HEAD') +
                            git('ls-files', '-z', '--others', '--exclude-standard')
                        )
                            .split('\0')
                            .filter(Boolean),
                    ),
                ].filter((path) => /\.(ts|mjs|js|json|scss|md|html)$/.test(path));
                if (changed.length)
                    commands.push(['exec', '--', 'prettier', '--check', ...changed]);
            }
            for (const [index, args] of commands.entries()) {
                const command = {
                    args,
                    startedAt: new Date().toISOString(),
                    exitCode: null,
                    signal: null,
                };
                entry.commands.push(command);
                save();
                const log = createWriteStream(join(directory, `${stage.name}-${index + 1}.log`));
                const output = join(directory, `${stage.name}-artifacts`);
                const browser = stage.name !== 'static' && stage.name !== 'unit';
                const actualArgs = browser ? [...args, '--output', output] : args;
                console.log(`\n=== ${stage.name}: npm ${actualArgs.join(' ')} ===`);
                try {
                    const result = await new Promise((done, reject) => {
                        active = spawn(process.execPath, [npm, ...actualArgs], {
                            cwd: root,
                            windowsHide: true,
                            env: {
                                ...process.env,
                                PLAYWRIGHT_JSON_OUTPUT_FILE: join(
                                    directory,
                                    `${stage.name}-report.json`,
                                ),
                            },
                            stdio: ['inherit', 'pipe', 'pipe'],
                        });
                        active.stdout.on('data', (chunk) => {
                            log.write(chunk);
                            process.stdout.write(chunk);
                        });
                        active.stderr.on('data', (chunk) => {
                            log.write(chunk);
                            process.stderr.write(chunk);
                        });
                        active.once('error', reject);
                        active.once('close', (code, signal) => done({ code, signal }));
                    });
                    command.exitCode = result.code;
                    command.signal = result.signal;
                } catch (error) {
                    command.error = String(error);
                } finally {
                    active = undefined;
                    log.end();
                    await finished(log);
                }
                command.finishedAt = new Date().toISOString();
                save();
                if (interrupted || command.exitCode !== 0) {
                    entry.status = interrupted ? 'interrupted' : 'failed';
                    break;
                }
            }
            if (entry.status === 'running') {
                const diff = spawnSync(
                    'git',
                    ['-c', `safe.directory=${root.replaceAll('\\', '/')}`, 'diff', '--check'],
                    { cwd: root, encoding: 'utf8' },
                );
                if (stage.name === 'static' && diff.status !== 0) {
                    writeFileSync(
                        join(directory, 'diff-check.log'),
                        (diff.stdout ?? '') + (diff.stderr ?? ''),
                    );
                    entry.status = 'failed';
                } else entry.status = 'passed';
            }
            entry.finishedAt = new Date().toISOString();
            if (snapshot().digest !== initial.digest) {
                entry.status = 'source-changed';
            }
            save();
            if (entry.status !== 'passed') {
                record.status = entry.status;
                break;
            }
        }
        if (record.status === 'running') record.status = 'requested-stages-passed';
    } finally {
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
        record.finishedAt = new Date().toISOString();
        const final = snapshot();
        record.finalDigest = final.digest;
        if (final.digest !== initial.digest) record.status = 'source-changed';
        writeFileSync(join(directory, 'source-after.json'), JSON.stringify(final, null, 2) + '\n');
        save();
    }
    console.log(`\nResult: ${record.status}\nSummary: ${join(directory, 'summary.json')}`);
    if (record.status !== 'requested-stages-passed') process.exitCode = 1;
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
