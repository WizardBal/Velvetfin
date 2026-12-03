import { el } from '../../core/dom';
import { createDeferredJob, monotonicNow } from '../../core/scheduler';
import { icon } from '../../icons/icons';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import type { ArtworkItem } from '../../media/artwork';
import type { ActorScope } from '../../storage/scope';

interface FeaturedSlide extends HTMLElement { _mqItem: ArtworkItem; _warm: () => void }
interface FavoriteControl extends HTMLElement {
    _mqActivate?: () => void;
    _mqSetLayout(className: string, showLabel: boolean): void;
}

interface FeaturedCarousel {
    root: HTMLElement | null;
    actor: ActorScope;
    items: ArtworkItem[];
    index: number;
    rotation: ReturnType<typeof createDeferredJob> | null;
    lifetime: AbortController;
    endsAt: number;
    left: number | null;
    paused: boolean;
    manualPaused: boolean;
    mouseOver: boolean;
    inView: boolean;
    waiting: boolean;
    node: HTMLElement;
    ambient: HTMLElement;
    stage: HTMLElement;
    dots: HTMLElement;
    pauseButton: HTMLButtonElement;
    dotSlot: HTMLElement;
    controls: HTMLElement;
    destroyed?: boolean;
    intersection?: IntersectionObserver;
    dotResize?: ResizeObserver | null;
    visibilityListener?: (() => void) | null;
    _warmDots?: () => void;
    onPhone: () => void;
    onVisibility: () => void;
    destroySwipe?: () => void;
    bind: () => void;
    moveFocus: (slides: HTMLCollectionOf<FeaturedSlide>, next: number) => boolean;
    go: (index: number, revealDot?: boolean) => void;
    revealDot: () => void;
    shouldPause: (focus?: EventTarget | null) => boolean;
    seconds: () => number;
    schedule: () => void;
    pause: (paused: boolean) => void;
}

interface CarouselDependencies {
    sessionLifetime: SessionLifetime;
    data: { scope: () => ActorScope };
    prefs: { motionOn: () => boolean };
    config: { heroSeconds?: number | null };
    phone: MediaQueryList;
    posterUrl: (item: ArtworkItem, width: number) => string | null;
    backdropUrl?: (item: ArtworkItem, width: number) => string | null;
}

/**
 * Update the favorites controls using the current phone layout.
 * @param owner The existing carousel instance.
 * @param deps The live runtime collaborators.
 */
function refreshFeaturedFavorites(owner: FeaturedCarousel, deps: CarouselDependencies): void {
    const phone = deps.phone.matches;
    const className = phone ? 'mqh-btn mqh-btn--glass mqh-mobile-list' : 'mqh-icon mqh-hero-fav';
    for (const slide of owner.stage.children as HTMLCollectionOf<FeaturedSlide>) {
        slide.querySelector<FavoriteControl>('.mqh-hero-fav, .mqh-mobile-list')?._mqSetLayout(className, phone);
    }
    if (!phone) owner._warmDots?.();
    owner.go(owner.index);
}

/**
 * Initialize the existing carousel instance, then observe its visibility and dots.
 * @param owner The instance allocated by the runtime constructor.
 * @param root The mounted Home owner.
 * @param deps The live runtime collaborators.
 */
