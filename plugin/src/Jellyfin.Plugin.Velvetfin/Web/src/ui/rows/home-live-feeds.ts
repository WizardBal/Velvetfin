import { createDeferredJob } from '../../core/scheduler';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { VisibilityRevision } from '../../visibility/readiness';
import type { HomeCache as FeedCache, HomeRoot as FeedRoot, HomeState as FeedState } from './home-state';
import type { LazyController } from './lazy';

type RowLoader = (signal?: AbortSignal) => Promise<unknown>;
type LiveRowItems = { Id?: string }[] & { _mqPartial?: boolean };
type Scan = VisibilityRevision;
export type LiveFeedKey = 'continue' | 'mylist' | 'rewatch' | 'recent' | 'latestMovies' | 'latestShows';

interface FeedRow extends HTMLElement {
    _track?: HTMLElement;
}

interface RowDefinition {
    kind: string;
    load: (signal?: AbortSignal) => Promise<LiveRowItems>;
}

interface FeedOwner {
    root: FeedRoot | null;
    dirty: Set<string>;
    fill: (placeholder: HTMLElement, key: string, definition: RowDefinition, result: LiveRowItems) => void;
    queueFeeds: (onlyKey?: LiveFeedKey) => void;
    updateFeeds: () => void;
    rowInUse: (row: FeedRow) => boolean;
    scheduleContinueRetry: (cache: FeedCache) => void;
    refreshLive: (key: LiveFeedKey, root: FeedRoot) => void;
}

interface FeedDependencies {
    sessionLifetime: SessionLifetime;
    lazy: Pick<LazyController, 'pending'>;
    data: {
        scope: () => ActorScope;
    };
    visibility: {
        captureRevision: (scan: Scan, actor: ActorScope) => void;
        isCurrentRevision: (scan: Scan) => boolean;
    };
    prefs: { rowsOn: () => string[] };
    pop: { card?: HTMLElement | null };
    rowDefinitions: Record<LiveFeedKey, RowDefinition>;
    retryVisibility: (loader: () => unknown, actor: ActorScope) => Promise<unknown>;
    homeVisible: (root: Element | null) => boolean;
    browseOpen: (root: FeedRoot) => boolean;
    refreshHome: (key: LiveFeedKey, root: FeedRoot, quiet: boolean) => void;
    cardFocus: (row: FeedRow) => unknown;
    restoreCardFocus: (row: FeedRow | null, focus: unknown) => void;
}

interface LiveFeed {
    owner: FeedOwner;
    root: FeedRoot;
    state: FeedState;
    cache: FeedCache;
    actor: ActorScope;
    quiet?: boolean;
    deps: FeedDependencies;
}

/**
 * Keep complete results in this cache and schedule another read for partial Continue Watching.
 * @param owner The current Home controller.
 * @param cache The cache that owns the response.
 * @param key The row key.
 * @param result The current row data.
 */
function storeHomeFeed(owner: FeedOwner, cache: FeedCache, key: string, result: unknown): void {
    if (result && (result as { _mqPartial?: boolean })._mqPartial) {
        Reflect.deleteProperty(cache.rows, key);
        owner.scheduleContinueRetry(cache);
    } else Reflect.set(cache.rows, key, result);
}

/**
 * Share the exact pending writer for each cache and row, including initial row loading.
 * @param owner The current Home controller.
 * @param cache The retained render cache, if available.
 * @param key The row key.
 * @param loader The original row loader.
 * @param fresh Whether this row needs a fresh value on a rebuild.
 * @param deps The live runtime dependencies.
 * @returns The pending request or cached result.
 */
