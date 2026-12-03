import { bindDragScroll, hasHorizontalOverflow } from '../../core/drag-scroll';
import type { el as makeElement } from '../../core/dom';
import type { icon as iconFactory } from '../../icons/icons';
import type { MediaSource, MediaStream } from '../../media/specs';

export interface DossierPerson { Id?: string | null; Name?: string | null; Type?: string | null }
export interface DossierStudio { Name?: string | null }
export type DossierStream = MediaStream & { Language?: string | null };

export interface DossierItem {
    Type?: string;
    ServerId?: string | null;
    Genres?: readonly unknown[] | null;
    People?: readonly DossierPerson[] | null;
    Studios?: readonly DossierStudio[] | null;
    MediaSources?: readonly MediaSource[] | null;
}

type ElementFactory = typeof makeElement;
type IconFactory = typeof iconFactory;

const cleanTitle = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return trimmed.toLowerCase().endsWith(' - default') ? trimmed.slice(0, -10).trim() : trimmed;
};

/**
 * Build clickable Person anchors (or plain spans when idless) for Directors and Writers.
 * @param people The item's credit entries.
 * @param role The credit role to filter (`Director` or `Writer`).
 * @param serverId Verified server identifier for routing Person links.
 * @param makeEl Velvetfin's DOM element builder.
 * @returns Inline nodes ready to append into a dossier value container.
 */
function buildCreditNodes(
    people: readonly DossierPerson[],
    role: string,
    serverId: string,
    makeEl: ElementFactory
): Array<Node | string> {
    const matched = people.filter(person => person.Type === role && typeof person.Name === 'string' && Boolean(person.Name.trim())).slice(0, 3);
    const nodes: Array<Node | string> = [];
    matched.forEach((person, index) => {
        if (index) nodes.push(', ');
        const name = String(person.Name).trim();
        const id = typeof person.Id === 'string' && person.Id ? person.Id : '';
        if (!id) {
            nodes.push(makeEl('span', { text: name }));
            return;
        }
        nodes.push(makeEl('a', {
            class: 'button-link itemAction mq-detail-person',
            href: '#',
            'data-action': 'link',
            'data-type': 'Person',
            'data-id': id,
            'data-isfolder': 'false',
            ...(serverId ? { 'data-serverid': serverId } : {}),
            text: name
        }));
    });
    return nodes;
}

/**
 * Summarize the primary video/audio stream titles and distinct subtitle languages.
 * @param item The active media item.
 * @returns Formatted stream and subtitle strings.
 */
function summarizeStreams(item: DossierItem): { stream: string; subtitles: string } {
    const firstSource = item.MediaSources?.[0];
    const streams: readonly DossierStream[] = firstSource?.MediaStreams ?? [];
    const video = cleanTitle(streams.find(stream => stream.Type === 'Video')?.DisplayTitle);
    const audio = cleanTitle(streams.find(stream => stream.Type === 'Audio')?.DisplayTitle);
    const seen = new Set<string>();
    const langs: string[] = [];
    for (const stream of streams) {
        if (stream.Type !== 'Subtitle') continue;
        const label = (typeof stream.Language === 'string' ? stream.Language.trim() : '') || cleanTitle(stream.DisplayTitle);
        const key = label.toLowerCase();
        if (label && !seen.has(key)) {
            seen.add(key);
            langs.push(label);
        }
    }
    const extra = langs.length > 3 ? ' +' + String(langs.length - 3) : '';
    return {
        stream: [video, audio].filter(Boolean).join(' \u00B7 '),
        subtitles: langs.slice(0, 3).join(' \u00B7 ') + extra
    };
}

/**
 * Construct a single label/value row inside the Studio Dossier card.
 * @param makeEl Velvetfin's DOM element builder.
 * @param label Short row heading (`Directed by`, `Stream`, etc.).
 * @param content Text or anchor nodes for the value column.
 * @returns The constructed row wrapper.
 */
