export interface PinnedRowsDom {
    readonly wrapper: HTMLElement;
    readonly centerClip: HTMLElement;
    readonly centerContent: HTMLElement;
    readonly startClip: HTMLElement;
    readonly startContent: HTMLElement;
    readonly endClip: HTMLElement;
    readonly endContent: HTMLElement;
}

export interface GridDom {
    gridContainer: HTMLElement;
    gridRoot: HTMLElement;
    header: HTMLElement;
    headerViewport: HTMLElement;
    headerContent: HTMLElement;
    headerRow: HTMLElement;
    headerPinnedStart: HTMLElement;
    headerPinnedEnd: HTMLElement;
    headerStartRow: HTMLElement;
    headerEndRow: HTMLElement;
    headerStartContent: HTMLElement;
    headerEndContent: HTMLElement;
    bodyViewport: HTMLElement;
    bodyContent: HTMLElement;
    bodyCenterContent: HTMLElement;
    bodyRowContent?: HTMLElement;
    bodyPinnedStart: HTMLElement;
    bodyPinnedEnd: HTMLElement;
    bodyPinnedStartContent: HTMLElement;
    bodyPinnedEndContent: HTMLElement;
    footerWrapper: HTMLElement;
    footer: HTMLElement;
    overlayWrapper: HTMLElement;
    overlayNoRows: HTMLElement;
    overlayLoading: HTMLElement;
}

export class DomBuilder {
    static buildPinnedRows(dom: GridDom, region: 'top' | 'bottom'): PinnedRowsDom {
        const create = (className: string): HTMLElement => {
            const element = dom.gridRoot.ownerDocument.createElement('div');
            element.className = className;
            return element;
        };
        const wrapper = create(`grid-pinned-rows grid-pinned-rows-${region}`);
        wrapper.setAttribute('role', 'rowgroup');
        wrapper.dataset.pinnedRegion = region;
        const centerClip = create('grid-pinned-rows-center');
        const centerContent = create('grid-pinned-rows-center-content');
        const startClip = create('grid-pinned-rows-start');
        const startContent = create('grid-pinned-rows-side-content');
        const endClip = create('grid-pinned-rows-end');
        const endContent = create('grid-pinned-rows-side-content');
        centerClip.appendChild(centerContent);
        startClip.appendChild(startContent);
        endClip.appendChild(endContent);
        wrapper.append(startClip, centerClip, endClip);
        const bodyWrapper = dom.bodyViewport.parentElement?.parentElement;
        if (!bodyWrapper || bodyWrapper.parentElement !== dom.gridRoot)
            throw new Error('Pinned rows require the existing body wrapper');
        dom.gridRoot.insertBefore(
            wrapper,
            region === 'top' ? bodyWrapper : bodyWrapper.nextSibling,
        );
        return { wrapper, centerClip, centerContent, startClip, startContent, endClip, endContent };
    }

    static build(container: HTMLElement, rowContent = false): GridDom {
        const el = (tag: string, className: string): HTMLElement => {
            const node = container.ownerDocument.createElement(tag);
            node.className = className;
            return node;
        };
        const gridContainer = el('div', 'grid-container');
        const gridRoot = el('div', 'grid-interaction-root');

        // Header
        const headerWrapper = el('div', 'grid-header-wrapper');
        const header = el('div', 'grid-header');
        const headerPinnedLeft = el('div', 'grid-header-pinned-left');
        const headerViewport = el('div', 'grid-header-viewport');
        const headerContent = el('div', 'grid-header-content');
        const headerRow = el('div', 'grid-header-row');
        const headerPinnedRight = el('div', 'grid-header-pinned-right');
        const headerStartContent = el('div', 'grid-header-pinned-content');
        const headerEndContent = el('div', 'grid-header-pinned-content');
        const headerStartRow = el('div', 'grid-header-row');
        const headerEndRow = el('div', 'grid-header-row');
        headerStartContent.appendChild(headerStartRow);
        headerEndContent.appendChild(headerEndRow);
        headerPinnedLeft.appendChild(headerStartContent);
        headerPinnedRight.appendChild(headerEndContent);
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
        // The root owns composite navigation, including browsers' implicit scroll-container stops.
        bodyViewport.tabIndex = -1;
        bodyViewport.setAttribute('role', 'rowgroup');
        const bodyContent = el('div', 'grid-body-content');
        const bodyCenterContent = el('div', 'grid-body-center-content');
        bodyContent.appendChild(bodyCenterContent);
        const bodyRowContent = rowContent ? el('div', 'grid-row-content-layer') : undefined;
        if (bodyRowContent) bodyContent.appendChild(bodyRowContent);
        const bodyPinnedRight = el('div', 'grid-body-pinned-right');
        const bodyPinnedStartContent = el('div', 'grid-body-pinned-content');
        const bodyPinnedEndContent = el('div', 'grid-body-pinned-content');
        bodyPinnedLeft.appendChild(bodyPinnedStartContent);
        bodyPinnedRight.appendChild(bodyPinnedEndContent);
        bodyViewport.appendChild(bodyContent);
        body.appendChild(bodyPinnedLeft);
        body.appendChild(bodyViewport);
        body.appendChild(bodyPinnedRight);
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

        // Surface visibility is applied from committed geometry.
        headerPinnedLeft.style.display = 'none';
        headerPinnedRight.style.display = 'none';
        bodyPinnedLeft.style.display = 'none';
        bodyPinnedRight.style.display = 'none';

        gridRoot.appendChild(headerWrapper);
        gridRoot.appendChild(bodyWrapper);
        gridContainer.appendChild(gridRoot);
        gridContainer.appendChild(footerWrapper);
        gridContainer.appendChild(overlayWrapper);
        container.appendChild(gridContainer);

        return {
            gridContainer,
            gridRoot,
            header,
            headerViewport,
            headerContent,
            headerRow,
            headerPinnedStart: headerPinnedLeft,
            headerPinnedEnd: headerPinnedRight,
            headerStartRow,
            headerEndRow,
            headerStartContent,
            headerEndContent,
            bodyViewport,
            bodyContent,
            bodyCenterContent,
            bodyRowContent,
            bodyPinnedStart: bodyPinnedLeft,
            bodyPinnedEnd: bodyPinnedRight,
            bodyPinnedStartContent,
            bodyPinnedEndContent,
            footerWrapper,
            footer,
            overlayWrapper,
            overlayNoRows,
            overlayLoading,
        };
    }
}
