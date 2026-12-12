import { UniformRowGeometry, type RowGeometry } from '../rendering/RowGeometry.ts';

interface HeightNode {
    readonly slot: number;
    readonly value: number;
    readonly left: HeightNode | null;
    readonly right: HeightNode | null;
    readonly depth: number;
    readonly delta: number;
    readonly count: number;
}

const depth = (node: HeightNode | null): number => node?.depth ?? 0;
const delta = (node: HeightNode | null): number => node?.delta ?? 0;

function node(
    slot: number,
    value: number,
    estimate: number,
    left: HeightNode | null,
    right: HeightNode | null,
): HeightNode {
    return Object.freeze({
        slot,
        value,
        left,
        right,
        depth: 1 + Math.max(depth(left), depth(right)),
        delta: value - estimate + delta(left) + delta(right),
        count: 1 + (left?.count ?? 0) + (right?.count ?? 0),
    });
}

function rotateLeft(root: HeightNode, estimate: number): HeightNode {
    const pivot = root.right!;
    return node(
        pivot.slot,
        pivot.value,
        estimate,
        node(root.slot, root.value, estimate, root.left, pivot.left),
        pivot.right,
    );
}

function rotateRight(root: HeightNode, estimate: number): HeightNode {
    const pivot = root.left!;
    return node(
        pivot.slot,
        pivot.value,
        estimate,
        pivot.left,
        node(root.slot, root.value, estimate, pivot.right, root.right),
    );
}

function balance(root: HeightNode, estimate: number): HeightNode {
    if (depth(root.left) - depth(root.right) > 1) {
        const left = root.left!;
        const prepared =
            depth(left.right) > depth(left.left)
                ? node(root.slot, root.value, estimate, rotateLeft(left, estimate), root.right)
                : root;
        return rotateRight(prepared, estimate);
    }
    if (depth(root.right) - depth(root.left) > 1) {
        const right = root.right!;
        const prepared =
            depth(right.left) > depth(right.right)
                ? node(root.slot, root.value, estimate, root.left, rotateRight(right, estimate))
                : root;
        return rotateLeft(prepared, estimate);
    }
    return root;
}

function update(
    root: HeightNode | null,
    slot: number,
    value: number,
    estimate: number,
): HeightNode | null {
    if (!root) return value === estimate ? null : node(slot, value, estimate, null, null);
    if (slot < root.slot)
        return balance(
            node(
                root.slot,
                root.value,
                estimate,
                update(root.left, slot, value, estimate),
                root.right,
            ),
            estimate,
        );
    if (slot > root.slot)
        return balance(
            node(
                root.slot,
                root.value,
                estimate,
                root.left,
                update(root.right, slot, value, estimate),
            ),
            estimate,
        );
    if (value !== estimate) return node(slot, value, estimate, root.left, root.right);
    if (!root.left) return root.right;
    if (!root.right) return root.left;
    let successor = root.right;
    while (successor.left) successor = successor.left;
    return balance(
        node(
            successor.slot,
            successor.value,
            estimate,
            root.left,
            update(root.right, successor.slot, estimate, estimate),
        ),
        estimate,
    );
}

function join(
    slot: number,
    value: number,
    estimate: number,
    left: HeightNode | null,
    right: HeightNode | null,
): HeightNode {
    // Trimming a suffix can remove many levels; ordinary single-step rebalance is insufficient.
    if (depth(left) > depth(right) + 1) {
        return balance(
            node(
                left!.slot,
                left!.value,
                estimate,
                left!.left,
                join(slot, value, estimate, left!.right, right),
            ),
            estimate,
        );
    }
    if (depth(right) > depth(left) + 1) {
        return balance(
            node(
                right!.slot,
                right!.value,
                estimate,
                join(slot, value, estimate, left, right!.left),
                right!.right,
            ),
            estimate,
        );
    }
    return node(slot, value, estimate, left, right);
}

function retainPrefix(root: HeightNode | null, count: number, estimate: number): HeightNode | null {
    if (!root) return null;
    if (root.slot >= count) return retainPrefix(root.left, count, estimate);
    const right = retainPrefix(root.right, count, estimate);
    return right === root.right ? root : join(root.slot, root.value, estimate, root.left, right);
}

/** Builds a height-balanced tree from slot-sorted overrides in O(n), without path copying. */
function build(
    slots: readonly number[],
    values: readonly number[],
    first: number,
    end: number,
    estimate: number,
): HeightNode | null {
    if (first >= end) return null;
    const middle = (first + end) >> 1;
    return node(
        slots[middle],
        values[middle],
        estimate,
        build(slots, values, first, middle, estimate),
        build(slots, values, middle + 1, end, estimate),
    );
}

