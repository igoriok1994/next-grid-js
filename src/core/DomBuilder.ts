export interface GridDom {
    gridContainer: HTMLElement;
    headerViewport: HTMLElement;
    headerContent: HTMLElement;
    headerRow: HTMLElement;
    bodyViewport: HTMLElement;
    bodyContent: HTMLElement;
    footerWrapper: HTMLElement;
    footer: HTMLElement;
    overlayWrapper: HTMLElement;
    overlayNoRows: HTMLElement;
    overlayLoading: HTMLElement;
}

function el(tag: string, className: string): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    return node;
}

export class DomBuilder {
    static build(container: HTMLElement): GridDom {
        const gridContainer = el('div', 'grid-container');

        // Header
        const headerWrapper = el('div', 'grid-header-wrapper');
        const header = el('div', 'grid-header');
        const headerPinnedLeft = el('div', 'grid-header-pinned-left');
        const headerViewport = el('div', 'grid-header-viewport');
        const headerContent = el('div', 'grid-header-content');
        const headerRow = el('div', 'grid-header-row');
        const headerPinnedRight = el('div', 'grid-header-pinned-right');
        headerContent.appendChild(headerRow);
        headerViewport.appendChild(headerContent);
        header.appendChild(headerPinnedLeft);
        header.appendChild(headerViewport);
        header.appendChild(headerPinnedRight);
        headerWrapper.appendChild(header);

        // Body
        const bodyWrapper = el('div', 'grid-body-wrapper');
        const body = el('div', 'grid-body');
        const bodyPinnedLeft = el('div', 'grid-body-pinned-left');
        const bodyViewport = el('div', 'grid-body-viewport');
        const bodyContent = el('div', 'grid-body-content');
        const bodyPinnedRight = el('div', 'grid-body-pinned-right');
        const fakeScrollH = el('div', 'grid-fake-scroll-horizontal');
        const fakeScrollV = el('div', 'grid-fake-scroll-vertical');
        bodyViewport.appendChild(bodyContent);
        body.appendChild(bodyPinnedLeft);
        body.appendChild(bodyViewport);
        body.appendChild(bodyPinnedRight);
        body.appendChild(fakeScrollH);
        body.appendChild(fakeScrollV);
        bodyWrapper.appendChild(body);

        // Footer
        const footerWrapper = el('div', 'grid-footer-wrapper');
        const footer = el('div', 'grid-footer');
        footerWrapper.appendChild(footer);

        // Overlay
        const overlayWrapper = el('div', 'grid-overlay-wrapper');
        const overlayNoRows = el('div', 'grid-overlay-no-rows');
        const overlayLoading = el('div', 'grid-overlay-loading');
        overlayWrapper.appendChild(overlayNoRows);
        overlayWrapper.appendChild(overlayLoading);

        // Hide Phase 1 unused elements
        headerPinnedLeft.style.display = 'none';
        headerPinnedRight.style.display = 'none';
        bodyPinnedLeft.style.display = 'none';
        bodyPinnedRight.style.display = 'none';
        fakeScrollH.style.display = 'none';
        fakeScrollV.style.display = 'none';

        gridContainer.appendChild(headerWrapper);
        gridContainer.appendChild(bodyWrapper);
        gridContainer.appendChild(footerWrapper);
        gridContainer.appendChild(overlayWrapper);
        container.appendChild(gridContainer);

        return {
            gridContainer,
            headerViewport,
            headerContent,
            headerRow,
            bodyViewport,
            bodyContent,
            footerWrapper,
            footer,
            overlayWrapper,
            overlayNoRows,
            overlayLoading,
        };
    }
}
