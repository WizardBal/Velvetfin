import { el } from '../../core/dom';
import { hasLocalTrailers, loadLocalTrailer } from '../../data/local-trailers';
import { icon } from '../../icons/icons';
import type { ArtworkItem } from '../../media/artwork';
import { duration, episodeLabel } from '../../media/playback';
import { createSpecBadge, extractMediaSpecs, type SpecItem } from '../../media/specs';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';

interface FeaturedItem extends ArtworkItem, SpecItem {
    Name?: string | null;
    ProductionYear?: number | null;
    OfficialRating?: string | null;
    ChildCount?: number | null;
    RunTimeTicks?: number | null;
    Genres?: string[] | null;
    CommunityRating?: number | null;
    Overview?: string | null;
    ParentIndexNumber?: number | null;
    IndexNumber?: number | null;
    LocalTrailerCount?: number | null;
    _kicker?: string | null;
}

interface FeaturedSlide extends HTMLElement {
    _mqItem: FeaturedItem;
    _warm: () => void;
}

interface FeaturedRoot extends HTMLElement {
    _mqhHero?: FeaturedOwner | null;
}

interface FeaturedOwner {
    actor: ActorScope;
    lifetime: AbortController;
    lineupLifetime?: AbortController;
    root: FeaturedRoot | null;
    node: HTMLElement;
    stage: HTMLElement;
    dots: HTMLElement;
    items: FeaturedItem[];
    index: number;
    destroyed?: boolean;
    _warmDots?: () => void;
    slide: (item: FeaturedItem, index: number) => FeaturedSlide;
    go: (index: number, revealDot?: boolean) => void;
}

type FeaturedArtwork = (item: FeaturedItem, width: number) => string | null;
type PlaybackSelection = ((item: FeaturedItem) => void) & { activate: () => void };

interface FeaturedDependencies {
    posterUrl: FeaturedArtwork;
    backdropUrl: FeaturedArtwork;
    logoUrl: FeaturedArtwork;
    logoTone: { check: (image: HTMLImageElement) => void };
    progress: (item: FeaturedItem) => number;
    remaining: (item: FeaturedItem) => string;
    favButton: (item: FeaturedItem, className: string, labelled: boolean, heart: boolean, defer: boolean, signal: AbortSignal) => HTMLButtonElement;
    shortcutAttrs: (item: FeaturedItem) => Record<string, string | number | boolean | null | undefined>;
    setShortcutAttrs: (node: HTMLElement, item: FeaturedItem) => void;
    phone: { matches: boolean };
    playback: { attach: (play: HTMLButtonElement, item: FeaturedItem, ready: (target: FeaturedItem) => void, defer: boolean, signal: AbortSignal) => PlaybackSelection };
    data: { sessionLifetime: SessionLifetime; nextUpFor: (id: string | undefined, signal?: AbortSignal) => Promise<FeaturedItem | null | undefined> };
    userState: { refreshOnOpen: (item: FeaturedItem) => void };
    remember: (item: FeaturedItem) => void;
}

/**
 * Build artwork with its URLs deferred until this slide is selected or next.
 * @param item The featured title.
 * @param index The position in Featured.
 * @param width The current viewport width.
 * @param deps The live presentation dependencies.
 * @returns The artwork container.
 */
function featuredArtwork(item: FeaturedItem, index: number, width: number, deps: FeaturedDependencies): HTMLElement {
    const art = el('div', { class: 'mqh-slide-art' });
    const picture = el('picture');
    const poster = deps.posterUrl(item, 520);
    if (poster) picture.append(el('source', { media: '(max-width: 699px)', 'data-mqh-srcset': poster }));
    picture.append(el('img', { 'data-mqh-src': deps.backdropUrl(item, Math.min(2560, width)), alt: '', decoding: 'async', draggable: 'false', fetchpriority: index === 0 ? 'high' : 'auto', loading: 'eager' }));
    art.append(picture);
    return art;
}

/**
 * Build a title with its artwork deferred until the slide warms.
 * @param item The featured title.
 * @param deps The live presentation dependencies.
 * @returns The slide heading.
 */
function featuredTitle(item: FeaturedItem, deps: FeaturedDependencies): HTMLHeadingElement {
    const logo = deps.logoUrl(item, 720);
    const title = el('h2', { class: 'mqh-title', 'aria-label': logo ? item.Name : null });
    // Keep the heading named while the sourceless image is decorative.
    const label = logo ? el('img', { class: 'mqh-title-logo', 'data-mqh-src': logo, alt: '', decoding: 'async' }) :
        el('span', { class: 'mqh-title-text', text: item.Name });
    title.append(label);
    return title;
}

