import { createDeferredJob, monotonicNow } from '../../core/scheduler';
import { clearPreviewEntryPress } from './lifecycle';
import type { PreviewNode } from './lifecycle';

type RootBinding = [type: string, listener: EventListener, capture?: boolean];
type PreviewEventMap = DocumentEventMap & WindowEventMap;

interface PreviewRoot extends HTMLElement {
    _mqPopBound?: boolean;
    _mqPopBindings?: RootBinding[];
    _mqPopInput?: boolean;
    _mqPopMouseHover?: boolean;
}

interface PointerPosition { x: number; y: number }

interface TouchGesture extends PointerPosition {
    id: number;
    at: number;
    pressTimestamp: number;
    card: Element | null;
    target: Element;
    control: Element | null | undefined;
}

interface SurfaceOwner {
    root: PreviewRoot | null;
    _root: PreviewRoot | null;
    node: PreviewNode | null;
    card: Element | null;
    menu: unknown;
    globalBindings?: (() => void)[];
    pointer: PointerPosition | null;
    touchGesture: TouchGesture | null;
    touchClick: TouchGesture | null;
    touchPending: boolean;
    touchMode: boolean;
    touchReturnFocus?: Element | null;
    pressing: { card: Element; id: number } | null;
    timer: ReturnType<typeof createDeferredJob> | null;
    closeJob: ReturnType<typeof createDeferredJob> | null;
    navigationTimer: ReturnType<typeof createDeferredJob> | null;
    scrollTimer: { job: ReturnType<typeof createDeferredJob>; quietUntil: number } | null;
    hoverResumeJob: ReturnType<typeof createDeferredJob> | null;
    leavingPreviews: Set<() => void>;
    scrolling: boolean;
    pendingCard: Element | null;
    labelRects: { root: PreviewRoot } | null;
    cancel(): void;
    close(immediate: boolean): void;
    resetInteractions(): void;
    unbind(root: PreviewRoot | null): void;
    cardFor(target: Element): Element | null;
    hoverCardFor(target: Element): Element | null;
    touchArtworkFor(target: Element): Element | null;
    touchKeydown(event: KeyboardEvent): void;
    queueHover(target: Element): void;
    resumeHover(): void;
    scheduleClose(): void;
    holdForMenu(): void;
    cancelPointerFrame(): void;
    queuePointerFrame(): void;
    labelAtPoint(x: number, y: number): boolean;
}

interface SurfaceDependencies {
    finePointer: { matches: boolean };
    pop(this: void): SurfaceOwner;
}

const resetInteractions = function (this: SurfaceOwner): void {
    this.cancel(); this.close(true);
    for (const finish of this.leavingPreviews) finish();
    this.touchGesture = null; this.touchClick = null; this.pressing = null; this.touchReturnFocus = null;
    this.pointer = null;
    this.hoverResumeJob?.finish(); this.hoverResumeJob = null;
    this.scrollTimer?.job.finish(); this.scrollTimer = null; this.scrolling = false;
};

const clearMouseHover = (root: PreviewRoot): void => {
    if (!root._mqPopMouseHover) return;
    delete root._mqPopMouseHover;
    root.querySelectorAll('.mq-mouse-hover').forEach(card => card.classList.remove('mq-mouse-hover'));
};

const unbind = function (this: SurfaceOwner, root: PreviewRoot | null): void {
    if (!root) return;
    for (const [type, listener, capture] of root._mqPopBindings || []) root.removeEventListener(type, listener, capture);
    clearMouseHover(root);
    delete root._mqPopBindings;
    delete root._mqPopBound;
    if (root._mqPopInput) {
        delete root.dataset.input;
        root.classList.toggle('mqh-mouse-input', false);
        delete root._mqPopInput;
    }
};

// Native view events also assign null directly. Every root transition
// releases the previous surface's interactions and bound closures.
const transition = function (this: SurfaceOwner, root: PreviewRoot | null): void {
    if (this._root === root && root) return;
    this.resetInteractions();
    this.unbind(this._root);
    this._root = root;
    if (!root) {
        for (const release of this.globalBindings || []) release();
        delete this.globalBindings;
    }
};

