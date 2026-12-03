import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { en, LOCALE_PARAMETERS } from '../src/locale/en.ts';
import { GridText } from '../src/locale/GridText.ts';
import { ru } from '../src/locale/ru.ts';
import { localizeReason } from '../src/locale/reasons.ts';
import type { GridLocaleKey, GridLocaleResolver } from '../src/locale/GridLocaleText.ts';

describe('GridText', () => {
    test('English is the default and fills every template', () => {
        const text = new GridText();
        assert.equal(text.get('overlayLoading'), 'Loading rows');
        assert.equal(text.get('footerPageOf', { page: 2, pageCount: 9 }), 'Page 2 of 9');
        assert.equal(
            text.get('footerRowRangeAbout', { first: 1, last: 50, total: 1000 }),
            'Rows 1-50 of about 1000',
        );
        assert.equal(text.get('clipboardCopiedCells', { count: 1 }), 'Copied 1 cell');
        assert.equal(text.get('clipboardCopiedCells', { count: 4 }), 'Copied 4 cells');
    });

    test('a partial dictionary overrides its keys and keeps English for the rest', () => {
        const text = new GridText({
            overlayLoading: 'Laden',
            footerPageOf: 'Seite {page} von {pageCount}',
            clipboardCopiedCells: ({ count }): string => `${count} Zellen kopiert`,
        });
        assert.equal(text.get('overlayLoading'), 'Laden');
        assert.equal(text.get('footerPageOf', { page: 1, pageCount: 3 }), 'Seite 1 von 3');
        assert.equal(text.get('clipboardCopiedCells', { count: 2 }), '2 Zellen kopiert');
        assert.equal(text.get('overlayEmpty'), 'No rows to display');
    });

    test('a key set to undefined stays English, like a missing one', () => {
        const text = new GridText({ ...ru, overlayEmpty: undefined });
        assert.equal(text.get('overlayEmpty'), 'No rows to display');
        assert.equal(text.get('overlayLoading'), ru.overlayLoading);
    });

    test('a resolver answers each key, and undefined falls back to English', () => {
        const calls: string[] = [];
        const resolver: GridLocaleResolver = (key, params) => {
            calls.push(`${key}:${JSON.stringify(params)}`);
            return key === 'ariaSelectRow'
                ? `Zeile ${String(Reflect.get(params, 'rowId'))}`
                : undefined;
        };
        const text = new GridText(resolver);
        assert.equal(text.get('ariaSelectRow', { rowId: 'r7' }), 'Zeile r7');
        assert.equal(text.get('ariaGrid'), 'Data grid');
        assert.deepEqual(calls, ['ariaSelectRow:{"rowId":"r7"}', 'ariaGrid:{}']);
    });

    test('unknown keys, unknown placeholders and wrong value types fail at construction', () => {
        assert.throws(
            () => new GridText({ exportButtn: 'x' } as never),
            /unknown key "exportButtn"/,
        );
        assert.throws(
            () => new GridText({ footerPageOf: 'Page {pg}' }),
            /footerPageOf" has an unknown placeholder \{pg\}; use \{page\}, \{pageCount\}/,
        );
        assert.throws(() => new GridText({ overlayEmpty: 'None {count}' }), /unknown placeholder/);
        assert.throws(() => new GridText({ overlayEmpty: 3 } as never), /string or a function/);
        assert.throws(() => new GridText([] as never), /dictionary or a function/);
        assert.throws(
            () => new GridText({ overlayEmpty: (() => 4) as never }).get('overlayEmpty'),
            /must return a string/,
        );
    });

    test('every English template uses only its declared parameters', () => {
        for (const key of Object.keys(en) as GridLocaleKey[]) {
            const value = en[key];
            if (typeof value !== 'string') continue;
            for (const [, name] of value.matchAll(/\{([^{}]*)\}/g))
                assert.ok(LOCALE_PARAMETERS[key].includes(name), `${key} uses {${name}}`);
        }
        assert.doesNotThrow(() => new GridText(en));
    });

    test('the Russian dictionary is complete, valid and agrees plurals', () => {
        assert.deepEqual(Object.keys(ru).sort(), Object.keys(en).sort());
        const text = new GridText(ru);
        assert.equal(text.get('footerPageOf', { page: 2, pageCount: 9 }), 'Страница 2 из 9');
        const copied = [1, 2, 5, 11, 21, 22, 25].map((count) =>
            text.get('clipboardCopiedCells', { count }),
        );
        assert.deepEqual(copied, [
            'Скопирована 1 ячейка',
            'Скопировано 2 ячейки',
            'Скопировано 5 ячеек',
            'Скопировано 11 ячеек',
            'Скопирована 21 ячейка',
            'Скопировано 22 ячейки',
            'Скопировано 25 ячеек',
        ]);
    });

    test('no UI or ARIA text bypasses the dictionary', () => {
        const files = (dir: string): string[] =>
            readdirSync(dir).flatMap((name) => {
                const path = join(dir, name);
                if (statSync(path).isDirectory()) return path.endsWith('locale') ? [] : files(path);
                return path.endsWith('.ts') ? [path] : [];
            });
        // The fixed part of each English text: the whole string, or the text before its first
        // placeholder when that part is long enough to be specific.
        // Refusal reasons stay English in the API by design (localizeReason translates them for
        // the user), and single words are too ambiguous to search for.
        const needles = new Set<string>();
        for (const [key, value] of Object.entries(en)) {
            if (typeof value !== 'string' || key.startsWith('reason')) continue;
            const head = value.split('{')[0];
            const needle = head === value ? value : head.trim().length >= 8 ? head : '';
            if (needle.trim().includes(' ')) needles.add(needle);
        }
        const found: string[] = [];
        for (const file of files('src')) {
            const source = readFileSync(file, 'utf8');
            for (const needle of needles)
                for (const quote of ["'", '"', '`'])
                    if (source.includes(quote + needle + (needle.endsWith(' ') ? '' : quote)))
                        found.push(`${file}: ${needle}`);
        }
        assert.deepEqual(found, []);
    });

    test('every built-in refusal reason is shown in the grid language', () => {
        const text = new GridText(ru);
        const reasons: readonly [string, string][] = [
            ['Cell row is unavailable', ru.reasonRowUnavailable as string],
            ['Cell identity is unavailable', ru.reasonIdentityUnavailable as string],
            ['Cell is read-only (disabled)', ru.reasonReadOnly as string],
            ['Cell is read-only (setter)', ru.reasonReadOnly as string],
            [
                'Expected a number value or blank',
                'Ожидается значение типа «число» или пустое значение',
            ],
            ['Pinned rows are read-only', ru.reasonPinnedReadOnly as string],
            ['Pivot results are read-only', ru.reasonPivotReadOnly as string],
            ['Hierarchy utility cells are read-only', ru.reasonHierarchyUtilityReadOnly as string],
            ['Fill source row data unavailable', ru.reasonFillSourceUnavailable as string],
            // The built-in parsers of edited and pasted values.
            ['Expected text', 'Ожидается значение типа «текст» или пустое значение'],
            ['Expected a finite number', 'Ожидается значение типа «число» или пустое значение'],
            [
                'Expected true or false',
                'Ожидается значение типа «логическое значение» или пустое значение',
            ],
            ['Expected a valid Date', 'Ожидается значение типа «дата» или пустое значение'],
            [
                'Expected a valid date filter operand',
                'Ожидается значение типа «дата» или пустое значение',
            ],
            [
                'Expected a valid dateTime filter operand',
                'Ожидается значение типа «дата и время» или пустое значение',
            ],
            ['Must be positive', 'Must be positive'],
        ];
        for (const [message, shown] of reasons) assert.equal(localizeReason(text, message), shown);
    });

    test('the locale key reference is up to date', async () => {
        const { renderLocaleReference, REFERENCE_FILE } =
            await import('../scripts/locale-reference.mjs');
        assert.equal(
            readFileSync(REFERENCE_FILE, 'utf8'),
            await renderLocaleReference(),
            'Run node scripts/locale-reference.mjs',
        );
    });
});
