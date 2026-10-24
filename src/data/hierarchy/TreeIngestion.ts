import { getRowKeyId } from '../../model/RowIdentityModel.ts';
import { ClientSideRowModel } from '../../model/RowModel.ts';
import type { NormalizedRowIdentity } from '../../model/RowIdentityModel';
import type { RowIdentityModel } from '../../model/RowIdentityModel';
import type { RowDataTransaction } from '../../types';
import {
    prepareClientRowTransactions,
    snapshotRowTransaction,
    type ClientRowTransactionCandidate,
} from '../client/ClientRowTransactions.ts';
import type { TreeDataOptions } from './HierarchyTypes';
import { encodeHierarchyKey, type HierarchyPath } from './HierarchyKey.ts';

export interface TreeIngestionOptions<T extends object> {
    readonly treeData: Readonly<TreeDataOptions<T>>;
    readonly identity?: Readonly<NormalizedRowIdentity<T>> | null;
    readonly runCallback?: <R>(work: () => R) => R;
}

export interface TreeInventoryNode<T extends object> {
    readonly handle: number;
    readonly parentHandle: number | null;
    readonly segment: string;
    readonly label: string;
    readonly path: HierarchyPath;
    readonly sourceIndex: number | undefined;
    readonly children: readonly number[];
    /** Last ingested application collection, not the current authoritative edges. */
    readonly ingestedChildren: readonly T[] | undefined;
    readonly ingestedDescendantCount: number;
}

export interface PreparedTreeInventory<T extends object> {
    readonly inputKind: 'path' | 'nested';
    readonly options: Readonly<TreeIngestionOptions<T>>;
    readonly sourceRows: readonly T[];
    readonly rowModel: ClientSideRowModel<T>;
    readonly sourceHandles: readonly number[];
    readonly nodes: ReadonlyMap<number, Readonly<TreeInventoryNode<T>>>;
    readonly roots: readonly number[];
    readonly rootPath: HierarchyPath;
    readonly nextHandle: number;
}

export interface TreeEdgeState<T extends object> {
    readonly parentHandle: number | null;
    readonly siblingIndex: number;
    readonly label: string;
    readonly data: T | undefined;
    readonly ingestedChildren: readonly T[] | undefined;
    readonly ingestedDescendantCount: number;
}
export interface TreeEdgeChange<T extends object> {
    readonly handle: number;
    readonly state: Readonly<TreeEdgeState<T>> | null;
}
export interface PreparedTreeTransaction<T extends object> {
    readonly kind: 'changed' | 'unchanged';
    readonly inventory: Readonly<PreparedTreeInventory<T>>;
    readonly source: Readonly<ClientRowTransactionCandidate<T>>;
    readonly forwardEdges: readonly Readonly<TreeEdgeChange<T>>[];
    readonly inverseEdges: readonly Readonly<TreeEdgeChange<T>>[];
}

interface MutableTreeNode<T extends object> {
    readonly handle: number;
    readonly parentHandle: number | null;
    readonly segment: string;
    readonly label: string;
    readonly path: HierarchyPath;
    sourceIndex: number | undefined;
    readonly children: number[];
    ingestedChildren: readonly T[] | undefined;
    ingestedDescendantCount: number | undefined;
}