/**
 * Follow the logo load only when its request is about to start.
 * @param logo The image being assigned a source.
 * @param item The featured title for the text fallback.
 * @param signal The Featured lineup that owns the image.
 * @param deps The live logo contrast collaborator.
 */
function observeFeaturedLogo(logo: HTMLImageElement, item: FeaturedItem, signal: AbortSignal, deps: FeaturedDependencies): void {
    const release = (): void => {
        logo.removeEventListener('load', finish);
        logo.removeEventListener('error', finish);
        signal.removeEventListener('abort', release);
    };
    const finish = (event: Event): void => {
        release();
        if (event.type === 'load') {
            logo.alt = item.Name ?? '';
            deps.logoTone.check(logo);
        }
        else logo.replaceWith(el('span', { class: 'mqh-title-text', text: item.Name }));
    };
    logo.addEventListener('load', finish);
    logo.addEventListener('error', finish);
    signal.addEventListener('abort', release, { once: true });
}

/**
 * Assemble Featured metadata in its displayed order.
 * @param item The featured title.
 * @returns The metadata container.
 */
function featuredMetadata(item: FeaturedItem): HTMLElement {
    let length = '';
    if (item.Type === 'Series' && item.ChildCount) length = item.ChildCount + (item.ChildCount === 1 ? ' season' : ' seasons');
    else if (item.Type !== 'Series' && item.RunTimeTicks) length = duration(item.RunTimeTicks);
    return el('div', { class: 'mqh-meta' },
        item.ProductionYear ? el('span', { text: String(item.ProductionYear) }) : null,
        item.OfficialRating ? el('span', { class: 'mqh-badge', text: item.OfficialRating }) : null,
        length ? el('span', { text: length }) : null,
        item.Genres && item.Genres.length ? el('span', { class: 'mqh-meta-genres', text: item.Genres.slice(0, 3).join(' · ') }) : null,
        item.CommunityRating ? el('span', { class: 'mqh-star', text: item.CommunityRating.toFixed(1) }) : null);
}

/**
 * Render technical media badges as a sibling strip outside `.mqh-meta`.
 * @param item The featured title.
 * @returns The technical badges container, or null when no specs match.
 */
function featuredSpecs(item: FeaturedItem): HTMLElement | null {
    const specs = extractMediaSpecs(item);
    return specs.length ? el('div', { class: 'mqh-specs', 'aria-label': 'Technical details' },
        specs.map(spec => createSpecBadge(document, 'mqh-spec', spec))) : null;
}

/**
 * Build the resume bar shared by the initial slide and playback updates.
 * @param item The featured title.
 * @param percent The current playback percentage.
 * @param deps The live presentation dependencies.
 * @returns The progress and remaining-time indicator.
 */
function featuredResume(item: FeaturedItem, percent: number, deps: FeaturedDependencies): HTMLElement {
    const style = { width: percent.toFixed(1) + '%' };
    return el('div', { class: 'mqh-resume' }, el('div', { class: 'mqh-bar' }, el('i', { style })), el('span', { text: deps.remaining(item) }));
}

/**
 * Bind playback changes while keeping Jellyfin's current native action attributes.
 * @param play The native play action.
 * @param item The featured title.
 * @param body The slide's text and actions.
 * @param signal The lifetime of this lineup.
 * @param deps The live presentation dependencies.
 * @returns The playback target selector with deferred activation.
 */
function bindFeaturedPlayback(play: HTMLButtonElement, item: FeaturedItem, body: HTMLElement, signal: AbortSignal, deps: FeaturedDependencies): PlaybackSelection {
    return deps.playback.attach(play, item, target => {
        deps.setShortcutAttrs(play, target);
        const value = deps.progress(target), prefix = value > 0 ? 'Resume' : 'Play';
        play.setAttribute('data-action', value > 0 ? 'resume' : 'play');
        play.removeAttribute('aria-label');
        play.querySelector<HTMLElement>('.mqh-play-label')!.textContent = target === item ? prefix : prefix + ' ' + episodeLabel(target).replace(' · ', ' ');
        if (target !== item || item.Type === 'Series') return;
        const old = body.querySelector('.mqh-resume');
        if (old) old.remove();
        if (value > 0) body.insertBefore(featuredResume(item, value, deps), body.querySelector('.mqh-actions'));
    }, true, signal);
}

/**
 * Assign the deferred thumbnail source for one switcher button.
 * @param dot The slide switcher button containing `.mqh-dot-thumb`.
 */
function warmFeaturedDot(dot: Element | undefined): void {
    const thumbImg = dot?.querySelector('.mqh-dot-thumb');
    const thumb = thumbImg?.getAttribute('data-mqh-thumb');
    if (!thumbImg || !thumb) return;
    thumbImg.setAttribute('src', thumb);
    thumbImg.removeAttribute('data-mqh-thumb');
}

