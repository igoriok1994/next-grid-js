const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const DOT_COLUMNS = { reorder: [4, 8], menu: [6] } as const;
type HeaderIcon = keyof typeof DOT_COLUMNS;

export const COMPACT_HEADER_WIDTH = 68;

const templates = new WeakMap<Document, Partial<Record<HeaderIcon, SVGSVGElement>>>();

export function cloneHeaderIcon(doc: Document, kind: HeaderIcon): SVGSVGElement {
    let icons = templates.get(doc);
    if (!icons) {
        icons = {};
        templates.set(doc, icons);
    }

    let icon = icons[kind];
    if (!icon) {
        icon = doc.createElementNS(SVG_NAMESPACE, 'svg');
        icon.setAttribute('viewBox', '0 0 12 12');
        icon.setAttribute('width', '12');
        icon.setAttribute('height', '12');
        icon.setAttribute('fill', 'currentColor');
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('focusable', 'false');
        // One path keeps each icon at two nodes in every pooled header and measurement probe.
        let dots = '';
        for (const x of DOT_COLUMNS[kind])
            // Top points of dots with radius 1.2 centered at y 2.5, 6 and 9.5.
            for (const top of [1.3, 4.8, 8.3])
                dots += `M${x} ${top}a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4Z`;
        const path = doc.createElementNS(SVG_NAMESPACE, 'path');
        path.setAttribute('d', dots);
        icon.appendChild(path);
        icons[kind] = icon;
    }
    return icon.cloneNode(true) as SVGSVGElement;
}