function loadCachedHomeFeed(owner: FeedOwner, cache: FeedCache | null, key: string, loader: RowLoader, fresh: boolean | undefined, deps: FeedDependencies): Promise<unknown> {
    if (!cache) return deps.retryVisibility(loader, deps.data.scope());
    if (cache.disposed || !cache.actor || !deps.sessionLifetime.isActive(cache.actor)) return Promise.resolve([]);
    const cachedRow: unknown = Reflect.get(cache.rows, key);
    if (cachedRow && !(fresh && ((cache.dirty || owner.dirty).has(key) || !cache.reused))) return Promise.resolve(cachedRow);
    if (!cache.pending) cache.pending = {};
    const prior = Reflect.get<typeof cache.pending, string>(cache.pending, key);
    if (prior) return prior;
    (cache.dirty || owner.dirty).delete(key);
    const scan = {};
    deps.visibility.captureRevision(scan, cache.actor);
    const signal = cache.root?._mqHome?.lifetime?.signal;
    const pending = deps.retryVisibility(() => {
        requireCurrentSession(signal);
        return cache.disposed ? [] : loader(signal);
    }, cache.actor).then(result => {
        if (cache.disposed || !deps.sessionLifetime.isActive(cache.actor)) return [];
        if (deps.visibility.isCurrentRevision(scan)) storeHomeFeed(owner, cache, key, result);
        return result;
    });
    Reflect.set(cache.pending, key, pending);
    const clear = () => { Reflect.deleteProperty(cache.pending!, key); };
    void pending.then(clear, clear);
    return pending;
}

/**
 * Retry a partial Continue Watching row only for its original cache and actor.
 * @param owner The current Home controller.
 * @param cache The cache holding the retry slot.
 * @param deps The live runtime dependencies.
 */
function retryContinueFeed(owner: FeedOwner, cache: FeedCache, deps: FeedDependencies): void {
    const actor = cache.actor, root = cache.root, state = root?._mqHome, signal = state?.lifetime?.signal;
    if (!actor || !root || !state || !signal || signal.aborted || state.cache !== cache || cache.continueRetry?.pending) return;
    const job = createDeferredJob(signal);
    cache.continueRetry = job;
    job.schedule(30000, () => {
        job.finish();
        cache.continueRetry = null;
        if (root._mqHome === state && state.cache === cache && deps.sessionLifetime.isActive(actor) && root.isConnected) {
            if (deps.homeVisible(root)) owner.refreshLive('continue', root);
            else state.dirty.add('continue');
        }
    });
}

/**
 * Check that a live refresh still belongs to the mounted render and actor.
 * @param feed The captured refresh owner.
 * @returns Whether it can act on the original Home.
 */
function isCurrentHomeFeed(feed: LiveFeed): boolean {
    const { root, state, cache, actor, deps } = feed;
    return !state.lifetime?.signal.aborted && root._mqHome === state && state.cache === cache &&
        !cache.disposed && deps.sessionLifetime.isActive(actor) && root.isConnected;
}

/**
 * Locate the current DOM row, including the hidden placeholder for an empty live feed.
 * @param root The owned Home root.
 * @param key The row key.
 * @returns The mounted row, if one exists.
 */
function findHomeFeed(root: FeedRoot, key: string): FeedRow | null {
    return root.querySelector<FeedRow>('.mqh-row[data-row="' + key + '"]');
}

/**
 * Replace one row while restoring its horizontal position and focused control.
 * @param feed The captured refresh owner.
 * @param row The mounted row.
 * @param key The row key.
 * @param definition The original row definition.
 * @param result The new titles.
 */
function replaceHomeFeed(feed: LiveFeed, row: FeedRow, key: string, definition: RowDefinition, result: LiveRowItems): void {
    const { owner, root, deps } = feed;
    const focus = deps.cardFocus(row);
    const track = row._track, scroll = track ? track.scrollLeft : 0;
    owner.fill(row, key, definition, result);
    const replaced = findHomeFeed(root, key);
    // A fresh track is already at its origin. Writing zero can flush layout.
    if (scroll && replaced?._track) replaced._track.scrollLeft = scroll;
    deps.restoreCardFocus(replaced, focus);
}

/**
 * Publish an owned result, deferring quiet refreshes while the user is using the row.
 * @param feed The captured refresh owner.
 * @param key The row key.
 * @param definition The original row definition.
 * @param scan The captured visibility scan.
 * @param result The new titles.
 */
