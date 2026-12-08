// What the core reports when client grouping or tree data is used without the grouping module.

export function missingGroupingModule(): Error {
    return new Error('Client grouping and tree require GroupingModule');
}