/** Pure ingestion only: source/identity owners are published by the command pipeline. */
export function prepareTreeInput<T extends object>(
    rows: readonly T[],
    options: Readonly<TreeIngestionOptions<T>>,
    previous?: Readonly<PreparedTreeInventory<T>>,
): Readonly<PreparedTreeInventory<T>> {
    if (!Array.isArray(rows)) throw new TypeError('Tree input rows must be an array');
    options = Object.freeze({
        treeData: Object.freeze({ ...options.treeData }),
        identity:
            options.identity?.kind === 'key'
                ? Object.freeze({
                      ...options.identity,
                      keys: Object.freeze([...options.identity.keys]),
                  })
                : options.identity
                  ? Object.freeze({ ...options.identity })
                  : options.identity,
        runCallback: options.runCallback,
    });
    const tree = options.treeData;
    const pathInput = typeof tree.getDataPath === 'function';
    const nestedInput = typeof tree.getChildren === 'function';
    if (pathInput === nestedInput || (pathInput && tree.getTreeKey !== undefined))
        throw new TypeError('Tree input requires exactly one path or children adapter');
    const builder = new TreeInventoryBuilder(options, previous);
    const sources: readonly T[] = Array.from(rows);
    if (pathInput) {
        const getPath = tree.getDataPath!;
        for (const [sourceIndex, data] of sources.entries()) {
            assertTreeRow(data);
            const segments = callbackAt(options, sourceIndex, () => {
                const result = getPath(data);
                if (!Array.isArray(result) || result.length === 0)
                    throw new TypeError('Tree data path must be a nonempty array');
                return Array.from(result, snapshotSegment);
            });
            let parent: MutableTreeNode<T> | undefined;
            for (const segment of segments) parent = builder.ensureNode(parent, segment);
            builder.addSource(parent!, data, undefined);
        }
    } else {
        const getChildren = tree.getChildren!;
        const getKey = nestedKeyReader(options);
        const active = new WeakSet<T>();
        const seen = new WeakSet<T>();
        type Visit = { data: T; parent: MutableTreeNode<T> | undefined; exit: boolean };
        const stack: Visit[] = [];
        for (let index = sources.length - 1; index >= 0; index--)
            stack.push({ data: sources[index], parent: undefined, exit: false });
        while (stack.length) {
            const visit = stack.pop()!;
            const data = visit.data;
            if (visit.exit) {
                active.delete(data);
                continue;
            }
            assertTreeRow(data);
            if (active.has(data)) throw new Error('Tree input contains an object cycle');
            if (seen.has(data)) throw new Error('Tree input contains repeated object membership');
            seen.add(data);
            active.add(data);
            const sourceIndex = builder.getSourceCount();
            const prepared = callbackAt(options, sourceIndex, () => {
                const segment = snapshotSegment(getKey(data, sourceIndex));
                const reference = getChildren(data);
                if (reference !== undefined && !Array.isArray(reference))
                    throw new TypeError('Tree children must be an array or undefined');
                return {
                    segment,
                    reference,
                    children: reference === undefined ? [] : Array.from(reference),
                };
            });
            const node = builder.ensureNode(visit.parent, prepared.segment);
            builder.addSource(node, data, prepared.reference);
            stack.push({ ...visit, exit: true });
            for (let index = prepared.children.length - 1; index >= 0; index--)
                stack.push({ data: prepared.children[index], parent: node, exit: false });
        }
    }
    return builder.finish(pathInput ? 'path' : 'nested');
}

/** Expands source mutations and owned edges together; never re-ingests untouched child arrays. */
export function prepareTreeTransaction<T extends object>(
    accepted: Readonly<PreparedTreeInventory<T>>,
    transaction: Readonly<RowDataTransaction<T>>,
    identity: RowIdentityModel<T>,
): Readonly<PreparedTreeTransaction<T>> {
    return prepareTreeTransactions(accepted, [transaction], identity);
}

export function prepareTreeTransactions<T extends object>(
    accepted: Readonly<PreparedTreeInventory<T>>,
    transactions: readonly Readonly<RowDataTransaction<T>>[],
    identity: RowIdentityModel<T>,
): Readonly<PreparedTreeTransaction<T>> {
    if (!identity.ownsRowModel(accepted.rowModel))
        throw new Error('Tree transaction identity does not own its source model');
    if (!Array.isArray(transactions)) throw new TypeError('Row transaction batch must be an array');
    const commands = Array.from(transactions, (command: Readonly<RowDataTransaction<T>>) =>
        snapshotRowTransaction(command),
    );
    let source: Readonly<ClientRowTransactionCandidate<T>> | undefined;
    const invoke = <R>(work: () => R): R =>
        accepted.options.runCallback ? accepted.options.runCallback(work) : work();
    try {
        let inventory: Readonly<PreparedTreeInventory<T>>;
        if (accepted.inputKind === 'path') {
            source = invoke(() =>
                prepareClientRowTransactions(accepted.rowModel, identity, commands),
            );
            if (source.kind === 'unchanged') inventory = accepted;
            else {
                const rows = Array.from(
                    { length: source.rowModel.getSourceRowCount() },
                    (_, index) => source!.rowModel.getSourceRow(index)!,
                );
                inventory = Object.freeze({
                    ...prepareTreeInput(rows, accepted.options, accepted),
                    rowModel: source.rowModel,
                });
            }
        } else {
            const prepared = prepareNestedTransaction(accepted, commands, identity, invoke);
            source = prepared.source;
            inventory = prepared.inventory;
        }
        const { forwardEdges, inverseEdges } =
            inventory === accepted
                ? { forwardEdges: Object.freeze([]), inverseEdges: Object.freeze([]) }
                : prepareEdgeChanges(accepted, inventory);
        const kind = source.kind === 'changed' || forwardEdges.length ? 'changed' : 'unchanged';
        return Object.freeze({
            kind,
            inventory: kind === 'unchanged' ? accepted : inventory,
            source,
            forwardEdges,
            inverseEdges,
        });
    } catch (error) {
        if (source?.kind === 'changed') source.identity.destroy();
        throw error;
    }
}

