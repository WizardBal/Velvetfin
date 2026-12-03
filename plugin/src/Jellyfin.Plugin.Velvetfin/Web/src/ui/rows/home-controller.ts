import type { ArtworkItem } from '../../media/artwork';
import { createHomeFeaturedLoader } from './home-featured';
import { createHomeLifecycle } from './home-lifecycle';
import { createHomeLiveFeeds } from './home-live-feeds';
import type { LiveFeedKey } from './home-live-feeds';
import { createHomeRefresh } from './home-refresh';
import { createHomeRender } from './home-render';
import type { HomeCache, HomeHero, HomeRenderRequest, HomeRoot, HomeState, HomeTab } from './home-state';

type LifecycleDependencies = Parameters<typeof createHomeLifecycle>[0];
type FeedDependencies = Parameters<typeof createHomeLiveFeeds>[0];
type RenderDependencies = Parameters<typeof createHomeRender>[0];
type FeaturedDependencies = Parameters<typeof createHomeFeaturedLoader<ArtworkItem>>[0];
type RefreshDependencies = Parameters<typeof createHomeRefresh>[0];
type RowDefinition = NonNullable<ReturnType<RenderDependencies['definition']>>;
type LoadTitles = (signal?: AbortSignal) => Promise<ArtworkItem[]>;

type HomeData = LifecycleDependencies['data'] & FeedDependencies['data'] & RenderDependencies['data'] &
    FeaturedDependencies['data'] & RefreshDependencies['data'] & {
    continueWatching: LoadTitles;
    recent(options?: { unwatched?: boolean }, signal?: AbortSignal): Promise<ArtworkItem[]>;
    latest(type: string, limit: number, signal?: AbortSignal, unwatched?: boolean): Promise<ArtworkItem[]>;
    because(limit?: number, signal?: AbortSignal): ReturnType<RowDefinition['load']>;
    myList: LoadTitles;
    rewatch: LoadTitles;
    gems: LoadTitles;
    libraries: LoadTitles;
    pinnedItems(pin: { kind: string; value: string }, limit?: number, signal?: AbortSignal, unwatched?: boolean): Promise<ArtworkItem[]>;
};

interface HomeDependencies extends Pick<LifecycleDependencies, 'userState' | 'createRoot'>,
    Pick<FeedDependencies, 'retryVisibility' | 'homeVisible' | 'cardFocus' | 'restoreCardFocus'>,
    Pick<RenderDependencies, 'newHero' | 'phone' | 'userId' | 'lazy' | 'skeleton' | 'fillRow' | 'decades' | 'minGenreTitles' | 'newEpisodesTag' |
        'VisibilityUnknownError' | 'frame' | 'loadSettings' | 'sessionLifetime'>,
    Pick<FeaturedDependencies, 'VisibilityChangedError'> {
    data: HomeData;
    browse: () => ReturnType<LifecycleDependencies['browse']> & ReturnType<RenderDependencies['browse']> & ReturnType<RefreshDependencies['browse']>;
    pop: LifecycleDependencies['pop'] & FeedDependencies['pop'];
    prefs: LifecycleDependencies['prefs'] & RenderDependencies['prefs'];
    settings: LifecycleDependencies['settings'] & RenderDependencies['settings'];
    visibility: LifecycleDependencies['visibility'] & FeedDependencies['visibility'] & RenderDependencies['visibility'] & FeaturedDependencies['visibility'] & RefreshDependencies['visibility'];
    services: LifecycleDependencies['services'] & RenderDependencies['services'];
    config: LifecycleDependencies['config'] & RenderDependencies['config'];
    releaseTracks: RenderDependencies['releaseTracks'];
    rowNames: Record<string, string>;
}

type Lifecycle = ReturnType<typeof createHomeLifecycle>;
type LiveFeeds = ReturnType<typeof createHomeLiveFeeds>;
type Render = ReturnType<typeof createHomeRender>;
type Refresh = ReturnType<typeof createHomeRefresh>;

interface HomeController extends Render, Refresh {
    root: HomeRoot | null;
    roots: Set<HomeRoot>;
    idle: HomeState;
    observer: MutationObserver | null;
    pendingShow: AbortController | null;
    cache: HomeCache | null;
    hero: HomeHero | null;
    renderSeq: number;
    pendingRender: HomeRenderRequest | null;
    readonly retryTimers: HomeState['timers'];
    readonly dirty: Set<string>;
    state(root?: HomeRoot | null): HomeState;
    clearRowRetries(state?: HomeState): void;
    sweep(staleActors?: boolean): void;
    destroy(root?: HomeRoot | null): void;
    destroyAll(): void;
    markDirty(key: LiveFeedKey): void;
    isStarting(): boolean;
    topOffset: Lifecycle['topOffset'];
    mount(tab: HomeTab, featuredAfter?: Promise<unknown>): HomeRoot;
    cached<Result>(cache: HomeCache | null, key: string, loader: (signal?: AbortSignal) => Promise<Result>, fresh?: boolean): Promise<Result>;
    scheduleContinueRetry(cache: HomeCache): void;
    queueFeeds(onlyKey?: LiveFeedKey): void;
    updateFeeds(): void;
    resumeTab(): void;
    rowInUse(row: Parameters<LiveFeeds['rowInUse']>[0]): boolean;
    refreshLive(onlyKey?: LiveFeedKey, ownedRoot?: HomeRoot | null, quiet?: boolean): void;
    unmount(tab?: HomeTab | null): void;
    show(page?: HTMLElement | null, featuredAfter?: Promise<unknown>): Promise<void>;
    hide(): void;
}

