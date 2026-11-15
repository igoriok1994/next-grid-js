import type {
    ColumnGroupModel,
    GroupHeaderFragment,
    HeaderGroupSurface,
} from '../model/ColumnGroupModel';
import type { ColumnLayoutSnapshot } from '../model/ColumnLayout';
import type { IndexRange } from '../types';
import type { GridDom } from './DomBuilder';

interface GroupSlot {
    readonly element: HTMLElement;
    key: string | null;
    left: number;
    width: number;
}
let rendererSequence = 0;

/** One bounded fragment pool for all levels/surfaces, alongside the existing leaf pool. */
export class GroupHeaderRenderer {
    private readonly prefix = `next-grid-groups-${++rendererSequence}`;
    private readonly rows: Record<HeaderGroupSurface, HTMLElement[]> = {
        start: [],
        center: [],
        end: [],
    };
    private readonly active = new Map<string, GroupSlot>();
    private readonly free: GroupSlot[] = [];
    private readonly slots: GroupSlot[] = [];
    private height = -1;

    constructor(
        private groups: ColumnGroupModel,
        private readonly dom: GridDom,
    ) {
        this.setGroups(groups);
    }

    setGroups(groups: ColumnGroupModel): void {
        for (const [key, slot] of this.active) this.release(key, slot);
        this.groups = groups;
        this.height = -1;
        const dom = this.dom;
        const doc = dom.gridContainer.ownerDocument;
        for (const [surface, leaf] of [
            ['start', dom.headerStartRow],
            ['center', dom.headerRow],
            ['end', dom.headerEndRow],
        ] as const) {
            for (let level = this.rows[surface].length; level < groups.getDepth(); level++) {
                const row = doc.createElement('div');
                row.className = 'grid-header-group-row';
                row.dataset.groupLevel = String(level);
                row.setAttribute('role', surface === 'center' ? 'row' : 'presentation');
                if (surface === 'center') row.removeAttribute('role');
                leaf.before(row);
                this.rows[surface].push(row);
            }
            this.rows[surface].forEach((row, level) => {
                row.hidden = level >= groups.getDepth();
                row.removeAttribute('role');
                row.removeAttribute('aria-owns');
                row.removeAttribute('aria-rowindex');
            });
        }
    }

    ensureCapacity(required: number): void {
        if (!Number.isSafeInteger(required) || required < 0)
            throw new Error('Group header capacity must be a nonnegative safe integer');
        const doc = this.dom.gridContainer.ownerDocument;
        while (this.slots.length < required) {
            const element = doc.createElement('div');
            element.className = 'grid-header-group-cell';
            element.style.display = 'none';
            this.rows.center[0].appendChild(element);
            const slot = { element, key: null, left: -1, width: -1 };
            this.slots.push(slot);
            this.free.push(slot);
        }
    }