/**
 * Start artwork, local trailer, and episode work once, while the slide's actor still owns it.
 * @param slide The featured slide.
 * @param item The featured title.
 * @param trailer Optional prebuilt local trailer button for this slide.
 * @param actor The actor captured when the slide was built.
 * @param signal The lifetime of this lineup.
 * @param usePlayback The native playback target selector.
 * @param deps The live presentation dependencies.
 * @returns The activation callback stored on the slide.
 */
function warmFeaturedSlide(slide: FeaturedSlide, item: FeaturedItem, trailer: HTMLButtonElement | null,
    actor: ActorScope, signal: AbortSignal, usePlayback: PlaybackSelection, deps: FeaturedDependencies): () => void {
    let warmed = false;
    return function () {
        if (warmed || signal.aborted || !deps.data.sessionLifetime.isActive(actor)) return;
        warmed = true;
        deps.userState.refreshOnOpen(item);
        usePlayback.activate();
        // Hidden slides overlap the viewport, so native lazy loading still fetches them.
        slide.querySelectorAll('[data-mqh-srcset]').forEach(node => {
            node.setAttribute('srcset', node.getAttribute('data-mqh-srcset')!);
            node.removeAttribute('data-mqh-srcset');
        });
        slide.querySelectorAll('[data-mqh-src]').forEach(node => {
            if (node.classList.contains('mqh-title-logo')) observeFeaturedLogo(node as HTMLImageElement, item, signal, deps);
            node.setAttribute('src', node.getAttribute('data-mqh-src')!);
            node.removeAttribute('data-mqh-src');
        });
        if (trailer) {
            void loadLocalTrailer(item, actor, deps.data.sessionLifetime, signal).then(found => {
                if (!found || signal.aborted || !deps.data.sessionLifetime.isActive(actor) || !slide.isConnected) return;
                deps.setShortcutAttrs(trailer, found);
                trailer.setAttribute('data-action', 'play');
                trailer.classList.add('itemAction');
                trailer.hidden = false;
                signal.addEventListener('abort', () => { trailer.classList.remove('itemAction'); }, { once: true });
            });
        }
        if (item.Type === 'Series') {
            void deps.data.nextUpFor(item.Id, signal).then(episode => {
                if (!episode || signal.aborted || !deps.data.sessionLifetime.isActive(actor)) return;
                deps.remember(episode);
                usePlayback(episode);
                if (!slide.isConnected || slide.querySelector('.mqh-specs')) return;
                const specs = featuredSpecs(episode);
                if (specs) slide.querySelector('.mqh-meta')?.after(specs);
            });
        }
    };
}

/**
 * Create a Featured slide and retain its native artwork, information and playback actions.
 * @param owner The current carousel.
 * @param item The featured title.
 * @param index The position in Featured.
 * @param deps The live presentation dependencies.
 * @returns The slide and its deferred activation entry point.
 */
function createFeaturedSlide(owner: FeaturedOwner, item: FeaturedItem, index: number, deps: FeaturedDependencies): FeaturedSlide {
    const width = window.innerWidth;
    const slide = el('article', Object.assign({ class: 'mqh-slide', 'aria-roledescription': 'slide', 'aria-label': (index + 1) + ' of ' + owner.items.length }, deps.shortcutAttrs(item))) as FeaturedSlide;
    const art = featuredArtwork(item, index, width, deps);
    const title = featuredTitle(item, deps);
    const meta = featuredMetadata(item);
    const specs = featuredSpecs(item);
    const genres = el('div', { class: 'mqh-genres' }, (item.Genres || []).slice(0, 3).map(genre => el('span', { text: genre })));
    const percent = deps.progress(item);
    const resume = percent > 0 && item.Type !== 'Series' ? featuredResume(item, percent, deps) : null;

    const play = el('button', Object.assign({ type: 'button', class: 'mqh-btn mqh-btn--play itemAction', 'data-action': percent > 0 ? 'resume' : 'play' }, deps.shortcutAttrs(item)),
        icon('play'), el('span', { class: 'mqh-play-label', text: percent > 0 ? 'Resume' : 'Play' }));
    const trailer = hasLocalTrailers(item)
        ? el('button', { type: 'button', class: 'mqh-btn mqh-btn--glass mqh-btn--trailer', hidden: true }, icon('trailer'), el('span', { text: 'Trailer' }))
        : null;
    const info = el('button', { type: 'button', class: 'mqh-btn mqh-btn--glass mqh-btn--info itemAction', 'data-action': 'link' }, icon('info'), el('span', { text: 'More Info' }));
    slide._mqItem = item;
    const signal = (owner.lineupLifetime ?? owner.lifetime).signal;
    const list = deps.favButton(item, deps.phone.matches ? 'mqh-btn mqh-btn--glass mqh-mobile-list' : 'mqh-icon mqh-hero-fav', deps.phone.matches, false, true, signal);
    const body = el('div', { class: 'mqh-slide-body' },
        item._kicker ? el('div', { class: 'mqh-kicker', text: item._kicker }) : null,
        title, meta, specs, genres,
        item.Overview ? el('p', { class: 'mqh-overview', text: item.Overview }) : null,
        resume,
        el('div', { class: 'mqh-actions' }, play, trailer, info, list));

    // The buttons handle their own actions; tapping artwork opens Details.
    const hitStyle = { position: 'absolute', borderRadius: '0', zIndex: '1' };
    const artHit = el('button', { type: 'button', class: 'mqh-hit itemAction', 'data-action': 'link', 'aria-label': 'More about ' + item.Name, tabindex: '-1', style: hitStyle });
    slide.append(art, el('div', { class: 'mqh-slide-shade' }), artHit, body);
    const usePlayback = bindFeaturedPlayback(play, item, body, signal, deps);
    slide._warm = warmFeaturedSlide(slide, item, trailer, owner.actor, signal, usePlayback, deps);
    if (index === 0) slide._warm();
    return slide;
}

