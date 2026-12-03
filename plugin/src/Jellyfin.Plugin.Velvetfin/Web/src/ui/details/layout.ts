import type { el } from '../../core/dom';
import type { icon } from '../../icons/icons';
import { bindInlineRails } from './dossier';

interface SectionMove {
    node: Element;
    parent: ParentNode;
    next: ChildNode | null;
}

interface CollectionEntry {
    section: Element;
    sections: Element[];
    panel: HTMLElement;
    overlay: HTMLDivElement;
    closeButton: HTMLButtonElement;
}

interface LayoutRecord<Actor> {
    actor: Actor;
    moves: SectionMove[];
    created: HTMLElement[];
    observers: MutationObserver[];
    collections: CollectionEntry[];
    railCleanups: (() => void)[];
    syncRails: () => void;
    trackCleanup?: () => void;
    restoreArtwork?: () => void;
    background?: HTMLDivElement;
    eyebrow?: HTMLDivElement;
    specs?: HTMLDivElement;
    trailerSlot?: HTMLDivElement;
    inline?: HTMLDivElement;
    dossier?: HTMLElement;
}

interface DetailPage<Actor> extends HTMLElement {
    _mqDetailActor?: Actor | null;
    _mqDetailLayout?: LayoutRecord<Actor> | null;
    _mqDetailUiId?: string;
}

interface LayoutDependencies<Actor> {
    el: typeof el;
    icon: typeof icon;
    data: { scope: () => Actor; sessionLifetime: { isActive: (actor: Actor) => boolean } };
    details: {
        page: DetailPage<Actor> | null;
        lifetime: AbortController | null;
        modal: { page: Element } | null;
        invalidate: (page: DetailPage<Actor>) => void;
        restore: (page: DetailPage<Actor>) => void;
        synopsisText: (node: Node | null) => string;
        prepareMovedScrollers: (node: Element) => void;
        openCollection: (page: DetailPage<Actor>, section: Element, opener: HTMLButtonElement) => void;
        closeModal: (restoreFocus: boolean) => void;
    };
    tracks: { mount: (tracks: Element) => () => void };
    artwork: { start: (record: LayoutRecord<Actor>, roots: Element[]) => void };
    logoTone: { background: (logo: Element, signal: AbortSignal) => void };
}

type MakeElement = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Parameters<typeof el>[1]) => HTMLElementTagNameMap[K];
type MoveSection = (node: Element | null, parent: Element) => void;

interface NativeSections {
    primary: Element;
    wrapper: Element;
    ribbon: Element;
    content: Element;
}

/**
 * Record the original parent and next sibling before moving a native section.
 * @param record The page's layout record.
 * @param details The live Details controller.
 * @returns A move operation for this layout.
 */
function sectionMover<Actor>(record: LayoutRecord<Actor>, details: LayoutDependencies<Actor>['details']): MoveSection {
    return (node, parent) => {
        if (!node?.parentNode) return;
        details.prepareMovedScrollers(node);
        record.moves.push({ node, parent: node.parentNode, next: node.nextSibling });
        parent.append(node);
    };
}

/**
 * Track the nodes Velvetfin creates so only those nodes are removed during restoration.
 * @param record The page's layout record.
 * @param createElement The runtime DOM builder.
 * @returns A builder scoped to this layout.
 */
function layoutBuilder<Actor>(record: LayoutRecord<Actor>, createElement: typeof el): MakeElement {
    return (tag, attrs) => {
        const node = createElement(tag, attrs);
        record.created.push(node);
        return node;
    };
}

/**
 * Prepare the native sections and move them into their enhanced containers.
 * @param page The current Details page.
 * @param sections The original native layout anchors.
 * @param record The page's layout record.
 * @param make A builder that records generated nodes.
 * @param move A mover that records each original position.
 * @param tracks The runtime's track controls.
 * @returns The containers used by synopsis and collection observers.
 */
