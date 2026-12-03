import { hashParts, setUrl, urlKey } from '../../router/hash';
import { createDeferredJob } from '../../core/scheduler';
import type { ActorScope } from '../../storage/scope';
import { createViewLifetime, requireCurrentSession, waitForSession } from '../../session/lifetime';
import { createBrowseDefinitions } from './definitions';
import { browseStorageKey, clearBrowseStorage, clearFilterFacetCache, defaultOrderFor } from './filters';
import { createBrowseLibraryHost, readDirectLibraryPage } from './library-host';
import { createBrowseNavigation } from './navigation';
import { createBrowsePaging } from './paging';
import { createBrowsePresentation } from './presentation';
import { createBrowseRefresh } from './refresh';
import type { BrowsePagingDependencies, FeedItem, FeedItems, FeedState } from './types';

type DefinitionsDependencies = Parameters<typeof createBrowseDefinitions>[0];
type NavigationDependencies = Parameters<typeof createBrowseNavigation>[0];
type PresentationDependencies = Parameters<typeof createBrowsePresentation>[0];
type RefreshDependencies = Parameters<typeof createBrowseRefresh>[0];
type LibraryHostDependencies = Parameters<typeof createBrowseLibraryHost>[0];
type Service = Parameters<DefinitionsDependencies['serviceWindow']>[0];
type ServiceGroup = { key: string; shows: FeedItems };
type BrowseHome = NavigationDependencies['home'] & {
    cache: { actor: ActorScope | null; serviceFingerprint: string; rows: Record<string, unknown> } | null;
    refreshAll(): void;
    unmount(tab: HTMLElement | null): void;
};

export interface BrowseDependencies extends Pick<BrowsePagingDependencies, 'cardsFor' | 'cardFocus' | 'restoreCardFocus' | 'sessionGet' |
    'retryVisibility' | 'releaseImages' | 'observerAvailable' | 'createObserver'>,
    Pick<NavigationDependencies, 'homeOn' | 'userId' | 'parseUrl' | 'parseQuery' | 'releaseTracks' | 'homeVisible' | 'sessionLifetime'>,
    Pick<DefinitionsDependencies, 'rowNames' | 'decades' | 'builtins' | 'other' | 'newEpisodesTag'>,
    Pick<LibraryHostDependencies, 'libraryHover'> {
    data: NavigationDependencies['data'] & BrowsePagingDependencies['data'] & DefinitionsDependencies['data'] & LibraryHostDependencies['data'];
    visibility: RefreshDependencies['visibility'] & BrowsePagingDependencies['visibility'] & LibraryHostDependencies['visibility'] & PresentationDependencies['visibility'];
    pop: NavigationDependencies['pop'] & LibraryHostDependencies['pop'];
    prefs: {
        themeOn(): boolean; libraryBrowseOn(): boolean; infiniteScrollOn(): boolean;
        values?: { cardTitles?: string | null; pinnedRows?: readonly { id: string; kind: 'collection' | 'playlist' | 'tag'; value: string; name: string }[] } | null;
    };
    userState: { accept(item: object): void; read(item: FeedItem): { Played?: unknown; IsFavorite?: unknown } };
    services: DefinitionsDependencies['services'] & NavigationDependencies['services'] & PresentationDependencies['services'] &
        { groups(signal?: AbortSignal): Promise<ServiceGroup[]> };
    home: BrowseHome;
    sessionSet: (key: string, value: string) => unknown;
    frame: (callback: FrameRequestCallback) => number;
    VisibilityChangedError: new () => Error;
}

