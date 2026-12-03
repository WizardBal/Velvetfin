import { createDeferredJob } from './deferred-job';

export const RAIL_OVERFLOW_PX = 8;

const DRAG_THRESHOLD_PX = 6;
const TOUCH_COMPAT_WINDOW_MS = 600;

const stopNativeDrag = (event: Event): void => { event.stopPropagation(); };
const preventNativeGhostDrag = (event: Event): void => { event.preventDefault(); };
const preventSelection = (event: Event): void => { event.preventDefault(); };

type ListenerBinding = readonly [
    type: string,
    listener: EventListener,
    options?: AddEventListenerOptions
];

interface TouchCapableMouseEvent extends MouseEvent {
    sourceCapabilities?: { firesTouchEvents?: boolean };
}

export interface DragScrollOptions {
    isolateNative?: boolean;
    scrollableClass?: string;
}

export interface DragScrollHandle {
    sync(): void;
    cleanup(): void;
}

/**
 * Determine whether a horizontal rail overflows past its visible container width.
 * @param container The scrollable rail container.
 * @returns True when cards exceed the container width beyond the rounding slack.
 */
export function hasHorizontalOverflow(container: HTMLElement): boolean {
    return (
        Boolean(container.children.length) &&
        container.clientWidth > 0 &&
        container.scrollWidth - container.clientWidth > RAIL_OVERFLOW_PX
    );
}

/**
 * Attach DOM listeners onto a target and return a matching teardown callback.
 * @param target Event target receiving listeners.
 * @param bindings Event name, handler, and listener option tuples.
 * @returns Callback removing every bound listener with matching capture options.
 */
function bindListeners(target: EventTarget, bindings: readonly ListenerBinding[]): () => void {
    for (const [type, listener, options] of bindings) target.addEventListener(type, listener, options);
    return () => {
        for (const [type, listener, options] of bindings) target.removeEventListener(type, listener, options);
    };
}

/**
 * Arm one-shot capture-phase suppression for the synthetic click emitted after a pointer drag.
 * @returns Controls to arm, consume, or cancel post-drag click suppression.
 */
function createClickSuppressor() {
    let armed = false;
    let job: ReturnType<typeof createDeferredJob> | null = null;
    const clear = (): void => {
        armed = false;
        job?.finish();
        job = null;
    };
    return {
        arm(): void {
            clear();
            armed = true;
            // Clear on the next macrotask turn if mouseup occurs outside the rail (no click emitted).
            job = createDeferredJob();
            job.schedule(0, clear);
        },
        consume(event: Event): void {
            if (!armed) return;
            event.preventDefault();
            event.stopPropagation();
            clear();
        },
        clear
    };
}

/**
 * Bind active window and document listeners for a live mouse drag and return a combined teardown.
 * @param onDragMove Mousemove handler updating scroll position.
 * @param onDragEnd Termination handler for mouseup, blur, and contextmenu.
 * @param onVisibilityChange Document visibility handler ending drags when hidden.
 * @returns Combined cleanup callback.
 */
function bindActiveDragListeners(
    onDragMove: (event: MouseEvent) => void,
    onDragEnd: () => void,
    onVisibilityChange: () => void
): () => void {
    const detachWin = bindListeners(window, [
        ['mousemove', onDragMove as EventListener],
        ['mouseup', onDragEnd],
        ['blur', onDragEnd],
        ['contextmenu', onDragEnd]
    ]);
    const detachDoc = bindListeners(document, [
        ['visibilitychange', onVisibilityChange],
        ['selectstart', preventSelection]
    ]);
    return () => { detachWin(); detachDoc(); };
}

/**
 * Manage primary-button window drag state and horizontal scroll updates for one rail container.
 * @param container The scrollable rail element.
 * @param suppress Post-drag click suppressor.
 * @returns Mousedown handler and teardown callback for window listeners.
 */
function createDragController(container: HTMLElement, suppress: ReturnType<typeof createClickSuppressor>) {
    let active = false;
    let dragged = false;
    let startX = 0;
    let startY = 0;
    let startScroll = 0;
    let detachActive = (): void => {};

    const onDragEnd = (): void => {
        if (!active) return;
        active = false;
        detachActive();
        detachActive = () => {};
        container.classList.remove('is-dragging');
        if (dragged) suppress.arm();
    };
    const onVisibilityChange = (): void => { if (document.hidden) onDragEnd(); };
    const onDragMove = (event: MouseEvent): void => {
        if (!active) return;
        if ((event.buttons & 1) === 0) { onDragEnd(); return; }
        const deltaX = event.clientX - startX;
        const deltaY = event.clientY - startY;
        if (!dragged) {
            if (Math.abs(deltaY) >= DRAG_THRESHOLD_PX && Math.abs(deltaY) > Math.abs(deltaX)) { onDragEnd(); return; }
            if (Math.abs(deltaX) < DRAG_THRESHOLD_PX) return;
            dragged = true;
            container.classList.add('is-dragging');
            window.getSelection?.()?.removeAllRanges?.();
            container.dispatchEvent(new Event('mqdragstart', { bubbles: true }));
        }
        event.preventDefault();
        container.scrollLeft = startScroll - deltaX;
    };
    return {
        start(mouse: TouchCapableMouseEvent): void {
            if (mouse.button !== 0 || mouse.sourceCapabilities?.firesTouchEvents || !hasHorizontalOverflow(container)) return;
            suppress.clear();
            detachActive();
            active = true;
            dragged = false;
            startX = mouse.clientX;
            startY = mouse.clientY;
            startScroll = container.scrollLeft;
            detachActive = bindActiveDragListeners(onDragMove, onDragEnd, onVisibilityChange);
        },
        reset(): void {
            active = false;
            dragged = false;
            detachActive();
            detachActive = () => {};
            container.classList.remove('is-dragging');
        }
    };
}

/**
 * Enable desktop click-and-drag horizontal scrolling on a scrollable strip while preserving single clicks.
 * @param container The horizontally overflowing container element.
 * @param options Optional native scroller isolation and scrollable marker class name.
 * @returns Handle to sync scrollable state and tear down listeners on cleanup.
 */
export function bindDragScroll(container: HTMLElement, options: DragScrollOptions = {}): DragScrollHandle {
    const isolate = Boolean(options.isolateNative);
    const scrollableClass = options.scrollableClass || 'mq-rail-scrollable';
    const suppress = createClickSuppressor();
    const drag = createDragController(container, suppress);
    let lastTouchAt = -Infinity;
    const onTouchStart = (event: Event): void => {
        lastTouchAt = Date.now();
        if (isolate) stopNativeDrag(event);
    };
    const onMouseDown = (event: Event): void => {
        if (isolate) event.stopPropagation();
        if (Date.now() - lastTouchAt < TOUCH_COMPAT_WINDOW_MS) return;
        drag.start(event as TouchCapableMouseEvent);
    };
    const bindings: ListenerBinding[] = [
        ['mousedown', onMouseDown],
        ['dragstart', preventNativeGhostDrag],
        ['click', event => suppress.consume(event), { capture: true }],
        ['touchstart', onTouchStart, { passive: true }],
        ...(isolate ? [['pointerdown', stopNativeDrag] as const] : [])
    ];
    const detachContainer = bindListeners(container, bindings);
    return {
        sync(): void {
            container.classList.toggle(scrollableClass, hasHorizontalOverflow(container));
        },
        cleanup(): void {
            drag.reset();
            container.classList.remove(scrollableClass);
            suppress.clear();
            detachContainer();
        }
    };
}