function attachSections<Actor>(page: DetailPage<Actor>, sections: NativeSections, record: LayoutRecord<Actor>, make: MakeElement, move: MoveSection, tracks: LayoutDependencies<Actor>['tracks']) {
    const { primary, wrapper, ribbon, content } = sections;
    const intro = make('div', { class: 'mq-detail-intro' });
    const next = make('aside', { class: 'mq-detail-next', 'aria-label': 'Next episode' });
    const episodes = make('div', { class: 'mq-detail-episodes' });
    const extraBody = make('div', { class: 'mq-detail-extra-body' });
    const synopsis = make('div', { class: 'mq-detail-synopsis', hidden: true });
    const preview = make('p', { class: 'mq-detail-synopsis-preview' });
    const background = make('div', { class: 'mq-detail-backdrop', 'aria-hidden': 'true' });
    const eyebrow = make('div', { class: 'mq-detail-eyebrow', hidden: true });
    const specs = make('div', { class: 'mq-detail-specs', hidden: true });
    const collections = make('div', { class: 'mq-detail-collections', 'aria-label': 'Explore this title' });
    const trailerSlot = make('div', { class: 'mq-detail-trailer-slot', hidden: true });
    const lineBreak = make('div', { class: 'mq-detail-break', 'aria-hidden': 'true' });
    const dossier = make('aside', { class: 'mq-detail-dossier', 'aria-label': 'Credits and stream details', hidden: true });
    const inline = make('div', { class: 'mq-detail-inline', hidden: true });
    const inlineCast = make('div', { class: 'mq-detail-inline-cast' });
    const inlineSimilar = make('div', { class: 'mq-detail-inline-similar' });
    const storage = make('div', { class: 'mq-detail-storage mq-detail-overlay', hidden: true });
    record.background = background;
    record.eyebrow = eyebrow;
    record.specs = specs;
    record.trailerSlot = trailerSlot;
    record.inline = inline;
    record.dossier = dossier;
    page.prepend(background);
    page.append(storage);
    primary.prepend(intro);
    primary.append(next, dossier);
    wrapper.insertBefore(episodes, primary.nextSibling);
    wrapper.insertBefore(inline, episodes.nextSibling);
    inline.append(inlineCast, inlineSimilar);

    move(page.querySelector('.detailLogo'), intro);
    move(ribbon, intro);
    intro.append(specs, collections, trailerSlot, eyebrow, lineBreak);
    move(page.querySelector('.trackSelections'), intro);
    const nativeTracks = intro.querySelector('.trackSelections');
    if (nativeTracks) record.trackCleanup = tracks.mount(nativeTracks);
    move(content, intro);
    synopsis.append(preview);
    content.prepend(synopsis);
    for (const selector of ['.itemGenres', '#seriesAirTime', '.itemTags', '.itemExternalLinks', '.itemDetailsGroup']) {
        move(page.querySelector(selector), extraBody);
    }
    move(page.querySelector('.nextUpSection'), next);
    move(page.querySelector('#childrenCollapsible'), episodes);
    move(page.querySelector('#listChildrenCollapsible'), episodes);
    move(page.querySelector('.moreFromSeasonSection'), episodes);
    return { episodes, next, inline, inlineCast, inlineSimilar, extraBody, synopsis, preview, collections, storage };
}

/**
 * Follow native overview replacements and render their contents as plain text.
 * @param content The native overview's containing section.
 * @param synopsis The enhanced synopsis container.
 * @param preview The paragraph displaying the complete synopsis.
 * @param observers The observer list disconnected during restoration.
 * @param ownsLayout Whether this layout still belongs to the current actor.
 * @param readText The runtime's synopsis reader.
 */
