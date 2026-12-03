const resolveAssetUrl = (file: string): string => {
    const script = document.querySelector<HTMLScriptElement>('script[src*="velvetfin.js"]');
    const src = script?.getAttribute('src');
    if (src) {
        const replaced = src.replace(/velvetfin\.js(?=[?#]|$)/, file);
        if (replaced !== src) return replaced;
    }
    return `velvetfin/${file}`;
};

/**
 * Inject an on-demand Velvetfin stylesheet once, cleaning up on error so later opens retry.
 * @param file The CSS asset filename, such as `customize.css`.
 * @param id The unique `<link>` element ID.
 */
export function ensureStylesheet(file: string, id: string): void {
    const existing = document.getElementById(id) as HTMLLinkElement | null;
    if (existing) {
        if (existing.dataset.href && !existing.hasAttribute('href')) existing.setAttribute('href', existing.dataset.href);
        existing.disabled = false;
        return;
    }
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.addEventListener('error', () => { link.remove(); }, { once: true });
    link.setAttribute('href', resolveAssetUrl(file));
    (document.head || document.documentElement).append(link);
}
