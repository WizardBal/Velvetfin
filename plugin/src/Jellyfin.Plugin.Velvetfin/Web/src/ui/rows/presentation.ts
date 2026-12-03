import { el } from '../../core/dom';
import { bindDragScroll } from '../../core/drag-scroll';
import { icon } from '../../icons/icons';
import type { LazyController, LazyNode } from './lazy';

interface RowTrack extends HTMLDivElement {
    _mqResizeObserver?: ResizeObserver | null;
    _mqReleaseControls?: () => void;
}
interface RowSection extends HTMLElement { _track: RowTrack; _queueSync: () => void }
interface SkeletonSection extends HTMLElement { _track: RowTrack }
type RowSurface = LazyNode & { _mqServiceDismiss?: () => void };

interface RowItem { _tag?: string | null }
interface RowImages { release: (root: ParentNode) => void }
type MotionPreference = Pick<MediaQueryList, 'matches'>;
interface CardOptions<Item> { poster?: boolean; caption?: boolean; tagFor?: ((item: Item) => string | null) | null }
interface RowOptions<Item> extends CardOptions<Item> { minimum?: number; sub?: string | null; browse?: string | null }
interface RowPresentationDependencies<Item extends RowItem> {
    lazy: Pick<LazyController, 'release'>;
    cardImages: RowImages;
    reducedMotion: MotionPreference;
    prefs: { values?: { homeOrientation?: string | null } | null };
    openBrowse: (key: string) => void;
    frame: (callback: FrameRequestCallback) => number;
    cardWidth: (kind: string) => number;
    buildCard: (item: Item, kind: string, opts: { action: 'resume' | 'link'; poster: boolean; caption: boolean; tag: string | null; sourceWidth: number }) => HTMLElement;
    buildLibraryCard: (item: Item, width: number) => HTMLElement;
}

/**
 * Release observers, pending row loads, and controls owned by a surface.
 * @param root The surface being retired.
 * @param lazy The runtime's row loader.
 * @param cardImages The runtime's deferred image controller.
 */
function releaseRowTracks(root: RowSurface, lazy: Pick<LazyController, 'release'>, cardImages: RowImages): void {
    lazy.release(root);
    if (root._mqServiceDismiss) root._mqServiceDismiss();
    root.querySelectorAll<RowSurface>('.mqh-services, .mqh-service-row').forEach(section => { if (section._mqServiceDismiss) section._mqServiceDismiss(); });
    cardImages.release(root);
    root.querySelectorAll<HTMLButtonElement>('.mqh-row-link, .mqh-more').forEach(button => { button.onclick = null; });
    root.querySelectorAll<RowTrack>('.mqh-track').forEach(track => {
        if (track._mqResizeObserver) { track._mqResizeObserver.disconnect(); track._mqResizeObserver = null; }
        track._mqReleaseControls?.();
        delete track._mqReleaseControls;
    });
}

/**
 * Create the horizontal row track and its keyboard-reachable controls.
 * @param title The row title used to name its arrows.
 * @param reducedMotion The current browser motion preference.
 * @param frame The shared animation-frame scheduler.
 * @returns The track, its viewport, and its geometry sync methods.
 */
function createRowTrack(title: string, reducedMotion: MotionPreference, frame: RowPresentationDependencies<RowItem>['frame']) {
    const track: RowTrack = el('div', { class: 'mqh-track', role: 'list' });
    const prev = el('button', { type: 'button', class: 'mqh-arrow mqh-arrow--prev', 'aria-label': 'Show previous titles in ' + title, hidden: true }, icon('left'));
    const next = el('button', { type: 'button', class: 'mqh-arrow mqh-arrow--next', 'aria-label': 'Show next titles in ' + title }, icon('right'));
    // The arrows come first in keyboard order.
    const viewport = el('div', { class: 'mqh-viewport' }, prev, next, track);
    const page = (direction: number) => {
        const step = Math.max(track.clientWidth * 0.85, 200);
        const instant = document.documentElement.classList.contains('mqh-still') || reducedMotion.matches;
        track.scrollBy({ left: direction * step * (getComputedStyle(track).direction === 'rtl' ? -1 : 1), behavior: instant ? 'auto' : 'smooth' });
    };
    const previousPage = () => { page(-1); };
    const nextPage = () => { page(1); };
    prev.addEventListener('click', previousPage);
    next.addEventListener('click', nextPage);
    const drag = bindDragScroll(track);
    let released = false, syncFrame: number | null = null;
    const sync = () => {
        if (released) return;
        const position = Math.abs(track.scrollLeft);
        const hidePrevious = position < 8;
        const hideNext = position + track.clientWidth >= track.scrollWidth - 8;
        if (prev.hidden !== hidePrevious) prev.hidden = hidePrevious;
        if (next.hidden !== hideNext) next.hidden = hideNext;
        drag.sync();
    };
    const queueSync = () => {
        if (released || syncFrame !== null) return;
        syncFrame = frame(() => {
            syncFrame = null;
            sync();
        });
    };
    track.addEventListener('scroll', sync, { passive: true });
    track._mqReleaseControls = () => {
        released = true;
        if (syncFrame !== null) cancelAnimationFrame(syncFrame);
        syncFrame = null;
        prev.removeEventListener('click', previousPage);
        next.removeEventListener('click', nextPage);
        track.removeEventListener('scroll', sync);
        drag.cleanup();
    };
    if (typeof ResizeObserver !== 'undefined') {
        // The observer initializes the arrows after the new track's first layout.
        const observer = new ResizeObserver(([entry]) => {
            if (!track.isConnected) { observer.disconnect(); return; }
            if (entry.contentRect.width > 0) sync();
        });
        track._mqResizeObserver = observer;
        observer.observe(track);
    }
    return { viewport, track, sync, queueSync };
}

