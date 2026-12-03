import { scheduleFrame } from '../../core/scheduler';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { watchPanelRoute, type createPanelHistory } from '../customize/history';
import type { arrangeDetailsLayout } from './layout';

type DetailPage = Parameters<typeof arrangeDetailsLayout<ActorScope>>[0];
type Collection = NonNullable<DetailPage['_mqDetailLayout']>['collections'][number];

interface CollectionModal {
    page: DetailPage;
    section: Element;
    sections: Element[];
    panel: HTMLElement;
    opener: HTMLElement;
    overlay: HTMLDivElement;
    inert: { node: HTMLElement; value: boolean }[];
    cleanup(): void;
    releaseHistory?: (navigate: boolean) => void;
}

interface CollectionOwner {
    page: DetailPage | null;
    lifetime: AbortController | null;
    modal: CollectionModal | null;
    invalidate(page: DetailPage): void;
    openCollection(page: DetailPage, section: Element, opener: HTMLElement): void;
    closeModal(restoreFocus?: boolean): void;
}

interface CollectionDependencies {
    data: { sessionLifetime: SessionLifetime };
    history: Pick<ReturnType<typeof createPanelHistory>, 'pending' | 'wait' | 'enter'>;
    pop: { cancel(): void; close(immediate: boolean): void };
}

const nativeDialogOpen = () =>
    document.querySelector('.dialogContainer .dialog:not(.hide), .MuiModal-root:not([aria-hidden="true"]):not(.MuiModal-hidden)');

const collectionMounted = (page: DetailPage, { overlay, panel, sections }: Pick<Collection, 'overlay' | 'panel' | 'sections'>): boolean =>
    overlay.parentNode === page && panel.parentNode === overlay && sections.every(node => panel.contains(node));

const trapTab = (panel: HTMLElement, closeButton: HTMLButtonElement, event: KeyboardEvent): void => {
    const nodes = Array.from(panel.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'))
        .filter(node => node.offsetParent !== null);
    const first = nodes[0] || closeButton, last = nodes[nodes.length - 1] || closeButton;
    const index = nodes.indexOf(document.activeElement as HTMLElement);
    const outside = event.shiftKey ? last : first, step = event.shiftKey ? -1 : 1;
    const next = index < 0 ? outside : nodes[(index + step + nodes.length) % nodes.length];
    next.focus();
    event.preventDefault();
};

const bindCollectionModal = (entry: Collection, close: () => void): (() => void) => {
    const { closeButton, overlay, panel } = entry;
    let artworkBox: Element | null = null;
    let focusFrame: number | null = null;
    const setArtworkBox = (box: Element | null) => {
        if (box === artworkBox) return;
        artworkBox?.classList.remove('mq-detail-artwork-focus');
        artworkBox = box;
        artworkBox?.classList.add('mq-detail-artwork-focus');
    };
    const focusedArtwork = () => {
        const node = document.activeElement;
        return node?.tagName === 'A' && node.classList.contains('cardImageContainer') && panel.contains(node) ? node : null;
    };
    const syncArtworkFocus = () => {
        const artwork = focusedArtwork();
        setArtworkBox(artwork?.matches(':focus-visible') ? artwork.closest('.cardBox') : null);
    };
    const queueArtworkFocus = () => {
        if (focusFrame !== null || !focusedArtwork()) return;
        // Input modality can change on the same focused link without a focusin event.
        focusFrame = scheduleFrame(() => {
            focusFrame = null;
            syncArtworkFocus();
        });
    };
    const onKey = (event: KeyboardEvent) => {
        if (nativeDialogOpen()) return; // Native item menus above this modal own their keys.
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
        if (event.key === 'Tab') trapTab(panel, closeButton, event);
        else queueArtworkFocus();
    };
    const onFocus = (event: FocusEvent) => {
        if (!panel.contains(event.target as Node) && !nativeDialogOpen()) closeButton.focus({ preventScroll: true });
        syncArtworkFocus();
    };
    const onBlur = () => setArtworkBox(null);
    let outsideDown = false;
    const onDown = (event: PointerEvent) => {
        outsideDown = event.target === overlay;
        queueArtworkFocus();
    };
    const onClick = (event: MouseEvent) => { if (event.target === overlay && outsideDown) close(); };
    overlay.addEventListener('pointerdown', onDown);
    overlay.addEventListener('click', onClick);
    closeButton.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus, true);
    panel.addEventListener('focusout', onBlur);
    return () => {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('focusin', onFocus, true);
        panel.removeEventListener('focusout', onBlur);
        overlay.removeEventListener('pointerdown', onDown);
        overlay.removeEventListener('click', onClick);
        closeButton.removeEventListener('click', close);
        if (focusFrame !== null) window.cancelAnimationFrame(focusFrame);
        setArtworkBox(null);
    };
};

