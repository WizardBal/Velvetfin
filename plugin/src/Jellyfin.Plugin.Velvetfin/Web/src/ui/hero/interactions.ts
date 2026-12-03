import { createDeferredJob } from '../../core/scheduler';
import { icon } from '../../icons/icons';

interface FeaturedInteractions {
    lifetime: AbortController;
    node: HTMLElement;
    controls: HTMLElement;
    pauseButton: HTMLButtonElement;
    items: readonly unknown[];
    index: number;
    manualPaused: boolean;
    mouseOver: boolean;
    suppressClick?: boolean;
    onVisibility: () => void;
    destroySwipe?: () => void;
    shouldPause(focus?: EventTarget | null): boolean;
    pause(paused: boolean): void;
    go(index: number): void;
}

interface FeaturedGesture { pointerId: number; x: number; y: number }
type ListenFeatured = <Name extends keyof HTMLElementEventMap>(node: HTMLElement, name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void, capture?: boolean) => void;

const featuredDirection = (node: HTMLElement): number => getComputedStyle(node).direction === 'rtl' ? -1 : 1;

const selectFeaturedByKey = (owner: FeaturedInteractions, event: KeyboardEvent): void => {
    const target = event.target as Element | null;
    const dots = target?.closest?.('.mqh-dots');
    if (dots && event.key === 'Home') {
        owner.go(0);
        event.preventDefault();
    }
    if (dots && event.key === 'End') {
        owner.go(owner.items.length - 1);
        event.preventDefault();
    }
    if (target?.closest?.('.mqh-dots, .mqh-hero-arrow')) {
        if (event.key === 'ArrowLeft') {
            owner.go(owner.index - featuredDirection(owner.node));
            event.preventDefault();
        }
        if (event.key === 'ArrowRight') {
            owner.go(owner.index + featuredDirection(owner.node));
            event.preventDefault();
        }
    }
};

const isFeaturedReleaseInside = (node: HTMLElement, event: PointerEvent): boolean => {
    if (!node.isConnected || !node.contains(event.target as Node | null)) return false;
    // Touch capture can retarget an outside release to its original child.
    const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
    return [left, right, top, bottom, width, height].every(Number.isFinite) &&
        width > 0 && height > 0 && event.clientX >= left && event.clientX <= right &&
        event.clientY >= top && event.clientY <= bottom;
};

const completeFeaturedGesture = (owner: FeaturedInteractions, gesture: FeaturedGesture, event: PointerEvent): boolean => {
    if (!isFeaturedReleaseInside(owner.node, event)) return false;
    const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        owner.go(owner.index + (dx < 0 ? 1 : -1) * featuredDirection(owner.node));
        return true;
    }
    return false;
};

const bindFeaturedSwipe = (owner: FeaturedInteractions, listen: ListenFeatured): void => {
    let swipe: FeaturedGesture | null = null, swipeDestroyed = false;
    const swipeDocument = owner.node.ownerDocument, swipeWindow = swipeDocument.defaultView;
    const signal = owner.lifetime.signal;
    let clickSuppression: ReturnType<typeof createDeferredJob> | null = null;
    const stopClickSuppression = (): void => {
        clickSuppression?.finish();
        clickSuppression = null;
        owner.suppressClick = false;
    };
    const finishSwipe = (event?: PointerEvent | FocusEvent): void => {
        if (!swipe || (event && event.type !== 'blur' && (event as PointerEvent).pointerId !== swipe.pointerId)) return;
        const gesture = swipe;
        swipe = null;
        swipeDocument.removeEventListener('pointerup', finishSwipe, true);
        swipeDocument.removeEventListener('pointercancel', finishSwipe, true);
        swipeDocument.removeEventListener('lostpointercapture', finishSwipe, true);
        swipeWindow?.removeEventListener('blur', finishSwipe);
        if (event?.type === 'pointerup' && !signal.aborted && completeFeaturedGesture(owner, gesture, event as PointerEvent)) {
            clickSuppression?.finish();
            owner.suppressClick = true;
            clickSuppression = createDeferredJob(signal);
            clickSuppression.schedule(350, stopClickSuppression);
        }
    };
    owner.destroySwipe = () => { swipeDestroyed = true; finishSwipe(); stopClickSuppression(); };
    listen(owner.node, 'pointerdown', event => {
        if (owner.suppressClick) stopClickSuppression();
        if (swipeDestroyed || signal.aborted || event.pointerType === 'mouse' || event.isPrimary === false || swipe ||
            owner.controls.contains(event.target as Node | null)) return;
        swipe = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
        swipeDocument.addEventListener('pointerup', finishSwipe, true);
        swipeDocument.addEventListener('pointercancel', finishSwipe, true);
        swipeDocument.addEventListener('lostpointercapture', finishSwipe, true);
        swipeWindow?.addEventListener('blur', finishSwipe);
    });
    // Detached targets can still finish their gesture without reaching the document.
    listen(owner.node, 'pointerup', finishSwipe);
    listen(owner.node, 'pointercancel', finishSwipe);
    listen(owner.node, 'lostpointercapture', finishSwipe);
    listen(owner.node, 'click', event => {
        if (!signal.aborted && owner.suppressClick) {
            stopClickSuppression();
            event.stopPropagation();
            event.preventDefault();
        }
    }, true);
};

/**
 * Bind the current Featured carousel's focus, pause, keyboard, and swipe controls.
 * @param owner The existing carousel instance.
 */
export function bindFeaturedInteractions(owner: FeaturedInteractions): void {
    const signal = owner.lifetime.signal;
    if (signal.aborted) return;
    const detach: (() => void)[] = [];
    const listen: ListenFeatured = (node, name, listener, capture) => {
        node.addEventListener(name, listener, capture);
        detach.push(() => { node.removeEventListener(name, listener, capture); });
    };
    signal.addEventListener('abort', () => { detach.forEach(remove => { remove(); }); }, { once: true });
    listen(owner.pauseButton, 'click', () => {
        owner.manualPaused = !owner.manualPaused;
        owner.pauseButton.replaceChildren(icon(owner.manualPaused ? 'play' : 'pause'));
        owner.pauseButton.title = owner.manualPaused ? 'Resume' : 'Pause';
        owner.pauseButton.setAttribute('aria-label', owner.manualPaused ? 'Resume Featured' : 'Pause Featured');
        owner.pause(owner.shouldPause());
    });
    const pointerHover = (event: PointerEvent): void => {
        if (event.pointerType !== 'mouse') return;
        owner.mouseOver = event.type === 'pointerenter';
        owner.pause(owner.shouldPause());
    };
    listen(owner.node, 'pointerenter', pointerHover);
    listen(owner.node, 'pointerleave', pointerHover);
    listen(owner.node, 'focusin', event => {
        owner.pause(owner.shouldPause(event.target));
    });
    listen(owner.node, 'focusout', event => { owner.pause(owner.shouldPause(event.relatedTarget)); });
    owner.onVisibility = () => { owner.pause(owner.shouldPause()); };
    document.addEventListener('visibilitychange', owner.onVisibility);
    listen(owner.node, 'keydown', event => { selectFeaturedByKey(owner, event); });
    bindFeaturedSwipe(owner, listen);
}