/**
 * Bind the standard feeds to their current Data methods.
 * @param data The live Data owner.
 * @param rowNames The configured Home row names.
 * @param hideWatched Whether Home currently hides already-watched titles.
 * @returns The definitions shared by first render and live feeds.
 */
function homeRowDefinitions(data: HomeData, rowNames: HomeDependencies['rowNames'], hideWatched: () => boolean) {
    return {
        continue: { kind: 'continue', title: rowNames.continue, load: function (signal?: AbortSignal) { return data.continueWatching(signal); }, fresh: true },
        recent: { kind: 'landscape', title: rowNames.recent, load: function (signal?: AbortSignal) { return data.recent(hideWatched() ? { unwatched: true } : undefined, signal); }, minimum: 3 },
        latestMovies: { kind: 'landscape', title: rowNames.latestMovies, load: function (signal?: AbortSignal) { return data.latest('Movie', 24, signal, hideWatched()); }, minimum: 3 },
        latestShows: { kind: 'landscape', title: rowNames.latestShows, load: function (signal?: AbortSignal) { return data.latest('Series', 24, signal, hideWatched()); }, minimum: 3 },
        because: { kind: 'landscape', load: function (signal?: AbortSignal) { return data.because(undefined, signal); }, minimum: 4 },
        mylist: { kind: 'landscape', title: rowNames.mylist, load: function (signal?: AbortSignal) { return data.myList(signal); }, fresh: true },
        rewatch: { kind: 'landscape', title: rowNames.rewatch, load: function (signal?: AbortSignal) { return data.rewatch(signal); }, fresh: true, minimum: 3 },
        gems: { kind: 'landscape', title: rowNames.gems, load: function (signal?: AbortSignal) { return data.gems(signal); }, minimum: 6 },
        libraries: { kind: 'library', title: rowNames.libraries, load: function (signal?: AbortSignal) { return data.libraries(signal); } }
    } satisfies Record<string, RowDefinition>;
}

/**
 * Mark the feed dirty in every retained root, sharing any pending writer.
 * @param this The live Home receiver.
 * @param key The feed changed by the title action.
 */
function markDirty(this: HomeController, key: LiveFeedKey): void {
    this.roots.forEach(function (root) { const state = root._mqHome; if (state) state.dirty.add(key); });
    this.dirty.add(key);
    // eslint-disable-next-line security/detect-object-injection -- key belongs to the configured live feeds.
    if (this.cache && ((this.cache.pending && this.cache.pending[key]) || (this.cache.livePending && this.cache.livePending[key]))) this.refreshLive(key);
    else this.refreshLive(key, this.root, true);
}

/**
 * Check whether Home is mounted and can still be restarted before content appears.
 * @param this The live Home receiver.
 * @returns Whether Home has no visible cards or Featured slides yet.
 */
function isStarting(this: HomeController): boolean {
    const root = this.root;
    return !!(root && root.isConnected && !root.querySelector('.mqh-card[data-id], .mqh-slide'));
}

/**
 * Create the one mutable owner for retained Home state and its existing operations.
 * @param homeLifecycle The root lifecycle controller.
 * @param homeLiveFeeds The live feed and cache controller.
 * @param homeRender The Home render controller.
 * @param homeRefresh The explicit refresh and invalidation controller.
 * @returns The live Home receiver.
 */
