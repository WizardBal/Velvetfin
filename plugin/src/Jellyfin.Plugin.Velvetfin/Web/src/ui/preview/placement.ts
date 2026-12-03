interface Point {
    left: number;
    top: number;
}

interface HorizontalBounds {
    left: number;
    right: number;
}

interface PlacementOwner {
    root: HTMLElement | null;
    node: HTMLElement | null;
    card: HTMLElement | null;
    fixedOrigin(host: HTMLElement): Point;
    previewHorizontalBounds(root: HTMLElement, native: boolean): HorizontalBounds;
    refreshLabelRects(): void;
}

interface SourcePlacement {
    art: Element;
    rect: DOMRect;
    portrait: boolean;
    width: number;
}

const artFor = (card: HTMLElement, native: boolean): Element =>
    card.querySelector(native ? '.cardImageContainer' : '.mqh-art') || card;

const localOrigin = (element: HTMLElement, rect: DOMRect): Point => ({
    left: rect.left + (element.clientLeft || 0) - (element.scrollLeft || 0),
    top: rect.top + (element.clientTop || 0) - (element.scrollTop || 0)
});

const clipsHorizontally = (style: CSSStyleDeclaration): boolean =>
    ['hidden', 'clip', 'scroll', 'auto'].includes(style.overflowX);

const containsFixedDescendants = (style: CSSStyleDeclaration): boolean =>
    [style.transform, style.perspective, style.filter].some(value => value && value !== 'none') ||
    /layout|paint|strict|content/.test(style.contain || '') || /transform|perspective|filter/.test(style.willChange || '');

/**
 * Measure the containing block for native fixed previews.
 * @param host The existing native card container.
 * @returns The fixed origin, in viewport coordinates.
 */
export function fixedOrigin(host: HTMLElement): Point {
    // Jellyfin's animated view can contain fixed descendants through CSS layout containment.
    for (let parent: HTMLElement | null = host; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (containsFixedDescendants(getComputedStyle(parent))) return localOrigin(parent, parent.getBoundingClientRect());
    }
    return { left: 0, top: 0 };
}

/**
 * Measure the horizontal surface available to a preview.
 * @param root The active preview surface.
 * @param native Whether the preview is fixed in a native library.
 * @returns The viewport intersected with the Home clipping ancestors.
 */
export function previewHorizontalBounds(root: HTMLElement, native: boolean): HorizontalBounds {
    let left = 0, right = window.innerWidth;
    if (native) return { left, right };
    for (let parent: HTMLElement | null = root; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (!clipsHorizontally(getComputedStyle(parent))) continue;
        const edge = parent.getBoundingClientRect().left + (parent.clientLeft || 0);
        left = Math.max(left, edge);
        right = Math.min(right, edge + parent.clientWidth);
    }
    return { left, right: Math.max(left, right) };
}

/**
 * Size a preview from its source artwork and current clipping bounds.
 * @param card The connected source card.
 * @param root The active preview surface.
 * @param native Whether the card is rendered by Jellyfin.
 * @param measureBounds The active owner's bounds method.
 * @returns Placement inputs, null for a clipped surface, or undefined for offscreen artwork.
 */
export function measurePreviewSource(card: HTMLElement, root: HTMLElement, native: boolean,
    measureBounds: (root: HTMLElement, native: boolean) => HorizontalBounds): SourcePlacement | null | undefined {
    const art = artFor(card, native), rect = art.getBoundingClientRect();
    if (rect.right < 0 || rect.left > window.innerWidth) return;
    const portrait = !native && !!card.closest('.mqh-row--poster, .mqh-grid--poster');
    let preferred = Math.round(Math.min(Math.max(rect.width * 1.5, 330), Math.max(rect.width * 1.25, 560)));
    if (native || portrait) {
        const maxArtHeight = Math.max(240, window.innerHeight - 260);
        const heightFit = Math.round(maxArtHeight * 2 / 3);
        const compact = Math.min(Math.max(rect.width * 1.25, 280), Math.max(rect.width * 1.12, 310));
        preferred = Math.round(Math.min(preferred, Math.max(rect.width + 20, Math.min(compact, heightFit))));
    }
    const bounds = measureBounds(root, native), available = bounds.right - bounds.left;
    if (available <= 0) return null;
    const margin = Math.min(8, available / 2);
    const width = Math.min(preferred, Math.max(1, available - 2 * margin));
    return { art, rect, portrait, width };
}

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, max));

/**
 * Position the complete unscaled preview in the visible viewport.
 * @param node The mounted preview.
 * @param card The source card.
 * @param host The preview's containing element.
 * @param native Whether the preview is fixed in a native library.
 * @param width The chosen preview width.
 */
export function positionPreview(this: PlacementOwner, node: HTMLElement, card: HTMLElement, host: HTMLElement,
    native: boolean, width: number): void {
    if (!node.isConnected || !card.isConnected || !this.root || !this.root.contains(card)) return;
    const root = this.root, rootRect = root.getBoundingClientRect();
    const origin = native ? this.fixedOrigin(host) : localOrigin(root, rootRect);
    const rect = artFor(card, native).getBoundingClientRect();
    const bounds = this.previewHorizontalBounds(root, native);
    const marginX = Math.min(8, Math.max(0, (bounds.right - bounds.left) / 2));
    const marginY = Math.min(8, Math.max(0, window.innerHeight / 2));
    node.style.maxHeight = Math.max(0, window.innerHeight - 2 * marginY) + 'px';
    node.style.overflowY = 'auto';
    const side = parseFloat(getComputedStyle(root).getPropertyValue('--mqh-side')) || 24;
    const rootLeft = native ? 0 : rootRect.left;
    const rootWidth = native ? window.innerWidth : rootRect.width;
    const portrait = node.classList.contains('mqh-pop--portrait');
    const center = rect.left + rect.width / 2;
    const insideRoot = clamp(center - width / 2, rootLeft + side * 0.5, rootLeft + rootWidth - width - side * 0.5);
    const left = clamp(insideRoot, bounds.left + marginX, bounds.right - width - marginX);
    const artHeight = width * (native || portrait ? 3 / 2 : 9 / 16);
    const desiredTop = rect.top + rect.height / 2 - artHeight / 2;
    const top = clamp(desiredTop, marginY, window.innerHeight - node.offsetHeight - marginY);
    node.style.left = (left - origin.left) + 'px';
    node.style.top = (top - origin.top) + 'px';
    // An origin inside the final box keeps the scale-in animation within it.
    const originX = Math.max(0, Math.min(width, center - left));
    node.style.setProperty('--pop-origin', originX + 'px ' + Math.min(artHeight / 2, node.offsetHeight) + 'px');
    if (this.node === node && this.card === card) this.refreshLabelRects();
}