const detach = function (this: SurfaceOwner, root: PreviewRoot | null): void {
    if (!root) return;
    if (this.root === root) { this.root = null; return; }
    this.unbind(root);
    // A retired surface can still hold references. Preserve the current surface's gestures.
    const belongs = (node: Node | null | undefined): boolean => !!(node && (node === root || root.contains(node)));
    if (this.touchGesture && (belongs(this.touchGesture.target) || belongs(this.touchGesture.card))) this.touchGesture = null;
    if (this.touchClick && (belongs(this.touchClick.target) || belongs(this.touchClick.card))) this.touchClick = null;
    if (this.pressing && belongs(this.pressing.card)) this.pressing = null;
    if (belongs(this.touchReturnFocus)) this.touchReturnFocus = null;
    if (belongs(this.pendingCard)) { this.timer?.finish(); this.timer = null; this.pendingCard = null; }
    if (this.labelRects && belongs(this.labelRects.root)) this.labelRects = null;
};

const bindRoot = (owner: SurfaceOwner, root: PreviewRoot, finePointer: SurfaceDependencies['finePointer']): void => {
    root._mqPopBound = true;
    const bindings: RootBinding[] = [];
    root._mqPopBindings = bindings;
    const bind = <K extends keyof HTMLElementEventMap>(
        type: K, listener: (event: HTMLElementEventMap[K]) => void, capture?: boolean
    ): void => {
        root.addEventListener(type, listener, capture);
        bindings.push([type, listener as EventListener, capture]);
    };
    if (root.classList.contains('mqh-root')) {
        root._mqPopInput = true;
        const input = (event: PointerEvent): void => {
            const { pointerType } = event;
            if (pointerType === root.dataset.input) return;
            if (pointerType === 'mouse' || pointerType === 'touch' || pointerType === 'pen') {
                root.dataset.input = pointerType;
                root.classList.toggle('mqh-mouse-input', pointerType === 'mouse');
            }
        };
        bind('pointermove', input, true);
        bind('pointerdown', input, true);
    }
    bind('pointerover', event => {
        if (owner.root !== root || event.pointerType !== 'mouse' || !finePointer.matches || owner.menu) return;
        const target = event.target as Element;
        const card = owner.hoverCardFor(target);
        if (card) {
            card.classList.add('mq-mouse-hover');
            root._mqPopMouseHover = true;
        }
        else owner.cardFor(target)?.classList.remove('mq-mouse-hover');
        owner.pointer = { x: event.clientX, y: event.clientY };
        owner.queueHover(target);
    });
    bind('pointerdown', event => {
        if (event.pointerType !== 'mouse') clearMouseHover(root);
    });
    bind('pointerout', event => {
        if (owner.root !== root || event.pointerType !== 'mouse' || owner.touchMode) return;
        const to = event.relatedTarget as Node | null;
        if (owner.node && to && owner.node.contains(to)) return;
        const fromCard = owner.cardFor(event.target as Element);
        if (fromCard && to && fromCard.contains(to)) return;
        if (fromCard) fromCard.classList.remove('mq-mouse-hover');
        owner.cancel();
        if (owner.node && !(to && owner.node.contains(to))) owner.scheduleClose();
    });
    // Capture before Jellyfin opens its native action sheet, including cards with no preview.
    bind('contextmenu', event => {
        if (owner.root !== root) return;
        const target = event.target as Element;
        const item = owner.cardFor(target) || owner.node?.contains(target);
        if (!item) return;
        owner.touchGesture = null; owner.touchClick = null; owner.cancel();
        if (owner.node && !owner.node.contains(target) && !owner.card?.contains(target)) owner.close(true);
        owner.holdForMenu();
    }, true);
};