function matchesVector(root: HeightNode | null, vector: readonly number[]): boolean {
    return (
        !root ||
        (vector[root.slot] === root.value &&
            matchesVector(root.left, vector) &&
            matchesVector(root.right, vector))
    );
}

function flatten(root: HeightNode | null, slots: number[], values: number[]): void {
    if (!root) return;
    flatten(root.left, slots, values);
    slots.push(root.slot);
    values.push(root.value);
    flatten(root.right, slots, values);
}

/** Persistent sparse AVL: default/unloaded rows allocate no per-row records. */
export class RowHeightIndex implements RowGeometry {
    readonly dataCount: number;
    readonly slotCount: number;
    readonly minHeight: number;
    readonly totalHeight: number;
    readonly revision: number;
    readonly overrideCount: number;
    private readonly uniform: UniformRowGeometry;
    private readonly estimate: number;
    private readonly maxHeight: number;
    private readonly root: HeightNode | null;

    constructor(
        slotCount: number,
        estimate: number,
        minHeight = 8,
        maxHeight = 100_000,
        root: HeightNode | null = null,
        revision = 0,
    ) {
        if (
            !Number.isFinite(minHeight) ||
            !Number.isFinite(maxHeight) ||
            minHeight < 8 ||
            maxHeight < minHeight ||
            estimate < minHeight ||
            estimate > maxHeight
        )
            throw new Error('Invalid row height bounds or estimate');
        this.uniform = new UniformRowGeometry(slotCount, estimate, revision);
        this.totalHeight = this.uniform.totalHeight + delta(root);
        if (!Number.isFinite(this.totalHeight) || this.totalHeight > Number.MAX_SAFE_INTEGER)
            throw new Error('Logical grid height exceeds safe numeric precision');
        this.slotCount = slotCount;
        this.dataCount = slotCount;
        this.minHeight = minHeight;
        this.maxHeight = maxHeight;
        this.estimate = estimate;
        this.root = root;
        this.revision = revision;
        this.overrideCount = root?.count ?? 0;
        Object.freeze(this);
    }

    /** The height of every row without its own height. */
    getEstimate(): number {
        return this.estimate;
    }

    /** Bottom-up O(n) construction for a complete height vector; one allocation per override. */
    static fromHeights(
        heights: ArrayLike<number>,
        estimate: number,
        minHeight = 8,
        maxHeight = 100_000,
        revision = 0,
    ): RowHeightIndex {
        const slots: number[] = [];
        const values: number[] = [];
        for (let slot = 0; slot < heights.length; slot++) {
            const height = heights[slot];
            if (!Number.isFinite(height) || height < minHeight || height > maxHeight)
                throw new Error('Row height is outside configured bounds');
            if (height !== estimate) {
                slots.push(slot);
                values.push(height);
            }
        }
        return new RowHeightIndex(
            heights.length,
            estimate,
            minHeight,
            maxHeight,
            build(slots, values, 0, slots.length, estimate),
            revision,
        );
    }

    /** Rebuilds complete vectors in one pass, shares branches for sparse batches and merges the rest. */
    withHeights(updates: ReadonlyMap<number, number>): RowHeightIndex {
        if (updates.size <= 16) {
            return [...updates].reduce<RowHeightIndex>(
                (next, [slot, height]) => next.withHeight(slot, height),
                this,
            );
        }
        // Unique valid ranks covering every slot form a complete vector, collected in the same pass.
        const vector = updates.size === this.slotCount ? new Array<number>(this.slotCount) : null;
        let overrides = 0;
        for (const [slot, height] of updates) {
            this.uniform.dataRankOf(slot);
            if (!Number.isFinite(height) || height < this.minHeight || height > this.maxHeight)
                throw new Error('Row height is outside configured bounds');
            if (vector) {
                vector[slot] = height;
                if (height !== this.estimate) overrides++;
            }
        }
        if (vector) {
            // Equal override counts plus every old override matching its rank means identical sets.
            if (overrides === this.overrideCount && matchesVector(this.root, vector)) return this;
            return RowHeightIndex.fromHeights(
                vector,
                this.estimate,
                this.minHeight,
                this.maxHeight,
                this.revision + 1,
            );
        }
        // Compare two tree walks per rank with a full scan of the existing overrides.
        const pointVisits = 2 * updates.size * (depth(this.root) + 1);
        if (pointVisits < this.overrideCount) {
            let root = this.root;
            for (const [slot, height] of updates) {
                if (height !== this.heightOf(slot))
                    root = update(root, slot, height, this.estimate);
            }
            // Publish only the final height so a mixed batch can decrease and increase heights atomically.
            return root === this.root ? this : this.withRoot(root);
        }
        const ordered = [...updates];
        // Whole-grid resets arrive in rank order; skip the O(n log n) sort when they already are.
        if (ordered.some((entry, i) => i > 0 && ordered[i - 1][0] > entry[0]))
            ordered.sort((a, b) => a[0] - b[0]);
        const oldSlots: number[] = [];
        const oldValues: number[] = [];
        flatten(this.root, oldSlots, oldValues);
        const slots: number[] = [];
        const values: number[] = [];
        let changed = false;
        let cursor = 0;
        const keep = (slot: number, value: number): void => {
            if (value === this.estimate) return;
            slots.push(slot);
            values.push(value);
        };
        for (const [slot, height] of ordered) {
            while (cursor < oldSlots.length && oldSlots[cursor] < slot) {
                keep(oldSlots[cursor], oldValues[cursor]);
                cursor++;
            }
            const previous =
                cursor < oldSlots.length && oldSlots[cursor] === slot
                    ? oldValues[cursor++]
                    : this.estimate;
            if (previous !== height) changed = true;
            keep(slot, height);
        }
        if (!changed) return this;
        for (; cursor < oldSlots.length; cursor++) keep(oldSlots[cursor], oldValues[cursor]);
        return this.withRoot(build(slots, values, 0, slots.length, this.estimate));
    }

