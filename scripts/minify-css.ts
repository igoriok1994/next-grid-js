// Strips comments and layout whitespace from the generated theme CSS. The theme files hold plain
// rules, media queries and `@scope` blocks, so this needs no parser; the build and its test share it.

/** The CSS text without comments and with the whitespace around punctuation removed. */
export function minifyCss(css: string): string {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .replace(/ ?([{};,]) ?/g, '$1')
        .replace(/:\s+/g, ':')
        .replace(/;}/g, '}')
        .trim();
}
