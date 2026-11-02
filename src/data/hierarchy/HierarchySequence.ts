export type HierarchyExtent = 'estimated' | 'known' | 'final';

export interface WeightedEntry {
    readonly position: number;
    readonly handle: number;
    readonly weight: number;
    readonly extent?: HierarchyExtent;
    readonly pixelDelta?: number;
    readonly geometryRecord?: Readonly<HierarchyPixelRecord>;
}

/** Numeric metadata only; remote viewport snapshots must never retain payload owners. */
export interface HierarchyPixelRecord {
    readonly node: { readonly siblingIndex: number };
    readonly rowHeight?: number;
    readonly children: WeightedSequence | null;
    readonly childCount: number;
    readonly totalHandle?: number;
}

export interface WeightedSequence extends WeightedEntry {
    readonly left: WeightedSequence | null;
    readonly right: WeightedSequence | null;
    readonly height: number;
    readonly delta: number;
    readonly first: number;
    readonly last: number;
    readonly holes: number;
    readonly subtreeExtent: HierarchyExtent;
    readonly pixelDeltaSum?: number;
}

export interface SequenceWork {
    copied: number;
}
export type SequenceLocation =
    | { readonly handle: number; readonly offset: number }
    | { readonly position: number };

const height = (node: WeightedSequence | null): number => node?.height ?? 0;
const delta = (node: WeightedSequence | null): number => node?.delta ?? 0;

function make(
    entry: WeightedEntry,
    left: WeightedSequence | null,
    right: WeightedSequence | null,
    work: SequenceWork,
): WeightedSequence {
    work.copied++;
    const sum = delta(left) + entry.weight - 1 + delta(right);
    if (!Number.isSafeInteger(sum))
        throw new RangeError('Hierarchy visible weight exceeds safe integer capacity');
    const pixels =
        entry.pixelDelta !== undefined ||
        left?.pixelDeltaSum !== undefined ||
        right?.pixelDeltaSum !== undefined
            ? {
                  pixelDelta: entry.pixelDelta ?? 0,
                  pixelDeltaSum:
                      (left?.pixelDeltaSum ?? 0) +
                      (entry.pixelDelta ?? 0) +
                      (right?.pixelDeltaSum ?? 0),
              }
            : undefined;
    if (pixels && !Number.isFinite(pixels.pixelDeltaSum))
        throw new RangeError('Hierarchy pixel height exceeds safe numeric precision');
    return Object.freeze({
        position: entry.position,
        handle: entry.handle,
        weight: entry.weight,
        ...(entry.geometryRecord === undefined
            ? undefined
            : { geometryRecord: entry.geometryRecord }),
        ...pixels,
        extent: entry.extent ?? 'final',
        subtreeExtent: combineExtent(
            combineExtent(left?.subtreeExtent ?? 'final', entry.extent ?? 'final'),
            right?.subtreeExtent ?? 'final',
        ),
        left,
        right,
        height: 1 + Math.max(height(left), height(right)),
        delta: sum,
        first: left?.first ?? entry.position,
        last: right?.last ?? entry.position,
        holes:
            (left?.holes ?? 0) +
            (right?.holes ?? 0) +
            (left && left.last + 1 < entry.position ? 1 : 0) +
            (right && entry.position + 1 < right.first ? 1 : 0),
    });
}

function balance(node: WeightedSequence, work: SequenceWork): WeightedSequence {
    const difference = height(node.left) - height(node.right);
    if (difference > 1) {
        const left = node.left!;
        if (height(left.left) >= height(left.right))
            return make(left, left.left, make(node, left.right, node.right, work), work);
        const pivot = left.right!;
        return make(
            pivot,
            make(left, left.left, pivot.left, work),
            make(node, pivot.right, node.right, work),
            work,
        );
    }
    if (difference < -1) {
        const right = node.right!;
        if (height(right.right) >= height(right.left))
            return make(right, make(node, node.left, right.left, work), right.right, work);
        const pivot = right.left!;
        return make(
            pivot,
            make(node, node.left, pivot.left, work),
            make(right, pivot.right, right.right, work),
            work,
        );
    }
    return node;
}