/** Refresh values/structural keys, but nested membership remains the owned sidecar. */
export function prepareTreeRefresh<T extends object>(
    accepted: Readonly<PreparedTreeInventory<T>>,
    rowModel: ClientSideRowModel<T>,
): Readonly<PreparedTreeInventory<T>> {
    if (rowModel.getSourceRowCount() !== accepted.sourceRows.length)
        throw new Error('Tree refresh must preserve its source inventory');
    for (let index = 0; index < accepted.sourceRows.length; index++)
        if (rowModel.getSourceRow(index) !== accepted.sourceRows[index])
            throw new Error('Tree refresh cannot replace source row objects');
    if (accepted.inputKind === 'path')
        return Object.freeze({
            ...prepareTreeInput(accepted.sourceRows, accepted.options, accepted),
            rowModel,
        });
    const builder = new TreeInventoryBuilder(accepted.options, accepted);
    const keyReader = nestedKeyReader(accepted.options);
    const stack: { handle: number; parent: MutableTreeNode<T> | undefined }[] = [];
    for (let index = accepted.roots.length - 1; index >= 0; index--)
        stack.push({ handle: accepted.roots[index], parent: undefined });
    while (stack.length) {
        const { handle, parent } = stack.pop()!;
        const node = accepted.nodes.get(handle)!;
        const sourceIndex = node.sourceIndex!;
        const data = accepted.sourceRows[sourceIndex];
        const label = callbackAt(accepted.options, sourceIndex, () =>
            snapshotSegment(keyReader(data, sourceIndex)),
        );
        const prepared = builder.ensureNode(parent, label);
        builder.addSource(
            prepared,
            data,
            node.ingestedChildren,
            sourceIndex,
            node.ingestedDescendantCount,
        );
        for (let index = node.children.length - 1; index >= 0; index--)
            stack.push({ handle: node.children[index], parent: prepared });
    }
    return builder.finish('nested', rowModel);
}

interface NestedDraft<T extends object> {
    data: T;
    label: string;
    children: number[];
    ingestedChildren: readonly T[] | undefined;
    ingestedDescendantCount: number;
}

