import type { ClientHierarchy } from './ClientHierarchy';
import type { HierarchyAddressView } from './HierarchyView';

// The client hierarchy comes from the grouping module; the core recognizes it by a marker.

interface ClientHierarchyMarker {
    readonly isClientHierarchy: true;
}

/** The client member of a view type: its union member, or the client hierarchy over the same rows. */
type ClientMember<V> = [Extract<V, ClientHierarchyMarker>] extends [never]
    ? V extends HierarchyAddressView<infer T>
        ? ClientHierarchy<T>
        : never
    : Extract<V, ClientHierarchyMarker>;

/** Narrows a hierarchy view to its client form, as `instanceof ClientHierarchy` did. */
export function isClientHierarchy<V>(view: V): view is Extract<ClientMember<V>, V> {
    return (view as Partial<ClientHierarchyMarker> | null)?.isClientHierarchy === true;
}