function initializeFeaturedCarousel(owner: FeaturedCarousel, root: HTMLElement, deps: CarouselDependencies): void {
    owner.root = root;
    owner.actor = deps.data.scope();
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(owner.actor).signal);
    owner.items = [];
    owner.index = 0;
    owner.rotation = null;
    owner.endsAt = 0;
    owner.left = null;
    owner.paused = false;
    owner.manualPaused = false;
    owner.mouseOver = false;
    owner.inView = true;
    owner.waiting = false;
    owner.node = el('section', { class: 'mqh-hero is-loading', 'aria-roledescription': 'carousel', 'aria-label': 'Featured' });
    owner.ambient = el('div', { class: 'mqh-hero-ambient', 'aria-hidden': 'true' });
    owner.stage = el('div', { class: 'mqh-hero-stage' });
    owner.dots = el('div', { class: 'mqh-dots', role: 'tablist', 'aria-label': 'Choose a featured title' });
    owner.pauseButton = el('button', { type: 'button', class: 'mqh-hero-pause', 'aria-label': 'Pause Featured', title: 'Pause' }, icon('pause'));
    owner.dotSlot = el('div', { class: 'mqh-hero-dot-slot' }, owner.dots);
    owner.controls = el('div', { class: 'mqh-hero-controls' }, owner.dotSlot, owner.pauseButton);
    owner.node.append(owner.ambient, owner.stage, owner.controls);
    owner.bind();
    if ('IntersectionObserver' in window) {
        owner.intersection = new IntersectionObserver(entries => {
            if (owner.destroyed) return;
            owner.inView = entries.some(entry => entry.target === owner.node && entry.isIntersecting);
            owner.node.classList.toggle('is-offscreen', !owner.inView);
            owner.pause(owner.shouldPause());
        });
        owner.intersection.observe(owner.node);
    }
    owner.onPhone = () => { refreshFeaturedFavorites(owner, deps); };
    deps.phone.addEventListener('change', owner.onPhone);
    if (typeof ResizeObserver !== 'undefined') {
        owner.dotResize = new ResizeObserver(() => { if (!owner.destroyed && owner.node.isConnected) owner.revealDot(); });
        owner.dotResize.observe(owner.dots);
    }
}

/**
 * Release the carousel's active callbacks and sever its retained Home and item references.
 * @param owner The existing carousel instance.
 * @param phone The same media query used to register phone changes.
 */
function destroyFeaturedCarousel(owner: FeaturedCarousel, phone: MediaQueryList): void {
    if (owner.destroyed) return;
    owner.destroyed = true;
    owner.lifetime.abort();
    owner.rotation = null;
    if (owner.destroySwipe) owner.destroySwipe();
    if (owner.intersection) owner.intersection.disconnect();
    if (owner.dotResize) { owner.dotResize.disconnect(); owner.dotResize = null; }
    phone.removeEventListener('change', owner.onPhone);
    const ownerDocument = owner.node.ownerDocument;
    if (owner.visibilityListener) ownerDocument.removeEventListener('visibilitychange', owner.visibilityListener);
    owner.visibilityListener = null;
    ownerDocument.removeEventListener('visibilitychange', owner.onVisibility);
    owner.root = null;
    owner.items = [];
    owner._warmDots = undefined;
}

/**
 * Move focus before hiding the current slide, reverting if native focus does not move.
 * @param owner The existing carousel instance.
 * @param slides The carousel's live slides.
 * @param next The proposed selection.
 * @returns Whether the selection can proceed.
 */
function moveFeaturedFocus(owner: FeaturedCarousel, slides: HTMLCollectionOf<FeaturedSlide>, next: number): boolean {
    const current = slides[owner.index];
    if (next === owner.index || !current || !current.contains(document.activeElement)) return true;
    // The normalized index reads from a live DOM collection.
    // eslint-disable-next-line security/detect-object-injection
    const incoming = slides[next], play = incoming && incoming.querySelector<HTMLButtonElement>('.mqh-btn--play');
    if (incoming && play) {
        incoming.classList.add('is-active');
        incoming.setAttribute('aria-hidden', 'false');
        play.tabIndex = 0;
        play.focus({ preventScroll: true });
    }
    if (!current.contains(document.activeElement)) return true;
    if (incoming) { incoming.classList.remove('is-active'); incoming.setAttribute('aria-hidden', 'true'); }
    if (play) play.tabIndex = -1;
    return false;
}

/**
 * Apply the selection to one slide and its dot, warming only the selected slide.
 * @param slide The slide being updated.
 * @param dots The live collection of slide controls.
 * @param position The index of the slide and its dot.
 * @param active Whether this is the selected slide.
 */