function prepareNestedTransaction<T extends object>(
    accepted: Readonly<PreparedTreeInventory<T>>,
    commands: readonly Readonly<RowDataTransaction<T>>[],
    identity: RowIdentityModel<T>,
    invoke: <R>(work: () => R) => R,
): {
    inventory: Readonly<PreparedTreeInventory<T>>;
    source: Readonly<ClientRowTransactionCandidate<T>>;
} {
    const draft = new Map<number, NestedDraft<T>>();
    for (const node of accepted.nodes.values()) {
        if (node.sourceIndex === undefined) throw new Error('Nested tree cannot contain a filler');
        draft.set(node.handle, {
            data: accepted.sourceRows[node.sourceIndex],
            label: node.label,
            children: [...node.children],
            ingestedChildren: node.ingestedChildren,
            ingestedDescendantCount: node.ingestedDescendantCount,
        });
    }
    let roots = [...accepted.roots];
    const targeted = new Set<number>();
    const resolve = (rowId: string): number => {
        const sourceIndex = identity.getSourceIndexById(rowId);
        if (sourceIndex === undefined) throw new Error(`Unknown row ID "${rowId}"`);
        const handle = accepted.sourceHandles[sourceIndex];
        if (handle === undefined || targeted.has(handle))
            throw new Error(`Repeated or conflicting tree row ID "${rowId}"`);
        targeted.add(handle);
        return handle;
    };
    const updates = new Map<
        number,
        { rowId: string; data: T; handle: number; commandIndex: number }
    >();
    const updateTargets = new Set<number>();
    const explicitRemovals: { handle: number; commandIndex: number }[] = [];
    const explicitRemoved = new Set<number>();
    for (const [commandIndex, command] of commands.entries()) {
        targeted.clear();
        for (const row of command.update ?? []) {
            const handle = resolve(row.rowId);
            if (explicitRemoved.has(handle))
                throw new Error(`Conflicting tree row ID "${row.rowId}"`);
            updateTargets.add(handle);
            updates.set(handle, { ...row, handle, commandIndex });
        }
        for (const rowId of command.remove ?? []) {
            const handle = resolve(rowId);
            if (updateTargets.has(handle)) throw new Error(`Conflicting tree row ID "${rowId}"`);
            explicitRemoved.add(handle);
            explicitRemovals.push({ handle, commandIndex });
        }
    }
    const removed = new Set<number>();
    const removalOwner = new Map<number, number>();
    const removalsByCommand = commands.map(() => new Set<number>());
    const removeSubtree = (
        handles: readonly number[],
        commandIndex: number,
        owner?: number,
    ): void => {
        const stack = [...handles];
        while (stack.length) {
            const handle = stack.pop()!;
            if (updateTargets.has(handle) && handle !== owner)
                throw new Error('Conflicting tree subtree update/removal');
            const previousOwner = removalOwner.get(handle);
            if (previousOwner !== undefined) {
                if (previousOwner <= commandIndex) continue;
                removalsByCommand[previousOwner].delete(handle);
            }
            removed.add(handle);
            removalOwner.set(handle, commandIndex);
            removalsByCommand[commandIndex].add(handle);
            for (const child of draft.get(handle)!.children) stack.push(child);
        }
    };
    for (const { handle, commandIndex } of explicitRemovals) removeSubtree([handle], commandIndex);
    const replacements: {
        handle: number;
        commandIndex: number;
        reference: readonly T[];
        children: readonly T[];
    }[] = [];
    const getKey = nestedKeyReader(accepted.options);
    const getChildren = accepted.options.treeData.getChildren!;
    for (const update of updates.values()) {
        const node = draft.get(update.handle)!;
        if (node.data === update.data) continue;
        const before = accepted.nodes.get(update.handle)!;
        const prepared = callbackAt(accepted.options, before.sourceIndex!, () => {
            const label = snapshotSegment(getKey(update.data, before.sourceIndex!));
            const reference = getChildren(update.data);
            if (reference !== undefined && !Array.isArray(reference))
                throw new TypeError('Tree children must be an array or undefined');
            return {
                label,
                reference,
                children: reference === undefined ? [] : Array.from(reference),
            };
        });
        node.data = update.data;
        node.label = prepared.label;
        if (prepared.reference !== undefined && prepared.reference !== node.ingestedChildren) {
            removeSubtree(node.children, update.commandIndex, update.handle);
            replacements.push({
                handle: update.handle,
                commandIndex: update.commandIndex,
                reference: prepared.reference,
                children: prepared.children,
            });
        }
    }
    for (const handle of removed) draft.delete(handle);
    roots = roots.filter((handle) => !removed.has(handle));
    for (const node of draft.values())
        node.children = node.children.filter((handle) => !removed.has(handle));
    let temporary = -1;
    const importSubtree = (tree: Readonly<PreparedTreeInventory<T>>): number[] => {
        const handles = new Map<number, number>();
        for (const node of tree.nodes.values()) handles.set(node.handle, temporary--);
        for (const node of tree.nodes.values())
            draft.set(handles.get(node.handle)!, {
                data: tree.sourceRows[node.sourceIndex!],
                label: node.label,
                children: node.children.map((handle) => handles.get(handle)!),
                ingestedChildren: node.ingestedChildren,
                ingestedDescendantCount: node.ingestedDescendantCount,
            });
        return tree.roots.map((handle) => handles.get(handle)!);
    };
    const replacementAdds = commands.map(() => [] as T[]);
    for (const replacement of replacements) {
        const subtree = prepareTreeInput(replacement.children, accepted.options);
        const node = draft.get(replacement.handle)!;
        node.children = importSubtree(subtree);
        node.ingestedChildren = replacement.reference;
        node.ingestedDescendantCount = subtree.sourceRows.length;
        for (const row of subtree.sourceRows) replacementAdds[replacement.commandIndex].push(row);
    }
    const rootAdds = commands.map(() => [] as T[]);
    for (const [commandIndex, command] of commands.entries())
        if (command.add?.length) {
            const subtree = prepareTreeInput(command.add, accepted.options);
            for (const handle of importSubtree(subtree)) roots.push(handle);
            for (const row of subtree.sourceRows) rootAdds[commandIndex].push(row);
        }
    const sourceCommands: Readonly<RowDataTransaction<T>>[] = [];
    for (const [commandIndex, command] of commands.entries()) {
        const removeIds: string[] = [];
        for (const handle of [...removalsByCommand[commandIndex]].sort(
            (left, right) =>
                accepted.nodes.get(left)!.sourceIndex! - accepted.nodes.get(right)!.sourceIndex!,
        )) {
            const node = accepted.nodes.get(handle)!;
            removeIds.push(
                identity.getRowId(node.sourceIndex!, accepted.sourceRows[node.sourceIndex!])!,
            );
        }
        sourceCommands.push({
            update: command.update,
            remove: removeIds,
            add: replacementAdds[commandIndex],
        });
        sourceCommands.push({ add: rootAdds[commandIndex], addIndex: command.addIndex });
    }
    const source = invoke(() =>
        prepareClientRowTransactions(accepted.rowModel, identity, sourceCommands),
    );
    if (source.kind === 'unchanged') return { source, inventory: accepted };
    try {
        const positions = new Map<T, number>();
        for (let index = 0; index < source.rowModel.getSourceRowCount(); index++) {
            const data = source.rowModel.getSourceRow(index)!;
            if (positions.has(data))
                throw new Error('Tree input contains repeated object membership');
            positions.set(data, index);
        }
        roots.sort(
            (left, right) =>
                positions.get(draft.get(left)!.data)! - positions.get(draft.get(right)!.data)!,
        );
        const builder = new TreeInventoryBuilder(accepted.options, accepted);
        const seen = new Set<number>();
        const stack: { handle: number; parent: MutableTreeNode<T> | undefined }[] = [];
        for (let index = roots.length - 1; index >= 0; index--)
            stack.push({ handle: roots[index], parent: undefined });
        while (stack.length) {
            const { handle, parent } = stack.pop()!;
            if (seen.has(handle))
                throw new Error('Tree sidecar contains repeated membership or a cycle');
            seen.add(handle);
            const node = draft.get(handle)!;
            const position = positions.get(node.data);
            if (position === undefined)
                throw new Error('Tree sidecar references a missing source row');
            const prepared = builder.ensureNode(parent, node.label);
            builder.addSource(
                prepared,
                node.data,
                node.ingestedChildren,
                position,
                node.ingestedDescendantCount,
            );
            for (let index = node.children.length - 1; index >= 0; index--)
                stack.push({ handle: node.children[index], parent: prepared });
        }
        return { source, inventory: builder.finish('nested', source.rowModel) };
    } catch (error) {
        if (source.kind === 'changed') source.identity.destroy();
        throw error;
    }
}

