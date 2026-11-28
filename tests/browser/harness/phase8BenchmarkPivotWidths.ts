import { ColumnModel } from '../../../src/model/ColumnModel';

export const referencePivotWidth = 96;

/** Only installed inside the dedicated benchmark page (including Memory B). */
export function installPhase8PivotWidths(): void {
    const prepare = ColumnModel.prototype.preparePivotColumns;
    ColumnModel.prototype.preparePivotColumns = function <T extends object>(
        this: ColumnModel<T>,
        ...args: Parameters<ColumnModel<T>['preparePivotColumns']>
    ): ReturnType<ColumnModel<T>['preparePivotColumns']> {
        const [definitions, , restore] = args;
        // GridPivotCommands has already reconciled the generated layout; preserve every
        // column's identity, order and pinning. Do not add a second resize publication.
        if (
            definitions &&
            restore &&
            restore.columns.some(({ width }) => width !== referencePivotWidth)
        ) {
            args[2] = {
                ...restore,
                columns: restore.columns.map((column) =>
                    column.width === referencePivotWidth
                        ? column
                        : { ...column, width: referencePivotWidth },
                ),
            };
        }
        return Reflect.apply(prepare, this, args) as ReturnType<
            ColumnModel<T>['preparePivotColumns']
        >;
    };
}
