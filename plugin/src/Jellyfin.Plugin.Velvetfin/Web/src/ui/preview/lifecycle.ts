import { bindClick, el } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { icon } from '../../icons/icons';
import { measurePreviewSource } from './placement';

interface PreviewDisplayItem { Type?: string; Overview?: string | null; Genres?: string[] }

interface PreviewPlacement { card: HTMLElement; host: HTMLElement; native: boolean; width: number }
export interface PreviewNode extends HTMLElement {
    _mqEntryPress?: { id: number; release: ReturnType<typeof createDeferredJob> } | false | null;
    _mqFinishEntry?: () => void;
    _mqSourceArt?: Element;
    _mqPlacement?: PreviewPlacement;
    _mqContentLifetime?: AbortController;
    _mqNativeMetadataLifetime?: AbortController;
    _mqAttachTrailer?: (item: PreviewDisplayItem) => void;
    _mqUpdateSpecs?: (item: PreviewDisplayItem) => void;
}
interface WatchedButton extends HTMLElement { _mqPaint(): void }

/**
 * Retire the fallback for a consumed or cancelled preview entry press.
 * @param node The preview that owned the press.
 * @param value The cleared press marker.
 */
export function clearPreviewEntryPress(node: PreviewNode | null, value: null | false = null): void {
    if (!node) return;
    if (node._mqEntryPress) node._mqEntryPress.release.finish();
    node._mqEntryPress = value;
}

interface PreviewMountOwner {
    root: HTMLElement | null;
    card: HTMLElement | null;
    node: PreviewNode | null;
    menu: { cleanup(): void } | null;
    timer: ReturnType<typeof createDeferredJob> | null;
    navigationTimer: ReturnType<typeof createDeferredJob> | null;
    leavingPreviews: Set<() => void>;
    labelRects: unknown;
    touchPending: boolean;
    touchMode: boolean;
    pageKey(): string;
    watchNavigation(): void;
    close(immediate?: boolean): void;
    cancel(): void;
    cancelClose(): void;
    cancelPointerFrame(): void;
    scheduleClose(): void;
    build(item: PreviewDisplayItem, source: HTMLElement | null, portrait: boolean, signal?: AbortSignal): PreviewNode;
    previewHorizontalBounds(root: HTMLElement, native: boolean): { left: number; right: number };
    positionPreview(node: PreviewNode, card: HTMLElement, host: HTMLElement, native: boolean, width: number): void;
}

interface PreviewMountDependencies {
    libraryHover: { eligible(root: HTMLElement): boolean; host(card: HTMLElement): HTMLElement | null };
    reducedMotion: { matches: boolean };
    pop(this: void): { node: PreviewNode | null; touchClick: unknown; cancel(): void; close(immediate: boolean): void; dismissTouch(): void };
    searchParams(this: void, query: string): URLSearchParams;
    contentLifetime(this: void): AbortController;
}

const previewPageKey = (searchParams: PreviewMountDependencies['searchParams']): string => {
    const parts = (location.hash || '').split('?');
    const params = searchParams(parts.slice(1).join('?'));
    // Native dialogs can omit the feed key while Browse owns navigation.
    params.delete('mq');
    return (location.pathname || '') + (location.search || '') + parts[0] + '?' + params.toString();
};

/**
 * Close the mounted preview when its owning surface leaves the current page.
 * @param owner The live Pop controller.
 */
function watchPreviewNavigation(owner: PreviewMountOwner): void {
    owner.navigationTimer?.finish();
    const job = createDeferredJob();
    owner.navigationTimer = job;
    const key = owner.pageKey();
    const check = () => {
        if (!owner.node) {
            job.finish();
            owner.navigationTimer = null;
            return;
        }
        const page = owner.root && owner.root.closest('.page');
        if (!owner.node.isConnected || key !== owner.pageKey() || !owner.root || !owner.root.isConnected || (page && page.classList.contains('hide'))) {
            owner.cancel(); owner.close(true); return;
        }
        job.schedule(100, check);
    };
    job.schedule(100, check);
}

/**
 * Keep the source click when a mouse press started during the entry animation.
 * @param node The entering preview.
 * @param card The source card.
 * @param native Whether the source artwork is native Jellyfin.
 * @param getPop The runtime Pop singleton for entry clicks.
 * @param signal The preview lifetime.
 */