function prepareEdgeChanges<T extends object>(
    before: Readonly<PreparedTreeInventory<T>>,
    after: Readonly<PreparedTreeInventory<T>>,
): {
    forwardEdges: readonly Readonly<TreeEdgeChange<T>>[];
    inverseEdges: readonly Readonly<TreeEdgeChange<T>>[];
} {
    const previous = snapshotTreeEdges(before);
    const next = snapshotTreeEdges(after);
    const forwardEdges: Readonly<TreeEdgeChange<T>>[] = [];
    const inverseEdges: Readonly<TreeEdgeChange<T>>[] = [];
    for (const handle of new Set([...previous.keys(), ...next.keys()])) {
        const left = previous.get(handle);
        const right = next.get(handle);
        if (
            left &&
            right &&
            left.parentHandle === right.parentHandle &&
            left.siblingIndex === right.siblingIndex &&
            left.label === right.label &&
            left.data === right.data &&
            left.ingestedChildren === right.ingestedChildren &&
            left.ingestedDescendantCount === right.ingestedDescendantCount
        )
            continue;
        forwardEdges.push(Object.freeze({ handle, state: right ?? null }));
        inverseEdges.push(Object.freeze({ handle, state: left ?? null }));
    }
    return { forwardEdges: Object.freeze(forwardEdges), inverseEdges: Object.freeze(inverseEdges) };
}

