export interface HierarchyStore<V> {
    readonly key: number;
    readonly value: V;
    readonly height: number;
    readonly left: HierarchyStore<V> | null;
    readonly right: HierarchyStore<V> | null;
}

export function getHierarchyStore<V>(root: HierarchyStore<V> | null, key: number): V | undefined {
    let current = root;
    while (current) {
        if (current.key === key) return current.value;
        current = key < current.key ? current.left : current.right;
    }
    return undefined;
}

function height<V>(root: HierarchyStore<V> | null): number {
    return root?.height ?? 0;
}
function make<V>(
    key: number,
    value: V,
    left: HierarchyStore<V> | null,
    right: HierarchyStore<V> | null,
): HierarchyStore<V> {
    return Object.freeze({
        key,
        value,
        left,
        right,
        height: 1 + Math.max(height(left), height(right)),
    });
}

/** Numeric-handle map; each write shares untouched branches and never copies a full inventory. */
export function setHierarchyStore<V>(
    root: HierarchyStore<V> | null,
    key: number,
    value: V,
): HierarchyStore<V> {
    if (!root) return make(key, value, null, null);
    if (key === root.key)
        return root.value === value ? root : make(key, value, root.left, root.right);
    let node: HierarchyStore<V>;
    if (key < root.key) {
        const left = setHierarchyStore(root.left, key, value);
        if (left === root.left) return root;
        node = make(root.key, root.value, left, root.right);
    } else {
        const right = setHierarchyStore(root.right, key, value);
        if (right === root.right) return root;
        node = make(root.key, root.value, root.left, right);
    }
    return rebalance(node);
}

export function deleteHierarchyStore<V>(
    root: HierarchyStore<V> | null,
    key: number,
): HierarchyStore<V> | null {
    if (!root) return null;
    if (key < root.key) {
        const left = deleteHierarchyStore(root.left, key);
        return left === root.left ? root : rebalance(make(root.key, root.value, left, root.right));
    }
    if (key > root.key) {
        const right = deleteHierarchyStore(root.right, key);
        return right === root.right
            ? root
            : rebalance(make(root.key, root.value, root.left, right));
    }
    if (!root.left) return root.right;
    if (!root.right) return root.left;
    let successor = root.right;
    while (successor.left) successor = successor.left;
    return rebalance(
        make(
            successor.key,
            successor.value,
            root.left,
            deleteHierarchyStore(root.right, successor.key),
        ),
    );
}

function rebalance<V>(node: HierarchyStore<V>): HierarchyStore<V> {
    const balance = height(node.left) - height(node.right);
    if (balance > 1) {
        const left = node.left!;
        if (height(left.left) >= height(left.right))
            return make(
                left.key,
                left.value,
                left.left,
                make(node.key, node.value, left.right, node.right),
            );
        const pivot = left.right!;
        return make(
            pivot.key,
            pivot.value,
            make(left.key, left.value, left.left, pivot.left),
            make(node.key, node.value, pivot.right, node.right),
        );
    }
    if (balance < -1) {
        const right = node.right!;
        if (height(right.right) >= height(right.left))
            return make(
                right.key,
                right.value,
                make(node.key, node.value, node.left, right.left),
                right.right,
            );
        const pivot = right.left!;
        return make(
            pivot.key,
            pivot.value,
            make(node.key, node.value, node.left, pivot.left),
            make(right.key, right.value, pivot.right, right.right),
        );
    }
    return node;
}