function bindSynopsis(content: Element, synopsis: HTMLDivElement, preview: HTMLParagraphElement, observers: MutationObserver[], ownsLayout: () => boolean, readText: (node: Node | null) => string): void {
    const sync = () => {
        if (!ownsLayout()) return;
        const overview = content.querySelector('.overview');
        // Hidden native metadata styles can still affect the page.
        overview?.querySelectorAll('style').forEach(style => {
            style.replaceWith(document.createTextNode(style.textContent ?? ''));
        });
        const text = readText(overview).trim();
        preview.textContent = text;
        synopsis.hidden = !text;
    };
    const synopsisObserver = new MutationObserver(sync);
    let nativeOverview: Element | null = null;
    const bind = () => {
        const current = content.querySelector('.overview');
        if (current !== nativeOverview) {
            synopsisObserver.disconnect();
            nativeOverview = current;
            if (current) synopsisObserver.observe(current, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        }
        sync();
    };
    const containerObserver = new MutationObserver(bind);
    containerObserver.observe(content, { childList: true });
    observers.push(synopsisObserver, containerObserver);
    bind();
}

interface CollectionContext<Actor> {
    page: DetailPage<Actor>;
    record: LayoutRecord<Actor>;
    controls: HTMLDivElement;
    overlay: HTMLDivElement;
    make: MakeElement;
    deps: LayoutDependencies<Actor>;
}

/**
 * Mount the Details metadata modal control and panel inside the owned layout.
 * @param context The owned Details layout and its builders.
 * @param section The secondary metadata wrapper shown in the modal.
 * @param title The visible collection name.
 * @param kind The collection's layout style.
 * @param layoutId The page's stable ID suffix.
 */
function attachCollection<Actor>(context: CollectionContext<Actor>, section: Element, title: string, kind: string, layoutId: string): void {
    const { page, record, controls, overlay, make, deps } = context;
    const sections = [section];
    const dialogId = 'mq-detail-' + layoutId + '-' + kind;
    const button = make('button', { type: 'button', class: 'mq-detail-collection-button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': dialogId });
    const closeButton = make('button', { type: 'button', class: 'mq-detail-modal-close', 'aria-label': 'Close ' + title, title: 'Close' });
    closeButton.append(deps.icon('close'));
    const body = make('div', { class: 'mq-detail-modal-body' });
    const panel = make('section', { id: dialogId, class: 'mq-detail-modal mq-detail-modal--' + kind, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': dialogId + '-title', tabindex: '-1', hidden: true });
    panel.append(deps.el('header', { class: 'mq-detail-modal-head' }, deps.el('h2', { id: dialogId + '-title', text: title }), closeButton), body);
    overlay.append(panel);
    button.append(deps.icon('info'), title);
    button.addEventListener('click', () => deps.details.openCollection(page, section, button));
    controls.append(button);
    body.append(section);
    record.collections.push({ section, sections, panel, overlay, closeButton });
}

/**
 * Move the native layout into Velvetfin containers for the current page.
 * @param page The page receiving the enhanced layout.
 * @param deps The runtime collaborators and Details lifecycle hooks.
 */
export function arrangeDetailsLayout<Actor>(page: DetailPage<Actor>, deps: LayoutDependencies<Actor>): void {
    if (page._mqDetailLayout) return;
    const primary = page.querySelector('.detailPagePrimaryContainer');
    const wrapper = page.querySelector('.detailPageWrapperContainer');
    const ribbon = page.querySelector('.detailRibbon');
    const content = page.querySelector('.detailSectionContent');
    if (!primary || !wrapper || !ribbon || !content) return;

    const record: LayoutRecord<Actor> = { moves: [], created: [], observers: [], collections: [], railCleanups: [], syncRails: () => {}, actor: page._mqDetailActor || deps.data.scope() };
    page._mqDetailLayout = record;
    const isCurrentLayout = () => {
        if (deps.data.sessionLifetime.isActive(record.actor)) return true;
        deps.details.invalidate(page);
        return false;
    };
    const logo = page.querySelector('.detailLogo');
    if (logo) {
        const observer = new MutationObserver(() => {
            if (!isCurrentLayout()) return;
            const { page: currentPage, lifetime } = deps.details;
            if (currentPage === page && lifetime) deps.logoTone.background(logo, lifetime.signal);
        });
        observer.observe(logo, { attributes: true, attributeFilter: ['style'] });
        record.observers.push(observer);
    }
    try {
        const make = layoutBuilder(record, deps.el);
        const move = sectionMover(record, deps.details);
        const layout = attachSections(page, { primary, wrapper, ribbon, content }, record, make, move, deps.tracks);
        deps.artwork.start(record, [layout.episodes, layout.next, layout.inline, layout.storage]);
        // The suffix distinguishes DOM dialog IDs and is never a security token.
        // eslint-disable-next-line sonarjs/pseudo-random
        const layoutId = page._mqDetailUiId || (page._mqDetailUiId = Math.random().toString(36).slice(2));
        bindSynopsis(content, layout.synopsis, layout.preview, record.observers, isCurrentLayout, node => deps.details.synopsisText(node));
        const castSections = [page.querySelector('#castCollapsible'), page.querySelector('#guestCastCollapsible')].filter(Boolean) as Element[];
        for (const section of castSections) move(section, layout.inlineCast);
        const similar = page.querySelector('#similarCollapsible');
        if (similar) move(similar, layout.inlineSimilar);
        const inlineSections = similar ? [...castSections, similar] : castSections;
        const rails = bindInlineRails(inlineSections, make, deps.icon, isCurrentLayout);
        record.syncRails = rails.syncRails;
        record.railCleanups.push(...rails.cleanups);
        layout.inline.hidden = !inlineSections.length;
        const context = { page, record, controls: layout.collections, overlay: layout.storage, make, deps };
        attachCollection(context, layout.extraBody, 'Details', 'details', layoutId);
        page._mqDetailLayout = record;
        page.classList.add('mq-detail-layout');
    } catch (error) {
        deps.details.restore(page);
        page.classList.remove('mq-detail-hero', 'mq-detail-known');
        throw error;
    }
}

/**
 * Release the layout and restore the native nodes in their original order.
 * @param page The page being restored.
 * @param details The live Details controller.
 */
export function restoreDetailsLayout<Actor>(page: DetailPage<Actor>, details: LayoutDependencies<Actor>['details']): void {
    const record = page._mqDetailLayout;
    if (!record) return;
    if (details.modal?.page === page) details.closeModal(false);
    record.railCleanups.forEach(cleanup => cleanup());
    if (record.trackCleanup) record.trackCleanup();
    record.observers.forEach(observer => observer.disconnect());
    if (record.restoreArtwork) record.restoreArtwork();
    // Reverse the moves so the original sibling anchors are restored first.
    record.moves.slice().reverse().forEach(({ node, parent, next }) => {
        details.prepareMovedScrollers(node);
        parent.insertBefore(node, next?.parentNode === parent ? next : null);
    });
    record.created.slice().reverse().forEach(node => node.remove());
    page._mqDetailLayout = null;
    page.classList.remove('mq-detail-layout', 'mq-detail-episode');
}