function selectFeaturedSlide(slide: FeaturedSlide, dots: HTMLCollectionOf<HTMLElement>, position: number, active: boolean): void {
    if (active) {
        slide._warm();
        const favorite = slide.querySelector<FavoriteControl>('.mqh-hero-fav') || slide.querySelector<FavoriteControl>('.mqh-mobile-list');
        if (favorite?._mqActivate) favorite._mqActivate();
    }
    slide.classList.toggle('is-active', active);
    slide.setAttribute('aria-hidden', String(!active));
    slide.querySelectorAll('button').forEach(button => { button.tabIndex = active && !button.classList.contains('mqh-hit') ? 0 : -1; });
    // eslint-disable-next-line security/detect-object-injection
    const dot = dots[position];
    if (dot) {
        dot.classList.toggle('is-active', active);
        dot.setAttribute('aria-selected', String(active));
        dot.tabIndex = active ? 0 : -1;
    }
}

/**
 * Show an actor-owned slide and preserve the existing focus, artwork, and timer order.
 * @param owner The existing carousel instance.
 * @param index The proposed selection.
 * @param revealDot Whether the selected dot may need to scroll into view.
 * @param deps The live runtime collaborators.
 */
function goToFeaturedSlide(owner: FeaturedCarousel, index: number, revealDot: boolean, deps: CarouselDependencies): void {
    if (owner.destroyed || !deps.sessionLifetime.isActive(owner.actor)) return;
    const count = owner.items.length;
    if (!count) return;
    const next = ((index % count) + count) % count;
    const slides = owner.stage.children as HTMLCollectionOf<FeaturedSlide>;
    if (!owner.moveFocus(slides, next)) return;
    owner.index = next;
    const dots = owner.dots.children as HTMLCollectionOf<HTMLElement>;
    const focusDot = owner.dots.contains(document.activeElement);
    const restartDot = dots[owner.index] && dots[owner.index].classList.contains('is-active');
    // The collection stays live while warming and updating each slide.
    for (let position = 0; position < slides.length; position++) {
        // The loop index is bounded by the live DOM collection's length.
        // eslint-disable-next-line security/detect-object-injection
        selectFeaturedSlide(slides[position], dots, position, position === owner.index);
    }
    const dot = dots[owner.index];
    if (restartDot) {
        dot.classList.remove('is-active');
        // Read layout so reselecting the active dot restarts its fill animation.
        // eslint-disable-next-line sonarjs/void-use
        void dot.offsetWidth;
        dot.classList.add('is-active');
    }
    if (focusDot && dots[owner.index]) dots[owner.index].focus({ preventScroll: true });
    if (revealDot) owner.revealDot();
    const item = owner.items[owner.index];
    const glow = item && (deps.posterUrl(item, 200) || deps.backdropUrl?.(item, 320));
    owner.ambient.style.setProperty('--mqh-ambient', glow ? 'url("' + glow + '")' : 'none');
    const nextItem = count > 1 ? owner.items[(owner.index + 1) % count] : null;
    if (nextItem) slides[(owner.index + 1) % count]._warm();
    owner.left = null;
    owner.schedule();
}

/**
 * Keep the focused or selected dot within its own scrolling controls.
 * @param owner The existing carousel instance.
 */
function revealFeaturedDot(owner: FeaturedCarousel): void {
    const active = document.activeElement;
    const focused = owner.dots.contains(active) && active!.closest('.mqh-dot');
    const dot = focused || owner.dots.children[owner.index];
    if (!dot || owner.dots.hidden || !owner.node.isConnected) return;
    const viewport = owner.dots.getBoundingClientRect(), target = dot.getBoundingClientRect();
    if (!viewport.width) return;
    // Round outwards so a fractional distance is not rounded to zero by an engine.
    let dx = 0;
    if (target.left < viewport.left) dx = Math.floor(target.left - viewport.left);
    else if (target.right > viewport.right) dx = Math.ceil(target.right - viewport.right);
    if (dx) owner.dots.scrollBy({ left: dx, behavior: 'auto' });
}

/**
 * Pause for actual keyboard focus, pointer hover, explicit pause, or visibility.
 * @param owner The existing carousel instance.
 * @param active The effective focus target.
 * @returns Whether rotation is held.
 */
