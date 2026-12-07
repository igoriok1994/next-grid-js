import type { NormalizedGridOptions } from './GridOptionsModel';
import { ClientSideRowModel, DirectRowModel, type OwnedRowModel } from '../model/RowModel.ts';
import type { NormalizedHierarchyOptions } from '../data/hierarchy/HierarchyNormalization';
import type { GridRemoteFeature } from './modules/GridFeatures';
import { missingRemoteModule } from './RemoteAbsence.ts';

export function createGridRowModel<T extends object>(
    options: NormalizedGridOptions<T>,
    onChange: () => void,
    runCallback: <R>(work: () => R) => R = (work): ReturnType<typeof work> => work(),
    hierarchy?: Readonly<NormalizedHierarchyOptions<T>>,
    initiallyEmpty = false,
    remote?: GridRemoteFeature,
): OwnedRowModel<T> {
    if (options.rowMode === 'client')
        return new ClientSideRowModel(options.rowData, options.getRowId);
    if (options.rowMode === 'direct')
        return new DirectRowModel(options.rowSource, options.getRowId);
    if (!remote) throw missingRemoteModule();
    return remote.createRowModel(options, onChange, runCallback, hierarchy, initiallyEmpty);
}
