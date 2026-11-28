import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { captureHeaps } from './cdp-heaps.mjs';
import { memoryBudgetMiB, memoryCases } from '../../tests/fixtures/phase8Workloads.ts';

const owner = fileURLToPath(new URL('./memory-owner.py', import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

function records(folder) {
    const file = join(folder, 'process.jsonl');
    if (!existsSync(file)) return [];
    const body = readFileSync(file, 'utf8');
    const end = body.lastIndexOf('\n');
    return end < 0 ? [] : body.slice(0, end).split('\n').map(JSON.parse);
}

function median(values) {
    assert.ok(values.length, 'Missing memory window samples');
    const sorted = [...values].sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

async function connect(folder, exited) {
    const endpoint = join(folder, 'profile', 'DevToolsActivePort');
    for (let i = 0; i < 150; i++) {
        assert.ok(!exited(), 'Windows owner exited before Chromium startup');
        try {
            const port = Number(readFileSync(endpoint, 'utf8').split('\n')[0]);
            if (Number.isInteger(port) && port > 0 && port < 65536)
                return await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 7500 });
        } catch (error) {
            // Chromium may publish the port file just before it accepts CDP connections.
            if (!['ENOENT', 'EBUSY'].includes(error.code) && !/ECONNREFUSED/.test(String(error)))
                throw error;
        }
        await delay(100);
    }
    throw new Error('Chromium CDP startup timed out');
}

async function capture(root, profile, fixtureUrl, id, repeat) {
    const folder = join(root, `${id.replace('/', '-')}-${repeat ? `sample-${repeat}` : 'warmup'}`);
    mkdirSync(folder);
    const args = profile.args.map((arg) =>
        arg.startsWith('--user-data-dir=') ? `--user-data-dir=${join(folder, 'profile')}` : arg,
    );
    write(join(folder, 'launch.json'), { executable: profile.executable, args, foreground: true });
    const budgetMiB = memoryBudgetMiB(id);
    const result = { id, repeat, warmup: repeat === 0, budgetMiB, failures: [] };
    const log = openSync(join(folder, 'owner.log'), 'wx');
    const child = spawn('python', [owner, folder], {
        cwd: folder,
        windowsHide: true,
        stdio: ['ignore', log, log],
    });
    let ownerExit;
    const exited = new Promise((resolve) => {
        const finish = (value) => {
            ownerExit ??= value;
            resolve(ownerExit);
        };
        child.once('exit', (code, signal) => finish({ code, signal }));
        child.once('error', (error) => finish({ error: String(error) }));
    });
    const stamp = () => records(folder).findLast(({ type }) => type === 'sample').scanStart;
    async function idle(page) {
        const handle = await page.waitForFunction(
            () =>
                new Promise((done) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => done(true))),
                ),
            undefined,
            { timeout: 5000 },
        );
        await handle.dispose();
    }
    async function windowSample() {
        const start = stamp();
        await delay(1000);
        return [start, stamp()];
    }
    let browser;
    try {
        browser = await connect(folder, () => ownerExit);
        assert.equal(browser.version(), profile.browser);
        const page = browser.contexts()[0].pages()[0];
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(`${fixtureUrl}/phase8-benchmark.html?memory`);
        await page.waitForFunction(() => Boolean(window.phase8Benchmark));
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const environment = await page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
            dpr: devicePixelRatio,
            visibility: document.visibilityState,
        }));
        assert.deepEqual(environment, { width: 1280, height: 800, dpr: 1, visibility: 'visible' });
        result.environment = environment;
        await page.evaluate((key) => window.phase8Benchmark.loadMemory(key), id);
        await idle(page);
        result.preHeap = await captureHeaps(browser, true, () => idle(page));
        result.baseline = await windowSample();
        await page.evaluate(() => window.phase8Benchmark.prepareMemory());
        const start = stamp();
        await delay(1000);
        await page.evaluate(() => window.phase8Benchmark.runMemory());
        await delay(1000);
        result.transient = [start, stamp()];
        result.dom = await page.evaluate(() => window.phase8Benchmark.verifyMemory());
        result.retainedHeap = await captureHeaps(browser, true, () => idle(page));
        result.retained = await windowSample();
        await page.evaluate(() => window.phase8Benchmark.destroyMemory());
        result.destroyedHeap = await captureHeaps(browser, true, () => idle(page));
        result.destroyed = await windowSample();
        const session = await browser.newBrowserCDPSession();
        try {
            result.processes = (await session.send('SystemInfo.getProcessInfo')).processInfo;
        } finally {
            await session.detach();
        }
        assert.deepEqual(errors, [], 'Browser errors');
    } catch (error) {
        result.failures.push(String(error.stack ?? error));
    } finally {
        writeFileSync(join(folder, 'stop'), 'stop');
        result.ownerExit = await exited;
        await browser?.close().catch((error) => {
            result.closeDiagnostic = String(error);
        });
        closeSync(log);
    }
    const summary = join(folder, 'owner-summary.json');
    result.owner = existsSync(summary) ? read(summary) : null;
    result.failures.push(...(result.owner?.failures ?? ['Missing owner summary']));
    if (result.ownerExit.code !== 0) result.failures.push('Sampler exited unsuccessfully');
    if (result.owner?.livingAfterShutdown.length) result.failures.push('Surviving descendants');
    const events = records(folder);
    const owned = new Set(events.filter((e) => e.type === 'born').map((e) => e.pid));
    for (const { id: pid } of result.processes ?? [])
        if (!owned.has(pid)) result.failures.push(`Unowned browser process ${pid}`);
    if (result.destroyed) {
        const samples = events.filter(
            (e) =>
                e.type === 'sample' &&
                e.scanStart >= result.baseline[0] &&
                e.scanStart <= result.destroyed[1],
        );
        const gaps = samples.slice(1).map((e, i) => e.scanStart - samples[i].scanStart);
        const select = (window) =>
            samples
                .filter((e) => e.scanStart >= window[0] && e.scanEnd <= window[1])
                .map((e) => e.private);
        result.sampling = {
            count: samples.length,
            maxGapMs: Math.max(0, ...gaps),
            gapsAbove20: gaps.filter((g) => g > 20),
        };
        if (result.sampling.count < 300 || result.sampling.maxGapMs > 20)
            result.failures.push('Invalid process sampling coverage');
        try {
            const base = median(select(result.baseline));
            const transient = select(result.transient);
            assert.ok(transient.length, 'Missing transient process samples');
            result.bytes = {
                retainedJS: result.retainedHeap.usedSize - result.preHeap.usedSize,
                settledPrivate: median(select(result.retained)) - base,
                observedTransient: Math.max(...transient) - base,
                destroyedJS: result.destroyedHeap.usedSize - result.preHeap.usedSize,
                destroyedPrivate: median(select(result.destroyed)) - base,
            };
            result.failedBudgets = Object.keys(budgetMiB).filter(
                (key) => result.bytes[key] > budgetMiB[key] * 1048576,
            );
            if (result.dom.fails.length)
                result.failures.push(...result.dom.fails.map((item) => `DOM: ${item}`));
            result.failures.push(...result.dom.configurationIssues);
        } catch (error) {
            result.failures.push(String(error));
        }
    }
    result.valid = result.failures.length === 0;
    result.passed = result.valid && (result.warmup || result.failedBudgets.length === 0);
    write(join(folder, 'summary.json'), result);
    return result;
}