function publishHomeFeed(feed: LiveFeed, key: LiveFeedKey, definition: RowDefinition, scan: Scan, result: LiveRowItems): void {
    if (!isCurrentHomeFeed(feed)) return;
    const { root, state, cache, owner, deps, quiet } = feed;
    if (!deps.visibility.isCurrentRevision(scan)) {
        state.dirty.add(key);
        if (quiet) owner.queueFeeds(key);
        return;
    }
    if (quiet && (owner.root !== root || !deps.homeVisible(root) || deps.browseOpen(root))) { state.dirty.add(key); return; }
    const row = findHomeFeed(root, key);
    if (quiet) {
        const shown = row && Array.from(row.querySelectorAll('.mqh-card[data-id]')).map(card => card.getAttribute('data-id'));
        if (!shown || shown.join() === result.map(item => item.Id).join()) return;
        if (owner.rowInUse(row)) { state.dirty.add(key); owner.queueFeeds(key); return; }
    }
    storeHomeFeed(owner, cache, key, result);
    if (row) replaceHomeFeed(feed, row, key, definition, result);
}

/**
 * Read one live row or queue one dirty refresh after its existing writer settles.
 * @param feed The captured refresh owner.
 * @param key The row key.
 */
function refreshHomeFeed(feed: LiveFeed, key: LiveFeedKey): void {
    if (!isCurrentHomeFeed(feed)) return;
    const { root, state, cache, actor, owner, deps } = feed;
    if (deps.prefs.rowsOn().indexOf(key) === -1) return;
    const row = findHomeFeed(root, key);
    // The initial loader will read current data when this slot starts.
    if (row && deps.lazy.pending.has(row)) return;
    if (feed.quiet) {
        if (owner.root !== root || !deps.homeVisible(root) || deps.browseOpen(root)) return;
        if (row && owner.rowInUse(row)) { state.dirty.add(key); owner.queueFeeds(key); return; }
    }
    const pending = (cache.pending && Reflect.get<typeof cache.pending, string>(cache.pending, key)) ||
        Reflect.get<NonNullable<FeedCache['livePending']>, string>(cache.livePending!, key);
    if (pending) {
        if (state.dirty.has(key) && !Reflect.get(cache.liveQueued!, key)) {
            Reflect.set(cache.liveQueued!, key, true);
            const signal = state.lifetime?.signal;
            const after = () => {
                Reflect.deleteProperty(cache.liveQueued!, key);
                if (signal?.aborted || !isCurrentHomeFeed(feed) || !state.dirty.has(key)) return;
                const page = root.closest<HTMLElement>('#indexPage');
                if (page && page.isConnected && !page.classList.contains('hide') && page.offsetParent !== null && document.querySelector('#indexPage:not(.hide)') === page) refreshHomeFeed(feed, key);
            };
            void waitForSession(pending, signal).then(after, after);
        }
        return;
    }
    const definition: RowDefinition = Reflect.get(deps.rowDefinitions, key);
    state.dirty.delete(key);
    const scan = {};
    deps.visibility.captureRevision(scan, actor);
    const loading = definition.load(state.lifetime?.signal);
    Reflect.set(cache.livePending!, key, loading);
    void loading.then(result => { publishHomeFeed(feed, key, definition, scan, result); }).catch(() => {
        if (!isCurrentHomeFeed(feed)) return;
        if (feed.quiet) state.dirty.add(key);
        if (key === 'continue') owner.scheduleContinueRetry(cache);
    });
    const clear = () => { Reflect.deleteProperty(cache.livePending!, key); };
    void loading.then(clear, clear);
}

/**
 * Keep queued notifications with their session and schedule work on visible Home.
 * @param deps The live runtime dependencies.
 * @returns The refresh queue, its wakeup and its visibility control.
 */
