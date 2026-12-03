import { allowZoom } from './viewport';

const viewportSelector = 'meta[name="viewport"]';

const isJellyfinTheme = (node: Element | undefined, ownLink: HTMLElement): boolean => {
    if (!node || node.tagName !== 'LINK' || node === ownLink) return false;
    const href = node.getAttribute('href') || '';
    return /(^|\/)themes\/[^/]+\/theme\.css/.test(href);
};

const placeTheme = (link: HTMLElement): void => {
    // Re-attach first if Jellyfin removed the stylesheet beside it.
    if (!link.isConnected) document.head.appendChild(link);
    const themes = document.querySelectorAll('link[rel="stylesheet"][href*="themes/"]');
    let last: Element | null = null;
    themes.forEach(theme => {
        if (isJellyfinTheme(theme, link)) last = theme;
    });
    moveAfterTheme(link, last);
};

const moveAfterTheme = (link: HTMLElement, last: Element | null): void => {
    if (last && last.nextElementSibling !== link && last.parentNode) {
        last.parentNode.insertBefore(link, last.nextSibling);
    }
};

const relaxHeadViewports = (records: MutationRecord[]): void => {
    // The native photo viewer also rewrites existing viewport settings.
    records.forEach(record => {
        if (record.type === 'attributes') allowZoom(record.target);
        record.addedNodes.forEach(node => {
            allowZoom(node);
            const element = node as Element;
            if (element.nodeType === 1 && element.querySelectorAll) element.querySelectorAll(viewportSelector).forEach(allowZoom);
        });
    });
};

const addedLink = (records: MutationRecord[]): boolean => {
    for (const record of records) {
        const linkFound = Array.prototype.some.call(record.addedNodes, (node: Node) => {
            const element = node as Element;
            return element.nodeType === 1 && (element.tagName === 'LINK' || element.querySelector && element.querySelector('link'));
        });
        if (linkFound) return true;
    }
    return false;
};

/**
 * Place the look beside Jellyfin's active theme and observe changes confined to the head.
 * @param link The owned look link, when supplied by the server.
 * @param gate The shared boot and runtime theme gate.
 */
export function startBootHead(link: HTMLElement | null, gate: { place?: () => void } | null): void {
    const details = document.getElementById('velvetfin-details');
    const place = (): void => {
        placeTheme(link!);
        if (details) moveAfterTheme(details, link);
    };
    const start = (): void => {
        if (gate) { gate.place = place; place(); }
        document.querySelectorAll(viewportSelector).forEach(allowZoom);
        new MutationObserver(records => {
            relaxHeadViewports(records);
            if (!link) return;
            if (!link.isConnected || addedLink(records)) place();
        }).observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['content'] });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
}