function createDossierRow(makeEl: ElementFactory, label: string, content: Array<Node | string>): HTMLElement {
    return makeEl(
        'div',
        { class: 'mq-detail-dossier-row' },
        makeEl('dt', { class: 'mq-detail-dossier-label', text: label }),
        makeEl('dd', { class: 'mq-detail-dossier-value' }, ...content)
    );
}

/**
 * Render up to three genre labels inside the editorial eyebrow above the title.
 * @param eyebrow The eyebrow container inside `.mq-detail-intro`.
 * @param item The active media item.
 */
export function syncDetailEyebrow(eyebrow: HTMLDivElement, item: DossierItem): void {
    const source = item.Type !== 'Episode' ? (item.Genres ?? []) : [];
    const genres = source.filter((genre): genre is string => typeof genre === 'string' && Boolean(genre.trim())).slice(0, 3);
    eyebrow.textContent = genres.join(' \u00B7 ');
    eyebrow.hidden = !genres.length;
}

/**
 * Populate the right-hand frosted Studio Dossier with clickable Directors/Writers, Studio, and Stream info.
 * @param dossier The aside container mounted beside `.mq-detail-next`.
 * @param item The active media item.
 * @param makeEl Velvetfin's DOM element builder.
 */
export function syncDetailDossier(dossier: HTMLElement, item: DossierItem, makeEl: ElementFactory): void {
    const people = item.People ?? [];
    const serverId = typeof item.ServerId === 'string' && item.ServerId ? item.ServerId : '';
    const studios = (item.Studios ?? [])
        .map(studio => (typeof studio.Name === 'string' ? studio.Name.trim() : ''))
        .filter(Boolean)
        .slice(0, 2);
    const { stream, subtitles } = summarizeStreams(item);
    const directors = buildCreditNodes(people, 'Director', serverId, makeEl);
    const writers = buildCreditNodes(people, 'Writer', serverId, makeEl);
    const rows: HTMLElement[] = [];
    if (directors.length) rows.push(createDossierRow(makeEl, 'Directed by', directors));
    if (writers.length) rows.push(createDossierRow(makeEl, 'Written by', writers));
    if (studios.length) rows.push(createDossierRow(makeEl, 'Studio', [studios.join(' \u00B7 ')]));
    if (stream) rows.push(createDossierRow(makeEl, 'Stream', [stream]));
    if (subtitles) rows.push(createDossierRow(makeEl, 'Subtitles', [subtitles]));
    if (!rows.length) {
        dossier.replaceChildren();
        dossier.hidden = true;
        return;
    }
    dossier.replaceChildren(makeEl('dl', { class: 'mq-detail-dossier-list' }, ...rows));
    dossier.hidden = false;
}

/**
 * Clear inline horizontal drag transforms/transitions on moved inline sliders without
 * destroying Jellyfin's underlying emby-scroller instance (preserved for restore).
 * @param section The moved inline Cast or More Like This section.
 */
function neutralizeInlineScroller(section: Element): void {
    section.querySelectorAll<HTMLElement>('.itemsContainer, .scrollSlider').forEach(slider => {
        slider.style.transform = '';
        slider.style.transition = '';
    });
}

const inlineScrollBehavior = (): ScrollBehavior => (
    document.documentElement.classList.contains('mqh-still') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth'
);

const RAIL_OVERFLOW_PX = 8;

const observeInlineRail = (
    container: HTMLElement,
    onResize: () => void,
    onMutate: () => void,
    isCurrentLayout: () => boolean
): (() => void) => {
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
        if (!isCurrentLayout()) return;
        if (!container.isConnected) { observer?.disconnect(); return; }
        onResize();
    }) : null;
    observer?.observe(container);
    const mutations = typeof MutationObserver === 'function' ? new MutationObserver(() => {
        if (!isCurrentLayout()) return;
        if (!container.isConnected) { mutations?.disconnect(); return; }
        onMutate();
    }) : null;
    mutations?.observe(container, { childList: true });
    return () => {
        observer?.disconnect();
        mutations?.disconnect();
    };
};

