// Runs browser suites from playwright/suites.ts one engine and a few spec files at a time.
//
// Usage: node scripts/test-browser.mjs [suite...] [spec filter...] [options] [playwright args]
//   suite           A suite name from playwright/suites.ts. Without one, every functional suite.
//   spec filter     Part of a spec file name. Runs only the matching specs of the chosen suites.
//   --engines=E     `all` or a comma-separated list. Defaults to each suite's default engine;
//                   the NEXTGRID_ENGINES environment variable does not change it.
//                   `--project E` is accepted as a synonym.
//   --batch=N       Spec files per Playwright run (default 4, `0` for one run per suite/engine).
//   --bail          Stop after the first failing run.
//   --dry-run       Print the planned runs without starting Playwright.
// Other arguments (for example `--grep`, `--headed`, `--list`) are passed to Playwright. Give the
// value of an option whose value is optional, such as `--only-changed`, with `=`.
//
// On Windows every run executes inside a job object (scripts/windows-job/JobRun.cs), and the
// processes left in the job when Playwright exits are ended, browsers included.
//
// Each run writes to test-results/<suite>/<engine>[-batchN] and
// test-results/<suite>/<engine>[-batchN]-report.json. A batch whose tests are all filtered out
// by `--grep` or similar passes; the command fails when no batch selected any test.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { parseArguments, planRuns, playwrightArguments } = await import('../playwright/runner.ts');

// Builds the job helper once per invocation. Without it runs still work, but leftover browsers
// are not ended.
function buildJobRun(directory) {
    if (process.platform !== 'win32') return undefined;
    const exe = join(directory, 'JobRun.exe');
    const source = join(root, 'scripts', 'windows-job', 'JobRun.cs');
    const result = spawnSync(
        'powershell',
        [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            // Paths go through the environment, so quotes in them cannot break the command.
            'Add-Type -Path $env:JOBRUN_SOURCE -OutputType ConsoleApplication -OutputAssembly $env:JOBRUN_EXE',
        ],
        {
            stdio: ['ignore', 'ignore', 'pipe'],
            encoding: 'utf8',
            env: { ...process.env, JOBRUN_SOURCE: source, JOBRUN_EXE: exe },
        },
    );
    if (result.status === 0) return exe;
    console.warn(
        `Could not build the job helper; leftover browsers will not be ended.\n${result.stderr}`,
    );
    return undefined;
}

function runPlaywright(args, env, jobRun) {
    return new Promise((done) => {
        const [command, commandArgs] = jobRun
            ? [jobRun, [process.execPath, ...args]]
            : [process.execPath, args];
        const child = spawn(command, commandArgs, { cwd: root, stdio: 'inherit', env });
        child.once('error', () => done(1));
        child.once('close', (code) => done(code ?? 1));
    });
}

let options, plan;
try {
    options = parseArguments(process.argv.slice(2));
    plan = planRuns(options);
} catch (error) {
    console.error(error.message);
    process.exit(2);
}
if (process.env.NEXTGRID_ENGINES && options.engines === undefined)
    console.log('NEXTGRID_ENGINES is ignored here; pass --engines to choose engines.');
for (const suite of plan.skipped) console.log(`Skipping ${suite}`);

const allowEmpty = options.passthrough.includes('--pass-with-no-tests');
const cli = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const reporter = join(root, 'playwright', 'count-reporter.ts');
const scratch = mkdtempSync(join(tmpdir(), 'nextgrid-browser-'));
const results = [];
try {
    const jobRun = options.dryRun ? undefined : buildJobRun(scratch);
    for (const [index, run] of plan.runs.entries()) {
        const label = `[${index + 1}/${plan.runs.length}] ${run.suite} ${run.engine}: ${run.specs.join(' ')}`;
        console.log(`\n${label}`);
        if (options.dryRun) continue;
        const countFile = join(scratch, `${index}.count`);
        const status = await runPlaywright(
            [cli, ...playwrightArguments(options, run, reporter)],
            {
                ...process.env,
                NEXTGRID_ENGINES: run.engine,
                NEXTGRID_RUN: run.id,
                NEXTGRID_RUN_COUNT_FILE: countFile,
            },
            jobRun,
        );
        let tests;
        try {
            tests = Number(readFileSync(countFile, 'utf8'));
        } catch {
            tests = undefined;
        }
        if (tests === 0) console.log('No matching tests in this batch.');
        results.push({ label, status, tests });
        if (status !== 0 && options.bail) break;
    }
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
if (!options.dryRun) {
    const failed = results.filter(({ status }) => status !== 0);
    console.log(`\n${results.length - failed.length}/${plan.runs.length} runs passed`);
    for (const { label } of failed) console.log(`FAILED ${label}`);
    // The count reporter is always added, so a run without a count did not get to collect tests.
    const nothingSelected = !allowEmpty && !results.some(({ tests }) => tests > 0);
    if (nothingSelected) console.log('FAILED no run selected any test');
    process.exitCode =
        failed.length || results.length < plan.runs.length || nothingSelected ? 1 : 0;
}
