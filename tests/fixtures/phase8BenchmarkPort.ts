export function phase8BenchmarkPort(value: string | undefined, defaultPort = 6014): number {
    if (value === undefined) return defaultPort;
    const port = Number(value);
    if (!/^\d+$/.test(value) || port < 1 || port > 65_535)
        throw new Error('PHASE8_BENCH_PORT must be an integer from 1 to 65535');
    return port;
}
