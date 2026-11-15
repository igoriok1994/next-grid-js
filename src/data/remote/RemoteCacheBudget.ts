export interface RemoteBlockReservation {
    release(): void;
    touch(): void;
}

export interface RemoteMetadataReservation {
    assertSize(size: number): void;
    resize(size: number): void;
    release(): void;
}

/** Shared by the attached datasource's accepted and staging caches. */
export class RemoteCacheBudget {
    private readonly blocks = new Set<() => boolean>();
    private readonly defaultCapacity: number;
    private metadataLimit: number;
    private capacity: number;
    private metadata = 0;

    constructor(maxBlocks: number, metadataLimit: number) {
        this.defaultCapacity = maxBlocks;
        this.capacity = maxBlocks;
        this.metadataLimit = metadataLimit;
    }

    getSnapshot(): Readonly<{ blocks: number; capacity: number; metadata: number }> {
        return { blocks: this.blocks.size, capacity: this.capacity, metadata: this.metadata };
    }

    setVisibleFloor(visibleBlocks: number): void {
        this.capacity = Math.max(this.defaultCapacity, visibleBlocks);
        for (const evict of [...this.blocks]) {
            if (this.blocks.size <= this.capacity) break;
            evict();
        }
    }

    reserveBlock(evict: () => boolean): RemoteBlockReservation | undefined {
        for (const previous of [...this.blocks]) {
            if (this.blocks.size < this.capacity) break;
            previous();
        }
        if (this.blocks.size >= this.capacity) return undefined;
        this.blocks.add(evict);
        return {
            release: (): void => {
                this.blocks.delete(evict);
            },
            touch: (): void => {
                if (this.blocks.delete(evict)) this.blocks.add(evict);
            },
        };
    }

    createMetadataReservation(): RemoteMetadataReservation {
        let size = 0;
        let released = false;
        const assertSize = (next: number): void => {
            if (
                released ||
                !Number.isSafeInteger(next) ||
                next < 0 ||
                this.metadata - size + next > this.metadataLimit
            )
                throw new RangeError('Remote structural metadata budget exhausted');
        };
        return {
            assertSize,
            resize: (next): void => {
                assertSize(next);
                this.metadata += next - size;
                size = next;
            },
            release: (): void => {
                if (released) return;
                this.metadata -= size;
                released = true;
            },
        };
    }

    setMetadataLimit(limit: number): void {
        if (!Number.isSafeInteger(limit) || limit < Math.max(1, this.metadata))
            throw new RangeError('Remote structural metadata budget is below retained metadata');
        this.metadataLimit = limit;
    }
}
