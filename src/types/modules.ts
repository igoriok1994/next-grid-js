/**
 * An optional grid feature. Pass modules to the core grid in `modules`; the root `Grid` of
 * `next-grid-js` already includes every module. A module is an opaque record created by the
 * library: objects shaped like it are rejected.
 */
export interface GridModule {
    readonly moduleName: string;
}
