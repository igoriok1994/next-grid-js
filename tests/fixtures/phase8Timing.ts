type Phase = 'command' | 'continuation' | 'render';
export type TimingTotals = Record<Phase, number>;

const empty = (): TimingTotals => ({ command: 0, continuation: 0, render: 0 });

export class TimingLedger {
    private totals = empty();
    private phase: Phase | null = null;
    private at = 0;
    private active = false;
    private readonly now: () => number;

    constructor(now: () => number) {
        this.now = now;
    }

    start(): void {
        if (this.active || this.phase) throw new Error('Measurement already started');
        this.totals = empty();
        this.active = true;
    }

    snapshot(): Readonly<TimingTotals> {
        return { ...this.totals };
    }

    finish(): Readonly<TimingTotals> {
        if (!this.active || this.phase) throw new Error('Cannot finish an active timing scope');
        this.active = false;
        return this.snapshot();
    }

    run<T>(phase: Phase, work: () => T): T {
        if (!this.active || this.phase === 'command' || this.phase === phase) return work();
        const previous = this.phase;
        this.advance();
        this.phase = phase;
        try {
            return work();
        } finally {
            this.advance();
            this.phase = previous;
        }
    }

    private advance(): void {
        const now = this.now();
        if (!Number.isFinite(now) || now < this.at) throw new Error('Expected a monotonic clock');
        if (this.phase) this.totals[this.phase] += now - this.at;
        this.at = now;
    }
}
