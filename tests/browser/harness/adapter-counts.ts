/** Lifecycle counts of the component renderers and editors, shared by every framework. */
export const counts = { mounted: 0, unmounted: 0, editors: 0 };

/** The controls of a component editor. */
export interface EditorControls {
    setValue(value: unknown): void;
    commit(): void;
    cancel(): void;
}

/** The controls the latest component editor received, kept to call them after it is gone. */
export const editorControls: { latest: EditorControls | null } = { latest: null };