    render<T extends object>(
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        range: Readonly<IndexRange>,
        canvasWidth: number,
        rowHeight: number,
    ): ReadonlyMap<string, readonly string[]> {
        if (rowHeight > 0 && rowHeight !== this.height) {
            for (const surface of ['start', 'center', 'end'] as const) {
                for (const row of this.rows[surface]) row.style.height = `${rowHeight}px`;
            }
            for (const leaf of [this.dom.headerRow, this.dom.headerStartRow, this.dom.headerEndRow])
                leaf.style.height = `${rowHeight}px`;
            this.height = rowHeight;
        }
        const fragments = this.groups.getFragments(layout, range);
        const desired = new Set(fragments.map((fragment) => fragment.key));
        for (const [key, slot] of this.active) if (!desired.has(key)) this.release(key, slot);
        const labels = new Map<string, string[]>();
        for (const fragment of fragments) {
            let slot = this.active.get(fragment.key);
            if (!slot) {
                slot = this.free.pop();
                if (!slot) throw new Error('Group header pool capacity exhausted');
                slot.key = fragment.key;
                const element = slot.element;
                element.style.display = 'flex';
                element.dataset.groupId = fragment.groupId;
                element.dataset.groupFragment = fragment.key;
                element.id = `${this.prefix}-${encodeURIComponent(fragment.key)}`;
                element.textContent = fragment.name;
                element.setAttribute('role', 'columnheader');
                this.rows[fragment.surface][fragment.level].appendChild(element);
                this.active.set(fragment.key, slot);
            }
            this.bind(slot, fragment, layout, canvasWidth);
            const partition = layout[fragment.surface];
            const visible = fragment.surface === 'center' ? range : partition.renderRange;
            for (
                let index = Math.max(fragment.first, visible.first);
                index <= Math.min(fragment.last, visible.last);
                index++
            ) {
                const id = partition.columns[index].colId;
                let path = labels.get(id);
                if (!path) labels.set(id, (path = []));
                path.push(slot.element.id);
            }
        }
        for (let level = 0; level < this.groups.getDepth(); level++) {
            const owns = fragments
                .filter((fragment) => fragment.level === level)
                .map((fragment) => this.active.get(fragment.key)!.element.id)
                .join(' ');
            const row = this.rows.center[level];
            if (!owns) {
                for (const attribute of ['role', 'aria-rowindex', 'aria-owns'])
                    row.removeAttribute(attribute);
                continue;
            }
            if (row.getAttribute('role') !== 'row') {
                row.setAttribute('role', 'row');
                row.setAttribute('aria-rowindex', String(level + 1));
            }
            if (row.getAttribute('aria-owns') !== owns) row.setAttribute('aria-owns', owns);
        }
        return labels;
    }

    getCapacity(): number {
        return this.slots.length;
    }
    getActiveCount(): number {
        return this.active.size;
    }
    destroy(): void {
        this.groups.clearLayoutCache();
        for (const [key, slot] of this.active) this.release(key, slot);
        for (const slot of this.slots) slot.element.remove();
        for (const surface of ['start', 'center', 'end'] as const) {
            for (const row of this.rows[surface]) {
                for (const attribute of ['role', 'aria-rowindex', 'aria-owns'])
                    row.removeAttribute(attribute);
                row.remove();
            }
            this.rows[surface].length = 0;
        }
        this.slots.length = this.free.length = 0;
    }

    private bind<T extends object>(
        slot: GroupSlot,
        fragment: GroupHeaderFragment,
        layout: Readonly<ColumnLayoutSnapshot<T>>,
        canvasWidth: number,
    ): void {
        const width =
            fragment.surface === 'center' ? canvasWidth : layout[fragment.surface].totalWidth;
        const left =
            layout.context.direction === 'rtl'
                ? width - fragment.left - fragment.width
                : fragment.left;
        if (slot.left !== left) {
            slot.element.style.left = `${left}px`;
            slot.left = left;
        }
        if (slot.width !== fragment.width) {
            slot.element.style.width = `${fragment.width}px`;
            slot.width = fragment.width;
        }
        const base =
            fragment.surface === 'start'
                ? 0
                : fragment.surface === 'center'
                  ? layout.start.columns.length
                  : layout.start.columns.length + layout.center.columns.length;
        const index = String(base + fragment.first + 1);
        const span = String(fragment.last - fragment.first + 1);
        if (slot.element.getAttribute('aria-colindex') !== index)
            slot.element.setAttribute('aria-colindex', index);
        if (slot.element.getAttribute('aria-colspan') !== span)
            slot.element.setAttribute('aria-colspan', span);
    }
    private release(key: string, slot: GroupSlot): void {
        this.active.delete(key);
        slot.key = null;
        slot.left = slot.width = -1;
        slot.element.className = 'grid-header-group-cell';
        slot.element.textContent = '';
        for (const name of [
            'style',
            'id',
            'role',
            'aria-colindex',
            'aria-colspan',
            'data-group-id',
            'data-group-fragment',
        ])
            slot.element.removeAttribute(name);
        slot.element.style.display = 'none';
        this.free.push(slot);
    }
}
