// Quick before/after benchmarks for Phase 9 (see planning/archive/phase-9/phase-9-wp0-baseline.md).
//
//   node scripts/run-quick-benchmarks.mjs [--only processing,hierarchy,phase8] [--case <id>]
//   node scripts/run-quick-benchmarks.mjs --compare <before.json> <after.json>
//
// A run executes the client-processing, hierarchy and Phase 8 workload suites one after the other
// in headless Chromium and writes one summary of p50/p95 per case to
// agent_sandbox/bench-quick/<commit>-<time>/quick-summary.json. The Phase 8 suite runs in its
// quick mode: the full fixture, one session, one warmup and five samples, budgets recorded but not
// enforced. Compare two summaries taken on the same machine, one right after the other.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cpus, release, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SUITES = ['processing', 'hierarchy', 'phase8'];
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** Runs one suite through the batch runner and returns its stdout. */
function runSuite(suite, env, log) {
    return new Promise((done, fail) => {
        const child = spawn(process.execPath, [join(repo, 'scripts', 'test-browser.mjs'), suite], {
            cwd: repo,
            env: { ...process.env, ...env },
            windowsHide: true,
        });
        let output = '';
        const take = (chunk) => {
            output += chunk;
            process.stdout.write(chunk);
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        child.on('error', fail);
        child.on('close', (status) => {
            writeFileSync(log, output);
            if (status === 0) done(output);
            else fail(new Error(`${suite} stopped with status ${status}; see ${log}`));
        });
    });
}

function processingCases(output) {
    const key = 'NEXT_GRID_PROCESSING_BENCHMARK=';
    const line = output.split(/\r?\n/).find((text) => text.includes(key));
    assert.ok(line, 'The processing suite printed no report');
    const report = JSON.parse(line.slice(line.indexOf(key) + key.length));
    assert.ok(
        report.cases.every((item) => item.parity !== false),
        'Processing parity failed',
    );
    return report.cases
        .filter((item) => item.temperature === 'warm')
        .map((item) => ({
            id: `processing ${item.rowCount} ${item.workload} ${item.processingPath}`,
            p50: percentile(item.durationsMs, 0.5),
            p95: percentile(item.durationsMs, 0.95),
        }));
}

function hierarchyCases() {
    const file = join(repo, 'agent_sandbox', 'phase7', 'hierarchy-benchmark-report.json');
    const find = (node) => {
        for (const child of node.suites ?? []) {
            const found = find(child);
            if (found) return found;
        }
        for (const spec of node.specs ?? [])
            for (const item of spec.tests)
                for (const result of item.results)
                    for (const attachment of result.attachments ?? [])
                        if (attachment.name === 'hierarchy-benchmark')
                            return JSON.parse(Buffer.from(attachment.body, 'base64').toString());
        return undefined;
    };
    const report = find(read(file));
    assert.ok(report, 'The hierarchy suite attached no report');
    return report.cases.map((item) => ({
        id: `hierarchy ${item.rowCount} ${item.workload}`,
        p50: item.p50Ms,
        p95: item.p95Ms,
    }));
}

function phase8Cases(since) {
    const root = join(repo, 'agent_sandbox', 'wp12', 'stage-2', 'playwright-default');
    const cases = [];
    for (const name of readdirSync(root)) {
        const file = join(root, name, 'summary.json');
        // Skip summaries left by earlier runs in the shared output directory.
        if (!existsSync(file) || statSync(file).mtimeMs < since) continue;
        const summary = read(file);
        if (!summary.quick) continue;
        const [session] = summary.sessions;
        if (summary.p95.scroll) {
            summary.p95.scroll.forEach((value, index) =>
                cases.push({
                    id: `phase8 ${summary.id} scroll ${['down', 'up', 'across'][index]}`,
                    p50: null,
                    p95: value,
                }),
            );
        } else {
            cases.push({
                id: `phase8 ${summary.id} command`,
                p50: session.ca.p50,
                p95: summary.p95.ca,
            });
            cases.push({
                id: `phase8 ${summary.id} render`,
                p50: session.render.p50,
                p95: summary.p95.render,
            });
        }
        for (const failure of summary.budgetFailures ?? [])
            cases.push({ id: `phase8 ${summary.id} over budget`, note: failure });
    }
    assert.ok(cases.length > 0, 'The Phase 8 suite wrote no quick summaries');
    return cases.sort((a, b) => a.id.localeCompare(b.id));
}

function git(...args) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    return result.status === 0 ? result.stdout.trim() : 'unknown';
}

