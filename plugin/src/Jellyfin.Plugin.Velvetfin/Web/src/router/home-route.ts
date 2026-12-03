/**
 * Check that a retained Home root belongs to the visible native Home page.
 * @param root The retained Home root.
 * @returns Whether it belongs to the current visible native page.
 */
export function homeVisible(root: Element | null): boolean {
    const page = root && root.closest<HTMLElement>('#indexPage');
    return !!(page && page.isConnected && !page.classList.contains('hide') &&
        root instanceof HTMLElement && root.offsetParent !== null &&
        document.querySelector('#indexPage:not(.hide)') === page);
}
