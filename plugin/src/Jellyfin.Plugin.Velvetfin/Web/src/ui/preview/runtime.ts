import { loadChunk } from '../../core/chunk-loader';
import { monotonicNow } from '../../core/scheduler';
import { createPanelHistory } from '../customize/history';
import type { PreviewChunkDependencies, PreviewChunkOwner } from './chunk';
import type { createLibraryHover } from './library-hover';
import { createLibraryHoverRuntime, upgradeLibraryHoverShell, type LibraryHoverChunkModule } from './library-hover-shell';
import { PREVIEW_TYPES } from './types';

type Hover = Parameters<typeof createLibraryHover>[0];
type PopController = PreviewChunkOwner['Pop'];
type PreviewRuntimeDependencies = Omit<Hover, 'pop'> & Omit<PreviewChunkDependencies, 'libraryHover' | 'panelHistory'>;

interface PreviewChunkModule extends LibraryHoverChunkModule {
    createPreviewChunk: (deps: PreviewChunkDependencies) => PreviewChunkOwner;
}

interface PreviewRoot extends HTMLElement {
    _mqPopBindings?: [string, EventListener, boolean?][];
    _mqPopInput?: boolean;
    _mqPopMouseHover?: boolean;
}

interface PendingHover {
    root: PreviewRoot;
    target: Element;
    x: number;
    y: number;
}

interface PendingTouch {
    root: PreviewRoot;
    id: number;
    x: number;
    y: number;
    at: number;
    pressTimestamp: number;
    target: Element;
    control: Element | null | undefined;
}

interface PopShellState {
    chunkDeps: PreviewChunkDependencies;
    mounted: PopController | null;
    root: PreviewRoot | null;
    pendingHover: PendingHover | null;
    pendingTouch: PendingTouch | null;
    pendingMenu: PreviewRoot | null;
    loading: Promise<void> | null;
}

const clearMouseHover = (root: PreviewRoot): void => {
    if (!root._mqPopMouseHover) return;
    delete root._mqPopMouseHover;
    root.querySelectorAll('.mq-mouse-hover').forEach(card => card.classList.remove('mq-mouse-hover'));
};

const clearShellPending = (state: PopShellState): void => {
    state.pendingHover = null;
    state.pendingTouch = null;
    state.pendingMenu = null;
};

const shellCardFor = (target: Element | null, root: PreviewRoot | null, libraryHover: PreviewChunkDependencies['libraryHover']): HTMLElement | null => {
    if (!target || !target.closest) return null;
    const home = target.closest<HTMLElement>('.mqh-card[data-id]');
    if (home) return home.classList.contains('mqh-card--library') ? null : home;
    if (!libraryHover.eligible(root)) return null;
    const card = target.closest<HTMLElement>('.card[data-id]');
    if (!card || card.closest('.withMultiSelect, .multiSelectActive, .selectionPanel')) return null;
    const type = card.getAttribute('data-type');
    return type && PREVIEW_TYPES.includes(type) ? card : null;
};

const shellHoverCardFor = (target: Element, root: PreviewRoot | null, libraryHover: PreviewChunkDependencies['libraryHover']): HTMLElement | null => {
    const card = shellCardFor(target, root, libraryHover);
    if (!card) return null;
    const label = target.closest('.cardText, .cardFooter, .mqh-meta-line');
    return label && card.contains(label) ? null : card;
};

/**
 * Remove pre-mount wake-up listeners from a preview surface root.
 * @param root The surface element that held shell listeners.
 * @param clearState Whether hover and input markers should also be stripped.
 */
function unbindShell(root: PreviewRoot | null, clearState: boolean): void {
    if (!root) return;
    for (const [type, listener, capture] of root._mqPopBindings || []) root.removeEventListener(type, listener, capture);
    delete root._mqPopBindings;
    if (!clearState) return;
    clearMouseHover(root);
    if (root._mqPopInput) {
        delete root.dataset.input;
        root.classList.toggle('mqh-mouse-input', false);
        delete root._mqPopInput;
    }
}

/**
 * Mount `preview.js` when it loads and replay any active hover, touch, or menu intent onto the live owner.
 * @param state Mutable lazy shell state shared with attached roots.
 */
function ensurePreviewChunk(state: PopShellState): void {
    if (state.mounted || state.loading) return;
    state.loading = loadChunk<PreviewChunkModule>('preview.js', 'preview').then(mod => {
        upgradeLibraryHoverShell(state.chunkDeps.libraryHover as ReturnType<typeof createLibraryHover>, mod);
        const realPop = state.mounted = mod.createPreviewChunk(state.chunkDeps).Pop;
        const activeRoot = state.root;
        state.root = null;
        const { pendingHover, pendingTouch, pendingMenu } = state;
        clearShellPending(state);
        unbindShell(activeRoot, false);
        if (!activeRoot || !activeRoot.isConnected) return;
        state.mounted.attach(activeRoot);
        if (pendingMenu === activeRoot) realPop.holdForMenu();
        else if (pendingTouch && pendingTouch.root === activeRoot && !pendingTouch.control) {
            const card = realPop.touchArtworkFor(pendingTouch.target);
            if (card) {
                realPop.touchGesture = {
                    id: pendingTouch.id,
                    x: pendingTouch.x,
                    y: pendingTouch.y,
                    at: pendingTouch.at,
                    pressTimestamp: pendingTouch.pressTimestamp,
                    card,
                    target: pendingTouch.target,
                    control: pendingTouch.control
                };
            }
        } else if (pendingHover && pendingHover.root === activeRoot) {
            realPop.pointer = { x: pendingHover.x, y: pendingHover.y };
            realPop.queueHover(pendingHover.target);
        }
    }, () => {
        /* Keep shell wake-up listeners alive so later hover or touch attempts retry preview.js cleanly. */
    }).finally(() => {
        state.loading = null;
    });
}

