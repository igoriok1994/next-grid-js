import type { ColumnGroupDef, IndexRange } from '../types';
import type { ColumnLayoutSnapshot, ColumnPartition } from './ColumnLayout';

export type HeaderGroupSurface = 'start' | 'center' | 'end';
export interface NormalizedColumnGroup {
    readonly groupId: string;
    readonly name: string;
    readonly level: number;
}
export interface GroupHeaderFragment extends NormalizedColumnGroup {
    readonly key: string;
    readonly surface: HeaderGroupSurface;
    readonly first: number;
    readonly last: number;
    readonly left: number;
    readonly width: number;
}
const EMPTY_PATH: readonly NormalizedColumnGroup[] = Object.freeze([]);

/** Static membership; only committed visual partitions can split its fragments. */
export class ColumnGroupModel {
    private readonly definitions: readonly ColumnGroupDef[];
    private readonly paths = new Map<string, readonly NormalizedColumnGroup[]>();
    private depth = 0;
    private cachedLayout: object | null = null;
    private readonly fragments: Record<HeaderGroupSurface, (readonly GroupHeaderFragment[])[]> = {
        start: [],
        center: [],
        end: [],
    };

    constructor(input: readonly ColumnGroupDef[] | undefined, leafIds: readonly string[]) {
        if (input !== undefined && !Array.isArray(input))
            throw new Error('Column groups must be an array');
        const leaves = new Set(leafIds);
        const groupIds = new Set<string>();
        const ancestors = new Set<object>();
        const roots: ColumnGroupDef[] = [];
        type Visit = {
            value: unknown;
            output: (string | ColumnGroupDef)[];
            path: readonly NormalizedColumnGroup[];
            root?: boolean;
        };
        type Exit = { exit: object; definition: ColumnGroupDef };
        const stack: (Visit | Exit)[] = (input ?? [])
            .map((value) => ({ value, output: roots, path: EMPTY_PATH, root: true }))
            .reverse();
        while (stack.length) {
            const task = stack.pop()!;
            if ('exit' in task) {
                Object.freeze(task.definition.children);
                Object.freeze(task.definition);
                ancestors.delete(task.exit);
                continue;
            }
            const { value, output, path } = task;
            if (typeof value === 'string' && !task.root) {
                if (!leaves.has(value))
                    throw new Error(`Column group references unknown leaf "${value}"`);
                if (this.paths.has(value))
                    throw new Error(`Column leaf "${value}" belongs to more than one group branch`);
                this.paths.set(value, path);
                output.push(value);
                continue;
            }
            if (typeof value !== 'object' || value === null || Array.isArray(value))
                throw new Error('Column group must be a record');
            if (ancestors.has(value)) throw new Error('Column group tree contains a cycle');
            const group = value as Partial<ColumnGroupDef>;
            if (typeof group.groupId !== 'string' || !group.groupId.trim())
                throw new Error('Column groupId must be a nonblank string');
            if (groupIds.has(group.groupId) || leaves.has(group.groupId))
                throw new Error(
                    `Column groupId "${group.groupId}" must be unique and distinct from leaf IDs`,
                );
            if (group.name !== undefined && typeof group.name !== 'string')
                throw new Error(`Column group "${group.groupId}" name must be a string`);
            if (!Array.isArray(group.children) || group.children.length === 0)
                throw new Error(
                    `Column group "${group.groupId}" children must be a nonempty array`,
                );
            if (Object.keys(group).some((key) => !['groupId', 'name', 'children'].includes(key)))
                throw new Error(`Column group "${group.groupId}" contains an unsupported property`);
            groupIds.add(group.groupId);
            ancestors.add(value);
            const normalized = Object.freeze({
                groupId: group.groupId,
                name: group.name ?? group.groupId,
                level: path.length,
            });
            const childPath = Object.freeze([...path, normalized]);
            this.depth = Math.max(this.depth, childPath.length);
            const children: (string | ColumnGroupDef)[] = [];
            const definition: ColumnGroupDef = {
                groupId: normalized.groupId,
                name: normalized.name,
                children,
            };
            output.push(definition);
            stack.push({ exit: value, definition });
            for (let index = group.children.length - 1; index >= 0; index--)
                stack.push({ value: group.children[index], output: children, path: childPath });
        }
        this.definitions = Object.freeze(roots);
    }

    clearLayoutCache(): void {
        this.cachedLayout = null;
        for (const surface of ['start', 'center', 'end'] as const)
            this.fragments[surface].length = 0;
    }

    getDepth(): number {
        return this.depth;
    }
    getDefinitions(): readonly ColumnGroupDef[] {
        return this.definitions;
    }
    getPath(colId: string): readonly NormalizedColumnGroup[] {
        return this.paths.get(colId) ?? EMPTY_PATH;
    }

    getFragments<T extends object>(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        centerRange: Readonly<IndexRange>,
    ): readonly GroupHeaderFragment[] {
        if (this.cachedLayout !== layout) {
            for (const surface of ['start', 'center', 'end'] as const) {
                const fragments: GroupHeaderFragment[] = [];
                this.buildFragments(layout[surface], surface, fragments);
                this.fragments[surface] = Array.from({ length: this.depth }, (_, level) =>
                    Object.freeze(fragments.filter((fragment) => fragment.level === level)),
                );
            }
            this.cachedLayout = layout;
        }
        const visible: GroupHeaderFragment[] = [];
        for (const surface of ['start', 'center', 'end'] as const) {
            const range = surface === 'center' ? centerRange : layout[surface].renderRange;
            if (range.last < range.first) continue;
            // Disjoint runs are sorted within each level; skip offscreen groups without a full scan.
            for (const runs of this.fragments[surface]) {
                let low = 0;
                let high = runs.length;
                while (low < high) {
                    const middle = Math.floor((low + high) / 2);
                    if (runs[middle].last < range.first) low = middle + 1;
                    else high = middle;
                }
                for (
                    let index = low;
                    index < runs.length && runs[index].first <= range.last;
                    index++
                )
                    visible.push(runs[index]);
            }
        }
        return visible;
    }

    private buildFragments<T extends object>(
        partition: Readonly<ColumnPartition<T>>,
        surface: HeaderGroupSurface,
        output: GroupHeaderFragment[],
    ): void {
        for (let level = 0; level < this.depth; level++) {
            let first = 0;
            while (first < partition.columns.length) {
                const group = this.getPath(partition.columns[first].colId)[level];
                if (!group) {
                    first++;
                    continue;
                }
                let last = first;
                while (
                    last + 1 < partition.columns.length &&
                    this.getPath(partition.columns[last + 1].colId)[level]?.groupId ===
                        group.groupId
                )
                    last++;
                output.push(
                    Object.freeze({
                        ...group,
                        surface,
                        key: JSON.stringify([
                            surface,
                            level,
                            group.groupId,
                            partition.columns[first].colId,
                        ]),
                        first,
                        last,
                        left: partition.offsets[first],
                        width:
                            partition.offsets[last] +
                            partition.columns[last].width -
                            partition.offsets[first],
                    }),
                );
                first = last + 1;
            }
        }
    }
}
