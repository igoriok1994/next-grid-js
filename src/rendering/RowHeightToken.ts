import type { GridDensity, GridTheme } from '../types/options';

const PIXELS = /^\s*(\d+(?:\.\d+)?|\.\d+)px\s*$/;

/**
 * Reads `--next-grid-row-height` as the stylesheets give it to a grid frame in `container`.
 *
 * The grid later writes the resolved height inline on its frame, so the token is read once,
 * before that frame exists, from a short-lived probe with the frame's class, density and theme
 * classes. Returns null when the container is detached or the value is not a positive pixel
 * length (no stylesheet, an environment without computed styles, `rem`, `calc()`).
 */
export function readRowHeightToken(
    container: HTMLElement,
    density: GridDensity,
    theme: GridTheme,
): number | null {
    const view = container.ownerDocument.defaultView;
    if (!container.isConnected || !view) return null;
    const probe = container.ownerDocument.createElement('div');
    probe.className = 'grid-container';
    if (density === 'compact') probe.classList.add('next-grid-density-compact');
    if (theme !== 'auto') probe.classList.add(`next-grid-theme-${theme}`);
    probe.hidden = true;
    probe.setAttribute('aria-hidden', 'true');
    try {
        container.appendChild(probe);
        const match = PIXELS.exec(
            view.getComputedStyle(probe).getPropertyValue('--next-grid-row-height'),
        );
        const height = match ? Number(match[1]) : 0;
        return height > 0 && Number.isFinite(height) ? height : null;
    } finally {
        probe.remove();
    }
}
