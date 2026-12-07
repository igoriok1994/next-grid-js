// What the core reports when cell spans are declared without the spans module.

export function missingSpansModule(): Error {
    return new Error('Cell spans require SpansModule');
}
