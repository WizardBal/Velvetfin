import { ensureStylesheet } from '../../core/lazy-style';
import { createDeferredJob } from '../../core/scheduler';
import { norm } from '../../data/collections';
import type { HashParts } from '../../router/hash';
import type { ActorScope } from '../../storage/scope';
import { createViewLifetime, type SessionLifetime } from '../../session/lifetime';
import type { BrowseDefinition } from './definitions';
import type { PreviewHold } from '../preview/holds';
import { openHomeReturn, restoreHomeReturn, type HomeReturn } from './home-return';
import type { FeedItem, FeedNode, FeedState } from './types';

interface OpenOptions { fromUrl?: boolean; fresh?: boolean; preserveFocus?: boolean; preserveScroll?: boolean; targetRoot?: HTMLElement; }
interface SyncOptions extends Omit<OpenOptions, 'fromUrl'> { shown?: boolean; historyTraversal?: boolean; }
interface Hero { pause(paused: boolean): void; shouldPause(): boolean; }

type HomeRoot = HTMLElement & { _mqhHero?: Hero | null };
type NavigationFeedState = FeedState & { _serviceCatalogExpired?: boolean };
type RefreshPosition = Pick<FeedState, 'sort' | 'order' | 'type' | 'filters' | 'title'>;

interface RememberedFeed {
    root: HTMLElement | null;
    key: string;
    ctx: string;
    actor: ActorScope;
    state: NavigationFeedState;
    scrollY: number;
    at: number;
}

interface DialogHold {
    state: NavigationFeedState | null;
    key: string | null;
    actor: ActorScope;
    dialog: Element;
    observer: MutationObserver;
}

type MenuHold = Pick<PreviewHold, 'browseState' | 'browseKey' | 'browsePath'>;

interface NavigationOwner {
    node: FeedNode | null;
    key: string | null;
    def: BrowseDefinition | null;
    state: NavigationFeedState | null;
    lifetime: AbortController | null;
    backPending: boolean;
    io: IntersectionObserver | null;
    inUrl: boolean;
    path: string | null;
    routeUrl: string | null;
    homeReturn: HomeReturn | null;
    stopHomeReturn: (() => void) | null;
    last: RememberedFeed | null;
    dialogHold: DialogHold | null;
    frozen: boolean;
    stopScrollRestore: (() => void) | null;
    refreshPosition: RefreshPosition | null;
    context(key?: string | null): string;
    isOpenIn(root: HomeRoot | null): boolean;
    isOpen(): boolean;
    owner(): ActorScope | null;
    open(key: string, options?: OpenOptions): void;
    close(options?: Pick<SyncOptions, 'historyTraversal'> & Pick<OpenOptions, 'fromUrl'>): void;
    detach(): HomeRoot | null;
    detachLibrary?(page?: HTMLElement | null): void;
    activeDialog(): Element | null;
    setDialogHold(hold: DialogHold | null): void;
    sync(options?: SyncOptions): void;
    restoreScroll(y: number, state: NavigationFeedState | null): void;
    hashParts(): HashParts | null;
    urlKey(): string | null;
    setUrl(key: string | null, push: boolean): boolean;
    refreshForRoot(root: HomeRoot): RefreshPosition | null;
    validRefresh(position: RefreshPosition | null): boolean;
    cancelRefresh(position: RefreshPosition | null, restore: boolean): void;
    reserveRefreshHeight(position: RefreshPosition): void;
    prepareNewFeed(position: RefreshPosition | null, preserveScroll?: boolean): void;
    refreshScrollY(restore: boolean, last: RememberedFeed | null, replay: boolean, position: RefreshPosition | null): number;
    restoreLibrarySnapshot(position: RefreshPosition, state: NavigationFeedState): Promise<void>;
    fresh(key: string, definition: BrowseDefinition): NavigationFeedState;
    build(key: string, definition: BrowseDefinition, state: NavigationFeedState): FeedNode;
    setTitle(title: string): void;
    paint(): void;
    watch(): void;
    load(): Promise<void>;
    change(patch: object, reconcile: boolean): void;
    retryPartial(state: NavigationFeedState, actor: ActorScope): void;
}