function homeOwner(homeLifecycle: Lifecycle, homeLiveFeeds: LiveFeeds, homeRender: Render, homeRefresh: Refresh): HomeController {
    // These functions are installed as Home's methods and receive Home when called.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { renderInputs, startRender, render: renderHomeView, rowError, fill } = homeRender;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const { invalidateVisibility, refreshAll } = homeRefresh;
    return {
        root: null,
        roots: new Set(),
        idle: { cache: null, hero: null, seq: 0, pending: null, timers: new Set(), dirty: new Set() },
        observer: null,
        pendingShow: null,
        state: function (root) { return homeLifecycle.state(this, root); },
        get cache() { return this.state(this.root).cache; },
        set cache(value) { this.state(this.root).cache = value; },
        get hero() { return this.state(this.root).hero; },
        set hero(value) { this.state(this.root).hero = value; },
        get renderSeq() { return this.state(this.root).seq; },
        set renderSeq(value) { this.state(this.root).seq = value; },
        get pendingRender() { return this.state(this.root).pending; },
        set pendingRender(value) { this.state(this.root).pending = value; },
        get retryTimers() { return this.state(this.root).timers; },
        get dirty() { return this.state(this.root).dirty; },
        clearRowRetries: function (state) { homeLifecycle.clearRowRetries(this, state); },
        sweep: function (staleActors) { homeLifecycle.sweep(this, staleActors); },
        destroy: function (root) { homeLifecycle.destroy(this, root); },
        destroyAll: function () { homeLifecycle.destroyAll(this); },
        markDirty,
        isStarting,
        topOffset: function (tab) { return homeLifecycle.topOffset(tab); },
        mount: function (tab, featuredAfter) { return homeLifecycle.mount(this, tab, featuredAfter); },
        renderInputs, startRender,
        cached: function <Result>(cache: HomeCache | null, key: string, loader: (signal?: AbortSignal) => Promise<Result>, fresh?: boolean) {
            // The keyed cache also returns an empty row when ownership changes.
            return homeLiveFeeds.cached(this, cache, key, loader, fresh) as Promise<Result>;
        },
        render: renderHomeView, rowError, fill,
        scheduleContinueRetry: function (cache) { homeLiveFeeds.scheduleContinueRetry(this, cache); },
        queueFeeds: function (onlyKey) { homeLiveFeeds.queueFeeds(this, onlyKey); },
        updateFeeds: function () { homeLiveFeeds.updateFeeds(this); },
        resumeTab: function () { homeLifecycle.resumeTab(this); },
        rowInUse: function (row) { return homeLiveFeeds.rowInUse(row); },
        refreshLive: function (onlyKey, ownedRoot, quiet) { homeLiveFeeds.refreshLive(this, onlyKey, ownedRoot, quiet); },
        invalidateVisibility, refreshAll,
        unmount: function (tab) { homeLifecycle.unmount(this, tab); },
        show: function (page, featuredAfter) { return homeLifecycle.show(this, page, featuredAfter); },
        hide: function () { homeLifecycle.hide(this); }
    };
}

/**
 * Assemble Home without reading Browse until an existing Home action needs it.
 * @param deps The live runtime collaborators.
 * @returns The Home controller installed by the runtime.
 */
export function createHomeController(deps: HomeDependencies): HomeController {
    const { data, browse, pop, prefs, settings, visibility, services, userState, config, userId, releaseTracks } = deps;
    const rowDefinitions = homeRowDefinitions(data, deps.rowNames, function () { return prefs.values?.homeWatched !== 'on'; });
    const renderDefinitions: Record<string, RowDefinition | undefined> = rowDefinitions;
    const homeLifecycle = createHomeLifecycle({ data, browse, pop, prefs, settings, visibility, services, userState, config, userId,
        releaseTracks, createRoot: deps.createRoot, sessionLifetime: deps.sessionLifetime,
        pauseQueuedRefresh: () => homeLiveFeeds.pauseQueuedRefresh() });
    const homeLiveFeeds = createHomeLiveFeeds({ data, prefs, visibility, pop, rowDefinitions, sessionLifetime: deps.sessionLifetime, lazy: deps.lazy,
        retryVisibility: deps.retryVisibility, homeVisible: deps.homeVisible,
        browseOpen: function (root) { return browse().isOpenIn(root); },
        refreshHome: function (key, root, quiet) { home.refreshLive(key, root, quiet); },
        cardFocus: deps.cardFocus, restoreCardFocus: deps.restoreCardFocus });
    const homeFeaturedLoader = createHomeFeaturedLoader<ArtworkItem>({ data, visibility, VisibilityChangedError: deps.VisibilityChangedError });
    const homeRender = createHomeRender({ config, data, settings, prefs, visibility, services, browse, lazy: deps.lazy, featured: homeFeaturedLoader,
        newHero: deps.newHero, attachPreview: function (root) { pop.attach(root); }, homeVisible: deps.homeVisible, phone: deps.phone, userId,
        releaseTracks, skeleton: deps.skeleton,
        definition: function (key) {
            if (Object.hasOwn(renderDefinitions, key)) return Reflect.get(renderDefinitions, key);
            const pin = key.startsWith('pin:') ? prefs.values?.pinnedRows?.find(entry => entry.id === key.slice(4)) : null;
            return pin ? { kind: 'landscape', title: pin.name, load: (signal?: AbortSignal) => data.pinnedItems(pin, 24, signal, prefs.values?.homeWatched !== 'on'), minimum: 1 } : undefined;
        },
        decades: deps.decades, minGenreTitles: deps.minGenreTitles, fillRow: deps.fillRow, newEpisodesTag: deps.newEpisodesTag,
        VisibilityUnknownError: deps.VisibilityUnknownError, frame: deps.frame, loadSettings: deps.loadSettings,
        sessionLifetime: deps.sessionLifetime
    });
    const homeRefresh = createHomeRefresh({ data, visibility, browse, lazy: deps.lazy, pop, home: function () { return home; }, releaseTracks,
        afterFeaturedReads: homeFeaturedLoader.afterPendingReads });
    const home = homeOwner(homeLifecycle, homeLiveFeeds, homeRender, homeRefresh);
    return home;
}