type RootBind = <K extends keyof HTMLElementEventMap>(
    type: K, listener: (event: HTMLElementEventMap[K]) => void, capture?: boolean
) => void;

/**
 * Keep the Home input-type class accurate on pre-mount pointer events.
 * @param root The attached Home surface root.
 * @param bind Listener registrar tied to `unbindShell`.
 */
function bindShellInputMode(root: PreviewRoot, bind: RootBind): void {
    if (!root.classList.contains('mqh-root')) return;
    root._mqPopInput = true;
    const trackInput = (event: PointerEvent): void => {
        const { pointerType } = event;
        if (pointerType === root.dataset.input) return;
        if (pointerType === 'mouse' || pointerType === 'touch' || pointerType === 'pen') {
            root.dataset.input = pointerType;
            root.classList.toggle('mqh-mouse-input', pointerType === 'mouse');
        }
    };
    bind('pointermove', trackInput, true);
    bind('pointerdown', trackInput, true);
}

/**
 * Record pre-mount touch and context-menu wakeup intent until `preview.js` finishes loading.
 * @param state Mutable lazy shell state.
 * @param root The surface element receiving pointer/menu events.
 * @param bind Listener registrar tied to `unbindShell`.
 */
function bindShellTouchAndMenu(state: PopShellState, root: PreviewRoot, bind: RootBind): void {
    const { libraryHover } = state.chunkDeps;
    bind('pointerdown', event => {
        if (event.pointerType === 'mouse') { state.pendingHover = null; return; }
        clearMouseHover(root);
        if (event.pointerType !== 'touch' || !event.isPrimary) return;
        const target = event.target as Element;
        const card = shellCardFor(target, root, libraryHover);
        if (!card) return;
        const control = target.closest?.('button:not(.mqh-hit):not(.cardImageContainer), input, select, textarea, [contenteditable], .itemAction[data-action=menu], .selectionPanel, .multiSelectCheckbox');
        state.pendingTouch = {
            root, id: event.pointerId, x: event.clientX, y: event.clientY,
            at: monotonicNow(), pressTimestamp: event.timeStamp, target, control
        };
        ensurePreviewChunk(state);
    });
    const clearTouch = (event: PointerEvent): void => {
        if (state.pendingTouch?.id === event.pointerId) state.pendingTouch = null;
    };
    bind('pointerup', clearTouch);
    bind('pointercancel', clearTouch);
    bind('contextmenu', event => {
        const card = shellCardFor(event.target as Element, root, libraryHover);
        if (!card) return;
        state.pendingHover = null;
        state.pendingTouch = null;
        state.pendingMenu = root;
        ensurePreviewChunk(state);
    }, true);
}

/**
 * Attach lightweight pre-mount wake-up listeners to the active preview surface root.
 * @param state Mutable lazy shell state.
 * @param root Home or library root receiving preview bindings.
 */
function attachShell(state: PopShellState, root: PreviewRoot): void {
    if (state.root && state.root !== root) unbindShell(state.root, true);
    state.root = root;
    if (root._mqPopBindings) return;
    const bindings: [string, EventListener, boolean?][] = [];
    root._mqPopBindings = bindings;
    const bind: RootBind = (type, listener, capture) => {
        root.addEventListener(type, listener, capture);
        bindings.push([type, listener as EventListener, capture]);
    };
    bindShellInputMode(root, bind);
    const { finePointer, libraryHover } = state.chunkDeps;
    bind('pointerover', event => {
        if (state.root !== root || event.pointerType !== 'mouse' || !finePointer.matches) return;
        const target = event.target as Element;
        const card = shellHoverCardFor(target, root, libraryHover);
        if (card) {
            card.classList.add('mq-mouse-hover');
            root._mqPopMouseHover = true;
            state.pendingHover = { root, target, x: event.clientX, y: event.clientY };
            ensurePreviewChunk(state);
        } else {
            shellCardFor(target, root, libraryHover)?.classList.remove('mq-mouse-hover');
        }
    });
    bind('pointermove', event => {
        if (event.pointerType === 'mouse' && state.pendingHover?.root === root) {
            state.pendingHover = { root, target: event.target as Element, x: event.clientX, y: event.clientY };
        } else if (event.pointerType === 'touch' && state.pendingTouch?.root === root &&
            state.pendingTouch.id === event.pointerId &&
            Math.hypot(event.clientX - state.pendingTouch.x, event.clientY - state.pendingTouch.y) > 10) {
            state.pendingTouch = null;
        }
    });
    bind('pointerout', event => {
        if (state.root !== root || event.pointerType !== 'mouse') return;
        const to = event.relatedTarget as Node | null;
        const fromCard = shellCardFor(event.target as Element, root, libraryHover);
        if (fromCard && to && fromCard.contains(to)) return;
        if (fromCard) fromCard.classList.remove('mq-mouse-hover');
        if (state.pendingHover?.root === root) state.pendingHover = null;
    });
    bindShellTouchAndMenu(state, root, bind);
}