interface BrowseNavigationDependencies {
    sessionLifetime: SessionLifetime;
    data: { scope(): ActorScope; emptyParents: { clear(): void } };
    home: { root: HomeRoot | null; hero: Hero | null; refreshLive?(): void; updateFeeds?(): void };
    pop: { menu: MenuHold | null; cancel(): void; close(immediate: boolean): void };
    services: { fingerprint(): string; resumeRows(root: HomeRoot | null): void };
    homeOn(): boolean;
    infiniteScrollOn(): boolean;
    cardTitles(): string;
    homeVisible(root: HomeRoot): boolean;
    resolveFeed(key: string): BrowseDefinition | null;
    parseUrl(href: string, base: string): URL;
    parseQuery(query: string): URLSearchParams;
    userId(): ActorScope['uid'];
    hidden(): string[];
    releaseTracks(root: FeedNode): void;
    cardsFor(items: FeedItem[], kind: string, options: { tagFor: BrowseDefinition['tagFor']; poster: boolean; caption?: boolean }): Node[];
    onSync?(owner: NavigationOwner): void;
    onReset?(owner: NavigationOwner, preserveRefresh?: boolean): void;
}

const canRestore = (deps: BrowseNavigationDependencies, last: RememberedFeed | null, root: HomeRoot,
    key: string, ctx: string, opts: OpenOptions): last is RememberedFeed =>
    !!(opts.fromUrl && !opts.fresh && last?.actor && last.root === root && deps.sessionLifetime.isActive(last.actor) && last.key === key && last.ctx === ctx &&
        Date.now() - last.at < 5 * 60000 && last.state.items.length && !last.state.error && !last.state._favoriteInvalid &&
        !last.state._playedInvalid && !last.state.all?._mqPartial);

const restoredState = (last: RememberedFeed): NavigationFeedState => {
    const { state } = last;
    return { ...state, items: state.items.slice(), seen: new Set(state.seen || state.items.map(item => norm(item.Id))), loading: false };
};

const openContent = (deps: BrowseNavigationDependencies, owner: NavigationOwner, node: FeedNode, def: BrowseDefinition,
    state: NavigationFeedState, y: number, restore: boolean, replay: RefreshPosition | null): void => {
    if (restore) {
        if (state.title) owner.setTitle(state.title);
        state.titles = deps.cardTitles();
        node._ui.grid.append(...deps.cardsFor(state.items, def.kind, { tagFor: def.tagFor, poster: def.kind !== 'continue', caption: true }));
        owner.paint();
        owner.restoreScroll(y, state);
        if (!state.done && !state._libraryInvalid) owner.watch();
        return;
    }
    owner.frozen = !!replay;
    owner.paint();
    if (replay) void owner.restoreLibrarySnapshot(replay, state);
    else void owner.load();
};

const attachFeed = (deps: BrowseNavigationDependencies, owner: NavigationOwner, root: HomeRoot,
    key: string, def: BrowseDefinition, state: NavigationFeedState): void => {
    owner.key = key;
    owner.def = def;
    owner.state = state;
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(deps.data.scope()).signal);
    const node = owner.build(key, def, state);
    owner.node = node;
    root.append(node);
    if (root === deps.home.root) {
        root.classList.add('is-browsing');
        (root._mqhHero || deps.home.hero)?.pause(true);
    }
    deps.pop.cancel();
    deps.pop.close(true);
};