const pointerDown = (owner: SurfaceOwner, event: PointerEvent): void => {
    const target = event.target as Element;
    if (event.pointerType === 'mouse') {
        if (!owner.menu && (owner.touchPending || (owner.touchMode && owner.node)) && !owner.node?.contains(target)) {
            owner.cancel(); owner.close(true);
        }
        if (event.button === 0 && owner.root?.contains(target)) {
            const card = owner.hoverCardFor(target);
            if (card) owner.pressing = { card, id: event.pointerId };
            owner.cancel();
        }
        return;
    }
    if (event.pointerType !== 'touch' || !event.isPrimary) return;
    owner.touchClick = null;
    const card = owner.root?.contains(target) ? owner.touchArtworkFor(target) : null;
    const control = target.closest && target.closest('button:not(.mqh-hit):not(.cardImageContainer), input, select, textarea, [contenteditable], .itemAction[data-action=menu], .selectionPanel, .multiSelectCheckbox');
    owner.touchGesture = {
        id: event.pointerId, x: event.clientX, y: event.clientY, at: monotonicNow(),
        pressTimestamp: event.timeStamp, card, target, control
    };
};

const queueHoverResume = (owner: SurfaceOwner): void => {
    owner.hoverResumeJob?.finish();
    const job = owner.hoverResumeJob = createDeferredJob();
    // Let the browser dispatch the source click before starting a new dwell.
    job.schedule(0, () => {
        job.finish();
        owner.hoverResumeJob = null;
        owner.resumeHover();
    });
};

const pointerCancel = (owner: SurfaceOwner, event: PointerEvent): void => {
    if (owner.touchGesture?.id === event.pointerId) owner.touchGesture = null;
    if (owner.node?._mqEntryPress && owner.node._mqEntryPress.id === event.pointerId) clearPreviewEntryPress(owner.node);
    if (owner.pressing?.id === event.pointerId) { owner.pressing = null; queueHoverResume(owner); }
};

const pointerUp = (owner: SurfaceOwner, event: PointerEvent): void => {
    const entry = owner.node;
    const entryPress = entry && entry._mqEntryPress;
    if (entry && entryPress && entryPress.id === event.pointerId) {
        entryPress.release.schedule(0, () => {
            if (entry._mqEntryPress === entryPress) clearPreviewEntryPress(entry);
        });
    }
    if (owner.pressing?.id === event.pointerId) {
        owner.pressing = null;
        queueHoverResume(owner);
    }
    const gesture = owner.touchGesture; owner.touchGesture = null;
    if (!gesture || gesture.id !== event.pointerId) return;
    // Browser event times keep queued dispatch time out of the press duration.
    const pressDuration = event.timeStamp - gesture.pressTimestamp;
    if (pressDuration >= 0 && pressDuration < 500) owner.touchClick = gesture;
};

const bindGlobal = (target: EventTarget, releases: (() => void)[]) => <K extends keyof PreviewEventMap>(
    type: K, listener: (event: PreviewEventMap[K]) => void, options?: boolean | AddEventListenerOptions
): void => {
    const handler = listener as EventListener;
    target.addEventListener(type, handler, options);
    releases.push(() => { target.removeEventListener(type, handler, options); });
};

const bindDocument = (pop: SurfaceDependencies['pop'], bind: ReturnType<typeof bindGlobal>): void => {
    bind('pointerdown', event => pointerDown(pop(), event), true);
    // The native overlay appears on focus. A press on the hidden link must keep its original release target.
    bind('mousedown', event => {
        const target = event.target as Element;
        if (target.closest && target.closest('.mqh-library-page .cardOverlayContainer > a.cardImageContainer')) event.preventDefault();
    }, true);
    bind('pointermove', event => {
        const owner = pop(), gesture = owner.touchGesture;
        if (gesture && gesture.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) owner.touchGesture = null;
    }, true);
    bind('pointercancel', event => pointerCancel(pop(), event), true);
    bind('dragend', () => {
        const owner = pop();
        clearPreviewEntryPress(owner.node);
        owner.pressing = null;
    }, true);
    bind('mqdragstart' as keyof PreviewEventMap, () => {
        const owner = pop();
        owner.cancel();
        if (owner.node || owner.closeJob || owner.navigationTimer) owner.close(true);
    }, true);
    bind('pointerup', event => pointerUp(pop(), event), true);
    bind('click', event => {
        const owner = pop(), target = event.target as Node;
        if (!owner.node || !owner.card || !owner.card.contains(target) || owner.node.contains(target)) return;
        owner.cancel(); owner.close(true);
    }, true);
};