    withHeight(slot: number, height: number): RowHeightIndex {
        const previous = this.heightOf(slot);
        if (!Number.isFinite(height) || height < this.minHeight || height > this.maxHeight)
            throw new Error('Row height is outside configured bounds');
        if (height === previous) return this;
        return this.withRoot(update(this.root, slot, height, this.estimate));
    }

    private withRoot(root: HeightNode | null): RowHeightIndex {
        return new RowHeightIndex(
            this.slotCount,
            this.estimate,
            this.minHeight,
            this.maxHeight,
            root,
            this.revision + 1,
        );
    }

    /** Retains a positional prefix only; source/order invalidation belongs to the preparation owner. */
    withCount(slotCount: number): RowHeightIndex {
        if (!Number.isSafeInteger(slotCount) || slotCount < 0)
            throw new Error('rowCount must be a non-negative safe integer');
        if (slotCount === this.slotCount) return this;
        return new RowHeightIndex(
            slotCount,
            this.estimate,
            this.minHeight,
            this.maxHeight,
            slotCount < this.slotCount
                ? retainPrefix(this.root, slotCount, this.estimate)
                : this.root,
            this.revision + 1,
        );
    }

    withRevision(revision: number): RowHeightIndex {
        return revision === this.revision
            ? this
            : new RowHeightIndex(
                  this.slotCount,
                  this.estimate,
                  this.minHeight,
                  this.maxHeight,
                  this.root,
                  revision,
              );
    }

    offsetOf(slot: number): number {
        let offset = this.uniform.offsetOf(slot);
        let current = this.root;
        while (current) {
            if (slot <= current.slot) current = current.left;
            else {
                offset += delta(current.left) + current.value - this.estimate;
                current = current.right;
            }
        }
        return offset;
    }

    heightOf(slot: number): number {
        this.uniform.dataRankOf(slot);
        let current = this.root;
        while (current) {
            if (slot === current.slot) return current.value;
            current = slot < current.slot ? current.left : current.right;
        }
        return this.estimate;
    }

    slotAt(offset: number): number | null {
        if (!Number.isFinite(offset) || offset < 0)
            throw new Error('Geometry offset must be finite and non-negative');
        if (offset >= this.totalHeight) return null;
        let current = this.root;
        let start = 0;
        let remaining = offset;
        while (current) {
            const leftExtent = (current.slot - start) * this.estimate + delta(current.left);
            if (remaining < leftExtent) current = current.left;
            else if (remaining < leftExtent + current.value)
                return this.resolveBoundary(current.slot, offset);
            else {
                remaining -= leftExtent + current.value;
                start = current.slot + 1;
                current = current.right;
            }
        }
        return this.resolveBoundary(
            Math.min(this.slotCount - 1, start + Math.floor(remaining / this.estimate)),
            offset,
        );
    }

    private resolveBoundary(slot: number, offset: number): number {
        // Subtree-relative sums may differ by an ULP from the published absolute offset.
        if (slot > 0 && this.offsetOf(slot) > offset) slot--;
        else if (slot + 1 < this.slotCount && this.offsetOf(slot + 1) <= offset) slot++;
        return slot;
    }

    dataRankOf(slot: number): number {
        return this.uniform.dataRankOf(slot);
    }
    slotOfDataRank(rank: number): number | undefined {
        return this.uniform.slotOfDataRank(rank);
    }
}
