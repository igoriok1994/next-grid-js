/** Update a lone text node without replacing it, including when a pooled cell is cleared. */
export function writeCellText(target: HTMLElement, text: string): void {
    const child = target.firstChild;
    if (child?.nodeType === 3 && child.nextSibling === null) {
        if (child.nodeValue !== text) child.nodeValue = text;
    } else if (child || text !== '') {
        target.textContent = text;
    }
}