type Navigation = ReturnType<typeof createBrowseNavigation>;
type Paging = ReturnType<typeof createBrowsePaging>;
type Refresh = ReturnType<typeof createBrowseRefresh>;
type Presentation = ReturnType<typeof createBrowsePresentation>;
type NavigationOwner = ThisParameterType<Navigation['open']>;
type RefreshOwner = ThisParameterType<Refresh['rememberRefresh']>;
type FeedPatch = Partial<Pick<FeedState, 'sort' | 'order' | 'type' | 'filters' | 'page'>>;
export type BrowseOwner = Omit<NavigationOwner, 'refreshPosition' | 'change'> & Pick<RefreshOwner, 'refreshPosition'> &
    Navigation & Omit<Paging, 'sortItems'> & Presentation & Refresh & {
        change(patch: FeedPatch, reconcile?: boolean): void; goToPage(page: number): void; refreshPagingMode(): void;
        syncLibrary(page?: HTMLElement | null, tabIndex?: number): void; detachLibrary(page?: HTMLElement | null): void; openClassic(): void;
        favoriteChanged(actor: ActorScope): void; playedChanged(actor: ActorScope): void;
        onScroll(): void; freeze(): void; onClick(event: Event): void;
    };

/**
 * Reuse groups only from Home's currently owned provider cache.
 * @param home The live Home owner.
 * @param deps The live session and cache dependencies.
 * @param fingerprint The fingerprint captured by the Browse definition.
 * @returns The original cached groups, if still owned.
 */
const ownedServiceCache = (home: BrowseHome, deps: BrowseDependencies, fingerprint: string) =>
    home.cache && home.cache.actor && deps.sessionLifetime.isActive(home.cache.actor) && home.cache.serviceFingerprint === fingerprint ? home.cache : null;

const refreshBrowsePreferences = (owner: BrowseOwner, deps: BrowseDependencies): void => {
    const targetPaged = !deps.prefs.infiniteScrollOn(), targetTitles = deps.prefs.values?.cardTitles || 'browse';
    if ((!owner.isOpen() && !owner.node?.isConnected) || !owner.state) return;
    if (owner.state.paged !== undefined && owner.state.paged !== targetPaged) { owner.change({ page: 1 }, false); return; }
    if (owner.state.titles === targetTitles || !owner.def) return;
    if (owner.state.loading) { owner.change({}, false); return; }
    owner.state.titles = targetTitles;
    if (owner.last?.state === owner.state) owner.last.ctx = owner.context();
    const ui = owner.node?._ui;
    if (!ui || !owner.state.items.length) return;
    deps.releaseImages(ui.grid);
    ui.grid.textContent = '';
    ui.grid.append(...deps.cardsFor(owner.state.items, owner.def.kind, { tagFor: owner.def.tagFor, poster: owner.def.kind !== 'continue', caption: true }));
};

/**
 * Select the requested group while preserving the group's exact items array.
 * @param groups The current provider groups.
 * @param service The requested provider.
 * @returns The selected provider's titles.
 */
function browseServiceTitles(groups: ServiceGroup[], service: Service): FeedItems {
    const group = groups.find(function (candidate) { return candidate.key === service.key; });
    return group ? group.shows : [];
}

/**
 * Read a provider feed with the current Home cache and its exact visibility evidence.
 * @param deps Live actor, Home, and service owners.
 * @param service The resolved provider.
 * @param fingerprint The fingerprint captured by the Browse definition.
 * @param signal The current Browse lifetime.
 * @returns The original group titles or the empty result.
 */