const showFeed = (deps: BrowseNavigationDependencies, owner: NavigationOwner, root: HomeRoot, key: string,
    def: BrowseDefinition, refresh: RefreshPosition | null, replay: RefreshPosition | null, swapping: boolean, opts: OpenOptions): void => {
    // Back from Details reuses loaded cards only while their exact owner is current.
    const ctx = owner.context(key), last = owner.last;
    const restore = canRestore(deps, last, root, key, ctx, opts);
    const state = restore ? restoredState(last) : owner.fresh(key, def);
    if (replay) Object.assign(state, { sort: replay.sort, order: replay.order, type: replay.type, filters: replay.filters, title: replay.title });
    const y = owner.refreshScrollY(restore, last, !!replay, refresh);
    attachFeed(deps, owner, root, key, def, state);
    let inUrl = false;
    if (!opts.targetRoot) inUrl = opts.fromUrl ? true : owner.setUrl(key, !swapping);
    owner.inUrl = inUrl;
    owner.routeUrl = location.href;
    owner.path = owner.hashParts()?.path ?? null;
    owner.last = { root, key, ctx, actor: deps.data.scope(), state, scrollY: y, at: Date.now() };
    if (replay) owner.reserveRefreshHeight(replay);
    else owner.prepareNewFeed(refresh, opts.preserveScroll);
    const node = owner.node!;
    if (!opts.preserveFocus) node._ui.title.focus({ preventScroll: true });
    openContent(deps, owner, node, def, state, y, restore, replay);
};

const openFeed = (deps: BrowseNavigationDependencies, owner: NavigationOwner, key: string, opts: OpenOptions): void => {
    if (opts.fresh) deps.data.emptyParents.clear();
    const root = opts.targetRoot || deps.home.root;
    if (!root?.isConnected) return;
    const isHomeRoot = root === deps.home.root;
    const refresh = isHomeRoot ? owner.refreshForRoot(root) : null;
    const replay = isHomeRoot && opts.fromUrl && owner.validRefresh(refresh) ? refresh : null;
    const def = deps.resolveFeed(key);
    if (!def) {
        if (isHomeRoot && owner.urlKey() === key) owner.setUrl(null, false);
        return;
    }
    ensureStylesheet('browse.css', 'velvetfin-browse');
    if (owner.isOpenIn(root) && owner.key === key) return;
    const swapping = isHomeRoot && owner.isOpenIn(root);
    if (isHomeRoot) {
        owner.homeReturn = openHomeReturn(owner.homeReturn, root, !swapping && !opts.fromUrl);
        owner.detachLibrary?.();
    }
    owner.detach();
    showFeed(deps, owner, root, key, def, refresh, replay, swapping, opts);
};

const browseHistory = (): boolean => {
    const state: unknown = history.state;
    return !!(state && typeof state === 'object' && 'mqBrowse' in state && state.mqBrowse);
};

const closeAfterNativeBack = (owner: NavigationOwner): void => {
    const { node, key, lifetime } = owner;
    if (!lifetime || lifetime.signal.aborted || owner.backPending) return;
    owner.backPending = true;
    const fallback = createDeferredJob(lifetime.signal);
    // Back went nowhere (no earlier entry): close in place instead.
    fallback.schedule(700, () => {
        fallback.finish();
        owner.backPending = false;
        if (owner.node === node && owner.urlKey() === key) owner.close({ fromUrl: true });
    });
    history.back();
};

const closeFeed = (deps: BrowseNavigationDependencies, owner: NavigationOwner, fromUrl?: boolean, historyTraversal?: boolean): void => {
    owner.cancelRefresh(owner.refreshPosition, false);
    if (!owner.node) return;
    if (!fromUrl && browseHistory() && owner.urlKey()) {
        closeAfterNativeBack(owner);
        return;
    }
    const target = owner.homeReturn, host = owner.detach();
    owner.homeReturn = null;
    restoreHomeReturn(deps, owner, host, target, historyTraversal);
    if (owner.urlKey()) owner.setUrl(null, false);
    owner.inUrl = false;
    deps.services.resumeRows(host);
    if (host && host === deps.home.root && deps.homeVisible(host)) { deps.home.refreshLive?.(); deps.home.updateFeeds?.(); }
};

