import { norm } from '../../data/collections';
import { waitForSession, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { BrowsePagingDependencies, FeedDefinition, FeedItem, FeedNode, FeedState } from './types';

interface RetainedFeedSnapshot {
    root: HTMLElement;
    key: string | null;
    ctx: string;
    actor: ActorScope;
    url: string;
    y: number;
    height: number;
    items: FeedItem[];
    sort: FeedState['sort'];
    order: FeedState['order'];
    type: FeedState['type'];
    filters: FeedState['filters'];
    title: FeedState['title'];
    generation: number;
    cancelled: boolean;
    interacted: boolean;
    input(this: void): void;
    stop(this: void): void;
}

interface RefreshOwner {
    node: FeedNode | null;
    key: string | null;
    state: FeedState | null;
    lifetime: AbortController | null;
    def: FeedDefinition | null;
    last: { state: FeedState; ctx: string; scrollY: number } | null;
    io: IntersectionObserver | null;
    refreshPosition: RetainedFeedSnapshot | null;
    frozen: boolean;
    context(key?: string | null): string;
    owner(): ActorScope | null;
    urlKey(): string | null;
    isOpen(): boolean;
    paint(): void;
    setTitle(title: string): void;
    cancelRefresh(token: RetainedFeedSnapshot | null): void;
    validRefresh(token: RetainedFeedSnapshot | null): boolean;
}

interface BrowseRefreshDependencies {
    sessionLifetime: SessionLifetime;
    home: { root: HTMLElement | null };
    visibility: {
        viewsGeneration: number;
        settingsKnown(): boolean;
        hidden(): string[];
        ready(): Promise<void>;
        verified(items: FeedItem[], actor: ActorScope): Promise<FeedItem[]>;
    };
    cardsFor: BrowsePagingDependencies['cardsFor'];
    cardTitles(): string;
}

const inputEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
const routeEvents = ['hashchange', 'popstate'];

/**
 * Save the loaded feed privately before the obsolete DOM is removed.
 * @param deps Runtime ownership and visibility.
 * @param owner The live Browse controller.
 * @param height The old surface height, used to keep the scroll position.
 */
function rememberSnapshot(deps: BrowseRefreshDependencies, owner: RefreshOwner, height: number): void {
    const prior = owner.refreshPosition;
    if (prior && owner.validRefresh(prior)) {
        prior.generation = deps.visibility.viewsGeneration;
        return;
    }
    if (prior) owner.cancelRefresh(prior);
    const root = deps.home.root;
    if (!root || !owner.isOpen() || !owner.state?.items.length) return;
    const state = owner.state;
    const token: RetainedFeedSnapshot = {
        root, key: owner.key, ctx: owner.context(), actor: owner.owner()!, url: location.href,
        y: owner.frozen && owner.last ? owner.last.scrollY : window.scrollY, height,
        items: state.items.slice(), sort: state.sort, order: state.order, type: state.type, filters: state.filters, title: state.title,
        generation: deps.visibility.viewsGeneration, cancelled: false, interacted: false,
        input() { token.interacted = true; },
        stop() { owner.cancelRefresh(token); }
    };
    if (!token.actor || !deps.sessionLifetime.isActive(token.actor)) return;
    owner.refreshPosition = token;
    inputEvents.forEach(type => window.addEventListener(type, token.input, { passive: true, capture: true }));
    routeEvents.forEach(type => window.addEventListener(type, token.stop, true));
}

const currentSnapshot = (deps: BrowseRefreshDependencies, owner: RefreshOwner, token: RetainedFeedSnapshot | null): boolean =>
    !!(token && !token.cancelled && owner.refreshPosition === token && token.root === deps.home.root && deps.sessionLifetime.isActive(token.actor) &&
        token.ctx === owner.context(token.key) && token.url === location.href && owner.urlKey() === token.key);

const releaseSnapshot = (owner: RefreshOwner, token: RetainedFeedSnapshot | null): void => {
    if (!token || owner.refreshPosition !== token) return;
    token.cancelled = true;
    inputEvents.forEach(type => window.removeEventListener(type, token.input, true));
    routeEvents.forEach(type => window.removeEventListener(type, token.stop, true));
    if (owner.node?.parentElement === token.root) owner.node.style.minHeight = '';
    owner.frozen = false;
    owner.refreshPosition = null;
};

const retainedUpdate = (deps: BrowseRefreshDependencies, owner: RefreshOwner): boolean =>
    !!(owner.isOpen() && owner.state && owner.state._libraryInvalid && owner.owner() &&
        deps.sessionLifetime.isActive(owner.owner()) && owner.last!.ctx === owner.context() && owner.urlKey() === owner.key);

const retainUntilRefresh = (deps: BrowseRefreshDependencies, owner: RefreshOwner): boolean => {
    if (!owner.isOpen() || !owner.state || !owner.owner() || !deps.sessionLifetime.isActive(owner.owner()) ||
        owner.last!.ctx !== owner.context() || owner.urlKey() !== owner.key ||
        !deps.visibility.settingsKnown() || deps.visibility.hidden().length) return false;
    owner.state._libraryInvalid = true;
    owner.lifetime?.abort();
    // The obsolete page cannot publish or continue loading its previous offsets.
    owner.state.loading = false;
    if (owner.io) {
        owner.io.disconnect();
        owner.io = null;
    }
    owner.paint();
    return true;
};

const sameFeed = (owner: RefreshOwner, node: FeedNode, state: FeedState): boolean =>
    owner.state === state && owner.node === node && node.isConnected;

const snapshotCheck = (deps: BrowseRefreshDependencies, owner: RefreshOwner, node: FeedNode, state: FeedState,
    token: RetainedFeedSnapshot, generation: number) => () => {
    if (!owner.validRefresh(token)) {
        owner.cancelRefresh(token);
        return false;
    }
    return sameFeed(owner, node, state) && deps.visibility.settingsKnown() &&
        generation === deps.visibility.viewsGeneration && generation === token.generation;
};

const snapshotError = (owner: RefreshOwner, token: RetainedFeedSnapshot, state: FeedState): void => {
    owner.cancelRefresh(token);
    state.loading = false;
    state.error = true;
    owner.paint();
};

const publishSnapshot = (deps: BrowseRefreshDependencies, owner: RefreshOwner, node: FeedNode, state: FeedState,
    token: RetainedFeedSnapshot, items: FeedItem[], current: () => boolean): void => {
    // Verified titles remain available, while old server offsets stay retired.
    Object.assign(state, {
        sort: token.sort, order: token.order, type: token.type, filters: token.filters, title: token.title, items,
        titles: deps.cardTitles(), seen: new Set(items.map(item => norm(item.Id))), loading: false, _libraryInvalid: true
    });
    const def = owner.def!;
    const cards = deps.cardsFor(items, def.kind, { tagFor: def.tagFor, poster: def.kind !== 'continue', caption: true });
    if (!current()) return;
    node._ui.grid.append(...cards);
    if (state.title) owner.setTitle(state.title);
    owner.paint();
    owner.cancelRefresh(token);
    if (!token.interacted) window.scrollTo(0, token.y);
    if (owner.last?.state === state) owner.last.scrollY = token.interacted ? window.scrollY : token.y;
};

/**
 * Revalidate the retained titles before restoring them and the scroll position.
 * @param deps Runtime ownership, visibility and card rendering.
 * @param owner The live Browse controller.
 * @param token The retained snapshot.
 * @param state The replacement feed state.
 */
async function restoreSnapshot(deps: BrowseRefreshDependencies, owner: RefreshOwner, token: RetainedFeedSnapshot,
    state: FeedState): Promise<void> {
    const node = owner.node!, signal = owner.lifetime!.signal, generation = token.generation;
    const ownsSnapshot = snapshotCheck(deps, owner, node, state, token, generation);
    const current = () => !signal.aborted && ownsSnapshot();
    state.loading = true;
    owner.paint();
    try {
        await waitForSession(deps.visibility.ready(), signal);
        if (!current()) return;
        const items = await waitForSession(deps.visibility.verified(token.items, token.actor), signal);
        if (!current()) return;
        publishSnapshot(deps, owner, node, state, token, items, current);
    } catch {
        // Membership that could not be verified stays out of the DOM.
        if (current()) snapshotError(owner, token, state);
    } finally {
        // A settings change can invalidate an await without rebuilding this node.
        if (!signal.aborted && sameFeed(owner, node, state) && state.loading && generation === token.generation) {
            snapshotError(owner, token, state);
        }
    }
}

const reserveRefreshHeight = (node: FeedNode, token: RetainedFeedSnapshot): void => {
    if (token.height > 0) node.style.minHeight = Math.ceil(token.height) + 'px';
};

const prepareNewFeed = (owner: RefreshOwner, token: RetainedFeedSnapshot | null, preserveScroll: boolean): void => {
    if (!token && !preserveScroll) window.scrollTo(0, 0);
    if (token) owner.cancelRefresh(token);
};

/**
 * Create the retained-library refresh methods for the Browse controller.
 * @param deps Runtime ownership, visibility and card rendering.
 * @returns The notification and snapshot methods.
 */
export function createBrowseRefresh(deps: BrowseRefreshDependencies) {
    return {
        rememberRefresh(this: RefreshOwner, height: number) { rememberSnapshot(deps, this, height); },
        refreshForRoot(this: RefreshOwner, root: HTMLElement) {
            const token = this.refreshPosition;
            if (token && token.root !== root) {
                this.cancelRefresh(token);
                return null;
            }
            return token;
        },
        validRefresh(this: RefreshOwner, token: RetainedFeedSnapshot | null) { return currentSnapshot(deps, this, token); },
        cancelRefresh(this: RefreshOwner, token: RetainedFeedSnapshot | null) { releaseSnapshot(this, token); },
        hasLibraryUpdate(this: RefreshOwner) { return retainedUpdate(deps, this); },
        queueLibraryRefresh(this: RefreshOwner) { return retainUntilRefresh(deps, this); },
        restoreLibrarySnapshot(this: RefreshOwner, token: RetainedFeedSnapshot, state: FeedState) {
            return restoreSnapshot(deps, this, token, state);
        },
        reserveRefreshHeight(this: RefreshOwner, token: RetainedFeedSnapshot) { reserveRefreshHeight(this.node!, token); },
        prepareNewFeed(this: RefreshOwner, token: RetainedFeedSnapshot | null, preserveScroll = false) {
            prepareNewFeed(this, token, preserveScroll);
        },
        refreshScrollY(restore: boolean, last: RefreshOwner['last'], replay: boolean, token: RetainedFeedSnapshot | null) {
            if (restore) return last!.scrollY;
            return replay ? token!.y : 0;
        }
    };
}
