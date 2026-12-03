'use strict';

import { el } from './core/dom';
import { ICON_CLOSE, ICON_DOWN, provideIcons } from './icons/chunk-icons';
import { icon } from './icons/icons';
import type { ActorScope } from './storage/scope';
import type { createNativeArtwork } from './ui/cards/native-artwork';
import { createCollectionModal } from './ui/details/collection-modal';
import { createDetailsController } from './ui/details/controller';
import { arrangeDetailsLayout, restoreDetailsLayout } from './ui/details/layout';
import type { FullDetailsOwner } from './ui/details/runtime';
import { createTrackSelects } from './ui/details/track-selects';

type DetailPage = Parameters<typeof arrangeDetailsLayout<ActorScope>>[0];
type ArtworkOwner = ReturnType<typeof createNativeArtwork>;
type TrackSelectController = ReturnType<typeof createTrackSelects>;
type ChunkDependencies<Token> = Omit<Parameters<typeof createDetailsController<Token>>[0], 'current'> &
    Parameters<typeof createCollectionModal>[0] & {
        owner: FullDetailsOwner;
        tracks: TrackSelectController;
        artwork: ArtworkOwner;
    };
type ScrollInsert = ((this: HTMLElement, ...args: Parameters<HTMLElement['insertAdjacentHTML']>) => void) & { _mqScrollButtons?: true };

interface NativeScrollButtons extends Element {
    detachedCallback?(): void;
    attachedCallback?(): void;
}

const paragraphs = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|TR)$/i;
const scrollButtonMarkup = /\bis=["']emby-scrollbuttons["']/;
const scrollButtons = '[is="emby-scrollbuttons"], .emby-scrollbuttons';

const guardMovedScroller = (scroller: HTMLElement): void => {
    // Wrap Jellyfin's insertion to skip only its duplicate native button pair.
    // eslint-disable-next-line no-restricted-properties, @typescript-eslint/unbound-method
    const insert: ScrollInsert = scroller.insertAdjacentHTML;
    if (insert._mqScrollButtons) return;
    const guarded: ScrollInsert = function (this: HTMLElement, ...args) {
        const [position, markup] = args;
        if (String(position).toLowerCase() === 'beforebegin' && scrollButtonMarkup.test(String(markup))) {
            const previous: NativeScrollButtons | null = this.previousElementSibling;
            if (previous?.matches(scrollButtons)) {
                if (typeof previous.detachedCallback === 'function' && typeof previous.attachedCallback === 'function') {
                    previous.detachedCallback();
                    previous.attachedCallback();
                }
                return;
            }
        }
        return insert.apply(this, args);
    };
    guarded._mqScrollButtons = true;
    // eslint-disable-next-line no-restricted-properties
    scroller.insertAdjacentHTML = guarded;
};

const readSynopsisText = (node: Node | null): string => {
    if (!node) return '';
    if (node.nodeType === 3) return node.textContent || '';
    const tagName = String((node as Element).tagName);
    if (tagName.toUpperCase() === 'BR') return '\n';
    const children = Array.from(node.childNodes || []);
    const text = children.length ? children.map(readSynopsisText).join('') : (node.textContent || '');
    return text + (paragraphs.test(tagName) ? '\n' : '');
};

/**
 * Assemble the deferred Details page controller, track selects, layout, and collection modal using live runtime owners.
 * @param deps Shared data, artwork, history, popup, and live shell owner from `velvetfin.js`.
 * @returns The mounted Details and TrackSelects implementations.
 */
function createDetailsChunk<Token>(deps: ChunkDependencies<Token>) {
    const { history, pop, owner, tracks: trackOwner, artwork, ...controllerDeps } = deps;
    const { data, logoTone } = controllerDeps;
    // Jellyfin still owns the native selects, their data and their changes.
    const nativeTracks = createTrackSelects({ el, icon });
    const tracks = Object.assign(trackOwner, nativeTracks);
    const modal = createCollectionModal({ data, history, pop });
    const controller = createDetailsController({ ...controllerDeps, current: () => owner });
    return {
        details: {
            ...controller,
            synopsisText: readSynopsisText,
            prepareMovedScrollers(section: Element): void {
                // Reattachment requests another button pair. Keep the native instance
                // and bind it to the replacement scroll engine, including on restore.
                section.querySelectorAll<HTMLElement>('[is="emby-scroller"]').forEach(guardMovedScroller);
            },
            arrange(page: DetailPage): void {
                arrangeDetailsLayout(page, { el, icon, data, details: owner, tracks, artwork, logoTone });
            },
            ...modal,
            restore(page: DetailPage): void { restoreDetailsLayout(page, owner); }
        },
        tracks
    };
}

/** Register the Details chunk factory for on-demand and preloaded execution. */
function startDetailsChunk(): void {
    provideIcons([ICON_CLOSE, ICON_DOWN]);
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.details = createDetailsChunk;
}

startDetailsChunk();
