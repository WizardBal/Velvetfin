import { createDeferredJob, monotonicNow } from '../../core/scheduler';
import { norm } from '../../data/collections';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import { createPreviewContent } from './content';
import { createPreviewHolds } from './holds';
import { createPreviewLifecycle } from './lifecycle';
import { cancelPendingPreviewLookup, createPreviewOpening } from './opening';
import { fixedOrigin, positionPreview, previewHorizontalBounds } from './placement';
import { createPreviewSurfaceBindings } from './surface-bindings';

type Opening = ReturnType<typeof createPreviewOpening>;
type Lifecycle = ReturnType<typeof createPreviewLifecycle>;
type Surface = ReturnType<typeof createPreviewSurfaceBindings>;
type Holds = ReturnType<typeof createPreviewHolds>;
type Content = ReturnType<typeof createPreviewContent>;
type SurfaceOwner = ThisParameterType<Surface['attach']>;
type OpeningOwner = ThisParameterType<Opening['open']>;
type LifecycleOwner = ThisParameterType<Lifecycle['show']>;
type HoldOwner = ThisParameterType<Holds['holdForMenu']>;
type Rect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
type LabelRects = { root: NonNullable<SurfaceOwner['root']>; card: HTMLElement; node: HTMLElement; rects: Rect[]; preview: Rect };

type PreviewController = Omit<SurfaceOwner, 'card' | 'cardFor' | 'hoverCardFor' | 'touchArtworkFor' | 'labelRects' | 'menu' | 'queueHover' | 'close'> &
    OpeningOwner & LifecycleOwner & HoldOwner & Opening & Lifecycle & Surface & Holds & {
    card: HTMLElement | null;
    cardFor(target: Element | null): HTMLElement | null;
    hoverCardFor(target: Element): HTMLElement | null;
    touchArtworkFor(target: Element): HTMLElement | null;
    refreshLabelRects(): void;
    labelRects: LabelRects | null;
    queueHover(target: Element | null): void;
    pointerFrame: number | null;
    pointerFrameGeneration: number;
    touchActivate(event: MouseEvent): boolean;
    dismissTouch(): void;
    fixedOrigin: typeof fixedOrigin;
    build: Content;
};

type OpeningDeps = Parameters<typeof createPreviewOpening>[0];
type LifecycleDeps = Parameters<typeof createPreviewLifecycle>[0];
type SurfaceDeps = Parameters<typeof createPreviewSurfaceBindings>[0];
type HoldDeps = Parameters<typeof createPreviewHolds>[0];
type ContentDeps = Parameters<typeof createPreviewContent>[0];
type PreviewDependencies = OpeningDeps & Omit<LifecycleDeps, 'pop' | 'contentLifetime'> & Omit<SurfaceDeps, 'pop'> & HoldDeps & {
    content: Omit<ContentDeps, 'pop'>;
    sessionLifetime: SessionLifetime;
    parseUrl(this: void, href: string, base: string): URL;
    frame(callback: FrameRequestCallback): number;
    cancelFrame(id: number): void;
};

type TouchClick = NonNullable<SurfaceOwner['touchClick']>;

/**
 * Preserve native link handling for non-artwork, keyboard, and modified clicks.
 * @param e The original document click.
 * @param gesture The original touch gesture.
 * @returns Whether preview input may handle the click.
 */
function canActivateTouch(e: MouseEvent, gesture: TouchClick | null): gesture is TouchClick {
    return !(!gesture || e.detail === 0 || e.defaultPrevented || e.button > 0 || e.ctrlKey ||
        e.metaKey || e.shiftKey || e.altKey || monotonicNow() - gesture.at > 900);
}

/**
 * Check the native artwork link against the clicked item's exact Details URL.
 * @param card The candidate card.
 * @param link The candidate native artwork link.
 * @param deps The browser URL parsers.
 * @returns The original card if its native link qualifies.
 */