function bindPreviewEntry(node: PreviewNode, card: HTMLElement, native: boolean, getPop: PreviewMountDependencies['pop'], signal: AbortSignal): void {
    node.classList.add('is-entering');
    const deadline = createDeferredJob(signal);
    const entered = (event?: AnimationEvent) => {
        if (event && event.target !== node) return;
        deadline.finish();
        node.removeEventListener('animationend', entered);
        node._mqFinishEntry = undefined;
        node.classList.remove('is-entering');
    };
    node._mqFinishEntry = entered;
    node.addEventListener('animationend', entered);
    deadline.schedule(260, entered);
    const beginPress = (event: PointerEvent): void => {
        if (event.pointerType === 'mouse' && event.button === 0 && node.classList.contains('is-entering')) {
            clearPreviewEntryPress(node);
            node._mqEntryPress = { id: event.pointerId, release: createDeferredJob(signal) };
        }
    };
    node.addEventListener('pointerdown', beginPress, true);
    signal.addEventListener('abort', () => { node.removeEventListener('pointerdown', beginPress, true); }, { once: true });
    node.addEventListener('click', event => {
        if (!event.detail || (!node._mqEntryPress && !node.classList.contains('is-entering'))) return;
        const pop = getPop();
        if (pop.node !== node) { event.preventDefault(); event.stopImmediatePropagation(); return; }
        clearPreviewEntryPress(node, false);
        const artwork = card.querySelector(native ? '.cardImageContainer' : '.mqh-hit');
        const target = artwork && (artwork.closest('a, button, [data-action]') ||
            (native && card.querySelector('.cardImageContainer[href], .cardScalable > a[href]')) || artwork);
        if (!target) return;
        event.preventDefault(); event.stopImmediatePropagation();
        pop.cancel(); pop.close(true); pop.touchClick = null;
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window,
            button: event.button, detail: event.detail, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
            shiftKey: event.shiftKey, altKey: event.altKey }));
    }, true);
}

/**
 * Expose the existing touch-only close control and return focus through Pop.
 * @param node The touch preview.
 * @param getPop The runtime Pop singleton for touch dismissal.
 * @param signal The lifetime of the touch preview.
 * @returns The button focused after mounting.
 */
function addTouchClose(node: PreviewNode, getPop: PreviewMountDependencies['pop'], signal: AbortSignal): HTMLButtonElement {
    node.classList.add('mqh-pop--touch');
    const button = el('button', { type: 'button', class: 'mqh-pop-close', 'aria-label': 'Close preview', title: 'Close preview', text: '×' });
    bindClick(button, event => { event.preventDefault(); event.stopPropagation(); getPop().dismissTouch(); }, signal);
    node.append(button);
    return button;
}

/**
 * Add native indicators while keeping the watched control's current paint rules.
 * @param node The mounted preview.
 * @param card The native source card.
 */
function addNativeIndicators(node: PreviewNode, card: HTMLElement): void {
    const badges = el('div', { class: 'mqh-native-indicators' });
    const played = card.querySelector('.playedIndicator'), count = card.querySelector('.countIndicator');
    badges.append(el('span', { class: 'mqh-native-indicator mqh-native-watched', 'aria-label': 'Watched', hidden: !played }, icon('check')));
    if (count) badges.append(el('span', { class: 'mqh-native-indicator mqh-native-count', text: count.textContent }));
    node.querySelector('.mqh-art')!.append(badges);
    const watched = node.querySelector<WatchedButton>('.mqh-watched');
    if (watched) watched._mqPaint();
}

/**
 * Mount and position a preview through its live Pop receiver.
 * @param owner The live Pop controller.
 * @param card The connected source card.
 * @param item The snapshot rendered by Pop.
 * @param native Whether the source uses native Jellyfin artwork.
 * @param mode The activation mode.
 * @param deps The existing runtime collaborators.
 * @returns The preview node, or the original unavailable geometry value.
 */
