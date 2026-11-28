// Planning logic for scripts/test-browser.mjs, kept here so unit tests can cover it.
import { join } from 'node:path';
import { selectedEngines, suites } from './suites.ts';
import type { Engine, SuiteName } from './suites.ts';

/** Playwright `test` options that take a value in the next argument. */
const VALUE_FLAGS = new Set([
    '--browser',
    '-g',
    '--grep',
    '-G',
    '--grep-invert',
    '--global-timeout',
    '-j',
    '--workers',
    '--last-failed-file',
    '--max-failures',
    '--repeat-each',
    '--reporter',
    '--retries',
    '--run-agents',
    '--shard',
    '--test-list',
    '--test-list-invert',
    '--timeout',
    '--trace',
    '--tsconfig',
    '--ui-host',
    '--ui-port',
    '--update-source-method',
]);

/** Options the runner sets itself for every Playwright run. */
const OWNED_FLAGS = new Set(['-c', '--config']);

export interface RunnerOptions {
    readonly suites: SuiteName[];
    readonly filters: string[];
    /** `--engines` value. Without it each suite runs in its default engine. */
    readonly engines: string | undefined;
    /** Spec files per Playwright run, `0` for one run per suite and engine. */
    readonly batch: number;
    readonly bail: boolean;
    readonly dryRun: boolean;
    /** `--output` value. Each run writes to `<output>/<suite>/<run id>` below it. */
    readonly output: string | undefined;
    /** `--add-reporter` values, merged with the runner's own reporter. */
    readonly addReporters: string[];
    /** Other arguments, passed to every Playwright run. */
    readonly passthrough: string[];
}

export interface PlannedRun {
    readonly suite: SuiteName;
    readonly engine: Engine;
    readonly specs: string[];
    /** Names this run's output directory and JSON report, unique within the plan. */
    readonly id: string;
}

export interface RunPlan {
    readonly runs: PlannedRun[];
    /** Suites left out because they do not support any requested engine. */
    readonly skipped: string[];
}

export function parseArguments(argv: readonly string[]): RunnerOptions {
    const names: SuiteName[] = [];
    const filters: string[] = [];
    const passthrough: string[] = [];
    let engines: string | undefined;
    let enginesFromProject = false;
    let batch = 4;
    let bail = false;
    let dryRun = false;
    let output: string | undefined;
    const addReporters: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const [flag, inline] = arg.startsWith('--') ? splitInline(arg) : [arg, undefined];
        // A value given as the next argument cannot look like an option, so `--output --dry-run`
        // fails instead of taking `--dry-run` as a path. Use `--grep=-x` for such values.
        const value = (): string => {
            if (inline !== undefined) return inline;
            const next = argv[i + 1];
            if (next === undefined || next.startsWith('-'))
                throw new Error(`${flag} needs a value (use ${flag}=<value>)`);
            i++;
            return next;
        };
        // A later engine option replaces an earlier one; repeated `--project` options add up.
        if (flag === '--engines' || flag === '--project') {
            const requested = value();
            const project = flag === '--project';
            engines = project && enginesFromProject ? `${engines},${requested}` : requested;
            enginesFromProject = project;
        } else if (flag === '--batch') batch = Number(value());
        else if (flag === '--bail') bail = true;
        else if (flag === '--dry-run') dryRun = true;
        else if (flag === '--output') output = value();
        else if (flag === '--add-reporter') addReporters.push(value());
        else if (OWNED_FLAGS.has(flag) || namesShortConfig(arg))
            throw new Error(`--config is set by the runner; name a suite instead`);
        else if (arg.startsWith('-')) {
            passthrough.push(arg);
            if (inline === undefined && VALUE_FLAGS.has(flag)) passthrough.push(value());
        } else if (Object.prototype.hasOwnProperty.call(suites, arg)) names.push(arg as SuiteName);
        else filters.push(arg);
    }
    if (!Number.isInteger(batch) || batch < 0) throw new Error('--batch needs a whole number');
    return {
        suites: names,
        filters,
        engines,
        batch,
        bail,
        dryRun,
        output,
        addReporters,
        passthrough,
    };
}

/**
 * Playwright arguments for one run. Spec filters come first: an option with an optional value,
 * such as a bare `--debug` or `--update-snapshots`, would otherwise take a filter as its value.
 */
export function playwrightArguments(
    options: RunnerOptions,
    run: PlannedRun,
    countReporter: string,
): string[] {
    return [
        'test',
        ...run.specs.map(specFilter),
        '--config',
        `playwright/${run.suite}.config.ts`,
        '--pass-with-no-tests',
        // Playwright keeps only the last `--add-reporter`, so every reporter goes in one list.
        '--add-reporter',
        [countReporter, ...options.addReporters].join(','),
        ...(options.output === undefined
            ? []
            : ['--output', join(options.output, run.suite, run.id)]),
        ...options.passthrough,
    ];
}

/** Short options that take a value: anything after one of them in a cluster is its value. */
const SHORT_VALUE_FLAGS = new Set(['g', 'G', 'j', 'u']);

/** True for a short-option cluster that contains `-c`, such as `-cfile` or `-xc`. */
function namesShortConfig(arg: string): boolean {
    if (!arg.startsWith('-') || arg.startsWith('--')) return false;
    for (const letter of arg.slice(1)) {
        if (letter === 'c') return true;
        if (SHORT_VALUE_FLAGS.has(letter)) return false;
    }
    return false;
}

function splitInline(arg: string): [string, string | undefined] {
    const index = arg.indexOf('=');
    return index < 0 ? [arg, undefined] : [arg.slice(0, index), arg.slice(index + 1)];
}

export function planRuns(options: RunnerOptions): RunPlan {
    const chosen = options.suites.length
        ? options.suites
        : (Object.keys(suites) as SuiteName[]).filter((name) => suites[name].kind === 'functional');
    const runs: PlannedRun[] = [];
    const skipped: string[] = [];
    const matched = new Set<string>();
    for (const name of chosen) {
        const suite = suites[name];
        const specs = options.filters.length
            ? suite.specs.filter((spec) => options.filters.some((filter) => spec.includes(filter)))
            : [...suite.specs];
        for (const filter of options.filters)
            if (specs.some((spec) => spec.includes(filter))) matched.add(filter);
        if (!specs.length) continue;
        const engines = selectedEngines(suite, options.engines);
        if (!engines.length) skipped.push(`${name} (${suite.engines.join(', ')} only)`);
        const size = options.batch || specs.length;
        const batches = Math.ceil(specs.length / size);
        for (const engine of engines)
            for (let index = 0; index < batches; index++)
                runs.push({
                    suite: name,
                    engine,
                    specs: specs.slice(index * size, (index + 1) * size),
                    id: batches > 1 ? `${engine}-batch${index + 1}` : engine,
                });
    }
    const unmatched = options.filters.filter((filter) => !matched.has(filter));
    if (unmatched.length)
        throw new Error(`No spec in ${chosen.join(', ')} matches: ${unmatched.join(', ')}`);
    if (!runs.length) throw new Error('Nothing to run for the selected suites and engines');
    return { runs, skipped };
}

/** Escapes a spec name for Playwright's file filter, which is a regular expression. */
export function specFilter(spec: string): string {
    return `(^|[\\\\/])${spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
}
