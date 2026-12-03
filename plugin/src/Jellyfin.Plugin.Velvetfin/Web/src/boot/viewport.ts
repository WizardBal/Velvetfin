/**
 * Allow 200% zoom while retaining the native viewport's layout settings.
 * @param node The native viewport or another observed node.
 */
export function allowZoom(node: Node | null): void {
    const viewport = node as Element | null;
    if (!viewport || viewport.nodeType !== 1 || viewport.tagName !== 'META' || viewport.getAttribute('name') !== 'viewport') return;
    const parts = (viewport.getAttribute('content') || '').split(/[,;]/);
    const allowed = parts.filter(function (part) {
        const equals = part.indexOf('=');
        if (equals === -1) return true;
        const name = part.slice(0, equals).trim().toLowerCase();
        const value = part.slice(equals + 1).trim();
        if (name === 'user-scalable') return value.toLowerCase() !== 'no' && value !== '0';
        if (name !== 'maximum-scale') return true;
        const maximum = Number(value);
        return Number.isNaN(maximum) || maximum >= 2;
    });
    if (allowed.length !== parts.length) viewport.setAttribute('content', allowed.join(','));
}