/** Recursion is bounded by AVL height, never hierarchy depth or advertised sibling count. */
export function setSequence(
    root: WeightedSequence | null,
    entry: WeightedEntry,
    work: SequenceWork,
): WeightedSequence {
    if (!root) return make(entry, null, null, work);
    if (entry.position === root.position) {
        if (
            entry.handle === root.handle &&
            entry.weight === root.weight &&
            entry.pixelDelta === root.pixelDelta &&
            entry.geometryRecord === root.geometryRecord &&
            (entry.extent ?? 'final') === (root.extent ?? 'final')
        )
            return root;
        return make(entry, root.left, root.right, work);
    }
    if (entry.position < root.position) {
        const left = setSequence(root.left, entry, work);
        return left === root.left ? root : balance(make(root, left, root.right, work), work);
    }
    const right = setSequence(root.right, entry, work);
    return right === root.right ? root : balance(make(root, root.left, right, work), work);
}

export function getSequenceEntry(
    root: WeightedSequence | null,
    position: number,
): WeightedEntry | undefined {
    let node = root;
    while (node) {
        if (position === node.position) return node;
        node = position < node.position ? node.left : node.right;
    }
    return undefined;
}

export function removeSequence(
    root: WeightedSequence | null,
    position: number,
    work: SequenceWork,
): WeightedSequence | null {
    if (!root) return null;
    if (position < root.position) {
        const left = removeSequence(root.left, position, work);
        return left === root.left ? root : balance(make(root, left, root.right, work), work);
    }
    if (position > root.position) {
        const right = removeSequence(root.right, position, work);
        return right === root.right ? root : balance(make(root, root.left, right, work), work);
    }
    if (!root.left) return root.right;
    if (!root.right) return root.left;
    let next = root.right;
    while (next.left) next = next.left;
    return balance(
        make(next, root.left, removeSequence(root.right, next.position, work), work),
        work,
    );
}

export function buildSequence(entries: readonly WeightedEntry[]): WeightedSequence | null {
    const work = { copied: 0 };
    const build = (first: number, end: number): WeightedSequence | null => {
        if (first === end) return null;
        const mid = Math.floor((first + end) / 2);
        return make(entries[mid], build(first, mid), build(mid + 1, end), work);
    };
    return build(0, entries.length);
}

function joinSequence(
    left: WeightedSequence | null,
    entry: WeightedEntry,
    right: WeightedSequence | null,
    work: SequenceWork,
): WeightedSequence {
    if (height(left) > height(right) + 1) {
        const node = left!;
        return balance(
            make(node, node.left, joinSequence(node.right, entry, right, work), work),
            work,
        );
    }
    if (height(right) > height(left) + 1) {
        const node = right!;
        return balance(
            make(node, joinSequence(left, entry, node.left, work), node.right, work),
            work,
        );
    }
    return make(entry, left, right, work);
}

/** Retain the accepted prefix by AVL spines, never enumerate advertised holes. */
export function truncateSequence(
    root: WeightedSequence | null,
    count: number,
    work: SequenceWork,
): WeightedSequence | null {
    if (!root || root.last < count) return root;
    if (root.position >= count) return truncateSequence(root.left, count, work);
    return joinSequence(root.left, root, truncateSequence(root.right, count, work), work);
}

export function* sequenceEntriesFrom(
    root: WeightedSequence | null,
    minimum: number,
): IterableIterator<WeightedEntry> {
    const stack: WeightedSequence[] = [];
    let node = root;
    while (node || stack.length) {
        while (node) {
            if (node.position >= minimum) {
                stack.push(node);
                node = node.left;
            } else node = node.right;
        }
        if (!stack.length) break;
        node = stack.pop()!;
        yield node;
        node = node.right;
    }
}

export function sequenceWeight(root: WeightedSequence | null, count: number): number {
    const weight = count + delta(root);
    if (!Number.isSafeInteger(weight) || weight < 0)
        throw new RangeError('Invalid hierarchy visible weight');
    return weight;
}

export function sequenceSparseRuns(root: WeightedSequence | null, count: number): number {
    if (count === 0) return 0;
    if (!root) return 1;
    return root.holes + (root.first > 0 ? 1 : 0) + (root.last < count - 1 ? 1 : 0);
}