function createHomeRefreshQueue(deps: FeedDependencies) {
    let refreshJob: ReturnType<typeof createDeferredJob> | undefined;
    let queuedSignal: AbortSignal | undefined;
    const queued = new Map<LiveFeedKey, { root: number; state: number; cache: number } | null>();
    const identities = new WeakMap<object, number>();
    let nextIdentity = 0;
    const identity = (value: object): number => {
        let id = identities.get(value);
        if (id === undefined) { id = ++nextIdentity; identities.set(value, id); }
        return id;
    };
    const pauseQueuedRefresh = (): void => {
        refreshJob?.finish();
        refreshJob = undefined;
    };
    const clearQueue = (): void => {
        pauseQueuedRefresh();
        queued.clear();
        queuedSignal = undefined;
    };
    return {
        pauseQueuedRefresh,
        queueFeeds(owner: FeedOwner, onlyKey?: LiveFeedKey) {
            const root = owner.root, state = root?._mqHome, cache = state?.cache;
            if (onlyKey && (!root || !state || !cache)) return;
            const { signal } = deps.sessionLifetime.adopt(deps.data.scope());
            if (queuedSignal !== signal) { clearQueue(); queuedSignal = signal; }
            if (onlyKey) queued.set(onlyKey, { root: identity(root!), state: identity(state!), cache: identity(cache!) });
            else {
                (['recent', 'latestMovies', 'latestShows'] as const).forEach(key => { queued.set(key, null); });
            }
            const surface = root ?? document.querySelector('#indexPage:not(.hide)');
            if (!deps.homeVisible(surface) || (root && (!root._mqActor || !deps.sessionLifetime.isActive(root._mqActor)))) return;
            refreshJob ??= createDeferredJob(signal);
            refreshJob.schedule(10000, () => { owner.updateFeeds(); });
        },
        updateFeeds(owner: FeedOwner) {
            const root = owner.root;
            root?._mqHome?.timers.forEach(job => { job.resume(); });
            if (queuedSignal?.aborted) clearQueue();
            if (!queued.size) return;
            if (!root || !root._mqHome || !root._mqHome.cache) {
                if ([...queued.values()].every(owner => owner !== null)) clearQueue();
                return;
            }
            if (!deps.homeVisible(root) || deps.browseOpen(root)) return;
            if (!root._mqActor || !deps.sessionLifetime.isActive(root._mqActor)) return;
            const entries = [...queued];
            clearQueue();
            entries.forEach(([key, captured]) => {
                if (captured && (captured.root !== identities.get(root) || captured.state !== identities.get(root._mqHome!) || captured.cache !== identities.get(root._mqHome!.cache!) || root._mqHome!.cache!.disposed)) return;
                if (findHomeFeed(root, key)) deps.refreshHome(key, root, true);
            });
        }
    };
}

/**
 * Bind the existing Home cache and live-feed operations to their runtime collaborators.
 * @param deps The live runtime dependencies.
 * @returns The methods delegated by Home.
 */
export function createHomeLiveFeeds(deps: FeedDependencies) {
    return {
        ...createHomeRefreshQueue(deps),
        cached: (owner: FeedOwner, cache: FeedCache | null, key: string, loader: RowLoader, fresh?: boolean) => loadCachedHomeFeed(owner, cache, key, loader, fresh, deps),
        scheduleContinueRetry: (owner: FeedOwner, cache: FeedCache) => { retryContinueFeed(owner, cache, deps); },
        rowInUse(row: FeedRow) {
            return row.matches(':hover') || row.contains(document.activeElement) || !!(deps.pop.card && row.contains(deps.pop.card));
        },
        refreshLive(owner: FeedOwner, onlyKey?: LiveFeedKey, ownedRoot?: FeedRoot | null, quiet?: boolean) {
            const root = ownedRoot || owner.root, state = root && root._mqHome, cache = state && state.cache, actor = deps.data.scope();
            if (!root || !root.isConnected || !cache || cache.disposed || !cache.actor || !deps.sessionLifetime.isActive(cache.actor)) return;
            if (!cache.livePending) cache.livePending = {};
            if (!cache.liveQueued) cache.liveQueued = {};
            const feed: LiveFeed = { owner, root, state, cache, actor, quiet, deps };
            (onlyKey ? [onlyKey] : ['continue', 'mylist', 'rewatch'] as const).forEach(key => { refreshHomeFeed(feed, key); });
        }
    };
}