function snapshotTreeEdges<T extends object>(
    tree: Readonly<PreparedTreeInventory<T>>,
): ReadonlyMap<number, Readonly<TreeEdgeState<T>>> {
    const positions = new Map<number, number>();
    tree.roots.forEach((handle, index) => positions.set(handle, index));
    for (const node of tree.nodes.values())
        node.children.forEach((handle, index) => positions.set(handle, index));
    return new Map(
        [...tree.nodes.values()].map((node) => [
            node.handle,
            Object.freeze({
                parentHandle: node.parentHandle,
                siblingIndex: positions.get(node.handle)!,
                label: node.label,
                data:
                    node.sourceIndex === undefined ? undefined : tree.sourceRows[node.sourceIndex],
                ingestedChildren: node.ingestedChildren,
                ingestedDescendantCount: node.ingestedDescendantCount,
            }),
        ]),
    );
}

/** Recorded metadata is authoritative during history replay: no application tree callback. */
export function prepareTreeReplay<T extends object>(
    accepted: Readonly<PreparedTreeInventory<T>>,
    source: Readonly<ClientRowTransactionCandidate<T>>,
    changes: readonly Readonly<TreeEdgeChange<T>>[],
): Readonly<PreparedTreeInventory<T>> {
    if (!source.identity.ownsRowModel(source.rowModel))
        throw new Error('Tree replay source identity is invalid');
    const edges = new Map(snapshotTreeEdges(accepted));
    const changed = new Set<number>();
    for (const { handle, state } of changes) {
        if (!Number.isSafeInteger(handle) || handle < 1 || changed.has(handle))
            throw new Error('Invalid or repeated tree replay handle');
        changed.add(handle);
        if (state === null) edges.delete(handle);
        else edges.set(handle, state);
    }
    const siblings = new Map<number | null, { handle: number; position: number }[]>();
    for (const [handle, state] of edges) {
        if (
            !Number.isSafeInteger(state.siblingIndex) ||
            state.siblingIndex < 0 ||
            (state.parentHandle !== null && !edges.has(state.parentHandle))
        )
            throw new Error('Invalid tree replay parent or sibling position');
        snapshotSegment(state.label);
        if (
            !Number.isSafeInteger(state.ingestedDescendantCount) ||
            state.ingestedDescendantCount < 0 ||
            (state.ingestedChildren !== undefined && !Array.isArray(state.ingestedChildren))
        )
            throw new Error('Invalid tree replay ingested metadata');
        const list = siblings.get(state.parentHandle) ?? [];
        list.push({ handle, position: state.siblingIndex });
        siblings.set(state.parentHandle, list);
    }
    for (const list of siblings.values()) {
        list.sort((a, b) => a.position - b.position);
        list.forEach((entry, position) => {
            if (entry.position !== position)
                throw new Error('Tree replay sibling positions must be contiguous');
        });
    }
    const positions = new Map<T, number>();
    for (let index = 0; index < source.rowModel.getSourceRowCount(); index++) {
        const data = source.rowModel.getSourceRow(index)!;
        if (positions.has(data)) throw new Error('Tree replay contains repeated source membership');
        positions.set(data, index);
    }
    const builder = new TreeInventoryBuilder(accepted.options, accepted);
    const stack: { handle: number; parent: MutableTreeNode<T> | undefined }[] = [];
    const roots = siblings.get(null) ?? [];
    for (let index = roots.length - 1; index >= 0; index--)
        stack.push({ handle: roots[index].handle, parent: undefined });
    const visited = new Set<number>();
    while (stack.length) {
        const { handle, parent } = stack.pop()!;
        if (visited.has(handle)) throw new Error('Tree replay has repeated membership or a cycle');
        visited.add(handle);
        const state = edges.get(handle)!;
        const node = builder.ensureNode(parent, state.label, handle);
        if (state.data !== undefined) {
            const sourceIndex = positions.get(state.data);
            if (sourceIndex === undefined)
                throw new Error('Tree replay metadata does not match its source rows');
            builder.addSource(
                node,
                state.data,
                state.ingestedChildren,
                sourceIndex,
                state.ingestedDescendantCount,
            );
        } else if (accepted.inputKind === 'nested')
            throw new Error('Nested tree replay cannot create a filler');
        const children = siblings.get(handle) ?? [];
        for (let index = children.length - 1; index >= 0; index--)
            stack.push({ handle: children[index].handle, parent: node });
    }
    if (visited.size !== edges.size)
        throw new Error('Tree replay has a cycle or unreachable parent');
    return builder.finish(accepted.inputKind, source.rowModel);
}

