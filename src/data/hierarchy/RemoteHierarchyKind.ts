import type { HierarchyAddressView } from './HierarchyView';
import type { RemoteHierarchyView } from './RemoteHierarchyView';

// The remote hierarchy view comes from the remote module; the core recognizes it by a marker.

interface RemoteHierarchyMarker {
    readonly isRemoteHierarchy: true;
}

/** The remote member of a view type: its union member, or the remote view over the same rows. */
type RemoteMember<V> = [Extract<V, RemoteHierarchyMarker>] extends [never]
    ? V extends HierarchyAddressView<infer T>
        ? RemoteHierarchyView<T>
        : never
    : Extract<V, RemoteHierarchyMarker>;

/** Narrows a hierarchy view to its remote form, as `instanceof RemoteHierarchyView` did. */
export function isRemoteHierarchyView<V>(view: V): view is Extract<RemoteMember<V>, V> {
    return (view as Partial<RemoteHierarchyMarker> | null)?.isRemoteHierarchy === true;
}
