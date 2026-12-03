import type {
    GridLocaleKey,
    GridLocaleParams,
    GridLocaleResolver,
    GridLocaleTextOption,
} from './GridLocaleText.ts';
import { en, LOCALE_PARAMETERS } from './en.ts';

type Compiled = (params: Readonly<Record<string, unknown>>) => string;

const PLACEHOLDER = /\{([^{}]*)\}/g;

/** Compiles a dictionary value; a template placeholder the key does not have fails here. */
function compile(key: GridLocaleKey, value: unknown): Compiled {
    if (typeof value === 'function')
        return (params): string => {
            const text: unknown = (value as Compiled)(params);
            if (typeof text !== 'string')
                throw new TypeError(`Grid localeText "${key}" must return a string`);
            return text;
        };
    if (typeof value !== 'string')
        throw new TypeError(`Grid localeText "${key}" must be a string or a function`);
    const allowed = LOCALE_PARAMETERS[key];
    for (const [, name] of value.matchAll(PLACEHOLDER))
        if (!allowed.includes(name))
            throw new TypeError(
                `Grid localeText "${key}" has an unknown placeholder {${name}}` +
                    (allowed.length ? `; use ${allowed.map((p) => `{${p}}`).join(', ')}` : ''),
            );
    if (!value.includes('{')) return (): string => value;
    return (params): string =>
        value.replace(PLACEHOLDER, (_match, name: string) => String(params[name]));
}

function compileAll(
    dictionary: Readonly<Record<string, unknown>>,
): Readonly<Record<GridLocaleKey, Compiled>> {
    const result: Partial<Record<GridLocaleKey, Compiled>> = {};
    // A key set to `undefined` stays English, like a missing one (`{ ...ru, key: undefined }`).
    for (const key of Object.keys(dictionary) as GridLocaleKey[])
        if (dictionary[key] !== undefined) result[key] = compile(key, dictionary[key]);
    return result as Record<GridLocaleKey, Compiled>;
}

const EN = compileAll(en as unknown as Readonly<Record<string, unknown>>);

/**
 * The texts of one grid from `localeText`: a dictionary over the English defaults, compiled at
 * construction, or a resolver with English for `undefined`. A resolver is called for each text
 * the grid needs; some texts are read once at construction, so it must keep returning the same
 * text for a key and its parameters.
 */
export class GridText {
    private readonly texts: Readonly<Record<GridLocaleKey, Compiled>>;
    private readonly resolver: GridLocaleResolver | null;

    constructor(option?: GridLocaleTextOption) {
        if (option === undefined) {
            this.texts = EN;
            this.resolver = null;
        } else if (typeof option === 'function') {
            this.texts = EN;
            this.resolver = option;
        } else {
            if (option === null || typeof option !== 'object' || Array.isArray(option))
                throw new TypeError('Grid localeText must be a dictionary or a function');
            for (const key of Object.keys(option))
                if (!Object.prototype.hasOwnProperty.call(EN, key))
                    throw new TypeError(`Grid localeText has an unknown key "${key}"`);
            this.texts = Object.freeze({
                ...EN,
                ...compileAll(option as unknown as Readonly<Record<string, unknown>>),
            });
            this.resolver = null;
        }
    }

    /** The text of `key`. Keys without parameters take no second argument. */
    get<K extends GridLocaleKey>(
        key: K,
        ...params: keyof GridLocaleParams[K] extends never
            ? []
            : [params: Readonly<GridLocaleParams[K]>]
    ): string {
        const values = (params[0] ?? {}) as Readonly<GridLocaleParams[K]>;
        if (this.resolver) {
            const text = this.resolver(key, values);
            if (typeof text === 'string') return text;
        }
        return this.texts[key](values as Readonly<Record<string, unknown>>);
    }
}

/** The English texts, for code paths that run without a grid. */
export const DEFAULT_GRID_TEXT: GridText = new GridText();
