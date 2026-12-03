import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { WatchImage } from './image';

interface ImageActor {
    scope(): ActorScope;
    sessionLifetime: SessionLifetime;
}

interface ImageVisibility {
    hidden(): readonly string[];
}

interface DeferredImage {
    url: string;
    watch: WatchImage;
    actor: ActorScope;
    hidden: string;
}

interface CardImages {
    io: IntersectionObserver | null;
    pending: Map<Element, DeferredImage>;
    observe(node: HTMLImageElement, url: string, watch: WatchImage): void;
    release(root: ParentNode): void;
}

interface DataSaverNavigator extends Navigator {
    connection?: { saveData?: boolean } | null;
}

/**
 * Read the browser's current Data Saver preference when artwork starts observing.
 * @returns Whether the browser asks to defer artwork until it is visible.
 */
export function cardDataSaverEnabled(): boolean {
    return !!((navigator as DataSaverNavigator).connection && (navigator as DataSaverNavigator).connection!.saveData);
}

const SCROLL_PREFETCH_ROWS = 4;
const SCROLL_PREFETCH_CARDS_PER_ROW = 4;

/**
 * Collect up to `limit` visible rendered rows immediately after `startRow`.
 * @param startRow - The row whose card just entered the viewport.
 * @param limit - Maximum number of sibling rows to prefetch.
 * @returns Upcoming visible non-skeleton row elements in document order.
 */
function upcomingVisibleRows(startRow: Element, limit: number): Element[] {
    const parent = startRow.parentElement, container = parent?.classList.contains('mqh-slot') ? parent.parentElement : parent;
    if (!container) return [];
    const rows = Array.from(container.querySelectorAll(':scope > .mqh-row:not(.mqh-skel), :scope > .mqh-slot:not([hidden]) > .mqh-row:not(.mqh-skel)'));
    const after = rows.indexOf(startRow);
    return after < 0 ? [] : rows.slice(after + 1).filter(row => row instanceof HTMLElement && !row.hidden).slice(0, limit);
}

/**
 * Return up to `limit` leading cards from a row track without measuring layout.
 * @param row - A visible Home row section.
 * @param limit - Maximum number of leading cards to warm up.
 * @returns Leading card elements in the row's track.
 */
function rowHeadCards(row: Element, limit: number): Element[] {
    const cards: Element[] = [];
    const track = row.querySelector('.mqh-track');
    if (!track) return cards;
    for (const child of Array.from(track.children)) {
        if (!child.classList.contains('mqh-card')) continue;
        cards.push(child);
        if (cards.length >= limit) break;
    }
    return cards;
}

/**
 * Warm up leading cards across the next several visible rows in one batch.
 * @param rows - Rows intersected during the current observer delivery.
 * @param startImage - Callback that activates a pending deferred image.
 */
function prefetchRowsAhead(rows: Iterable<Element>, startImage: (image: HTMLImageElement) => void): void {
    for (const startRow of rows) {
        for (const nextRow of upcomingVisibleRows(startRow, SCROLL_PREFETCH_ROWS)) {
            for (const card of rowHeadCards(nextRow, SCROLL_PREFETCH_CARDS_PER_ROW)) {
                for (const image of Array.from(card.querySelectorAll('img'))) {
                    startImage(image);
                }
            }
        }
    }
}

/**
 * Give one runtime a shared observer for deferred card artwork.
 * @param data - The live actor owner.
 * @param visibility - The live hidden-library settings.
 * @param savesData - Read the browser's current Data Saver preference.
 * @returns The card artwork observer and release controls.
 */
export function createCardImages(data: ImageActor, visibility: ImageVisibility, savesData: () => boolean): CardImages {
    const active = new WeakMap<HTMLImageElement, () => void>();
    const pending = new Map<Element, DeferredImage>();
    const currentHidden = () => visibility.hidden().join(',');
    const start = (node: HTMLImageElement, url: string, watch: WatchImage): void => {
        const release = watch(() => { active.delete(node); });
        if (release) active.set(node, release);
        node.setAttribute('src', url);
    };
    const activate = (io: IntersectionObserver, image: HTMLImageElement, allowStart: boolean): boolean => {
        const record = pending.get(image);
        if (!record) return false;
        pending.delete(image);
        io.unobserve(image);
        image.removeAttribute('data-mqh-src');
        if (!allowStart || !image.isConnected || !data.sessionLifetime.isActive(record.actor) || (record.hidden !== currentHidden() && !image.closest('.mqh-library-root'))) return false;
        // Let the observer's margin determine when Firefox requests the image.
        image.removeAttribute('loading');
        start(image, record.url, record.watch);
        return true;
    };
    const createObserver = () => {
        const saveData = savesData();
        return new IntersectionObserver((entries, io) => {
            const rows = new Set<Element>();
            for (const entry of entries) {
                if (!entry.isIntersecting && entry.target.isConnected) continue;
                const image = entry.target as HTMLImageElement;
                if (!activate(io, image, entry.isIntersecting)) continue;
                const row = image.closest('.mqh-rows > .mqh-row, .mqh-rows > .mqh-slot > .mqh-row');
                if (row) rows.add(row);
            }
            if (!saveData && window.scrollY > 0 && rows.size) {
                prefetchRowsAhead(rows, img => { activate(io, img, true); });
            }
            if (controller.io === io && !pending.size) { io.disconnect(); controller.io = null; }
        }, { rootMargin: saveData ? '0px' : '128px 0px' });
    };
    const controller: CardImages = {
        io: null,
        pending,
        observe(node, url, watch) {
            if (!('IntersectionObserver' in window)) { start(node, url, watch); return; }
            pending.set(node, { url, watch, actor: data.scope(), hidden: currentHidden() });
            node.setAttribute('data-mqh-src', url);
            this.io ??= createObserver();
            this.io.observe(node);
        },
        release(root) {
            root.querySelectorAll('img').forEach(node => {
                active.get(node)?.();
                if (!pending.delete(node)) return;
                this.io!.unobserve(node);
                node.removeAttribute('data-mqh-src');
            });
            if (this.io && !pending.size) { this.io.disconnect(); this.io = null; }
        }
    };
    return controller;
}
