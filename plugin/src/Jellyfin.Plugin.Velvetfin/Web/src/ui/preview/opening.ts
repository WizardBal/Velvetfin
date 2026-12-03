import { norm } from '../../data/collections';
import { createViewLifetime, waitForView, type SessionLifetime } from '../../session/lifetime';
import type { NativeServerId, NativeServerIdentity } from '../../session/native-client';
import type { ActorScope } from '../../storage/scope';
import type { PreviewNode } from './lifecycle';

interface PreviewItem {
    Id?: Exclude<Parameters<typeof norm>[0], undefined>;
    Type?: string;
    Overview?: string | null;
    Genres?: string[];
    MediaSources?: unknown;
    _mqFull?: boolean;
}

interface PreviewRoot extends HTMLElement { _mqActor?: ActorScope }
interface PreviewOpenOwner {
    root: PreviewRoot | null;
    node: PreviewNode | null;
    menu: unknown;
    pendingLookup: AbortController | null;
    scrolling: boolean;
    touchPending: boolean;
    pointer: { x: number; y: number } | null;
    pageKey(): string;
    hoverCardFor(target: Element): HTMLElement | null;
    open(card: HTMLElement, mode?: string): HTMLElement | null | undefined;
    show(card: HTMLElement, item: PreviewItem, native: boolean, mode?: string): PreviewNode | null | undefined;
    loadPreviewMetadata(item: PreviewItem, actor: ActorScope): Promise<boolean>;
    updateInfo(shown: HTMLElement, item: PreviewItem): void;
}

interface PreviewOpenDependencies {
    libraryHover: { eligible(root: HTMLElement | null): boolean; peek(card: HTMLElement): PreviewItem | null; load(card: HTMLElement): Promise<PreviewItem | null> };
    userState: { load(item: PreviewItem): Promise<PreviewItem | null> };
    data: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    items: { get(id: string): PreviewItem | undefined };
    userId(): ActorScope['uid'];
    api(): NativeServerIdentity | null | undefined;
    remember(item: PreviewItem): void;
}

interface PreviewSource {
    root: PreviewRoot | null;
    card: HTMLElement;
    route: string;
    id: string | null;
}

interface NativeActor { uid: ActorScope['uid']; client: NativeServerIdentity | null | undefined; server: NativeServerId }

const supportedPreviewTypes = ['Movie', 'Series', 'Season', 'Episode', 'Video', 'Trailer', 'MusicVideo'];

/**
 * Release the pending preview wait when the gesture retires.
 * @param owner The live preview with the current lookup.
 */
export function cancelPendingPreviewLookup(owner: Pick<PreviewOpenOwner, 'pendingLookup'>): void {
    owner.pendingLookup?.abort();
    owner.pendingLookup = null;
}

const nativeActorStillOwns = (deps: PreviewOpenDependencies, actor: NativeActor): boolean =>
    actor.uid === deps.userId() && actor.client === deps.api() && actor.server === actor.client!.serverId!();

const matchingPointer = (owner: PreviewOpenOwner, card: HTMLElement): boolean => {
    if (!owner.pointer) return false;
    const hit = document.elementFromPoint(owner.pointer.x, owner.pointer.y);
    return !!hit && owner.hoverCardFor(hit) === card;
};

const ownsMountedNativePreview = (owner: PreviewOpenOwner, source: PreviewSource, shown: HTMLElement): boolean => {
    const { root, card, route, id } = source;
    return shown.isConnected && route === owner.pageKey() && owner.node === shown && root === owner.root && card.isConnected &&
        root!.contains(card) && card.getAttribute('data-id') === id;
};

/**
 * Confirm that a native library lookup still owns the preview or its pending dwell.
 * @param owner The live preview receiver.
 * @param source The source captured before the lookup.
 * @param actor The captured native client, user and server.
 * @param deps The current runtime dependencies.
 * @param shown The synchronous preview, if one already mounted.
 * @param item The resolved native metadata.
 * @param mode The original activation mode.
 */