/**
 * Compute the class shared by a row and its skeleton.
 * @param key The row key.
 * @param kind The row's card kind.
 * @param homePoster The runtime's live orientation choice.
 * @returns The base row class.
 */
function rowClass(key: string, kind: string, homePoster: (kind: string) => boolean): string {
    const base = 'mqh-row mqh-row--' + kind;
    if (key !== 'continue' && homePoster(kind)) return base + ' mqh-row--poster';
    return kind === 'continue' ? base + ' mqh-row--landscape' : base;
}

/**
 * Build the loading row using the same card orientation as the final row.
 * @param key The row key.
 * @param kind The row's card kind.
 * @param homePoster The runtime's live orientation choice.
 * @returns The skeleton row and its track.
 */
function buildRowSkeleton(key: string, kind: string, homePoster: (kind: string) => boolean): SkeletonSection {
    const track: RowTrack = el('div', { class: 'mqh-track', role: 'list' });
    const style = { opacity: '0' };
    const section = el('section', { class: rowClass(key, kind, homePoster) + ' mqh-skel', 'data-row': key, 'aria-label': ' ' },
        el('header', { class: 'mqh-row-head' }, el('h2', { class: 'mqh-row-title', style }, ' ')),
        el('div', { class: 'mqh-viewport' }, track)) as SkeletonSection;
    section._track = track;
    for (let index = 0; index < 8; index++) {
        track.append(el('div', { class: 'mqh-card mqh-card--' + kind }, el('div', { class: 'mqh-art' })));
    }
    return section;
}

/**
 * Build the terminal card that opens the corresponding full feed.
 * @param browseKey The feed's route key.
 * @param title The row title.
 * @param count The optional title count.
 * @param openBrowse The runtime's Browse opener.
 * @returns The See all card.
 */
function buildMoreCard(browseKey: string, title: string, count: string | undefined, openBrowse: (key: string) => void): HTMLElement {
    const button = el('button', { type: 'button', class: 'mqh-hit mqh-more', 'aria-label': 'See all: ' + title },
        el('span', { class: 'mqh-more-icon' }, icon('right')),
        el('span', { class: 'mqh-more-label', text: 'See all' }),
        count ? el('span', { class: 'mqh-more-count', text: count }) : null);
    button.onclick = () => { openBrowse(browseKey); };
    return el('div', { class: 'mqh-card mqh-card--more', role: 'listitem' }, button);
}

/**
 * Read the artwork width once before building a batch of cards.
 * @param items The titles or libraries to render.
 * @param kind The rendered card shape.
 * @param opts The batch's artwork and label overrides.
 * @param homePoster The default Home orientation for this shape.
 * @param deps The live card factories.
 * @returns The cards in input order.
 */
function buildRowCards<Item extends RowItem>(items: Item[], kind: string, opts: CardOptions<Item> | null | undefined,
    homePoster: (kind: string) => boolean, deps: RowPresentationDependencies<Item>): HTMLElement[] {
    if (!items.length) return [];
    if (kind === 'library') {
        const width = deps.cardWidth(kind);
        return items.map(item => deps.buildLibraryCard(item, width));
    }
    const poster = kind === 'poster' || (opts?.poster ?? homePoster(kind));
    const sourceWidth = deps.cardWidth(poster ? 'poster' : kind);
    return items.map(item => deps.buildCard(item, kind, {
        action: kind === 'continue' ? 'resume' : 'link', poster, caption: !!opts?.caption, sourceWidth,
        tag: item._tag || (opts?.tagFor?.(item) ?? null)
    }));
}

