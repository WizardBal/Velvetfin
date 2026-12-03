import { homeVisible } from '../../router/home-route';
import { createViewLifetime, waitForView, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { homeCacheIsFresh, releaseHomeRowStaging } from './home-state';
import type { HomeCache, HomeHero, HomeRoot, HomeState, HomeTab } from './home-state';

interface HomeOwner {
    root: HomeRoot | null;
    roots: Set<HomeRoot>;
    idle: HomeState;
    observer: MutationObserver | null;
    pendingShow: AbortController | null;
    cache: HomeCache | null;
    hero: HomeHero | null;
    state: (root?: HomeRoot | null) => HomeState;
    clearRowRetries: (state?: HomeState) => void;
    sweep: (staleActors?: boolean) => void;
    destroy: (root?: HomeRoot | null) => void;
    destroyAll: () => void;
    topOffset: (tab: HomeTab) => number;
    mount: (tab: HomeTab, featuredAfter?: Promise<unknown>) => HomeRoot;
    unmount: (tab: HomeTab) => void;
    startRender: (root: HomeRoot, featuredAfter?: Promise<unknown>) => Promise<void>;
    refreshLive: () => void;
    updateFeeds: () => void;
}

interface Browse {
    homeReturn: { root: HTMLElement } | null;
    last: { root: HTMLElement | null } | null;
    refreshPosition: { root: HTMLElement; stop(): void } | null;
    isOpenIn: (root: HomeRoot) => boolean;
    isOpen: () => boolean;
    reset: () => void;
    sync: (options: { shown: boolean }) => void;
    freeze: () => void;
}

interface HomeLifecycleDependencies {
    data: { scope: () => ActorScope };
    sessionLifetime: SessionLifetime;
    browse: () => Browse;
    pop: { attach: (root: HomeRoot) => void; detach: (root: HomeRoot) => void; cancel: () => void; close: (immediate: boolean) => void };
    prefs: { load: () => Promise<unknown>; homeOn: () => boolean; hasFailedInitialRead: () => boolean };
    settings: { load: () => Promise<unknown> };
    visibility: { watchClient: () => void };
    services: { resumeRows: (root: HomeRoot) => void };
    userState: { refreshHero: (hero: HomeHero) => void };
    config: { home: boolean };
    userId: () => unknown;
    createRoot: () => HomeRoot;
    releaseTracks: (root: HomeRoot) => void;
    pauseQueuedRefresh(): void;
}

/**
 * Return the state for this native Home, observing removal while any root is retained.
 * @param owner The runtime's Home controller.
 * @param root A mounted Home root.
 * @param data The runtime's live actor owner.
 * @returns The root's owned state, or the idle state.
 */
function stateForHomeRoot(owner: HomeOwner, root: HomeRoot | null | undefined, data: HomeLifecycleDependencies['data']): HomeState {
    if (!root) return owner.idle;
    if (!root._mqHome) {
        if (!root._mqActor) root._mqActor = data.scope();
        root._mqHome = { cache: null, hero: null, seq: 0, pending: null, timers: new Set(), dirty: new Set() };
        owner.roots.add(root);
        if (!owner.observer) {
            owner.observer = new MutationObserver(() => owner.sweep());
            owner.observer.observe(document.documentElement, { childList: true, subtree: true });
        }
    }
    return root._mqHome;
}

/**
 * Cancel row retries for one Home without disturbing another saved root.
 * @param owner The runtime's Home controller.
 * @param existing The state to clear, defaulting to the active Home.
 */
function clearRowRetries(owner: HomeOwner, existing?: HomeState): void {
    const current = existing || owner.state(owner.root);
    current.timers.forEach(job => { job.finish(); });
    current.timers.clear();
    if (current.cache) {
        current.cache.continueRetry?.finish();
        current.cache.continueRetry = null;
    }
}

/**
 * Retire detached roots and, during session reconciliation, stale actors.
 * @param owner The runtime's Home controller.
 * @param sessionLifetime The active session check.
 * @param staleActors Whether connected roots of retired actors should also be removed.
 */
function sweep(owner: HomeOwner, sessionLifetime: SessionLifetime, staleActors?: boolean): void {
    owner.roots.forEach(root => {
        if (!root.isConnected || (root._mqhTab && root.parentElement !== root._mqhTab) ||
            staleActors && (!root._mqActor || !sessionLifetime.isActive(root._mqActor))) owner.destroy(root);
    });
}

const releaseHomeBrowse = (browse: Browse, root: HomeRoot): void => {
    if (browse.isOpenIn(root)) browse.reset();
    if (browse.last?.root === root) browse.last = null;
    if (browse.homeReturn?.root === root) browse.homeReturn = null;
    if (browse.refreshPosition?.root === root) browse.refreshPosition.stop();
};

/**
 * Release one saved Home's row, hero, browse and preview owners.
 * @param owner The runtime's Home controller.
 * @param root The saved root being removed.
 * @param deps The runtime's live collaborators.
 */
function destroy(owner: HomeOwner, root: HomeRoot | null | undefined, deps: HomeLifecycleDependencies): void {
    if (!root) return;
    const current = root._mqHome;
    if (current) {
        ++current.seq;
        current.pending = null;
        current.refreshLifetime?.abort();
        current.lifetime?.abort();
        owner.clearRowRetries(current);
        const cache = current.cache;
        if (cache) {
            cache.disposed = true;
            cache.root = null;
            cache.rows = {};
            cache.pending = {};
            cache.livePending = {};
        }
        if (current.hero) current.hero.destroy();
        releaseHomeRowStaging(current);
        current.cache = current.hero = null;
        current.dirty.clear();
    }
    releaseHomeBrowse(deps.browse(), root);
    deps.pop.detach(root);
    deps.releaseTracks(root);
    root._mqhHero = null;
    delete root._mqHome;
    delete root._mqServiceRefresh;
    owner.roots.delete(root);
    if (owner.root === root) owner.root = null;
    // Jellyfin clears the repeating refresh on detach. Its delayed refresh is separate.
    if (typeof root.refreshTimeout === 'number') {
        window.clearTimeout(root.refreshTimeout);
        root.refreshTimeout = null;
    }
    root.textContent = '';
    root.remove();
    const tab = root._mqhTab;
    delete root._mqhTab;
    if (tab && !tab.querySelector(':scope > .mqh-root')) tab.classList.remove('mqh-mounted');
    if (!owner.roots.size && owner.observer) { owner.observer.disconnect(); owner.observer = null; }
}

/**
 * Remove every mounted Home, then release the idle owner's retained work.
 * @param owner The runtime's Home controller.
 */
function destroyAll(owner: HomeOwner): void {
    owner.pendingShow?.abort();
    owner.roots.forEach(root => { owner.destroy(root); });
    document.querySelectorAll<HomeRoot>('.mqh-root').forEach(root => { owner.destroy(root); });
    owner.clearRowRetries(owner.idle);
    if (owner.idle.hero) owner.idle.hero.destroy();
    if (owner.idle.cache) { owner.idle.cache.disposed = true; owner.idle.cache.root = null; owner.idle.cache.rows = {}; }
    owner.idle.cache = owner.idle.hero = owner.idle.pending = null;
    owner.idle.dirty.clear();
}

/**
 * Measure the native content's original offset beneath the app bar.
 * @param tab The native Home tab.
 * @returns The absolute vertical offset for the enhanced Home.
 */
function topOffset(tab: HomeTab): number {
    const page = tab.closest('.page') || tab.parentElement || tab;
    if (tab._mqhInset === undefined) {
        tab._mqhInset = tab.querySelector(':scope > .mqh-root') ? 0 : Math.max(0, tab.getBoundingClientRect().top - page.getBoundingClientRect().top);
    }
    return Math.max(0, Math.round(page.getBoundingClientRect().top + window.scrollY + tab._mqhInset));
}

/**
 * Mount a native-compatible root and start its first render.
 * @param owner The runtime's Home controller.
 * @param tab The native Home tab.
 * @param deps The runtime's live collaborators.
 * @param render Whether the preference load has settled and normal rendering can start.
 * @param featuredAfter Outstanding Featured reads from the native library refresh.
 * @returns The new root.
 */
function mount(owner: HomeOwner, tab: HomeTab, deps: HomeLifecycleDependencies, render = true, featuredAfter?: Promise<unknown>): HomeRoot {
    const root = deps.createRoot();
    const top = owner.topOffset(tab);
    tab.prepend(root);
    root._mqhTab = tab;
    tab.classList.add('mqh-mounted');
    root.style.setProperty('--mqh-top', top + 'px');
    root._mqUser = deps.userId();
    root._mqActor = deps.data.scope();
    owner.root = root;
    deps.pop.attach(root);
    if (render) void owner.startRender(root, featuredAfter);
    else owner.state(root).awaitingPreferences = true;
    return root;
}

/**
 * Release the early-paint marker when native Home has resolved.
 */
function retireEarlyHome(): void {
    document.documentElement.classList.remove('mqh-early-home');
}

/**
 * Restore the saved root, using a new render only when its data is missing or stale.
 * @param owner The runtime's Home controller.
 * @param root The retained Home root.
 * @param tab The current native Home tab.
 * @param deps The runtime's live collaborators.
 * @param featuredAfter Outstanding Featured reads from the native library refresh.
 */
function showSaved(owner: HomeOwner, root: HomeRoot, tab: HomeTab, deps: HomeLifecycleDependencies, featuredAfter?: Promise<unknown>): void {
    // Details clears the active preview root; a retained Home must become active again.
    owner.root = root;
    const state = owner.state(root);
    if (state.awaitingPreferences) delete state.awaitingPreferences;
    deps.pop.attach(root);
    retireEarlyHome();
    if (!owner.cache) { void owner.startRender(root, featuredAfter); return; }
    if (root._mqhHero) owner.hero = root._mqhHero;
    root.style.setProperty('--mqh-top', owner.topOffset(tab) + 'px');
    if (!homeCacheIsFresh(owner.cache.at)) void owner.startRender(root, featuredAfter);
    else {
        state.timers.forEach(job => { job.resume(); });
        owner.refreshLive();
        deps.browse().sync({ shown: true });
        deps.services.resumeRows(root);
        owner.updateFeeds();
    }
    if (owner.hero && !deps.browse().isOpen()) {
        deps.userState.refreshHero(owner.hero);
        owner.hero.pause(owner.hero.shouldPause());
    }
}

/**
 * Reveal the confirmed actor's Home without delaying the preference choice on settings.
 * @param owner The runtime's Home controller.
 * @param page The candidate native Home page.
 * @param deps The runtime's live collaborators.
 * @param featuredAfter Outstanding Featured reads from the native library refresh.
 */
async function show(owner: HomeOwner, page: HTMLElement | null | undefined, deps: HomeLifecycleDependencies, featuredAfter?: Promise<unknown>): Promise<void> {
    const tab = page?.querySelector<HomeTab>('#homeTab');
    if (!page || !tab) { retireEarlyHome(); return; }
    const actor = deps.data.scope();
    const oldRoot = tab.querySelector<HomeRoot>(':scope > .mqh-root');
    if (oldRoot && (!oldRoot._mqActor || !deps.sessionLifetime.isActive(oldRoot._mqActor))) owner.unmount(tab);
    // The preference decision never waits on the independent signed-in settings read.
    if (deps.config.home && !document.documentElement.classList.contains('layout-tv') && page.isConnected && !page.classList.contains('hide') && document.querySelector('#indexPage:not(.hide)') === page) {
        void deps.settings.load();
        // Defer the views read to the confirmed-preference visibility path.
        deps.visibility.watchClient();
    }
    const preferences = deps.prefs.load();
    const current = () => deps.sessionLifetime.isActive(actor) && page.isConnected && page.offsetParent !== null &&
        !page.classList.contains('hide') && document.querySelector('#indexPage:not(.hide)') === page && page.querySelector('#homeTab') === tab;
    const enabled = () => deps.prefs.homeOn() && !document.documentElement.classList.contains('layout-tv');
    // A failed read can leave Home waiting on recovery. Show its empty shell while the retry owns the data.
    if (deps.prefs.hasFailedInitialRead() && current() && enabled() && !tab.querySelector(':scope > .mqh-root')) {
        document.documentElement.classList.add('mqh-home');
        mount(owner, tab, deps, false);
        retireEarlyHome();
        deps.browse().sync({ shown: true });
    }
    owner.pendingShow?.abort();
    const activation = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    owner.pendingShow = activation;
    try {
        await waitForView(preferences, activation.signal);
        if (activation.signal.aborted) return;
    } finally {
        activation.abort();
        if (owner.pendingShow === activation) owner.pendingShow = null;
    }
    deps.visibility.watchClient();
    if (!current()) {
        retireEarlyHome();
        return;
    }
    // A Home drawn for a previous sign-in must start from scratch.
    if (owner.cache && (owner.cache.uid !== deps.userId() || !owner.cache.actor || !deps.sessionLifetime.isActive(owner.cache.actor))) owner.cache = null;
    const on = enabled();
    document.documentElement.classList.toggle('mqh-home', on);
    if (!on) {
        owner.destroyAll();
        retireEarlyHome();
        return;
    }
    // A fresh render syncs Browse when it finishes.
    const root = tab.querySelector<HomeRoot>(':scope > .mqh-root');
    if (root) showSaved(owner, root, tab, deps, featuredAfter);
    else { owner.mount(tab, featuredAfter); retireEarlyHome(); }
}

/**
 * Bind lifecycle operations while preserving the existing Home controller as owner.
 * @param deps The runtime's live collaborators.
 * @returns The lifecycle methods used by Home.
 */
export function createHomeLifecycle(deps: HomeLifecycleDependencies) {
    return {
        state: (owner: HomeOwner, root?: HomeRoot | null) => stateForHomeRoot(owner, root, deps.data),
        clearRowRetries,
        sweep: (owner: HomeOwner, staleActors?: boolean) => { sweep(owner, deps.sessionLifetime, staleActors); },
        destroy: (owner: HomeOwner, root?: HomeRoot | null) => { destroy(owner, root, deps); },
        destroyAll,
        topOffset,
        mount: (owner: HomeOwner, tab: HomeTab, featuredAfter?: Promise<unknown>) => mount(owner, tab, deps, true, featuredAfter),
        unmount(owner: HomeOwner, tab?: HomeTab | null) {
            const root = tab && tab.querySelector<HomeRoot>(':scope > .mqh-root');
            if (root === owner.root) retireEarlyHome();
            owner.destroy(root);
        },
        show: (owner: HomeOwner, page?: HTMLElement | null, featuredAfter?: Promise<unknown>) => show(owner, page, deps, featuredAfter),
        resumeTab(owner: HomeOwner) {
            const { root, cache } = owner;
            if (root && cache?.actor && !homeCacheIsFresh(cache.at) && deps.sessionLifetime.isActive(cache.actor) &&
                homeVisible(root) && !deps.browse().isOpenIn(root)) {
                void owner.startRender(root);
                return;
            }
            if (root && homeVisible(root) && !deps.browse().isOpenIn(root)) owner.refreshLive();
            owner.updateFeeds();
        },
        hide(owner: HomeOwner) {
            deps.pauseQueuedRefresh();
            owner.pendingShow?.abort();
            if (owner.hero) owner.hero.pause(true);
            retireEarlyHome();
            document.documentElement.classList.remove('mqh-home');
            deps.browse().freeze();
            deps.pop.cancel();
            deps.pop.close(true);
        }
    };
}