function compare(beforeFile, afterFile) {
    const before = read(beforeFile);
    const after = read(afterFile);
    const old = new Map(before.cases.map((item) => [item.id, item]));
    console.log(
        `before ${before.commit} ${before.measuredAt}\nafter  ${after.commit} ${after.measuredAt}\n`,
    );
    const rows = [];
    for (const item of after.cases) {
        const previous = old.get(item.id);
        if (!previous || typeof item.p95 !== 'number' || typeof previous.p95 !== 'number') continue;
        const change = previous.p95 > 0 ? (item.p95 - previous.p95) / previous.p95 : 0;
        const hasP50 = typeof item.p50 === 'number' && typeof previous.p50 === 'number';
        const change50 =
            hasP50 && previous.p50 > 0 ? (item.p50 - previous.p50) / previous.p50 : null;
        // At five or ten samples p95 is close to the maximum and swings by tens of percent on
        // identical code (WP1 A/A evidence), so a case is flagged only when p50 grew as well.
        // Scroll legs report p95 only. Sub-millisecond growth is timer noise.
        const flag =
            change > 0.1 && item.p95 - previous.p95 >= 0.5 && (change50 === null || change50 > 0.1)
                ? 'RECHECK'
                : '';
        rows.push({
            case: item.id,
            'before p50': hasP50 ? +previous.p50.toFixed(2) : '',
            'after p50': hasP50 ? +item.p50.toFixed(2) : '',
            'before p95': +previous.p95.toFixed(2),
            'after p95': +item.p95.toFixed(2),
            'p95 change': `${(change * 100).toFixed(1)}%`,
            flag,
        });
    }
    console.table(rows);
    const flagged = rows.filter((row) => row.flag);
    console.log(
        `${flagged.length} of ${rows.length} cases slower by more than 10% in p95 and p50 (and 0.5 ms)`,
    );
}

async function main(args) {
    if (args[0] === '--compare') {
        assert.equal(args.length, 3, 'Use --compare <before.json> <after.json>');
        return compare(args[1], args[2]);
    }
    let only = SUITES;
    let chosen = '';
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--only') only = args[++i].split(',');
        else if (args[i] === '--case') chosen = args[++i];
        else throw new Error(`Unknown option ${args[i]}`);
    }
    assert.ok(only.length && only.every((suite) => SUITES.includes(suite)), 'Unknown suite');
    const commit = git('rev-parse', '--short', 'HEAD');
    const output = join(
        repo,
        'agent_sandbox',
        'bench-quick',
        `${commit}-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    );
    mkdirSync(output, { recursive: true });
    const report = {
        commit,
        dirty: git('status', '--porcelain', '--', 'src') !== '',
        measuredAt: new Date().toISOString(),
        suites: only,
        case: chosen || undefined,
        node: process.version,
        platform: {
            release: release(),
            cpu: cpus()[0]?.model,
            cores: cpus().length,
            ramBytes: totalmem(),
        },
        cases: [],
    };
    if (only.includes('processing')) {
        const text = await runSuite('processing', {}, join(output, 'processing.log'));
        report.cases.push(...processingCases(text));
    }
    if (only.includes('hierarchy')) {
        await runSuite('hierarchy-benchmark', {}, join(output, 'hierarchy.log'));
        report.cases.push(...hierarchyCases());
    }
    if (only.includes('phase8')) {
        const since = Date.now();
        await runSuite(
            'phase8-benchmark',
            { PHASE8_BENCH_MODE: 'quick', PHASE8_BENCH_CASE: chosen },
            join(output, 'phase8.log'),
        );
        report.cases.push(...phase8Cases(since));
    }
    const file = join(output, 'quick-summary.json');
    writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
    console.log(`\nSummary: ${file}`);
}

await main(process.argv.slice(2));