function exactTouchArtwork(card: HTMLElement, link: HTMLAnchorElement | null, deps: PreviewDependencies): HTMLElement | null {
    const scalable = link && link.parentElement;
    const action = link && link.getAttribute('data-action');
    if (!scalable || !scalable.classList.contains('cardScalable') || !card.contains(scalable) ||
        !scalable.querySelector(':scope > .cardContent > .cardImageContainer') || (action && action !== 'link')) return null;
    try {
        const url = deps.parseUrl(link.getAttribute('href')!, window.location.href);
        const parts = url.hash.split('?');
        const id = deps.searchParams(parts.slice(1).join('?')).get('id');
        return url.origin === window.location.origin && parts[0].toLowerCase() === '#/details' && id && norm(id) === norm(card.getAttribute('data-id')) ? card : null;
    } catch { return null; }
}

/**
 * Run the existing touch preview attempt while the native trusted click still owns navigation.
 * @param owner The live preview receiver.
 * @param card The eligible touch card.
 * @param gesture The original touch gesture.
 * @returns Whether the preview exists synchronously.
 */
function openTouchPreview(owner: PreviewController, card: HTMLElement, gesture: TouchClick): boolean {
    owner.cancel(); owner.close(true); owner.pointer = null;
    owner.touchReturnFocus = gesture.target.closest('button, a, [tabindex]');
    // Never wait for metadata and replay a native link after its trusted gesture.
    let shown;
    try { shown = owner.open(card, 'touch'); }
    catch (err) {
        owner.cancel(); owner.close(true);
        console.debug('[Velvetfin] touch preview unavailable', err);
    }
    if (!shown) { owner.touchReturnFocus = null; return false; }
    return true;
}

/**
 * Check the clicked card and original touch ownership before claiming navigation.
 * @param owner The live preview.
 * @param target The current click target.
 * @param gesture The original touch gesture.
 * @returns The same eligible card, if still owned by this surface.
 */
function ownedTouchCard(owner: PreviewController, target: HTMLElement, gesture: TouchClick): HTMLElement | null {
    const card = owner.touchArtworkFor(target);
    if (!card || card !== gesture.card || gesture.control || !owner.root || !owner.root.contains(card)) {
        if ((owner.touchPending || (owner.touchMode && owner.node)) && !owner.menu) { owner.cancel(); owner.close(true); }
        return null;
    }
    return card;
}

/**
 * Create the interaction methods installed on the preview owner.
 * @param deps The existing browser, artwork and preference owners.
 * @returns The exact pointer and touch operations.
 */
function previewTouch(deps: PreviewDependencies) {
    return {
        touchActivate: function (this: PreviewController, e: MouseEvent) {
            const gesture = this.touchClick;
            this.touchClick = null;
            if (!canActivateTouch(e, gesture)) return false;
            const target = e.target as HTMLElement;
            if (this.node && this.node.contains(target)) return false;
            const link = target.closest && target.closest<HTMLAnchorElement>('a[href]');
            if (link && (link.hasAttribute('download') || (link.target && link.target.toLowerCase() !== '_self'))) return false;
            const card = ownedTouchCard(this, target, gesture);
            if (!card) return false;
            if (this.touchMode && this.card === card && this.node) {
                e.preventDefault(); e.stopImmediatePropagation();
                const details = this.node.querySelector<HTMLElement>('.mqh-pop-art');
                if (details) details.click();
                return true;
            }
            if (!openTouchPreview(this, card, gesture)) return false;
            e.preventDefault(); e.stopImmediatePropagation();
            return true;
        },
        cardFor: function (this: PreviewController, target: Element | null) {
            if (!target || !target.closest) return null;
            const home = target.closest<HTMLElement>('.mqh-card[data-id]');
            if (home) return home.classList.contains('mqh-card--library') ? null : home;
            if (!deps.libraryHover.eligible(this.root)) return null;
            const card = target.closest<HTMLElement>('.card[data-id]');
            if (!card || card.closest('.withMultiSelect, .multiSelectActive, .selectionPanel')) return null;
            return ['Movie', 'Series', 'Season', 'Episode', 'Video', 'Trailer', 'MusicVideo'].indexOf(card.getAttribute('data-type')!) !== -1 ? card : null;
        },
        touchArtworkFor: function (this: PreviewController, target: Element) {
            const card = this.cardFor(target);
            if (!card || !target.closest || target.closest('.cardText, .cardFooter, .mqh-meta-line')) return null;
            const artwork = target.closest('.mqh-hit, .cardImageContainer');
            if (artwork && card.contains(artwork)) return card;
            // Some Jellyfin cards place their native artwork link above a separate
            // image element instead of putting the image class on the link itthis.
            const link = target.closest<HTMLAnchorElement>('a[href]');
            return exactTouchArtwork(card, link, deps);
        },
        touchKeydown: function (this: PreviewController, e: KeyboardEvent) {
            if (e.key !== 'Escape' || this.menu || !(this.touchPending || (this.touchMode && this.node))) return;
            e.preventDefault(); e.stopPropagation(); this.dismissTouch();
        },
        dismissTouch: function (this: PreviewController) {
            const returnFocus = this.touchReturnFocus as HTMLElement | null;
            this.cancel(); this.close(true);
            this.touchReturnFocus = null;
            if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus({ preventScroll: true });
        }
    };
}