/**
 * Release pre-mount listeners when a root hides or detaches before `preview.js` loads.
 * @param state Mutable lazy shell state.
 * @param root The surface root leaving view.
 */
function detachShell(state: PopShellState, root: PreviewRoot | null): void {
    if (!root) return;
    unbindShell(root, true);
    if (state.root === root) {
        state.root = null;
        clearShellPending(state);
    }
}

/**
 * Update the active pre-mount root when navigation or account monitoring clears it directly.
 * @param state Mutable lazy shell state.
 * @param value Replacement root or `null`.
 */
function setShellRoot(state: PopShellState, value: PreviewRoot | null): void {
    if (state.root === value && value) return;
    clearShellPending(state);
    unbindShell(state.root, true);
    state.root = value;
}

/**
 * Create a lightweight Pop facade before `preview.js` loads and delegate every member once mounted.
 * @param state Shared lazy shell state.
 * @returns A Pop owner that preserves synchronous cold-Home hooks until `preview.js` mounts.
 */
function createLazyPop(state: PopShellState): PopController {
    return {
        get root() { return state.mounted ? state.mounted.root : state.root; },
        set root(value: PreviewRoot | null) {
            if (state.mounted) state.mounted.root = value;
            else setShellRoot(state, value);
        },
        get card() { return state.mounted ? state.mounted.card : null; },
        get menu() { return state.mounted ? state.mounted.menu : null; },
        get node() { return state.mounted ? state.mounted.node : null; },
        get pointer() { return state.mounted ? state.mounted.pointer : null; },
        attach(root: PreviewRoot) {
            if (state.mounted) state.mounted.attach(root);
            else attachShell(state, root);
        },
        detach(root: PreviewRoot | null) {
            if (state.mounted) state.mounted.detach(root);
            else detachShell(state, root);
        },
        cancel() {
            if (state.mounted) state.mounted.cancel();
            else clearShellPending(state);
        },
        close(immediate?: boolean) {
            state.mounted?.close(!!immediate);
        },
        touchActivate(event: MouseEvent): boolean {
            return state.mounted ? state.mounted.touchActivate(event) : false;
        }
    } as unknown as PopController;
}

/**
 * Mount `Pop` directly when `preview.js` is already preloaded, or wrap it in an on-demand shell.
 * @param chunkDeps Live runtime dependencies passed through to `createPreviewChunk`.
 * @returns The synchronous preloaded Pop or lazy shell Pop.
 */
function createPopRuntime(chunkDeps: PreviewChunkDependencies): PopController {
    const preloaded = (window.__velvetfinChunks?.preview as PreviewChunkModule | undefined)?.createPreviewChunk;
    if (typeof preloaded === 'function') return preloaded(chunkDeps).Pop;
    return createLazyPop({
        chunkDeps,
        mounted: null,
        root: null,
        pendingHover: null,
        pendingTouch: null,
        pendingMenu: null,
        loading: null
    });
}

/**
 * Assemble the shared library hover, preview, and history owners in runtime order.
 * @param deps Live runtime owners and deferred route callbacks.
 * @returns The exact owners used across runtime surfaces.
 */
export function createPreviewRuntime(deps: PreviewRuntimeDependencies) {
    const { api, userId, libraryRoute, themeOn, librarySize, cardSizeFactor, data, userState, items, remember,
        startArtwork, browse, finePointer, reducedMotion, uncroppedCardUrl, playback, shortcutAttrs, setShortcutAttrs,
        posterUrl, landscapeArt, backdropUrl, logoUrl, imageUrl, dpr, img, progress, remaining, favButton, watchedButton,
        sessionLifetime } = deps;
    const LibraryHover = createLibraryHoverRuntime({
        api, userId, libraryRoute, themeOn, browse, librarySize, cardSizeFactor, data, userState,
        pop: function (): PopController { return Pop; },
        startArtwork, dpr, imageUrl, landscapeArt, uncroppedCardUrl
    });
    // Retain the same-URL history coordinator shared with Customize and Details.
    const PanelHistory = createPanelHistory();
    const Pop = createPopRuntime({
        libraryHover: LibraryHover, panelHistory: PanelHistory, api, userId, data, userState, items, remember,
        browse, finePointer, reducedMotion, playback, shortcutAttrs, setShortcutAttrs,
        posterUrl, landscapeArt, backdropUrl, logoUrl, imageUrl, dpr, img, progress, remaining, favButton, watchedButton,
        sessionLifetime
    });
    return { LibraryHover, Pop, PanelHistory };
}
