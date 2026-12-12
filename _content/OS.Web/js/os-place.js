export const MARGIN = 8;

export function clampToView(value, size, viewSize) {
    return Math.min(Math.max(value, MARGIN), Math.max(viewSize - size - MARGIN, MARGIN));
}

export function placeBelowOrAbove(panel, rect, gap, belowLimit = Infinity) {
    const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--os-inset-bottom')) || 0;
    const bottom = Math.min(window.innerHeight - inset - MARGIN, belowLimit);
    const spaceBelow = bottom - rect.bottom - gap;
    const spaceAbove = rect.top - gap - MARGIN;

    panel.style.maxHeight = '';

    const natural = panel.offsetHeight;
    const openUp = natural > spaceBelow && spaceAbove > spaceBelow;
    const space = Math.max(0, openUp ? spaceAbove : spaceBelow);

    if (natural > space) {
        panel.style.maxHeight = `${space}px`;
    }

    const height = Math.min(natural, space);

    panel.style.top = openUp
        ? `${rect.top - height - gap}px`
        : `${rect.bottom + gap}px`;
}