class TreeInventoryBuilder<T extends object> {
    private readonly nodes = new Map<number, MutableTreeNode<T>>();
    private readonly childrenByParent = new Map<number, Map<string, number>>();
    private readonly previousChildren = new Map<number, Map<string, number>>();
    private readonly roots: number[] = [];
    private readonly sourceRows: T[] = [];
    private readonly sourceHandles: number[] = [];
    private readonly rootPath: HierarchyPath;
    private readonly options: Readonly<TreeIngestionOptions<T>>;
    private readonly previous: Readonly<PreparedTreeInventory<T>> | undefined;
    private nextHandle: number;

    constructor(
        options: Readonly<TreeIngestionOptions<T>>,
        previous: Readonly<PreparedTreeInventory<T>> | undefined,
    ) {
        this.options = options;
        this.previous = previous;
        this.nextHandle = previous?.nextHandle ?? 1;
        this.rootPath =
            previous?.rootPath ?? Object.freeze({ id: 0, parent: null, segment: '', depth: 0 });
        if (previous)
            for (const node of previous.nodes.values()) {
                const parent = node.parentHandle ?? 0;
                const siblings = this.previousChildren.get(parent) ?? new Map<string, number>();
                siblings.set(node.segment, node.handle);
                this.previousChildren.set(parent, siblings);
            }
    }

    getSourceCount(): number {
        return this.sourceRows.length;
    }

    ensureNode(
        parent: MutableTreeNode<T> | undefined,
        label: string,
        preferredHandle?: number,
    ): MutableTreeNode<T> {
        const parentHandle = parent?.handle ?? 0;
        const segment = encodeHierarchyKey(label);
        let siblings = this.childrenByParent.get(parentHandle);
        if (!siblings) {
            siblings = new Map();
            this.childrenByParent.set(parentHandle, siblings);
        }
        let handle = siblings.get(segment);
        if (handle !== undefined) {
            if (preferredHandle !== undefined && preferredHandle !== handle)
                throw new Error('Duplicate tree replay sibling path');
            return this.nodes.get(handle)!;
        }
        handle = preferredHandle ?? this.previousChildren.get(parentHandle)?.get(segment);
        if (handle === undefined) {
            if (!Number.isSafeInteger(this.nextHandle + 1))
                throw new RangeError('Tree handle capacity exceeded');
            handle = this.nextHandle++;
        }
        if (!Number.isSafeInteger(handle + 1) || handle < 1 || this.nodes.has(handle))
            throw new Error('Invalid or colliding tree node handle');
        this.nextHandle = Math.max(this.nextHandle, handle + 1);
        const parentPath = parent?.path ?? this.rootPath;
        const oldPath = this.previous?.nodes.get(handle)?.path;
        const path =
            oldPath?.parent === parentPath && oldPath.segment === segment
                ? oldPath
                : Object.freeze({
                      id: handle,
                      parent: parentPath,
                      segment,
                      depth: parentPath.depth + 1,
                  });
        const node: MutableTreeNode<T> = {
            handle,
            parentHandle: parent?.handle ?? null,
            segment,
            label,
            path,
            sourceIndex: undefined,
            children: [],
            ingestedChildren: undefined,
            ingestedDescendantCount: undefined,
        };
        this.nodes.set(handle, node);
        siblings.set(segment, handle);
        (parent?.children ?? this.roots).push(handle);
        return node;
    }