const revealCollection = (section: Element): void => {
    // Hidden native scrollers can defer images until the grid is revealed.
    section.querySelectorAll<HTMLElement>('[data-src]').forEach(node => {
        const src = node.getAttribute('data-src');
        if (!src) return;
        if (node.tagName === 'IMG') (node as HTMLImageElement).src = src;
        else node.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
    });
};

const openMountedCollection = (deps: CollectionDependencies, owner: CollectionOwner, page: DetailPage,
    entry: Collection, opener: HTMLElement): void => {
    deps.pop.cancel();
    deps.pop.close(true);
    const { section, sections, closeButton, overlay, panel } = entry;
    const modal: CollectionModal = { page, section, sections, panel, opener, overlay, inert: [], cleanup() {} };
    // Keep the mounted grid and its native controller in the same page-local overlay.
    overlay.hidden = false;
    panel.hidden = false;
    for (const child of Array.from(page.children) as HTMLElement[]) {
        if (child === overlay) continue;
        modal.inert.push({ node: child, value: child.inert });
        child.inert = true;
    }
    owner.modal = modal;
    page.classList.add('mq-detail-modal-active');
    document.documentElement.classList.add('mq-detail-modal-open');
    opener.setAttribute('aria-expanded', 'true');
    const releaseBindings = bindCollectionModal(entry, () => { owner.closeModal(); });
    // Jellyfin can replace the page or its children without a native hide event.
    const ownership = new MutationObserver(() => {
        if (owner.modal === modal && (!page.isConnected || !page.classList.contains('mq-detail-layout') || !collectionMounted(page, modal))) {
            owner.closeModal(false);
        }
    });
    ownership.observe(document.documentElement, { childList: true, subtree: true });
    ownership.observe(page, { attributes: true, attributeFilter: ['class'] });
    modal.cleanup = () => {
        ownership.disconnect();
        releaseBindings();
    };
    modal.releaseHistory = deps.history.enter(() => { if (owner.modal === modal) owner.closeModal(); });
    sections.forEach(revealCollection);
    closeButton.focus({ preventScroll: true });
};

/**
 * Keep the latest collection selection while the shared native Back settles.
 * @param history The existing panel history coordinator.
 * @returns A waiter scoped to the current Details view and route.
 */
function createCollectionHistoryWait(history: CollectionDependencies['history']) {
    let selection: { signal: AbortSignal; route: ReturnType<typeof watchPanelRoute>; resume: () => void } | null = null;
    const retire = () => {
        const previous = selection;
        selection = null;
        previous?.route.close();
    };
    const finish = async (queued: NonNullable<typeof selection>): Promise<void> => {
        await history.wait(queued.route.signal);
        if (selection !== queued) return;
        const active = queued.route.current();
        retire();
        if (active) queued.resume();
    };
    return (owner: CollectionOwner, page: DetailPage, section: Element, opener: HTMLElement, signal: AbortSignal): boolean => {
        if (!history.pending) { retire(); return false; }
        const resume = () => { owner.openCollection(page, section, opener); };
        if (selection?.signal === signal) { selection.resume = resume; return true; }
        retire();
        selection = { signal, route: watchPanelRoute(retire, signal), resume };
        void finish(selection);
        return true;
    };
}

/**
 * Bind the Details collection overlay to its existing page and history owner.
 * @param deps The live actor guard, shared panel history, and preview controls.
 * @returns The Details methods for opening and closing mounted native collections.
 */
export function createCollectionModal(deps: CollectionDependencies) {
    const waitForHistory = createCollectionHistoryWait(deps.history);
    return {
        openCollection(this: CollectionOwner, page: DetailPage, section: Element, opener: HTMLElement) {
            const actor = page._mqDetailActor;
            if (!actor?.uid || !deps.data.sessionLifetime.isActive(actor)) { this.invalidate(page); return; }
            const signal = this.lifetime?.signal;
            if (this.page !== page || !signal || signal.aborted || !page.contains(opener)) return;
            if (waitForHistory(this, page, section, opener, signal)) return;
            const entry = page._mqDetailLayout?.collections.find(value => value.section === section);
            if (!page.isConnected || !entry || !collectionMounted(page, entry)) return;
            const visible = entry.sections.filter(node => !node.classList.contains('hide'));
            if (!visible.length) return;
            this.closeModal(false);
            if (waitForHistory(this, page, section, opener, signal)) return;
            openMountedCollection(deps, this, page, entry, opener);
        },
        closeModal(this: CollectionOwner, restoreFocus?: boolean) {
            const modal = this.modal;
            if (!modal) return;
            this.modal = null;
            modal.cleanup();
            modal.releaseHistory?.(modal.page.isConnected);
            modal.inert.forEach(entry => { entry.node.inert = entry.value; });
            modal.panel.hidden = true;
            modal.overlay.hidden = true;
            modal.page.classList.remove('mq-detail-modal-active');
            document.documentElement.classList.remove('mq-detail-modal-open');
            modal.opener.setAttribute('aria-expanded', 'false');
            if (restoreFocus !== false && modal.opener.isConnected) modal.opener.focus({ preventScroll: true });
        }
    };
}
