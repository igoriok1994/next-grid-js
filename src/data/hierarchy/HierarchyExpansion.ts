import type { HierarchyPath } from './HierarchyKey';

export interface ExpansionEntry {
    readonly path: HierarchyPath;
    readonly expanded: boolean;
}

interface ExpansionNode {
    readonly entry: Readonly<ExpansionEntry>;
    readonly left: ExpansionRoot;
    readonly right: ExpansionRoot;
    readonly height: number;
    readonly size: number;
}

export type ExpansionRoot = Readonly<ExpansionNode> | null;
export interface ExpansionWork {
    copied: number;
}

export function findExpansion(
    root: ExpansionRoot,
    id: number,
): Readonly<ExpansionEntry> | undefined {
    let node = root;
    while (node) {
        if (id === node.entry.path.id) return node.entry;
        node = id < node.entry.path.id ? node.left : node.right;
    }
    return undefined;
}

/** Persistent AVL updates copy O(log overrides) nodes, never the full authored policy. */
export function updateExpansion(
    root: ExpansionRoot,
    path: HierarchyPath,
    expanded: boolean | undefined,
    work: ExpansionWork,
): ExpansionRoot {
    const ancestors: { node: Readonly<ExpansionNode>; left: boolean }[] = [];
    let node = root;
    while (node && node.entry.path.id !== path.id) {
        const left = path.id < node.entry.path.id;
        ancestors.push({ node, left });
        node = left ? node.left : node.right;
    }
    if (node?.entry.expanded === expanded || (!node && expanded === undefined)) return root;
    let replacement: ExpansionRoot;
    if (expanded !== undefined)
        replacement = make(
            Object.freeze({ path, expanded }),
            node?.left ?? null,
            node?.right ?? null,
            work,
        );
    else if (!node!.left || !node!.right) replacement = node!.left ?? node!.right;
    else {
        const successorAncestors: Readonly<ExpansionNode>[] = [];
        let successor = node!.right!;
        while (successor.left) {
            successorAncestors.push(successor);
            successor = successor.left;
        }
        let right = successor.right;
        for (let index = successorAncestors.length - 1; index >= 0; index--) {
            const parent = successorAncestors[index];
            right = balance(make(parent.entry, right, parent.right, work), work);
        }
        replacement = balance(make(successor.entry, node!.left, right, work), work);
    }
    for (let index = ancestors.length - 1; index >= 0; index--) {
        const { node: parent, left } = ancestors[index];
        replacement = balance(
            make(
                parent.entry,
                left ? replacement : parent.left,
                left ? parent.right : replacement,
                work,
            ),
            work,
        );
    }
    return replacement;
}

export function* expansionEntries(root: ExpansionRoot): IterableIterator<Readonly<ExpansionEntry>> {
    const ancestors: Readonly<ExpansionNode>[] = [];
    let node = root;
    while (node || ancestors.length) {
        while (node) {
            ancestors.push(node);
            node = node.left;
        }
        const current = ancestors.pop()!;
        yield current.entry;
        node = current.right;
    }
}

export function expansionsEqual(a: ExpansionRoot, b: ExpansionRoot): boolean {
    if (a === b) return true;
    if ((a?.size ?? 0) !== (b?.size ?? 0)) return false;
    const right = expansionEntries(b);
    for (const entry of expansionEntries(a)) {
        const other = right.next().value as ExpansionEntry;
        if (entry.path.id !== other.path.id || entry.expanded !== other.expanded) return false;
    }
    return true;
}

function height(node: ExpansionRoot): number {
    return node?.height ?? 0;
}

function make(
    entry: Readonly<ExpansionEntry>,
    left: ExpansionRoot,
    right: ExpansionRoot,
    work: ExpansionWork,
): Readonly<ExpansionNode> {
    work.copied++;
    return Object.freeze({
        entry,
        left,
        right,
        height: Math.max(height(left), height(right)) + 1,
        size: 1 + (left?.size ?? 0) + (right?.size ?? 0),
    });
}

function rotateLeft(node: Readonly<ExpansionNode>, work: ExpansionWork): Readonly<ExpansionNode> {
    const next = node.right!;
    return make(next.entry, make(node.entry, node.left, next.left, work), next.right, work);
}

function rotateRight(node: Readonly<ExpansionNode>, work: ExpansionWork): Readonly<ExpansionNode> {
    const next = node.left!;
    return make(next.entry, next.left, make(node.entry, next.right, node.right, work), work);
}

function balance(node: Readonly<ExpansionNode>, work: ExpansionWork): Readonly<ExpansionNode> {
    const skew = height(node.left) - height(node.right);
    if (skew > 1) {
        const left = node.left!;
        return rotateRight(
            height(left.left) < height(left.right)
                ? make(node.entry, rotateLeft(left, work), node.right, work)
                : node,
            work,
        );
    }
    if (skew < -1) {
        const right = node.right!;
        return rotateLeft(
            height(right.right) < height(right.left)
                ? make(node.entry, node.left, rotateRight(right, work), work)
                : node,
            work,
        );
    }
    return node;
}