const plainClick = (event: MouseEvent): boolean =>
    !(event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

const isNativeHome = (deps: BrowseNavigationDependencies, url: URL): boolean => {
    const [path, query] = url.hash.split('?'), params = deps.parseQuery(query || '');
    const homePaths = ['#/', '#/home', '#/home/', '#/home.html', '#/home.html/'];
    return homePaths.includes(path) && (!params.has('tab') || params.get('tab') === '0');
};

const navigateHeader = (deps: BrowseNavigationDependencies, owner: NavigationOwner, event: MouseEvent): void => {
    if (!plainClick(event)) return;
    const link = (event.target as Element).closest?.<HTMLAnchorElement>('.MuiAppBar-root a[href], .skinHeader a[href]');
    if (!owner.node || !link || (link.target && link.target !== '_self')) return;
    let url;
    try { url = deps.parseUrl(link.href, location.href); } catch { return; }
    if (url.origin !== location.origin) return;
    const nativeHome = isNativeHome(deps, url);
    const page = deps.home.root?.closest('#indexPage');
    if (!owner.urlKey() || !owner.isOpen() || !page || page.classList.contains('hide') || !nativeHome) {
        if (owner.def?.library && owner.detachLibrary) owner.detachLibrary();
        else owner.detach();
        return;
    }
    const ownEntry = !owner.backPending && browseHistory() && owner.urlKey();
    event.preventDefault();
    event.stopImmediatePropagation();
    owner.close({ fromUrl: true });
    owner.setUrl(null, false);
    if (ownEntry) history.back();
};

const syncFeedRoute = (deps: BrowseNavigationDependencies, owner: NavigationOwner, key: string, opts: SyncOptions): void => {
    owner.setDialogHold(null);
    const root = deps.home.root;
    if (!deps.homeOn() || !root?.isConnected) return;
    const options = { fromUrl: true, fresh: opts.fresh, preserveFocus: opts.preserveFocus, preserveScroll: opts.preserveScroll };
    if (!owner.isOpen() || owner.key !== key) {
        owner.open(key, options);
        return;
    }
    const actor = owner.owner(), last = owner.last;
    if (owner.routeUrl !== location.href || !actor || !deps.sessionLifetime.isActive(actor) || !last || last.ctx !== owner.context(key)) {
        // Retire pending writers before reusing loaded content under the new URL.
        owner.detach();
        owner.open(key, options);
        return;
    }
    const state = owner.state;
    if ((state?._favoriteInvalid || state?._playedInvalid) && !owner.activeDialog() && deps.homeVisible(root)) {
        owner.change({}, true);
        return;
    }
    if (!opts.shown) return;
    owner.restoreScroll(last.state === state ? last.scrollY : 0, state);
    if (state?.all?._mqPartial && deps.sessionLifetime.isActive(last.actor)) owner.retryPartial(state, last.actor);
};

const holdDialog = (deps: BrowseNavigationDependencies, owner: NavigationOwner, dialog: Element, actor: ActorScope): void => {
    if (owner.dialogHold?.dialog === dialog) return;
    const current = () => deps.sessionLifetime.isActive(held.actor) && owner.state === held.state && owner.isOpen();
    const observer = new MutationObserver(() => {
        if (owner.dialogHold !== held) return;
        if (!current()) { owner.setDialogHold(null); return; }
        if (held.dialog.isConnected) return;
        // A replacement or nested native dialog still owns the temporary URL.
        const remaining = owner.activeDialog();
        if (remaining) { held.dialog = remaining; return; }
        owner.setDialogHold(null);
        const parts = owner.hashParts();
        if (current() && parts && parts.path === owner.path && !owner.urlKey()) {
            owner.setUrl(held.key, false);
            owner.sync();
        }
    });
    const held = { state: owner.state, key: owner.key, dialog, actor, observer };
    observer.observe(document.body, { childList: true, subtree: true });
    owner.setDialogHold(held);
};

const syncNativeRoute = (deps: BrowseNavigationDependencies, owner: NavigationOwner, historyTraversal?: boolean): void => {
    // Retain native navigation context, while suspending all delayed feed writers.
    if (owner.node && owner.routeUrl !== location.href) {
        owner.stopScrollRestore?.();
        owner.routeUrl = null;
    }
    if (!owner.node || !owner.inUrl) return;
    const actor = owner.owner();
    if (!actor || !deps.sessionLifetime.isActive(actor)) { owner.setDialogHold(null); return; }
    const dialog = owner.activeDialog();
    if (dialog) { holdDialog(deps, owner, dialog, actor); return; }
    const parts = owner.hashParts(), menu = deps.pop.menu;
    if (menu && menu.browseState === owner.state && menu.browseKey === owner.key && parts && parts.path === menu.browsePath) return;
    if (parts && owner.path && parts.path !== owner.path) return;
    owner.close({ fromUrl: true, historyTraversal });
};

const detachFeed = (deps: BrowseNavigationDependencies, owner: NavigationOwner): HomeRoot | null => {
    owner.stopHomeReturn?.();
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = null;
    owner.backPending = false;
    if (owner.io) { owner.io.disconnect(); owner.io = null; }
    const { node, state } = owner;
    if (state?._serviceCatalogExpired && owner.last?.state === state) owner.last = null;
    owner.setDialogHold(null);
    owner.node = null;
    owner.routeUrl = null;
    owner.key = null;
    owner.def = null;
    owner.state = null;
    if (!node) return null;
    const host: HomeRoot | null = node.parentElement;
    node._ui?.cleanup?.();
    deps.releaseTracks(node);
    node.remove();
    if (host && host === deps.home.root) {
        host.classList.remove('is-browsing');
        host._mqhHero?.pause(host._mqhHero.shouldPause());
    }
    return host;
};

/**
 * Create Browse methods that own the feed's native navigation and return position.
 * @param deps Live runtime adapters for Home, history ownership and rendering.
 * @returns Receiver-bound methods for the existing Browse controller.
 */
export function createBrowseNavigation(deps: BrowseNavigationDependencies) {
    return {
        context(this: NavigationOwner, key?: string | null) {
            const k = String(key || this.key || '');
            return (deps.userId() as string) + '|' + (k.startsWith('library:') ? '' : deps.hidden().join(',')) + '|' + (deps.infiniteScrollOn() ? '1' : '0') + '|' + deps.cardTitles() + (k.startsWith('service:') ? '|' + deps.services.fingerprint() : '');
        },
        isOpenIn(this: NavigationOwner, root: HomeRoot | null) { return !!(this.node && root && this.node.parentElement === root); },
        isOpen(this: NavigationOwner) { return !!(deps.home.root?.isConnected && this.isOpenIn(deps.home.root)); },
        owner(this: NavigationOwner) { return this.last && this.last.state === this.state ? this.last.actor : null; },
        open(this: NavigationOwner, key: string, opts?: OpenOptions) { openFeed(deps, this, key, opts || {}); },
        close(this: NavigationOwner, opts?: Pick<SyncOptions, 'historyTraversal'> & Pick<OpenOptions, 'fromUrl'>) { closeFeed(deps, this, opts?.fromUrl, opts?.historyTraversal); },
        homeClick(this: NavigationOwner, event: MouseEvent) { navigateHeader(deps, this, event); },
        setDialogHold(this: NavigationOwner, next: DialogHold | null) {
            if (this.dialogHold === next) return;
            this.dialogHold?.observer.disconnect();
            this.dialogHold = next;
        },
        activeDialog() {
            return document.querySelector('.dialogContainer .dialog:not(.hide), .MuiModal-root:not([aria-hidden="true"]):not(.MuiModal-hidden)');
        },
        sync(this: NavigationOwner, opts?: SyncOptions) {
            const key = this.urlKey();
            if (key) syncFeedRoute(deps, this, key, opts || {});
            else syncNativeRoute(deps, this, opts?.historyTraversal);
            deps.onSync?.(this);
        },
        detach(this: NavigationOwner) { return detachFeed(deps, this); },
        reset(this: NavigationOwner, preserveRefresh?: boolean) {
            if (preserveRefresh && this.def?.library) return;
            deps.onReset?.(this, preserveRefresh);
            if (!preserveRefresh) this.cancelRefresh(this.refreshPosition, false);
            this.detach(); this.inUrl = false; this.path = null; this.homeReturn = null; this.frozen = false;
        }
    };
}