/**
 * Replace the carousel's slides and navigation after Featured data settles.
 * @param owner The current carousel.
 * @param items The ordered titles to display.
 * @param deps The live presentation dependencies.
 */
function renderFeatured(owner: FeaturedOwner, items: FeaturedItem[], deps: FeaturedDependencies): void {
    if (owner.destroyed || owner.lifetime.signal.aborted) return;
    owner.lineupLifetime?.abort();
    const lineup = items.length ? createViewLifetime(owner.lifetime.signal) : undefined;
    owner.lineupLifetime = lineup;
    // A fresh strip is already at its inline start. A used strip may be scrolled.
    const revealDot = owner.dots.childElementCount > 0;
    owner.items = items;
    owner.node.classList.remove('is-loading');
    owner.stage.textContent = '';
    owner.dots.textContent = '';
    if (owner.root && owner.root._mqhHero === owner) owner.root.classList.toggle('mqh-no-hero', !items.length);
    if (!lineup) {
        owner._warmDots = undefined;
        owner.node.remove();
        return;
    }
    const navigation: [HTMLButtonElement, () => void][] = [];
    const bind = (button: HTMLButtonElement, select: () => void): HTMLButtonElement => {
        button.addEventListener('click', select);
        navigation.push([button, select]);
        return button;
    };
    lineup.signal.addEventListener('abort', () => {
        owner._warmDots = undefined;
        for (const [button, select] of navigation) button.removeEventListener('click', select);
    }, { once: true });
    const warmDots = () => {
        if (lineup.signal.aborted || !deps.data.sessionLifetime.isActive(owner.actor)) return;
        Array.from(owner.dots.children).forEach(warmFeaturedDot);
    };
    owner._warmDots = warmDots;
    items.forEach((item, index) => {
        deps.remember(item);
        const thumb = deps.backdropUrl(item, 160) || deps.posterUrl(item, 120);
        const dot = el('button', { type: 'button', class: 'mqh-dot', role: 'tab', 'aria-label': (index + 1) + ' of ' + items.length + ': ' + item.Name },
            thumb ? el('img', { class: 'mqh-dot-thumb', 'data-mqh-thumb': thumb, alt: '', decoding: 'async', draggable: 'false' }) : null);
        owner.dots.append(bind(dot, () => { owner.go(index); }));
        owner.stage.append(owner.slide(item, index));
    });
    owner.node.querySelectorAll('.mqh-hero-arrow').forEach(node => { node.remove(); });
    owner.dots.hidden = items.length < 2;
    if (items.length > 1) {
        owner.node.append(
            bind(el('button', { type: 'button', class: 'mqh-arrow mqh-arrow--prev mqh-hero-arrow', 'aria-label': 'Previous featured title' }, icon('left')),
                () => { owner.go(owner.index - 1); }),
            bind(el('button', { type: 'button', class: 'mqh-arrow mqh-arrow--next mqh-hero-arrow', 'aria-label': 'Next featured title' }, icon('right')),
                () => { owner.go(owner.index + 1); }));
    }
    owner.go(0, revealDot);
    if (!deps.phone.matches) warmDots();
}

/**
 * Bind Featured presentation to the runtime's current native helpers.
 * @param deps The live presentation dependencies.
 * @returns The rendering methods used by the existing carousel.
 */
export function createFeaturedPresentation(deps: FeaturedDependencies) {
    return {
        render: (owner: FeaturedOwner, items: FeaturedItem[]) => { renderFeatured(owner, items, deps); },
        slide: (owner: FeaturedOwner, item: FeaturedItem, index: number) => createFeaturedSlide(owner, item, index, deps)
    };
}
