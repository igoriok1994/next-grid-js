interface Child {
    destroy(): void;
}

/** A retained registration callback owns this registry, never its parent Grid. */
export class DetailChildRegistry {
    private readonly children = new Map<Child, () => void>();
    private readonly disposed = new WeakSet<object>();
    private retired = false;
    private failures = 0;

    readonly register = (child: Child): (() => void) => {
        if (!child || typeof child !== 'object')
            throw new Error('Detail child must be an owned object');
        if (this.disposed.has(child)) return (): void => {};
        const destroy = child.destroy;
        if (typeof destroy !== 'function') throw new Error('Detail child requires destroy');
        if (this.retired) {
            this.disposed.add(child);
            try {
                destroy.call(child);
            } catch {
                this.failures++;
            }
            return (): void => {};
        }
        this.children.set(child, destroy);
        return (): void => {
            this.children.delete(child);
        };
    };

    getCleanupFailureCount(): number {
        return this.failures;
    }

    destroy(onError: (error: unknown) => void): void {
        if (this.retired) return;
        this.retired = true;
        const children = [...this.children];
        this.children.clear();
        for (const [child, destroy] of children) {
            if (this.disposed.has(child)) continue;
            this.disposed.add(child);
            try {
                destroy.call(child);
            } catch (error) {
                this.failures++;
                // Diagnostic failure must not prevent the remaining owned cleanup.
                try {
                    onError(error);
                } catch {
                    this.failures++;
                }
            }
        }
    }
}