export async function runAdvancedMemory(repo, root, profile, verify, fixturePort) {
    const fixtureUrl = `http://127.0.0.1:${fixturePort}`;
    const server = await createServer({
        configFile: false,
        root: join(repo, 'tests/browser/harness'),
        logLevel: 'warn',
        server: { host: '127.0.0.1', port: fixturePort, strictPort: true, fs: { allow: [repo] } },
    });
    const attempts = [];
    try {
        await server.listen();
        for (const id of memoryCases) {
            for (let repeat = 0; repeat <= 3; repeat++) {
                verify();
                const result = await capture(root, profile, fixtureUrl, id, repeat);
                attempts.push({
                    id,
                    repeat,
                    valid: result.valid,
                    passed: result.passed,
                    bytes: result.bytes,
                    budgetMiB: result.budgetMiB,
                    failures: result.failures,
                    failedBudgets: result.failedBudgets,
                });
                write(join(root, 'memory-summary.json'), { attempts, passed: false });
                console.log(
                    `${id} ${repeat ? `sample ${repeat}` : 'warmup'}: ${result.passed ? 'passed' : 'failed'}`,
                );
                if (!result.passed)
                    throw new Error(
                        `Stopped at ${id}: ${result.failures.concat(result.failedBudgets ?? []).join('; ')}`,
                    );
            }
        }
        verify();
        const maxima = memoryCases.map((id) => {
            const measured = attempts.filter((item) => item.id === id && item.repeat);
            return {
                id,
                bytes: Object.fromEntries(
                    ['retainedJS', 'settledPrivate', 'observedTransient'].map((key) => [
                        key,
                        Math.max(...measured.map((item) => item.bytes[key])),
                    ]),
                ),
            };
        });
        write(join(root, 'memory-summary.json'), { attempts, maxima, passed: true });
    } finally {
        await server.close();
    }
}