/**
 * Mount Velvetfin previous/next arrows and click-and-drag scrolling onto a moved inline rail.
 * @param section The moved inline Cast or More Like This section.
 * @param make Owned DOM builder so controls vanish automatically on restore.
 * @param icon Velvetfin icon helper.
 * @param isCurrentLayout Actor ownership guard invalidating stale Details layouts.
 * @returns Sync and cleanup callbacks, or null if no items container exists.
 */
function mountInlineRail(
    section: Element,
    make: ElementFactory,
    icon: IconFactory,
    isCurrentLayout: () => boolean
): { sync: () => void; cleanup: () => void } | null {
    const container = section.querySelector<HTMLElement>('.itemsContainer');
    if (!container) return null;
    const prev = make('button', { type: 'button', class: 'mq-detail-rail-btn mq-detail-rail-btn--prev', 'aria-label': 'Scroll back', hidden: true });
    const next = make('button', { type: 'button', class: 'mq-detail-rail-btn mq-detail-rail-btn--next', 'aria-label': 'Scroll forward', hidden: true });
    prev.append(icon('left'));
    next.append(icon('right'));
    section.append(prev, next);

    const drag = bindDragScroll(container, { isolateNative: true, scrollableClass: 'mq-detail-rail-scrollable' });
    const syncControls = () => {
        const max = (container.scrollWidth || 0) - (container.clientWidth || 0);
        const overflows = hasHorizontalOverflow(container);
        drag.sync();
        if (!overflows) { prev.hidden = true; next.hidden = true; return; }
        const pos = Math.abs(container.scrollLeft || 0);
        prev.hidden = pos < RAIL_OVERFLOW_PX;
        next.hidden = pos >= max - RAIL_OVERFLOW_PX;
    };
    const sync = () => { neutralizeInlineScroller(section); syncControls(); };
    const scrollStep = (dir: -1 | 1) => {
        const rtl = getComputedStyle(container).direction === 'rtl' ? -1 : 1;
        container.scrollBy({ left: Math.max(container.clientWidth * 0.85, 200) * dir * rtl, behavior: inlineScrollBehavior() });
    };
    const onPrev = () => scrollStep(-1);
    const onNext = () => scrollStep(1);
    prev.addEventListener('click', onPrev);
    next.addEventListener('click', onNext);
    container.addEventListener('scroll', syncControls, { passive: true });
    const stopObservers = observeInlineRail(container, syncControls, sync, isCurrentLayout);
    sync();
    return {
        sync,
        cleanup: () => {
            prev.removeEventListener('click', onPrev);
            next.removeEventListener('click', onNext);
            drag.cleanup();
            container.removeEventListener('scroll', syncControls);
            stopObservers();
        }
    };
}

/**
 * Neutralize native drag scrollers on moved inline sections and bind Velvetfin rail controls.
 * @param sections Moved Cast, Guest Cast, and More Like This sections.
 * @param make Owned DOM builder tracked for clean restore.
 * @param icon Velvetfin icon helper.
 * @param isCurrentLayout Actor ownership guard invalidating stale Details layouts.
 * @returns Aggregate sync callback and cleanup callback list.
 */
export function bindInlineRails(
    sections: Element[],
    make: ElementFactory,
    icon: IconFactory,
    isCurrentLayout: () => boolean = () => true
): { syncRails: () => void; cleanups: (() => void)[] } {
    const syncers: (() => void)[] = [];
    const cleanups: (() => void)[] = [];
    try {
        for (const section of sections) {
            const mounted = mountInlineRail(section, make, icon, isCurrentLayout);
            if (!mounted) continue;
            syncers.push(mounted.sync);
            cleanups.push(mounted.cleanup);
        }
    } catch (err) {
        cleanups.forEach(cleanup => cleanup());
        throw err;
    }
    return { syncRails: () => syncers.forEach(sync => sync()), cleanups };
}
