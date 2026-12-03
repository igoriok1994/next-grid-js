/** The open editor the edit controller appended to a cell, which cell writes must keep. */
export function cellEditorOf(target: HTMLElement): Element | null {
    const last = target.lastElementChild;
    return last?.classList.contains('grid-editor') ? last : null;
}

/**
 * Update a lone text node without replacing it, including when a pooled cell is cleared. An open
 * editor in a text-only cell stays in place, so it keeps its input and focus.
 */
export function writeCellText(target: HTMLElement, text: string): void {
    const child = target.firstChild;
    const editor = cellEditorOf(target);
    if (child?.nodeType === 3 && child.nextSibling === editor) {
        if (child.nodeValue !== text) child.nodeValue = text;
    } else if (editor) {
        while (target.firstChild !== editor) target.firstChild!.remove();
        if (text !== '') target.insertBefore(target.ownerDocument.createTextNode(text), editor);
    } else if (child || text !== '') {
        target.textContent = text;
    }
}