function applyNativePreview(owner: PreviewOpenOwner, source: PreviewSource, actor: NativeActor, deps: PreviewOpenDependencies,
    shown: HTMLElement | null | undefined, item: PreviewItem | null | undefined, mode?: string): void {
    const { root, card, route, id } = source;
    if (shown) {
        if (ownsMountedNativePreview(owner, source, shown) && deps.libraryHover.eligible(root) && nativeActorStillOwns(deps, actor) && item) {
            // Keep the focused buttons and native menu anchor intact.
            owner.updateInfo(shown, item);
        }
        return;
    }
    if (!item || supportedPreviewTypes.indexOf(item.Type!) === -1 || route !== owner.pageKey() ||
        owner.menu || owner.scrolling || owner.root !== root || !root || !root.isConnected || !root.contains(card) || !card.isConnected ||
        card.getAttribute('data-id') !== id || !nativeActorStillOwns(deps, actor) || !deps.libraryHover.eligible(root) || document.hidden) return;
    if (matchingPointer(owner, card)) owner.show(card, item, true, mode);
}

/**
 * Open a native snapshot immediately and fetch only the enrichment the existing gesture permits.
 * @param owner The live Pop controller.
 * @param card The native source card.
 * @param mode The original activation mode.
 * @param deps The native card and actor dependencies.
 * @returns The synchronous preview result, if one can mount.
 */
function openNativePreview(owner: PreviewOpenOwner, card: HTMLElement, mode: string | undefined,
    deps: PreviewOpenDependencies): HTMLElement | null | undefined {
    const root = owner.root, route = owner.pageKey();
    const uid = deps.userId(), client = deps.api(), server = client && client.serverId!(), id = card.getAttribute('data-id');
    const snapshot = deps.libraryHover.peek(card);
    const shown = snapshot ? owner.show(card, snapshot, true, mode) : null;
    if (mode === 'touch' && !shown) return null;
    const lifetime = createViewLifetime(deps.sessionLifetime.adopt(deps.data.scope()).signal);
    if (shown) shown._mqNativeMetadataLifetime = lifetime;
    else owner.pendingLookup = lifetime;
    void waitForView(deps.libraryHover.load(card), lifetime.signal).then(item => {
        if (!lifetime.signal.aborted) applyNativePreview(owner, { root, card, route, id }, { uid, client, server }, deps, shown, item, mode);
    }).catch(err => { console.debug('[Velvetfin] preview item unavailable', err); }).finally(() => {
        lifetime.abort();
        if (shown) delete shown._mqNativeMetadataLifetime;
        if (owner.pendingLookup === lifetime) owner.pendingLookup = null;
    });
    return shown;
}

const ownsHomeCard = (owner: PreviewOpenOwner, source: Pick<PreviewSource, 'root' | 'card' | 'id'>): boolean => {
    const { root, card, id } = source;
    return owner.root === root && root!.isConnected && card.isConnected && root!.contains(card) && card.getAttribute('data-id') === id;
};

/**
 * Load an evicted Home title and reopen only the same pending hover or explicit request.
 * @param owner The live Pop controller.
 * @param card The source card.
 * @param mode The original activation mode.
 * @param actor The Home request actor.
 * @param deps The current item and actor dependencies.
 */
function reopenHomePreview(owner: PreviewOpenOwner, card: HTMLElement, mode: string | undefined, actor: ActorScope,
    deps: PreviewOpenDependencies): void {
    const root = owner.root, route = owner.pageKey();
    const id = card.getAttribute('data-id'), pointerRequest = !!owner.pointer;
    const source = { root, id, card };
    const lookup = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    owner.pendingLookup = lookup;
    void waitForView(deps.userState.load({ Id: id }), lookup.signal).then(full => {
        if (!full || lookup.signal.aborted || !deps.sessionLifetime.isActive(actor) || !ownsHomeCard(owner, source) ||
            route !== owner.pageKey() || owner.menu || owner.scrolling || document.hidden) return;
        if (pointerRequest && !matchingPointer(owner, card)) return;
        full._mqFull = true; deps.remember(full);
        owner.open(card, mode);
    }).catch(err => { console.debug('[Velvetfin] preview item unavailable', err); }).finally(() => {
        lookup.abort();
        if (owner.pendingLookup === lookup) owner.pendingLookup = null;
    });
}

