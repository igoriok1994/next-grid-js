export interface KineticPosition {
    readonly x: number;
    readonly y: number;
}

interface Sample extends KineticPosition {
    readonly time: number;
}

const sampleWindow = 80;
const tau = 240;
const minVelocity = 0.02;
const maxVelocity = 3;
const maxFrameTime = 32;
const maxDuration = 1500;

/** Experimental fixture logic only: owns no DOM, clock, timer or frame scheduler. */
export class PinnedKineticScroll {
    private samples: Sample[] = [];
    private velocityX = 0;
    private velocityY = 0;
    private releasedAt = 0;
    private frameAt = 0;

    begin(time: number, position: KineticPosition): void {
        this.cancel();
        this.sample(time, position);
    }

    sample(time: number, position: KineticPosition): void {
        const last = this.samples.at(-1);
        if (
            !Number.isFinite(time) ||
            !Number.isFinite(position.x) ||
            !Number.isFinite(position.y) ||
            (last && time < last.time)
        ) {
            this.cancel();
            return;
        }
        if (last?.time === time) this.samples.pop();
        this.samples.push({ time, x: position.x, y: position.y });
        this.samples = this.samples
            .filter((sample) => time - sample.time <= sampleWindow)
            .slice(-16);
    }

    release(time: number): boolean {
        this.samples = this.samples.filter((sample) => time - sample.time <= sampleWindow);
        const last = this.samples.at(-1);
        const first = this.samples[0];
        const duration = last && first ? last.time - first.time : 0;
        if (
            !Number.isFinite(time) ||
            !last ||
            !first ||
            duration <= 0 ||
            time < last.time ||
            time - last.time > sampleWindow
        ) {
            this.cancel();
            return false;
        }
        const limit = (value: number): number =>
            Math.max(-maxVelocity, Math.min(maxVelocity, value));
        this.velocityX = limit((last.x - first.x) / duration);
        this.velocityY = limit((last.y - first.y) / duration);
        this.releasedAt = time;
        this.frameAt = time;
        this.samples = [];
        this.trimVelocity();
        return this.isActive();
    }

    advance(time: number, move: (x: number, y: number) => KineticPosition): boolean {
        if (!this.isActive()) return false;
        if (
            !Number.isFinite(time) ||
            time < this.frameAt ||
            time - this.releasedAt >= maxDuration
        ) {
            this.cancel();
            return false;
        }
        if (time === this.frameAt) return true;
        const dt = Math.min(maxFrameTime, time - this.frameAt);
        this.frameAt = time;
        const decay = Math.exp(-dt / tau);
        const x = this.velocityX * tau * (1 - decay);
        const y = this.velocityY * tau * (1 - decay);
        const actual = move(x, y);
        if (!Number.isFinite(actual.x) || !Number.isFinite(actual.y)) {
            this.cancel();
            return false;
        }
        // A one-pixel allowance distinguishes native rounding from a partially clamped step.
        const blocked = (requested: number, consumed: number): boolean =>
            requested !== 0 &&
            (consumed === 0 ||
                Math.sign(requested) !== Math.sign(consumed) ||
                Math.abs(consumed) + 1 < Math.abs(requested));
        this.velocityX = blocked(x, actual.x) ? 0 : this.velocityX * decay;
        this.velocityY = blocked(y, actual.y) ? 0 : this.velocityY * decay;
        this.trimVelocity();
        return this.isActive();
    }

    cancel(): void {
        this.samples = [];
        this.velocityX = 0;
        this.velocityY = 0;
        this.releasedAt = 0;
        this.frameAt = 0;
    }

    isActive(): boolean {
        return this.velocityX !== 0 || this.velocityY !== 0;
    }

    private trimVelocity(): void {
        if (Math.abs(this.velocityX) < minVelocity) this.velocityX = 0;
        if (Math.abs(this.velocityY) < minVelocity) this.velocityY = 0;
    }
}