export function combineExtent(a: HierarchyExtent, b: HierarchyExtent): HierarchyExtent {
    if (a === 'estimated' || b === 'estimated') return 'estimated';
    return a === 'known' || b === 'known' ? 'known' : 'final';
}

export function sequenceExtent(root: WeightedSequence | null, count: number): HierarchyExtent {
    return sequenceSparseRuns(root, count) > 0 ? 'estimated' : (root?.subtreeExtent ?? 'final');
}

export function* sequenceEntries(root: WeightedSequence | null): IterableIterator<WeightedEntry> {
    const stack: WeightedSequence[] = [];
    let node = root;
    while (node || stack.length) {
        while (node) {
            stack.push(node);
            node = node.left;
        }
        node = stack.pop()!;
        yield node;
        node = node.right;
    }
}

export function sequencePrefix(root: WeightedSequence | null, position: number): number {
    let result = position;
    let node = root;
    while (node) {
        if (position <= node.position) node = node.left;
        else {
            result += delta(node.left) + node.weight - 1;
            node = node.right;
        }
    }
    return result;
}

export function sequencePixels(
    root: WeightedSequence | null,
    count: number,
    estimate: number,
): number {
    const pixels = sequenceWeight(root, count) * estimate + (root?.pixelDeltaSum ?? 0);
    if (!Number.isFinite(pixels) || pixels < 0 || pixels > Number.MAX_SAFE_INTEGER)
        throw new RangeError('Hierarchy pixel height exceeds safe numeric precision');
    return pixels;
}

export function sequencePixelPrefix(
    root: WeightedSequence | null,
    position: number,
    estimate: number,
): number {
    let count = position;
    let pixels = 0;
    let node = root;
    while (node) {
        if (position <= node.position) node = node.left;
        else {
            count += delta(node.left) + node.weight - 1;
            pixels += (node.left?.pixelDeltaSum ?? 0) + (node.pixelDelta ?? 0);
            node = node.right;
        }
    }
    return count * estimate + pixels;
}

export type PixelSequenceLocation =
    | { readonly handle: number; readonly offset: number; readonly rank: number }
    | { readonly position: number; readonly rank: number };

/** Sparse gaps use implicit estimated heights, while loaded subtrees carry both count and pixel weights. */
export function sequenceAtPixel(
    root: WeightedSequence | null,
    offset: number,
    count: number,
    estimate: number,
): PixelSequenceLocation | undefined {
    if (!Number.isFinite(offset) || offset < 0 || offset >= sequencePixels(root, count, estimate))
        return undefined;
    let node = root;
    let lower = 0;
    let rank = 0;
    let remaining = offset;
    while (node) {
        const beforeCount = node.position - lower + delta(node.left);
        const beforePixels = beforeCount * estimate + (node.left?.pixelDeltaSum ?? 0);
        const ownPixels = node.weight * estimate + (node.pixelDelta ?? 0);
        if (remaining < beforePixels) node = node.left;
        else if (remaining < beforePixels + ownPixels)
            return {
                handle: node.handle,
                offset: remaining - beforePixels,
                rank: rank + beforeCount,
            };
        else {
            remaining -= beforePixels + ownPixels;
            rank += beforeCount + node.weight;
            lower = node.position + 1;
            node = node.right;
        }
    }
    const position = Math.floor(remaining / estimate);
    return { position: lower + position, rank: rank + position };
}

/** Unmaterialized siblings have weight one and are represented by gaps, not objects. */
export function sequenceAt(
    root: WeightedSequence | null,
    rank: number,
    count: number,
): SequenceLocation | undefined {
    if (!Number.isSafeInteger(rank) || rank < 0 || rank >= sequenceWeight(root, count))
        return undefined;
    let node = root;
    let lower = 0;
    let offset = rank;
    while (node) {
        const before = node.position - lower + delta(node.left);
        if (offset < before) node = node.left;
        else if (offset < before + node.weight)
            return { handle: node.handle, offset: offset - before };
        else {
            offset -= before + node.weight;
            lower = node.position + 1;
            node = node.right;
        }
    }
    return { position: lower + offset };
}
