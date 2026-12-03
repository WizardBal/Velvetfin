type DomValue = string | number | boolean | bigint | symbol | null | undefined | { toString(): string };
type DomAttributes = Record<string, DomValue>;
type DomChild = DomValue | Node | DomChild[];

/**
 * Bind a click handler for the lifetime of its control surface.
 * @param button The action target.
 * @param click The click handler.
 * @param signal The optional lifetime of the surface.
 */
export function bindClick(button: HTMLElement, click: (event: MouseEvent) => void, signal?: AbortSignal): void {
    if (signal?.aborted) return;
    button.addEventListener('click', click);
    signal?.addEventListener('abort', () => { button.removeEventListener('click', click); }, { once: true });
}

/**
 * Set one supplied value through the corresponding native DOM API.
 * @param node - The element being built.
 * @param key - The attribute or shorthand name.
 * @param value - The supplied attribute, property, or listener value.
 */
function setDomAttribute(node: HTMLElement, key: string, value: DomValue): void {
    if (value === null || value === undefined || value === false) return;
    if (key === 'class') node.className = value as string;
    else if (key === 'text') node.textContent = value as string;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value as EventListener);
    else node.setAttribute(key, value === true ? '' : String(value));
}

/**
 * Create a DOM element with attributes, event handlers, and text or node children.
 * @param tag - The HTML tag to create.
 * @param attrs - Class, text, style, on* handlers, and ordinary attributes.
 * @param children - Nodes and text values, including nested arrays.
 * @returns The new HTML element.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
    tag: K, attrs?: DomAttributes | null, ...children: DomChild[]
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (attrs) Object.entries(attrs).forEach(([key, value]) => setDomAttribute(node, key, value));
    const flattened = (children as DomValue[]).flat(Infinity);
    for (const child of flattened) {
        if (child === null || child === undefined || child === false) continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
}

/**
 * Keep a scrollable surface from collapsing while its children are replaced.
 * @param node - The surface that retains the layout height.
 * @param height - The measured height in CSS pixels.
 * @returns A callback that restores the original inline declaration.
 */
export function reserveMinHeight(node: HTMLElement | null, height: number): () => void {
    if (!node || height <= 0) return function () {};
    const { style } = node;
    const value = style.getPropertyValue('min-height');
    const priority = style.getPropertyPriority('min-height');
    style.setProperty('min-height', Math.ceil(height) + 'px', priority);
    return function () {
        if (value) style.setProperty('min-height', value, priority);
        else style.removeProperty('min-height');
    };
}