/**
 * Build the row's accessible heading and optional link to its full feed.
 * @param title The row title.
 * @param sub The optional subtitle.
 * @param browseKey The feed's route key, when there is a Browse action.
 * @param openBrowse The runtime's Browse opener.
 * @returns The heading and its containing header.
 */
function buildRowHeader(title: string, sub: string | null | undefined, browseKey: string | null | undefined,
    openBrowse: (key: string) => void): HTMLElement {
    const heading = el('h2', { class: 'mqh-row-title' });
    if (browseKey) {
        const link = el('button', { type: 'button', class: 'mqh-row-link' },
            el('span', { class: 'mqh-row-title-text', text: title }), el('span', { class: 'mqh-row-more', text: 'See all' }), icon('right'));
        link.onclick = () => { openBrowse(browseKey); };
        heading.append(link);
    } else heading.textContent = title;
    return el('header', { class: 'mqh-row-head' }, heading, sub ? el('span', { class: 'mqh-row-sub', text: sub, title: sub }) : null);
}

/**
 * Make the existing reusable row helpers with live runtime dependencies.
 * @param deps The runtime's existing row, card, and Browse collaborators.
 * @returns The row presentation and disposal methods.
 */
export function createRowPresentation<Item extends RowItem>(deps: RowPresentationDependencies<Item>) {
    const releaseTracks = (root: RowSurface) => { releaseRowTracks(root, deps.lazy, deps.cardImages); };
    const buildTrack = (title: string) => createRowTrack(title, deps.reducedMotion, deps.frame);
    // Continue Watching uses landscape episode stills in either orientation.
    const homePoster = (kind: string) => kind !== 'library' && kind !== 'continue' && (!deps.prefs.values || deps.prefs.values.homeOrientation !== 'horizontal');
    const moreCard = (browseKey: string, title: string, count?: string) => buildMoreCard(browseKey, title, count, deps.openBrowse);

    const buildRow = (key: string, kind: string, title: string, sub?: string | null, browseKey?: string | null,
        anchor?: RowSurface): RowSection => {
        const layout = buildTrack(title);
        const section = (anchor ?? el('section')) as RowSection;
        section.className = rowClass(key, kind, homePoster);
        section.setAttribute('data-row', key);
        section.setAttribute('aria-label', title);
        section.append(buildRowHeader(title, sub, browseKey, deps.openBrowse), layout.viewport);
        section._queueSync = layout.queueSync;
        section._track = layout.track;
        return section;
    };

    const skeletonRow = (key: string, kind: string) => buildRowSkeleton(key, kind, homePoster);
    const cardsFor = (items: Item[], kind: string, opts?: CardOptions<Item> | null): HTMLElement[] =>
        buildRowCards(items, kind, opts, homePoster, deps);

    const fillRow = (placeholder: RowSurface, key: string, kind: string, title: string, items: Item[] | null | undefined, opts?: RowOptions<Item> | null): RowSection | null => {
        const options = opts || {}, minimum = options.minimum || 1;
        if (!placeholder.isConnected) return null;
        if (!items || items.length < minimum) {
            releaseTracks(placeholder);
            // Keep a hidden anchor for rows that can become populated on return to Home.
            if (key === 'continue' || key === 'mylist' || key === 'rewatch') {
                placeholder.replaceWith(el('section', { class: 'mqh-row mqh-row--empty', 'data-row': key, hidden: true }));
            } else placeholder.remove();
            return null;
        }
        const cards = cardsFor(items, kind, options);
        const anchor = placeholder.classList.contains('mqh-row--empty') ? placeholder : undefined;
        const row = buildRow(key, kind, title, options.sub, options.browse, anchor);
        row._track.append(...cards);
        if (options.browse) row._track.append(moreCard(options.browse, title));
        if (anchor) row.hidden = false;
        else {
            releaseTracks(placeholder);
            placeholder.replaceWith(row);
        }
        if (!row._track._mqResizeObserver) row._queueSync();
        return row;
    };

    return { releaseTracks, buildTrack, homePoster, buildRow, skeletonRow, cardsFor, moreCard, fillRow };
}