    addSource(
        node: MutableTreeNode<T>,
        data: T,
        children: readonly T[] | undefined,
        sourceIndex = this.sourceRows.length,
        ingestedDescendantCount?: number,
    ): void {
        if (node.sourceIndex !== undefined) throw new Error('Duplicate tree sibling or data path');
        if (this.sourceHandles[sourceIndex] !== undefined)
            throw new Error('Repeated tree source membership');
        node.sourceIndex = sourceIndex;
        node.ingestedChildren = children;
        node.ingestedDescendantCount = ingestedDescendantCount;
        this.sourceHandles[sourceIndex] = node.handle;
        this.sourceRows[sourceIndex] = data;
    }

    finish(
        inputKind: 'path' | 'nested',
        suppliedSource?: ClientSideRowModel<T>,
    ): Readonly<PreparedTreeInventory<T>> {
        const nodes = new Map<number, Readonly<TreeInventoryNode<T>>>();
        const retained = new Map<number, number>();
        for (const node of [...this.nodes.values()].reverse()) {
            let count = node.ingestedDescendantCount;
            if (count === undefined) {
                count = 0;
                if (inputKind === 'nested' && node.ingestedChildren !== undefined)
                    for (const child of node.children) count += 1 + retained.get(child)!;
            }
            if (!Number.isSafeInteger(count) || count < 0)
                throw new Error('Invalid ingested tree descendant count');
            retained.set(node.handle, count);
        }
        for (const node of this.nodes.values()) {
            const previous = this.previous?.nodes.get(node.handle);
            const children =
                previous && sameHandles(previous.children, node.children)
                    ? previous.children
                    : Object.freeze(node.children);
            nodes.set(
                node.handle,
                Object.freeze({
                    ...node,
                    children,
                    ingestedDescendantCount: retained.get(node.handle)!,
                }),
            );
        }
        const unchangedSource =
            this.previous &&
            this.sourceRows.length === this.previous.sourceRows.length &&
            this.sourceRows.every((row, index) => row === this.previous!.sourceRows[index]);
        const rowModel =
            suppliedSource ??
            (unchangedSource
                ? this.previous!.rowModel
                : new ClientSideRowModel(
                      this.sourceRows,
                      undefined,
                      this.previous ? this.previous.rowModel.getDataVersion() + 1 : 0,
                  ));
        for (let index = 0; index < rowModel.getSourceRowCount(); index++)
            if (
                this.sourceHandles[index] === undefined ||
                this.sourceRows[index] !== rowModel.getSourceRow(index)
            )
                throw new Error('Tree sidecar does not match its owned source rows');
        return Object.freeze({
            inputKind,
            options: this.options,
            nodes,
            roots: Object.freeze(this.roots),
            sourceRows: unchangedSource
                ? this.previous!.sourceRows
                : Object.freeze(this.sourceRows),
            rowModel,
            sourceHandles: Object.freeze(this.sourceHandles),
            rootPath: this.rootPath,
            nextHandle: this.nextHandle,
        });
    }
}

function nestedKeyReader<T extends object>(
    options: Readonly<TreeIngestionOptions<T>>,
): (data: T, index: number) => string {
    if (options.treeData.getTreeKey) return options.treeData.getTreeKey;
    const identity = options.identity;
    if (identity?.kind === 'key') return (data): string => getRowKeyId(data, identity.keys);
    if (identity?.kind === 'getter' && !identity.sourceProvided)
        return (data, index): string => {
            const key = identity.getRowId(data, index);
            if (typeof key !== 'string' || !key.trim())
                throw new TypeError('Stable tree row identity must be nonblank');
            return key;
        };
    throw new TypeError('Nested tree input requires a stable sibling key provider');
}

function snapshotSegment(value: unknown): string {
    if (typeof value !== 'string' || value.length === 0)
        throw new TypeError('Tree path segment must be a nonempty string');
    return value;
}
function assertTreeRow(value: unknown): asserts value is object {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError('Tree source row must be an object');
}
function sameHandles(left: readonly number[], right: readonly number[]): boolean {
    return left.length === right.length && left.every((handle, index) => handle === right[index]);
}
function callbackAt<T extends object, R>(
    options: Readonly<TreeIngestionOptions<T>>,
    index: number,
    work: () => R,
): R {
    try {
        return options.runCallback ? options.runCallback(work) : work();
    } catch (error) {
        throw new Error(
            `Tree input callback at source row ${index} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}