function showPreview(owner: PreviewMountOwner, card: HTMLElement, item: PreviewDisplayItem, native: boolean, mode: string | undefined,
    deps: PreviewMountDependencies): PreviewNode | null | undefined {
    if (mode === 'touch') owner.touchPending = false;
    if (!card.isConnected || !owner.root || !owner.root.contains(card) || (native && !deps.libraryHover.eligible(owner.root))) return null;
    closePreview(owner, true, deps.reducedMotion, true);
    const host = native ? deps.libraryHover.host(card) : owner.root;
    if (!host) return null;
    const placement = measurePreviewSource(card, owner.root, native, (root, isNative) => owner.previewHorizontalBounds(root, isNative));
    if (!placement) return placement;
    const { art, rect, portrait, width } = placement;
    owner.timer?.finish();
    const lifetime = deps.contentLifetime();
    let node: PreviewNode;
    try { node = owner.build(item, native ? card : null, portrait, lifetime.signal); }
    catch (error) { lifetime.abort(); throw error; }
    node._mqContentLifetime = lifetime;
    owner.touchPending = false;
    owner.touchMode = mode === 'touch';
    if (!owner.touchMode && !deps.reducedMotion.matches) bindPreviewEntry(node, card, native, deps.pop, lifetime.signal);
    const touchClose = owner.touchMode ? addTouchClose(node, deps.pop, lifetime.signal) : null;
    if (portrait) {
        node.classList.add('mqh-pop--portrait');
        art.classList.add('mqh-preview-source');
        node._mqSourceArt = art;
    }
    if (native) node.classList.add('mqh-pop--library');
    node.style.setProperty('--pop-w', width + 'px');
    node.style.setProperty('--pop-from', String(Math.min(1, Math.max(0.5, rect.width / width))));
    // Record the owner before mounting so a failed touch render can remove it.
    owner.node = node;
    owner.card = card;
    host.append(node);
    if (native) addNativeIndicators(node, card);
    node._mqPlacement = { card, host, native, width };
    owner.positionPreview(node, card, host, native, width);
    owner.watchNavigation();
    if (touchClose) touchClose.focus({ preventScroll: true });
    node.addEventListener('pointerleave', event => {
        if (owner.node !== node || event.pointerType !== 'mouse' || owner.touchMode) return;
        if (event.relatedTarget && card.contains(event.relatedTarget as Node)) return;
        owner.scheduleClose();
    });
    node.addEventListener('pointerenter', () => { if (owner.node === node) owner.cancelClose(); });
    return node;
}

/**
 * Refresh text on the owned preview without replacing buttons or focus.
 * @param node The preview that was enriched.
 * @param item The current item metadata.
 */
function updateInfo(this: PreviewMountOwner, node: PreviewNode, item: PreviewDisplayItem): void {
    const overview = node.querySelector<HTMLElement>('.mqh-pop-overview'), genres = node.querySelector<HTMLElement>('.mqh-pop-genres');
    if (overview) { overview.textContent = item.Overview || ''; overview.hidden = !item.Overview; }
    if (genres) {
        genres.textContent = '';
        (item.Genres || []).slice(0, 3).forEach(genre => { genres.append(el('span', { text: genre })); });
        genres.hidden = !(item.Genres || []).length;
    }
    node._mqAttachTrailer?.(item);
    node._mqUpdateSpecs?.(item);
    const placement = node._mqPlacement;
    if (this.node === node && placement) this.positionPreview(node, placement.card, placement.host, placement.native, placement.width);
}

/**
 * Retire this preview without changing a pending dwell or its successor's source artwork.
 * @param owner The live Pop controller.
 * @param immediate Whether native navigation requires immediate removal.
 * @param reducedMotion The current media preference.
 * @param keepLeaving Whether in-flight exit animations stay mounted when replacing a preview.
 */
function closePreview(owner: PreviewMountOwner, immediate: boolean | undefined, reducedMotion: PreviewMountDependencies['reducedMotion'], keepLeaving = false): void {
    owner.cancelPointerFrame();
    owner.labelRects = null;
    owner.cancelClose();
    if (owner.menu) {
        if (!immediate) return;
        owner.menu.cleanup();
        owner.menu = null;
    }
    owner.navigationTimer?.finish();
    owner.navigationTimer = null;
    const node = owner.node;
    owner.node = null;
    owner.card = null;
    owner.touchMode = false;
    if (immediate && !keepLeaving) { for (const finish of owner.leavingPreviews) finish(); }
    if (!node) return;
    node._mqContentLifetime?.abort();
    node._mqNativeMetadataLifetime?.abort();
    const remove = () => {
        node._mqFinishEntry?.();
        clearPreviewEntryPress(node);
        if (node._mqSourceArt && (!owner.node || owner.node._mqSourceArt !== node._mqSourceArt)) node._mqSourceArt.classList.remove('mqh-preview-source');
        node.remove();
    };
    if (immediate || reducedMotion.matches) { remove(); return; }
    node.classList.add('is-leaving');
    const job = createDeferredJob();
    const finish = () => {
        job.finish();
        owner.leavingPreviews.delete(finish);
        remove();
    };
    owner.leavingPreviews.add(finish);
    job.schedule(170, finish);
}

/**
 * Bind placement, navigation and teardown to the live preview owner.
 * @param deps The existing runtime collaborators.
 * @returns The methods installed on Pop.
 */
export function createPreviewLifecycle(deps: PreviewMountDependencies) {
    return {
        pageKey() { return previewPageKey(deps.searchParams); },
        watchNavigation(this: PreviewMountOwner) { watchPreviewNavigation(this); },
        show(this: PreviewMountOwner, card: HTMLElement, item: PreviewDisplayItem, native: boolean, mode?: string) {
            return showPreview(this, card, item, native, mode, deps);
        },
        updateInfo,
        close(this: PreviewMountOwner, immediate?: boolean) { closePreview(this, immediate, deps.reducedMotion); }
    };
}