async function serviceWindow(deps: BrowseDependencies, service: Service, fingerprint: string, signal?: AbortSignal): Promise<FeedItems> {
    requireCurrentSession(signal);
    const { data, home, services, visibility, sessionLifetime, VisibilityChangedError } = deps;
    const scope = data.scope();
    if (fingerprint !== services.fingerprint()) throw new VisibilityChangedError();
    const groups = ownedServiceCache(home, deps, fingerprint)?.rows.services as ServiceGroup[] | undefined;
    if (groups) return browseServiceTitles(groups, service);
    // Take the generation after ready() synchronously retires any prior actor.
    const hidden = visibility.settingsKnown() ? visibility.hidden().join(',') : null;
    const readiness = visibility.ready(), generation = visibility.viewsGeneration;
    await waitForSession(readiness, signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (generation !== visibility.viewsGeneration || (hidden !== null && hidden !== visibility.hidden().join(',')) ||
        fingerprint !== services.fingerprint()) throw new VisibilityChangedError();
    const scan = {}; visibility.captureRevision(scan, scope);
    const loaded = await services.groups(signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (fingerprint !== services.fingerprint() || !visibility.isCurrentRevision(scan)) throw new VisibilityChangedError();
    const retained = ownedServiceCache(home, deps, fingerprint);
    if (retained && !retained.rows.services) retained.rows.services = loaded;
    return browseServiceTitles(loaded, service);
}

/**
 * Retire both active and retained favorite scans when their membership changes.
 * @param owner The live Browse receiver.
 * @param actor The actor that changed a favorite.
 * @param deps Live Home and session owners.
 */
function browseFavoriteChanged(owner: BrowseOwner, actor: ActorScope, deps: BrowseDependencies): void {
    if (!deps.sessionLifetime.isActive(actor)) return;
    const last = owner.last;
    if (last && (last.key === 'mylist' || last.state.filters?.favorite) && last.actor && deps.sessionLifetime.isActive(last.actor)) { last.state._favoriteInvalid = true; last.at = 0; }
    if (!owner.state || !owner.node || (owner.key !== 'mylist' && !owner.state.filters?.favorite)) return;
    owner.state._favoriteInvalid = true;
    const shown = owner.def?.library ? owner.node.isConnected && !owner.node.closest('.hide, [hidden]') && owner.node.offsetParent !== null : deps.homeVisible(deps.home.root!);
    // A native dialog keeps its feed until the next owned sync.
    if (owner.routeUrl === location.href && (!owner.inUrl || owner.urlKey() === owner.key) && !owner.activeDialog() && shown) owner.change({}, true);
}

/**
 * Retire both active and retained DatePlayed scans after a known history change.
 * @param owner The live Browse receiver.
 * @param actor The actor that changed playback.
 * @param deps Live Home and session owners.
 */
function browsePlayedChanged(owner: BrowseOwner, actor: ActorScope, deps: BrowseDependencies): void {
    if (!deps.sessionLifetime.isActive(actor)) return;
    const last = owner.last;
    if (last && last.actor && deps.sessionLifetime.isActive(last.actor) && (last.state.sort === 'played' || last.state.filters?.played)) { last.state._playedInvalid = true; last.at = 0; }
    if (!owner.state || !owner.node || (owner.state.sort !== 'played' && !owner.state.filters?.played)) return;
    owner.state._playedInvalid = true;
    const shown = owner.def?.library ? owner.node.isConnected && !owner.node.closest('.hide, [hidden]') && owner.node.offsetParent !== null : deps.homeVisible(deps.home.root!);
    if (owner.routeUrl === location.href && (!owner.inUrl || owner.urlKey() === owner.key) && !owner.activeDialog() && shown) owner.change({}, true);
}

/**
 * Clear a feed's temporary rows, restore its focused control, and start paging.
 * @param owner The active Browse owner.
 * @param state The new sort and filter generation.
 * @param focus The captured card focus, if any.
 * @param actor The current feed actor.
 * @param deps Live rendering owners.
 */
function restartBrowsePaging(owner: BrowseOwner, state: FeedState, focus: unknown, actor: ActorScope, deps: BrowseDependencies): void {
    const ui = owner.node!._ui;
    if (owner.io) owner.io.unobserve(ui.sentinel);
    deps.pop.cancel();
    deps.pop.close(true);
    deps.releaseImages(ui.grid);
    ui.grid.textContent = '';
    if (focus) ui.title.focus({ preventScroll: true });
    const top = Math.max(0, ui.grid.getBoundingClientRect().top + window.scrollY - 24);
    if (window.scrollY > top) window.scrollTo(0, top);
    owner.paint();
    void owner.load();
    if (state.all && state.all._mqPartial) owner.retryPartial(state, actor);
}

/**
 * Restart a sort or filter only on the Browse route still owned by this actor.
 * @param owner The live Browse receiver.
 * @param patch The changed sort or filter.
 * @param reconcile Whether to preserve its card focus.
 * @param deps Live storage, Home and rendering owners.
 */
function browseChange(owner: BrowseOwner, patch: FeedPatch, reconcile: boolean | undefined, deps: BrowseDependencies): void {
    owner.cancelRefresh(owner.refreshPosition, false);
    const old = owner.state;
    if (!old || !owner.node) return;
    const actor = owner.last && owner.last.actor;
    if (!actor || !deps.sessionLifetime.isActive(actor)) {
        owner.last = null;
        owner.detach();
        if (deps.userId()) deps.home.refreshAll();
        else if (deps.home.root) deps.home.unmount(deps.home.root.parentElement);
        return;
    }
    if (owner.routeUrl !== location.href) return;
    const focus = reconcile && deps.cardFocus(owner.node._ui.grid);
    const nextPatch = patch.sort && patch.sort !== old.sort && !patch.order
        ? { ...patch, order: defaultOrderFor(patch.sort) }
        : patch;
    const state = Object.assign({}, old, nextPatch, { page: typeof patch.page === 'number' ? patch.page : 1,
        pageOffsets: undefined, pageCursors: undefined, items: [], seen: new Set<string>(), cursor: null, next: 0, done: false, total: null,
        view: null, loading: false, error: false, _restartPaging: false, _favoriteInvalid: false, _playedInvalid: false,
        _libraryInvalid: false, _reconcileFocus: focus, _mqPartialJob: null, _mqPartialPending: false });
    if (old.error || old._libraryInvalid) state.all = null;
    deps.sessionSet(browseStorageKey(actor, owner.key!), JSON.stringify({ sort: state.sort, order: state.order, type: state.type, filters: state.filters }));
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    owner.state = state;
    owner.last = { root: owner.node.parentElement, key: owner.key!, ctx: owner.context(), actor, state, scrollY: 0, at: Date.now() };
    owner.node._ui.syncControls?.();
    restartBrowsePaging(owner, state, focus, actor, deps);
}

/**
 * Restore only the original feed's scroll until input, navigation or retirement.
 * @param owner The live Browse receiver.
 * @param y The saved position.
 * @param state The original feed generation.
 * @param deps Live actor and animation frame access.
 */
function restoreBrowseScroll(owner: BrowseOwner, y: number, state: FeedState | null, deps: BrowseDependencies): void {
    owner.stopScrollRestore?.();
    const node = owner.node, actor = owner.owner(), url = owner.routeUrl, context = owner.last && owner.last.ctx;
    if (!actor || !deps.sessionLifetime.isActive(actor) || !url) return;
    // A retained feed can still restore its position after its paging signal retires.
    const lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal), { signal } = lifetime;
    let frame: number | null = null;
    const input = ['wheel', 'touchstart', 'keydown', 'pointerdown'], route = ['hashchange', 'popstate'];
    const stop = function () {
        if (owner.stopScrollRestore !== stop) return;
        input.forEach(function (type) { window.removeEventListener(type, stop); });
        route.forEach(function (type) { window.removeEventListener(type, stop); });
        signal.removeEventListener('abort', stop);
        if (frame !== null) window.cancelAnimationFrame(frame);
        owner.stopScrollRestore = null;
        if (owner.state === state) owner.frozen = false;
        lifetime.abort();
    };
    const attempt = function () {
        if (signal.aborted) return;
        if (owner.state !== state || owner.node !== node || !node || !node.isConnected || node.offsetParent === null ||
            !deps.sessionLifetime.isActive(actor) || owner.routeUrl !== url || location.href !== url || context !== owner.context()) {
            stop(); return;
        }
        if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    };
    owner.stopScrollRestore = stop;
    owner.frozen = true;
    signal.addEventListener('abort', stop, { once: true });
    input.forEach(function (type) { window.addEventListener(type, stop, { passive: true }); });
    route.forEach(function (type) { window.addEventListener(type, stop); });
    attempt();
    if (signal.aborted) return;
    frame = deps.frame(() => { frame = null; attempt(); });
    const schedule = (ms: number, run: () => void) => {
        const job = createDeferredJob(signal);
        job.schedule(ms, () => { job.finish(); run(); });
    };
    [80, 250, 600].forEach(ms => { schedule(ms, attempt); });
    schedule(800, stop);
}

/**
 * Switch an active Browse feed to a requested 1-based page in paged mode.
 * @param owner The live Browse controller.
 * @param page Requested 1-based page number.
 * @param deps Runtime session and view dependencies.
 */
function browseGoToPage(owner: BrowseOwner, page: number, deps: BrowseDependencies): void {
    const old = owner.state;
    if (!old || !owner.node || page < 1 || owner.routeUrl !== location.href) return;
    const actor = owner.last && owner.last.actor;
    if (!actor || !deps.sessionLifetime.isActive(actor)) return;
    owner.cancelRefresh(owner.refreshPosition, false);
    owner.stopScrollRestore?.();
    owner.lifetime?.abort();
    owner.lifetime = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    const state = Object.assign({}, old, { page, done: false, loading: false, error: false, _restartPaging: false });
    owner.state = state;
    owner.last = { root: owner.node.parentElement, key: owner.key!, ctx: owner.context(), actor, state, scrollY: 0, at: Date.now() };
    const ui = owner.node._ui;
    const top = Math.max(0, ui.grid.getBoundingClientRect().top + window.scrollY - 24);
    if (window.scrollY > top) window.scrollTo(0, top);
    owner.paint();
    void owner.load();
}

/**
 * Construct the mutable Browse object with the installed runtime methods.
 * @param deps Live runtime collaborators.
 * @param navigation Navigation methods.
 * @param paging Paging methods.
 * @param refresh Retained-refresh methods.
 * @param presentation Presentation methods.
 * @returns The Browse owner.
 */
function browseOwner(deps: BrowseDependencies, navigation: Navigation, paging: Paging, refresh: Refresh, presentation: Presentation): BrowseOwner {
    // Method values are installed on Browse and receive Browse on every call.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { fresh, params, load, retryPartial, watch } = paging;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { rememberRefresh, refreshForRoot, validRefresh, cancelRefresh, hasLibraryUpdate, queueLibraryRefresh, restoreLibrarySnapshot, reserveRefreshHeight, prepareNewFeed, refreshScrollY } = refresh;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { build, segmented, setTitle, countLabel, paint } = presentation;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { context, isOpenIn, isOpen, owner, open, close, homeClick, setDialogHold, activeDialog, sync, detach, reset } = navigation;
    return {
        node: null, key: null, def: null, state: null, lifetime: null, backPending: false, io: null,
        inUrl: false, path: null, routeUrl: null, homeReturn: null,
        last: null, dialogHold: null, frozen: false, stopHomeReturn: null, stopScrollRestore: null, refreshPosition: null,
        rememberRefresh, refreshForRoot, validRefresh, cancelRefresh, hasLibraryUpdate, queueLibraryRefresh, restoreLibrarySnapshot,
        reserveRefreshHeight, prepareNewFeed, refreshScrollY,
        hashParts: function () { return hashParts(location.hash || '', query => deps.parseQuery(query)); },
        urlKey, setUrl, context, isOpenIn, isOpen, owner, open, close, homeClick, setDialogHold, activeDialog,
        sync, detach, reset, fresh,
        favoriteChanged: function (actor) { browseFavoriteChanged(this, actor, deps); },
        playedChanged: function (actor) { browsePlayedChanged(this, actor, deps); },
        build, segmented, setTitle,
        change: function (patch, reconcile) { browseChange(this, patch, reconcile, deps); },
        goToPage: function (page) { browseGoToPage(this, page, deps); },
        refreshPagingMode: function () { refreshBrowsePreferences(this, deps); },
        retryPartial, params, load, watch, countLabel, paint,
        onScroll: function () {
            const last = this.last;
            if (!this.node || !last || last.state !== this.state || this.frozen || this.node.offsetParent === null) return;
            last.scrollY = window.scrollY; last.at = Date.now();
        },
        freeze: function () {
            if (!this.node) return;
            if (this.last && this.last.state === this.state && !this.frozen && this.node.offsetParent !== null) this.last.scrollY = window.scrollY;
            this.frozen = true;
        },
        onClick: function (event) {
            const target = event.target as Element | null;
            const inSurface = this.node?.contains(target) || (this.isOpen() && deps.home.root?.contains(target));
            if (!inSurface || !target || !target.closest || !target.closest('.itemAction')) return;
            // Native menus leave Browse in place and should not freeze the scroll position.
            if (target.closest('.itemAction')!.getAttribute('data-action') === 'menu') return;
            this.freeze();
        },
        restoreScroll: function (y, state) { restoreBrowseScroll(this, y, state, deps); }
    } as BrowseOwner;
}

/**
 * Create the deferred Browse resolver and feed owner on demand.
 * @param deps Live Browse dependencies from the runtime.
 * @returns Browse, its service-aware resolver, and the existing sorter.
 */
export function createBrowseChunk(deps: BrowseDependencies) {
    const { data, visibility, services, home, cardsFor, cardFocus, restoreCardFocus, sessionGet, retryVisibility, releaseImages, pop } = deps;
    const infiniteScrollOn = () => deps.prefs.infiniteScrollOn();
    const cardTitles = () => deps.prefs.values?.cardTitles || 'browse';
    const acceptItem = (item: object) => deps.userState.accept(item);
    const definitions = createBrowseDefinitions({
        rowNames: deps.rowNames, decades: deps.decades, data, services, builtins: deps.builtins, other: deps.other,
        pinnedRows: () => deps.prefs.values?.pinnedRows || [],
        serviceWindow: function (service, fingerprint, signal) { return serviceWindow(deps, service, fingerprint, signal); }, newEpisodesTag: deps.newEpisodesTag
    });
    const paging = createBrowsePaging({ sessionLifetime: deps.sessionLifetime, visibility, data, userState: deps.userState, retryVisibility, cardsFor, cardFocus, restoreCardFocus, sessionGet, releaseImages,
        libraryPage: (params, start, size, signal) => readDirectLibraryPage({ data, acceptItem, sessionLifetime: deps.sessionLifetime }, params, start, size, signal),
        infiniteScrollOn, cardTitles, homeVisible: function () { return deps.homeVisible(home.root!); }, observerAvailable: deps.observerAvailable, createObserver: deps.createObserver });
    const refresh = createBrowseRefresh({ sessionLifetime: deps.sessionLifetime, home, visibility, cardsFor, cardTitles });
    const presentation = createBrowsePresentation({ data, sessionLifetime: deps.sessionLifetime, infiniteScrollOn, services, visibility });
    const libraryHost = createBrowseLibraryHost({
        sessionLifetime: deps.sessionLifetime, data, acceptItem, visibility, pop, libraryHover: deps.libraryHover,
        themeOn: () => deps.prefs.themeOn(), libraryBrowseOn: () => deps.prefs.libraryBrowseOn(), userId: deps.userId, parseQuery: deps.parseQuery
    });
    const navigation = createBrowseNavigation({ data, home, pop, services, sessionLifetime: deps.sessionLifetime, homeOn: deps.homeOn, infiniteScrollOn, cardTitles, homeVisible: deps.homeVisible,
        resolveFeed: function (key) { return definitions.resolve(key); }, parseUrl: deps.parseUrl, parseQuery: deps.parseQuery, userId: deps.userId,
        hidden: function () { return visibility.hidden(); }, releaseTracks: deps.releaseTracks, cardsFor,
        onSync: function (owner) { libraryHost.syncLibrary(owner); },
        onReset: function (owner, preserveRefresh) {
            libraryHost.detachLibrary(owner);
            if (!preserveRefresh) { clearFilterFacetCache(); clearBrowseStorage(); }
        } });
    const browse = browseOwner(deps, navigation, paging, refresh, presentation);
    browse.syncLibrary = function (page, tabIndex) { this.refreshPagingMode(); libraryHost.syncLibrary(this, page, tabIndex); };
    browse.detachLibrary = function (page) { libraryHost.detachLibrary(this, page); };
    browse.openClassic = function () { libraryHost.openClassic(this); };
    return { browse, definitions, sortItems: paging.sortItems };
}

export type BrowseChunkResult = ReturnType<typeof createBrowseChunk>;
export type BrowseChunkFactory = typeof createBrowseChunk;