const SCROLL_QUIET_MS = 160;

const onScroll = (owner: SurfaceOwner, event: Event): void => {
    // Preview overflow keeps its controls reachable. Jellyfin's menu uses its own scroller.
    if (owner.menu || (owner.node && event.target instanceof Node && owner.node.contains(event.target))) return;
    owner.touchGesture = null; owner.touchClick = null;
    owner.cancel();
    if (owner.node || owner.closeJob || owner.navigationTimer) owner.close(true);
    owner.scrolling = true;
    const quietUntil = monotonicNow() + SCROLL_QUIET_MS;
    if (owner.scrollTimer) {
        owner.scrollTimer.quietUntil = quietUntil;
        return;
    }
    const job = createDeferredJob();
    const scrolling = { job, quietUntil };
    owner.scrollTimer = scrolling;
    job.schedule(SCROLL_QUIET_MS, function settle() {
        const remaining = Math.ceil(scrolling.quietUntil - monotonicNow());
        if (remaining > 0) {
            job.schedule(remaining, settle);
            return;
        }
        job.finish();
        owner.scrolling = false;
        owner.scrollTimer = null;
        owner.resumeHover();
    });
};

const bindWindow = (pop: SurfaceDependencies['pop'], bind: ReturnType<typeof bindGlobal>, bindKey: ReturnType<typeof bindGlobal>): void => {
    bind('scroll', event => onScroll(pop(), event), { passive: true, capture: true });
    bind('pointermove', event => {
        const owner = pop();
        if (event.pointerType !== 'mouse') { owner.pointer = null; owner.cancelPointerFrame(); owner.cancel(); return; }
        owner.pointer = { x: event.clientX, y: event.clientY };
        // Measure an overlapping native title at most once per frame.
        if (owner.node && owner.labelAtPoint(event.clientX, event.clientY)) {
            owner.cancel(); owner.close(true); return;
        }
        if (owner.node) owner.queuePointerFrame();
        owner.queueHover(event.target as Element);
    }, { passive: true });
    bind('pointerout', event => {
        if (event.relatedTarget) return;
        const owner = pop();
        owner.cancelPointerFrame(); owner.pressing = null;
        clearPreviewEntryPress(owner.node);
        owner.pointer = null; owner.cancel();
    });
    bindKey('keydown', event => pop().touchKeydown(event), true);
    bind('blur', () => {
        const owner = pop();
        owner.pressing = null;
        clearPreviewEntryPress(owner.node, false);
        owner.pointer = null; owner.cancel(); owner.close(true);
    });
    bind('resize', () => { const owner = pop(); owner.cancel(); owner.close(true); });
};

/**
 * Create the preview's root and global event bindings.
 * @param dependencies The live pointer query and preview owner.
 * @returns Methods attached to the existing preview controller.
 */
export function createPreviewSurfaceBindings(dependencies: SurfaceDependencies) {
    const { finePointer, pop } = dependencies;
    return {
        resetInteractions, unbind, transition, detach,
        attach(this: SurfaceOwner, root: PreviewRoot): void {
            this.root = root;
            if (!root._mqPopBound) bindRoot(this, root, finePointer);
            if (this.globalBindings) return;
            const releases = this.globalBindings = [];
            const bindInput = bindGlobal(document, releases);
            bindDocument(pop, bindInput);
            bindWindow(pop, bindGlobal(window, releases), bindInput);
        }
    };
}