/**
 * Let the mounted popup stop waiting while its actor can still use the metadata.
 * @param owner The live preview controller.
 * @param shown The popup that is waiting for its synopsis.
 * @param item The cached Home title.
 * @param actor The request owner.
 */
function enrichMountedHomePreview(owner: PreviewOpenOwner, shown: PreviewNode, item: PreviewItem, actor: ActorScope): void {
    const route = owner.pageKey();
    void waitForView(owner.loadPreviewMetadata(item, actor), shown._mqContentLifetime!.signal).then(enriched => {
        if (enriched && shown.isConnected && owner.node === shown && route === owner.pageKey()) owner.updateInfo(shown, item);
    }).catch(err => { console.debug('[Velvetfin] preview metadata unavailable', err); });
}

/**
 * Open from the current Home record, keeping native touch navigation synchronous.
 * @param owner The live Pop controller.
 * @param card The source card.
 * @param mode The original activation mode.
 * @param deps The current item and actor dependencies.
 * @returns The synchronous preview result, if one can mount.
 */
function openHomePreview(owner: PreviewOpenOwner, card: HTMLElement, mode: string | undefined,
    deps: PreviewOpenDependencies): HTMLElement | null | undefined {
    const actor = deps.data.scope();
    if (!actor.uid || !actor.client || (owner.root && owner.root._mqActor && !deps.sessionLifetime.isActive(owner.root._mqActor))) return;
    const item = deps.items.get(norm(card.getAttribute('data-id')));
    if (!card.isConnected || !owner.root) return;
    if (!item) {
        if (mode === 'touch') return null;
        reopenHomePreview(owner, card, mode, actor, deps);
        return;
    }
    const shown = owner.show(card, item, false, mode);
    if (shown && !item._mqFull && (!item.Overview || (item.Type !== 'Series' && !item.MediaSources))) enrichMountedHomePreview(owner, shown, item, actor);
    return shown;
}

/**
 * Bind preview opening and metadata enrichment to the live runtime.
 * @param deps The current item, actor and native preview dependencies.
 * @returns The methods installed on Pop.
 */
export function createPreviewOpening(deps: PreviewOpenDependencies) {
    const homeMetadata = new WeakMap<PreviewItem, { signal: AbortSignal; result: Promise<boolean> }>();
    return {
        open(this: PreviewOpenOwner, card: HTMLElement, mode?: string) {
            if (mode === 'touch') this.touchPending = false;
            if (this.menu) return;
            cancelPendingPreviewLookup(this);
            return card.classList.contains('mqh-card') ? openHomePreview(this, card, mode, deps) : openNativePreview(this, card, mode, deps);
        },
        loadPreviewMetadata(item: PreviewItem, actor: ActorScope) {
            if (!deps.sessionLifetime.isActive(actor)) return Promise.resolve(false);
            const { signal } = deps.sessionLifetime.adopt(actor);
            const active = homeMetadata.get(item);
            if (active?.signal === signal) return active.result;
            const result = waitForView(deps.userState.load(item), signal).then(full => {
                if (!full || signal.aborted || !deps.sessionLifetime.isActive(actor)) return false;
                Object.assign(item, full);
                item._mqFull = true;
                return true;
            }).finally(() => {
                if (homeMetadata.get(item)?.result === result) homeMetadata.delete(item);
            });
            homeMetadata.set(item, { signal, result });
            return result;
        }
    };
}
