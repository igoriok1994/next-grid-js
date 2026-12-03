// `next-grid-js/locale/ru`: the Russian texts. Pass them as `localeText: ru`.
import type { GridLocaleText } from './GridLocaleText.ts';

const plural = new Intl.PluralRules('ru');

/** `one` agrees with the singular verb form, the other categories with the neuter. */
function cells(count: number, one: string, other: string): string {
    switch (plural.select(count)) {
        case 'one':
            return `${one} ${count} ячейка`;
        case 'few':
            return `${other} ${count} ячейки`;
        default:
            return `${other} ${count} ячеек`;
    }
}

/** The value types of the built-in parsers and checks, as `reasonExpectedValue` names them. */
const TYPE_NAMES: Readonly<Record<string, string>> = Object.freeze({
    text: 'текст',
    number: 'число',
    boolean: 'логическое значение',
    date: 'дата',
    dateTime: 'дата и время',
});

/** The Russian texts. */
export const ru: GridLocaleText = Object.freeze({
    overlayError: 'Не удалось отобразить строки',
    overlayLoading: 'Загрузка строк',
    overlayProcessing: 'Обновление строк',
    overlayEmpty: 'Нет строк для отображения',
    overlayNoMatch: 'Нет подходящих строк',
    overlayRowHeightsError: 'Не удалось подготовить высоту строк',
    cellLoading: 'Загрузка...',
    cellLoadError: 'Не удалось загрузить',
    detailLoading: 'Загрузка подробностей...',
    detailLoadError: 'Не удалось загрузить подробности',
    rowContentError: 'Не удалось отобразить строку',
    footerFirstPage: 'Первая страница',
    footerPreviousPage: 'Предыдущая страница',
    footerNextPage: 'Следующая страница',
    footerLastPage: 'Последняя страница',
    footerRowsPerPage: 'Строк на странице',
    footerPageOf: 'Страница {page} из {pageCount}',
    footerPageOfAbout: 'Страница {page} из примерно {pageCount}',
    footerNoRows: '0 строк',
    footerRowRange: 'Строки {first}–{last} из {total}',
    footerRowRangeAbout: 'Строки {first}–{last} из примерно {total}',
    footerUnpinAllColumns: 'Открепить все столбцы',
    footerClearPinnedRows: 'Убрать закреплённые строки',
    exportButton: 'Экспорт',
    exportLoadedRowsButton: 'Экспорт загруженных строк',
    exportFormatButton: 'Экспорт в {format}',
    exportLoadedRowsFormatButton: 'Экспорт загруженных строк ({format})',
    exportFormatList: 'Формат экспорта',
    exportFormatCsv: 'CSV',
    exportFormatJson: 'JSON',
    exportFormatMarkdown: 'Markdown',
    exportFormatExcel: 'Excel',
    exportMenuItem: 'Экспорт в {format}',
    exportLoadedRowsMenuItem: 'Экспорт загруженных строк в {format}',
    columnMenuSortAscending: 'Сортировать по возрастанию',
    columnMenuSortDescending: 'Сортировать по убыванию',
    columnMenuClearSort: 'Сбросить сортировку',
    columnMenuHideColumn: 'Скрыть столбец',
    columnMenuShowAllColumns: 'Показать все столбцы',
    columnMenuPinStart: 'Закрепить в начале',
    columnMenuPinEnd: 'Закрепить в конце',
    columnMenuUnpin: 'Открепить',
    columnMenuAutosizeColumn: 'Подобрать ширину',
    columnMenuFitColumns: 'Вписать столбцы в таблицу',
    bodyMenuCopyCell: 'Копировать ячейку',
    bodyMenuCopySelection: 'Копировать выделение',
    bodyMenuCopyRow: 'Копировать строку',
    bodyMenuCopyWithHeaders: 'Копировать с заголовками',
    bodyMenuPaste: 'Вставить',
    clipboardCopied: 'Скопировано',
    clipboardCut: 'Вырезано',
    clipboardPasted: 'Вставлено',
    clipboardCopiedCells: ({ count }) => cells(count, 'Скопирована', 'Скопировано'),
    clipboardCutCells: ({ count }) => cells(count, 'Вырезана', 'Вырезано'),
    clipboardPastedCells: ({ count }) => cells(count, 'Вставлена', 'Вставлено'),
    clipboardPasteRejected: 'Ничего не вставлено: {reason}',
    clipboardPasteStale: 'Ничего не вставлено: таблица изменилась во время вставки',
    clipboardReadBlocked:
        'Браузер заблокировал доступ к буферу обмена. Нажмите {shortcut}, чтобы вставить.',
    clipboardWriteBlocked:
        'Браузер заблокировал доступ к буферу обмена. Нажмите {shortcut}, чтобы скопировать.',
    fillHandle: 'Заполнить выделение',
    editorTrue: 'Да',
    editorFalse: 'Нет',
    valueGrandTotal: 'Общий итог',
    valueGroupTotal: 'Итого: {label}',
    valueBlank: '(Пусто)',
    pivotRowTotal: 'Итого',
    pivotTotalsGroup: 'Итоги',
    columnGroup: 'Группа',
    columnRowSelection: 'Выбор строк',
    reasonRowUnavailable: 'Строка ячейки недоступна',
    reasonIdentityUnavailable: 'Идентификатор ячейки недоступен',
    reasonReadOnly: 'Ячейка доступна только для чтения',
    reasonExpectedValue: ({ type }) =>
        `Ожидается значение типа «${TYPE_NAMES[type] ?? type}» или пустое значение`,
    reasonPinnedReadOnly: 'Закреплённые строки доступны только для чтения',
    reasonPivotReadOnly: 'Результаты сводной таблицы доступны только для чтения',
    reasonHierarchyUtilityReadOnly: 'Служебные ячейки иерархии доступны только для чтения',
    reasonFillSourceUnavailable: 'Данные исходной строки для заполнения недоступны',
    ariaGrid: 'Таблица данных',
    ariaCellActions: 'Действия с ячейкой',
    ariaColumnMenu: 'Меню столбца {column}',
    ariaResizeColumn: 'Изменить ширину столбца {column}',
    ariaMoveColumn: 'Переместить столбец {column}',
    ariaSelectAllLoaded: 'Выбрать все загруженные строки',
    ariaSelectAllFiltered: 'Выбрать все отфильтрованные строки',
    ariaSelectRow: 'Выбрать строку {rowId}',
    ariaUnavailableRow: 'Недоступная строка',
    ariaExpandGroup: 'Развернуть {label}',
    ariaCollapseGroup: 'Свернуть {label}',
    ariaDetailsForRow: 'Подробности строки {row}',
    ariaContentForRow: 'Содержимое строки {row}',
    ariaExpandDetails: 'Развернуть подробности строки {row}',
    ariaCollapseDetails: 'Свернуть подробности строки {row}',
} satisfies GridLocaleText);