/**
 * Own pointer lookup and label geometry for the mounted preview.
 * @param deps Live frame adapters.
 * @returns The pointer methods installed on Pop.
 */
function previewPointer(deps: PreviewDependencies) {
    return {
        hoverCardFor: function (this: PreviewController, target: Element) {
            const card = this.cardFor(target);
            if (!card) return null;
            const label = target.closest('.cardText, .cardFooter, .mqh-meta-line');
            return label && card.contains(label) ? null : card;
        },

        cancelPointerFrame: function (this: PreviewController) {
            this.pointerFrameGeneration++;
            if (this.pointerFrame !== null) deps.cancelFrame(this.pointerFrame);
            this.pointerFrame = null;
        },

        queuePointerFrame: function (this: PreviewController) {
            if (this.pointerFrame !== null || !this.node) return;
            const node = this.node, card = this.card, root = this.root;
            const generation = this.pointerFrameGeneration;
            this.pointerFrame = deps.frame(() => {
                if (generation !== this.pointerFrameGeneration) return;
                this.pointerFrame = null;
                if (this.node !== node || this.card !== card || this.root !== root || !node.isConnected ||
                    !root || !root.isConnected || !this.pointer) return;
                this.refreshLabelRects();
                if (this.labelAtPoint(this.pointer.x, this.pointer.y)) {
                    this.cancel(); this.close(true);
                }
            });
        },

        refreshLabelRects: function (this: PreviewController) {
            const node = this.node, card = this.card, root = this.root;
            if (!node || !card || !card.isConnected || !root || !root.isConnected) { this.labelRects = null; return; }
            const rects = Array.from(card.querySelectorAll('.cardText, .cardFooter, .mqh-meta-line')).map(function (label) {
                const rect = label.getBoundingClientRect(), style = getComputedStyle(label);
                return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' ?
                    { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : null;
            }).filter(rect => rect !== null);
            const box = node.getBoundingClientRect();
            this.labelRects = { node: node, card: card, root: root, rects: rects, preview: { left: box.left, right: box.right, top: box.top, bottom: box.bottom } };
        },

        labelAtPoint: function (this: PreviewController, x: number, y: number) {
            const cache = this.labelRects, inside = function (rect: Rect) { return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom; };
            // The enlarged card covers its own title; moving down to its buttons must not close it.
            return !!(cache && cache.node === this.node && cache.card === this.card && cache.root === this.root &&
                !inside(cache.preview) && cache.rects.some(inside));
        }
    };
}

/**
 * Schedule hover dwell and closure on the current Pop receiver.
 * @param deps The live pointer preference.
 * @returns Hover scheduling methods installed on Pop.
 */
function previewHover(deps: PreviewDependencies) {
    return {
        cancel: function (this: PreviewController) {
            this.touchPending = false;
            cancelPendingPreviewLookup(this);
            this.timer?.finish();
            this.timer = null;
            this.pendingCard = null;
        },
        queueHover: function (this: PreviewController, target: Element | null) {
            if (this.menu || this.scrolling || this.pressing || !deps.finePointer.matches || document.hidden) return;
            if (this.node && this.node.contains(target)) { this.cancel(); this.cancelClose(); return; }
            if (!target || !this.root || !this.root.isConnected || !this.root.contains(target)) { this.cancel(); return; }
            const card = this.hoverCardFor(target);
            if (!card) {
                this.cancel();
                if (this.node) this.scheduleClose();
                return;
            }
            if (card === this.card && this.node) { this.cancel(); this.cancelClose(); return; }
            if (card === this.pendingCard) return;
            this.cancel();
            this.pendingCard = card;
            const job = createDeferredJob();
            this.timer = job;
            job.schedule(480, () => {
                this.cancel();
                if (this.menu || this.scrolling || this.pressing || document.hidden || !this.pointer || !this.root || !this.root.isConnected) return;
                const hit = document.elementFromPoint(this.pointer.x, this.pointer.y);
                // Re-check after the dwell: a row, dialog or page may have moved under the stationary pointer.
                if (hit && this.root.contains(hit) && this.hoverCardFor(hit) === card) this.open(card);
            });
        },

        /** Scrolling moves cards under a stationary pointer without necessarily emitting pointerover. */
        resumeHover: function (this: PreviewController) {
            if (!this.pointer || this.menu || this.scrolling || !deps.finePointer.matches || document.hidden) return;
            this.queueHover(document.elementFromPoint(this.pointer.x, this.pointer.y));
        },

        cancelClose: function (this: PreviewController) {
            this.closeJob?.finish();
            this.closeJob = null;
        },

        scheduleClose: function (this: PreviewController) {
            if (this.menu || this.closeJob) return;
            const job = createDeferredJob();
            job.schedule(120, () => { this.close(); });
            this.closeJob = job;
        },
    };
}

/**
 * Create the one mutable Pop owner while keeping delayed callbacks on that receiver.
 * @param deps Live preview collaborators and native navigation adapters.
 * @returns Pop with its existing root and action methods.
 */
export function createPreviewController(deps: PreviewDependencies): PreviewController {
    const { libraryHover, userState, data, items } = deps;
    const getPop = function () { return pop; };
    const opening = createPreviewOpening({ libraryHover, userState, data, items, sessionLifetime: deps.sessionLifetime,
        // These adapters are runtime functions without their own receiver.
        // eslint-disable-next-line @typescript-eslint/unbound-method
        userId: deps.userId, api: deps.api, remember: deps.remember });
    const lifecycle = createPreviewLifecycle({ libraryHover, reducedMotion: deps.reducedMotion, pop: getPop, searchParams: deps.searchParams,
        contentLifetime: () => createViewLifetime(deps.sessionLifetime.adopt(data.scope()).signal) });
    const surface = createPreviewSurfaceBindings({ finePointer: deps.finePointer, pop: getPop });
    const holds = createPreviewHolds({ browse: deps.browse, data });
    const build = createPreviewContent({ ...deps.content, pop: getPop });
    const pop: PreviewController = {
        timer: null, closeJob: null, node: null, card: null, _root: null,
        get root() { return this._root; },
        set root(value) { this.transition(value); },
        menu: null, pointer: null, labelRects: null, pointerFrame: null, pointerFrameGeneration: 0, pendingLookup: null,
        hoverResumeJob: null, leavingPreviews: new Set(), pendingCard: null, scrolling: false, scrollTimer: null, navigationTimer: null,
        touchGesture: null, touchClick: null, touchMode: false, touchPending: false, pressing: null,
        fixedOrigin, previewHorizontalBounds, positionPreview, build,
        ...opening, ...lifecycle, ...surface, ...previewTouch(deps), ...previewPointer(deps), ...previewHover(deps), ...holds
    };
    return pop;
}
