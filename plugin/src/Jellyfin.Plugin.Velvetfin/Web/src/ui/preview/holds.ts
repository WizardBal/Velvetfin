import { createDeferredJob } from '../../core/scheduler';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { HashParts } from '../../router/hash';

type Feed = { _favoriteInvalid?: boolean; _playedInvalid?: boolean };
interface BrowseHold {
    state: Feed | null;
    key: string | null;
    path: string | null;
    isOpen(): boolean;
    owner(): ActorScope | null;
    hashParts(): HashParts | null;
    urlKey(): string | null;
    activeDialog(): Element | null;
    sync(): void;
    setUrl(key: string | null, push: boolean): boolean;
}
interface HoldDependencies {
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime };
    browse(this: void): BrowseHold;
}
export interface PreviewHold {
    node: HTMLElement | null;
    cleanup(): void;
    browseState?: Feed | null;
    browseKey?: string | null;
    browsePath?: string | null;
}
interface NativeHold extends PreviewHold {
    dialog: HTMLElement | null;
    timeout: ReturnType<typeof createDeferredJob>;
    observer?: MutationObserver;
    browseState: Feed | null;
    browseKey: string | null;
    browsePath: string | null;
    actor: ActorScope;
}
interface HoldOwner {
    node: HTMLElement | null;
    card: HTMLElement | null;
    menu: PreviewHold | null;
    touchMode: boolean;
    cancel(): void;
    cancelClose(): void;
    close(immediate: boolean): void;
    scheduleClose(): void;
}

/**
 * Keep the original preview and feed anchored until Jellyfin dismisses its menu.
 * @param owner The live Pop owner.
 * @param deps The live actor and Browse owners.
 */
function holdNativeMenu(owner: HoldOwner, deps: HoldDependencies): void {
    const { data, browse } = deps;
    if (owner.menu) return;
    const feed = browse();
    if (!owner.node && !feed.isOpen()) return;
    const browseState = feed.isOpen() ? feed.state : null;
    const actor = browseState ? feed.owner() : data.scope();
    if (!actor || !data.sessionLifetime.isActive(actor)) return;
    owner.cancel();
    owner.cancelClose();
    const hold: NativeHold = { node: owner.node, dialog: null, timeout: createDeferredJob(), cleanup: null!,
        browseState: browseState, browseKey: feed.key, browsePath: feed.path, actor: actor };
    const release = function () {
        if (owner.menu !== hold) return;
        owner.menu = null;
        hold.cleanup();
        const parts = feed.hashParts();
        // The native dialog router may have dropped mq while pushing its own history entry.
        // Keep the feed's address after dismissal, unless the person navigated elsewhere.
        if (hold.browseState && data.sessionLifetime.isActive(hold.actor) && feed.state === hold.browseState && feed.isOpen() && parts && parts.path === hold.browsePath && !feed.urlKey()) {
            if (feed.activeDialog()) feed.sync();
            else {
                feed.setUrl(hold.browseKey, false);
                // replaceState emits no route event. Reopen/rebind the
                // retained feed after the native anchor is released.
                feed.sync();
            }
        }
        if (hold.browseState && (hold.browseState._favoriteInvalid || hold.browseState._playedInvalid) && data.sessionLifetime.isActive(hold.actor) && feed.state === hold.browseState) feed.sync();
        if (owner.card && !owner.card.isConnected) { owner.close(true); return; }
        if (!owner.touchMode && hold.node && owner.node === hold.node && !hold.node.matches(':hover') && !hold.node.contains(document.activeElement)) owner.scheduleClose();
    };
    const onOpen = function (e: Event) {
        const dialog = e.target as HTMLElement;
        if (!dialog.classList || !dialog.classList.contains('actionSheet')) return;
        hold.dialog = dialog;
        hold.timeout.finish();
        hold.timeout = createDeferredJob();
        hold.timeout.schedule(60000, release);
        hold.observer = new MutationObserver(function () { if (!dialog.isConnected) release(); });
        hold.observer.observe(document.body, { childList: true, subtree: true });
        document.removeEventListener('open', onOpen, true);
        // Jellyfin emits close after removing the dialog, so listen on the dialog itself.
        dialog.addEventListener('close', release);
    };
    hold.cleanup = function () {
        hold.timeout.finish();
        document.removeEventListener('open', onOpen, true);
        if (hold.dialog) hold.dialog.removeEventListener('close', release);
        if (hold.observer) hold.observer.disconnect();
    };
    owner.menu = hold;
    // Listen before the button's delegated action starts; the native open event doesn't bubble.
    document.addEventListener('open', onOpen, true);
    // An API/import failure may prevent any menu opening. Never leave the preview pinned forever.
    hold.timeout.schedule(15000, release);
}

/**
 * Install the preview holds used by native action sheets and Velvetfin panels.
 * @param deps The live Browse and actor owners.
 * @returns The hold methods installed on Pop.
 */
export function createPreviewHolds(deps: HoldDependencies) {
    return {
        holdForMenu: function (this: HoldOwner) { holdNativeMenu(this, deps); },
        holdFor: function (this: HoldOwner, close: () => void) {
            this.cancel();
            this.cancelClose();
            const hold = { node: this.node!, cleanup: close };
            this.menu = hold;
            return hold;
        },
        releaseHold: function (this: HoldOwner, hold: { node: HTMLElement }) {
            this.menu = null;
            if (!this.touchMode && !hold.node.matches(':hover') && !hold.node.contains(document.activeElement)) this.scheduleClose();
        }
    };
}
