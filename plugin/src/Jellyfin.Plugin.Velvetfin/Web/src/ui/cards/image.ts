import { el } from '../../core/dom';
import type { createLogoTone } from './logo-tone';

export type WatchImage = (settled?: () => void) => (() => void) | undefined;
type ObserveImage = (image: HTMLImageElement, src: string, watch: WatchImage) => void;

/**
 * Bind image creation to the shared logo tone and deferred artwork observer.
 * @param logoTone The live logo tone controller.
 * @param observe Deferred card image registration.
 * @returns The image builder used by cards, previews, and service panels.
 */
export function createImageElement(logoTone: Pick<ReturnType<typeof createLogoTone>, 'check'>, observe: ObserveImage) {
    return function img(src: string | null | undefined, cls?: string, alt?: string, loading?: boolean | AbortSignal): HTMLImageElement | null {
        if (!src) return null;
        const deferred = loading === true, signal = typeof loading === 'object' ? loading : undefined;
        const startImmediately = !deferred && !signal?.aborted;
        const node = el('img', { class: cls, src: startImmediately ? src : null, alt: alt || '', loading: 'lazy', decoding: 'async', draggable: 'false' });
        const isLogo = /\bmqh-art-logo\b/.test(cls ?? '');
        const watch: WatchImage = settled => {
            const markLoaded = () => {
                node.classList.add('is-loaded');
                if (isLogo) logoTone.check(node);
            };
            if (node.complete && node.naturalWidth) { markLoaded(); return; }
            const release = () => {
                node.removeEventListener('load', loaded);
                node.removeEventListener('error', failed);
                signal?.removeEventListener('abort', release);
                settled?.();
            };
            const loaded = () => {
                release();
                markLoaded();
            };
            const failed = () => {
                release();
                const parent = node.parentElement;
                if (!isLogo || !parent) { node.remove(); return; }
                // Preserve the title when its logo is unavailable.
                parent.classList.remove('has-logo');
                parent.classList.add('has-text');
                node.replaceWith(el('div', { class: 'mqh-art-text', text: alt || '' }));
            };
            node.addEventListener('load', loaded, { once: true });
            node.addEventListener('error', failed, { once: true });
            signal?.addEventListener('abort', release, { once: true });
            return release;
        };
        if (deferred) observe(node, src, watch);
        else if (startImmediately) watch();
        return node;
    };
}