function shouldPauseFeatured(owner: FeaturedCarousel, active: EventTarget | null | undefined): boolean {
    const target = active as Element | null | undefined;
    return document.hidden || owner.manualPaused || owner.mouseOver ||
        (!!target && owner.node.contains(target) && target.matches(':focus-visible')) || !owner.inView;
}

/**
 * Wait for the foreground without scheduling more rotation timers.
 * @param owner The existing carousel instance.
 */
function waitForFeaturedDocument(owner: FeaturedCarousel): void {
    if (owner.waiting) return;
    owner.waiting = true;
    owner.visibilityListener = function onVisible() {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', onVisible);
        owner.waiting = false;
        if (owner.node.isConnected) owner.schedule();
    };
    document.addEventListener('visibilitychange', owner.visibilityListener);
}

/**
 * Schedule the existing carousel advance with the remaining time from a pause.
 * @param owner The existing carousel instance.
 */
function scheduleFeaturedRotation(owner: FeaturedCarousel): void {
    if (owner.lifetime.signal.aborted) return;
    stopFeaturedRotation(owner);
    owner.endsAt = 0;
    const secs = owner.seconds();
    owner.node.classList.toggle('is-static', !secs || owner.items.length < 2);
    owner.node.style.setProperty('--mqh-dur', (secs || 9) + 's');
    owner.node.style.setProperty('--mqh-drift', ((secs || 9) + 6) + 's');
    if (!secs || owner.items.length < 2 || owner.paused || !owner.inView || !owner.node.offsetParent) return;
    const wait = owner.left === null ? secs * 1000 : owner.left;
    owner.left = null;
    owner.endsAt = monotonicNow() + wait;
    const job = createDeferredJob(owner.lifetime.signal);
    owner.rotation = job;
    job.schedule(wait, () => {
        stopFeaturedRotation(owner);
        if (!owner.node.isConnected) return;
        if (document.hidden) { waitForFeaturedDocument(owner); return; }
        if (!owner.node.offsetParent) return;
        owner.go(owner.index + 1);
    });
}

/**
 * Retire the current countdown before a new selection or pause.
 * @param owner The existing carousel instance.
 */
function stopFeaturedRotation(owner: FeaturedCarousel): void {
    owner.rotation?.finish();
    owner.rotation = null;
}

/**
 * Freeze the countdown and progress bar together, or resume the same countdown.
 * @param owner The existing carousel instance.
 * @param on Whether rotation must pause.
 */
function pauseFeaturedRotation(owner: FeaturedCarousel, on: boolean): void {
    const held = owner.paused;
    owner.paused = on || owner.manualPaused;
    owner.node.classList.toggle('is-paused', owner.paused);
    if (owner.paused) {
        if (owner.endsAt) owner.left = Math.max(0, owner.endsAt - monotonicNow());
        owner.endsAt = 0;
        stopFeaturedRotation(owner);
        // A carousel hidden within the visible page restarts its progress.
        // A backgrounded document keeps its remaining time without a layout read.
        if (!document.hidden && !owner.node.offsetParent) owner.left = null;
    } else if (held || !owner.endsAt) owner.schedule();
}

/**
 * Bind lifecycle methods while preserving the runtime's Hero constructor and instance.
 * @param deps The live runtime collaborators.
 * @returns The methods used by the existing carousel prototype.
 */
export function createFeaturedCarousel(deps: CarouselDependencies) {
    return {
        initialize: (owner: FeaturedCarousel, root: HTMLElement) => { initializeFeaturedCarousel(owner, root, deps); },
        destroy: (owner: FeaturedCarousel) => { destroyFeaturedCarousel(owner, deps.phone); },
        shouldPause: shouldPauseFeatured,
        seconds: () => deps.prefs.motionOn() ? (deps.config.heroSeconds || 0) : 0,
        moveFocus: moveFeaturedFocus,
        go: (owner: FeaturedCarousel, index: number, revealDot = true) => { goToFeaturedSlide(owner, index, revealDot, deps); },
        revealDot: revealFeaturedDot,
        schedule: scheduleFeaturedRotation,
        pause: pauseFeaturedRotation
    };
}
