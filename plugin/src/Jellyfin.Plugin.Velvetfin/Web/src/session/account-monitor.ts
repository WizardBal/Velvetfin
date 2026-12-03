import { sameScope, type ActorScope } from '../storage/scope';
import { syncSidebar } from '../ui/sidebar/runtime';
import type { SessionLifetime } from './lifetime';
import { observeNativeLogout } from './native-client';

interface Sized { size: number }
interface Clearable { clear(): void }
interface Scoped { scope?: ActorScope | null }
interface Owned { actor?: ActorScope | null }
type OwnershipCheck = [unknown, ActorScope | null | undefined];
type SessionListener = () => void;
type EventBinding = [unknown, string];

interface NativeEvents {
    on(owner: unknown, name: string, listener: SessionListener): void;
    off(owner: unknown, name: string, listener: SessionListener): void;
}

interface ClientEvents {
    events: NativeEvents;
    client: unknown;
    manager: unknown;
    bindings: EventBinding[];
}

interface MonitorState {
    lastUser: unknown;
    lastActor: ActorScope;
    clientEvents: ClientEvents | null;
}

interface SessionDependencies {
    lifetime: SessionLifetime;
    api(this: void): unknown;
    userId(this: void): unknown;
    readyRevision(this: void): number;
    exposedEvents(this: void): NativeEvents | null | undefined;
    exposedManager(this: void): { currentApiClient?: unknown } | null | undefined;
    applySignedOutTheme(this: void): void;
    applyCardSizes(this: void, value: null): void;
    config: { heroCollection: unknown; heroTag: unknown };
    prefs: {
        loading: (Scoped & { uid: unknown }) | null;
        values: unknown;
        lookPreview: unknown;
        unconfirmed: boolean;
        loadedFor: unknown;
        loadedScope: ActorScope | null;
        cachedFor: unknown;
        cachedScope: ActorScope | null;
        scope(): ActorScope;
        load(): Promise<unknown>;
        pendingFor(actor: ActorScope): unknown;
    };
    privateSettings: {
        loadedFor: unknown;
        defaultHidden: string[] | null;
        textTitles: Sized & Clearable;
        loading: Scoped | null;
        loadedScope: ActorScope | null;
        activeScope: ActorScope | null;
        failedAt: number;
        failedScope: ActorScope | null;
    };
    visibility: {
        views: unknown;
        viewsFor: unknown;
        viewsOwner: unknown;
        viewsServer: unknown;
        viewsLoading: ActorScope | null;
        index: unknown;
        indexScope: ActorScope | null;
        unknown: Sized;
        failures: Sized;
        actorScope: ActorScope | null;
        building: Scoped | null;
        retryJob: unknown;
        retryScope: ActorScope | null;
        subscription: unknown;
        subscriptionScope: ActorScope | null;
        hidden(): string[];
        reset(): void;
        watchClient?(): void;
    };
    userState: {
        subscriptionScope: ActorScope | null;
        values: Sized;
        client: unknown;
        identity: string | null;
        ensure(actor: ActorScope): void;
        watchClient(): void;
    };
    home: {
        root: (Element & { _mqUser?: unknown; _mqActor?: ActorScope | null }) | null;
        cache: Owned | null;
        hero: Owned | null;
        sweep(staleActors: boolean): void;
        destroyAll(): void;
        show(page: HTMLElement): unknown;
    };
    services: {
        catalogCache?: Scoped | null;
        catalogPending?: Scoped | null;
        cache?: { client: unknown; key: string } | null;
        invalidate(): void;
    };
    data: {
        genreIds: Sized & Clearable;
        genresFor: unknown;
        genresOwner: unknown;
        genresServer: unknown;
        emptyParents: Map<unknown, Scoped>;
        scope(): ActorScope;
    };
    items: Sized & Clearable & Owned;
    browse: {
        last: Owned | null;
        node: unknown;
        inUrl: boolean;
        urlKey(): string | null;
        owner?(): ActorScope | null;
        sync(options?: { historyTraversal?: boolean }): void;
        reset(): void;
    };
    libraryHover: {
        cache: Sized & Clearable;
        requests: Sized & Clearable;
        lists: Sized & Clearable;
        owner: unknown;
        identity: string | null | undefined;
    };
    cardImages: { pending: Map<unknown, Owned & { hidden: string }> };
    details: {
        modal: { page: Element & { _mqDetailActor?: ActorScope | null } } | null;
        watchClient(): void;
        closeModal(): void;
        sweep(): void;
    };
    customize: { open: boolean; actor?: ActorScope | null; refreshButton(): void; dismiss?: (() => void) | null };
    metadataTree: { active: { page: Element } | null; stop(): void };
    themeGate: { sync(): void; retire(): void };
    pop: { root: Element | null };
    look: Clearable;
}

/**
 * Pair each retained first-login value with the actor that may reuse it.
 * @param deps The live runtime owners.
 * @param settings Whether private settings have retained content.
 * @returns The retained values and their captured actor scopes.
 */
function retainedScopes(deps: SessionDependencies, settings: unknown): OwnershipCheck[] {
    const { prefs, privateSettings, visibility, userState, home, services, data, items, browse } = deps;
    return [
        [prefs.loadedFor || !prefs.unconfirmed && prefs.values, prefs.loadedScope],
        [prefs.cachedFor, prefs.cachedScope],
        [privateSettings.loading, privateSettings.loading?.scope],
        [settings, privateSettings.loadedScope],
        [settings || privateSettings.loading, privateSettings.activeScope],
        [privateSettings.failedAt > Date.now(), privateSettings.failedScope],
        [visibility.views, { uid: visibility.viewsFor, client: visibility.viewsOwner, server: visibility.viewsServer }],
        [visibility.viewsLoading, visibility.viewsLoading],
        [visibility.index, visibility.indexScope],
        [visibility.unknown.size || visibility.failures.size, visibility.actorScope],
        [visibility.building, visibility.building?.scope],
        [visibility.retryJob, visibility.retryScope],
        [visibility.subscription, visibility.subscriptionScope],
        [userState.subscriptionScope, userState.subscriptionScope],
        [home.cache, home.cache?.actor],
        [home.hero, home.hero?.actor],
        [services.catalogCache, services.catalogCache?.scope],
        [services.catalogPending, services.catalogPending?.scope],
        [data.genreIds.size, { uid: data.genresFor, client: data.genresOwner, server: data.genresServer }],
        [items.size, items.actor],
        [browse.last, browse.last?.actor]
    ];
}

/**
 * Check the retained maps and their specialized ownership keys in order.
 * @param deps The live runtime owners.
 * @param actor The actor at first sign-in.
 * @param hidden The current hidden library IDs.
 * @returns Whether each retained cache can belong to that actor.
 */
function retainedCachesOwned(deps: SessionDependencies, actor: ActorScope, hidden: string[]): boolean {
    const { services, userState, libraryHover, data, cardImages } = deps;
    const uid = actor.uid as string, server = actor.server as string;
    // Hidden IDs use the cache's default code unit order.
    const ownedCatalog = !services.cache || services.cache.client === actor.client &&
        // eslint-disable-next-line sonarjs/no-alphabetical-sort
        services.cache.key === uid + '|' + server + '|' + hidden.slice().sort().join(',');
    return ownedCatalog &&
        (!userState.values.size || userState.client === actor.client && userState.identity === server + '|' + uid) &&
        (!(libraryHover.cache.size || libraryHover.requests.size || libraryHover.lists.size) ||
            libraryHover.owner === actor.client && libraryHover.identity === server + ':' + uid) &&
        Array.from(data.emptyParents.values()).every(entry => sameScope(entry.scope, actor)) &&
        Array.from(cardImages.pending.values()).every(entry => sameScope(entry.actor, actor) && entry.hidden === hidden.join(','));
}

/**
 * Keep a still-pending first preference read only with its own retained work.
 * @param actor The actor at first sign-in.
 * @param deps The live runtime owners.
 * @returns Whether the pending read can be adopted without retiring state.
 */
function ownedInitialLoad(actor: ActorScope, deps: SessionDependencies): boolean {
    const { prefs, privateSettings, config, visibility } = deps;
    const pending = prefs.loading;
    const ownedPref = (pending && pending.uid === actor.uid && sameScope(pending.scope, actor)) ||
        (!pending && prefs.loadedFor === actor.uid && sameScope(prefs.loadedScope, actor) && !prefs.unconfirmed);
    if (!ownedPref || prefs.pendingFor(actor)) return false;
    const settings = privateSettings.loadedFor || privateSettings.defaultHidden !== null || privateSettings.textTitles.size || config.heroCollection || config.heroTag;
    const hidden = visibility.hidden();
    return retainedScopes(deps, settings).every(([value, scope]) => !value || sameScope(scope, actor)) && retainedCachesOwned(deps, actor, hidden);
}

/**
 * Retire the former account's surfaces, work and theme in the original order.
 * @param actor The replacement actor.
 * @param deps The live runtime owners.
 */
function retireAccount(actor: ActorScope, deps: SessionDependencies): void {
    const { config, themeGate, pop, libraryHover, home, browse, items, userState, data, customize, details, services, prefs, privateSettings, visibility, look } = deps;
    themeGate.retire();
    pop.root = null;
    libraryHover.cache.clear();
    libraryHover.requests.clear();
    libraryHover.lists.clear();
    home.destroyAll();
    home.root = null;
    browse.reset();
    browse.last = null;
    items.clear();
    userState.ensure(actor);
    data.genreIds.clear();
    data.genresFor = null;
    if (customize.dismiss) customize.dismiss();
    document.querySelectorAll('.mqx-scrim').forEach(scrim => { scrim.remove(); });
    details.closeModal();
    home.cache = null;
    services.invalidate();
    prefs.loadedFor = null;
    prefs.values = null;
    prefs.lookPreview = null;
    prefs.loading = null;
    deps.applyCardSizes(null);
    privateSettings.loadedFor = null;
    privateSettings.loading = null;
    privateSettings.defaultHidden = null;
    privateSettings.failedAt = 0;
    privateSettings.textTitles.clear();
    config.heroCollection = ''; config.heroTag = '';
    visibility.reset();
    look.clear(); themeGate.retire(); syncSidebar();
    document.documentElement.classList.remove('mqh-still', 'mqh-badges-off', 'mqh-art-contain');
}

/**
 * Retire obsolete Home, Details and metadata-tree views.
 * @param deps The live runtime owners.
 */
function cleanupRetainedViews(deps: SessionDependencies): void {
    deps.home.sweep(true);
    deps.details.sweep();
    const metadata = deps.metadataTree.active;
    if (metadata && (!metadata.page.isConnected || metadata.page.classList.contains('hide'))) deps.metadataTree.stop();
}

/**
 * Read surface ownership before deciding whether a new actor must retire it.
 * @param uid The signed-in user ID, or null.
 * @param deps The live runtime owners.
 * @returns Whether Home, Browse, Customize and Details each belong to the current actor.
 */
function currentSurfaces(uid: unknown, deps: SessionDependencies) {
    const { home, browse, lifetime, customize, details } = deps;
    const currentHome = !home.root || home.root._mqUser === uid && home.root._mqActor && lifetime.isActive(home.root._mqActor);
    const currentBrowse = !browse.node || Boolean(browse.owner?.() && lifetime.isActive(browse.owner()));
    const currentPanel = !customize.open || customize.actor && lifetime.isActive(customize.actor);
    const currentGrid = !details.modal || details.modal.page._mqDetailActor && lifetime.isActive(details.modal.page._mqDetailActor);
    return currentHome && currentBrowse && currentPanel && currentGrid;
}

/**
 * Adopt the current account, retiring stale surfaces and work as necessary.
 * @param state The current monitor state.
 * @param deps The live runtime owners.
 */
function reconcileSession(state: MonitorState, deps: SessionDependencies): void {
    const { data, prefs, details, customize, home, browse, themeGate, userState, visibility } = deps;
    const uid = (deps.api() && deps.userId()) || null;
    const actor = data.scope();
    const session = deps.lifetime.adopt(actor);
    prefs.scope();
    // Signed-out authority must be reconciled before the unchanged-null fast path.
    if (!uid) deps.applySignedOutTheme();
    themeGate.sync();
    details.watchClient();
    cleanupRetainedViews(deps);
    const current = currentSurfaces(uid, deps);
    if (uid === state.lastUser && deps.lifetime.isActive(state.lastActor) && current) {
        userState.watchClient();
        if (uid) { visibility.watchClient?.(); }
        return;
    }
    customize.refreshButton();
    if (!state.lastUser && uid && (home.root || browse.node || customize.open || details.modal || ownedInitialLoad(actor, deps)) && current) {
        state.lastUser = uid; state.lastActor = actor; visibility.watchClient?.(); return;
    }
    retireAccount(actor, deps);
    state.lastUser = uid;
    state.lastActor = actor;
    if (!uid) deps.applySignedOutTheme();
    if (uid) {
        userState.watchClient();
        visibility.watchClient?.();
        const readyRevision = deps.readyRevision();
        // Cleanup may finish after the sign-in ready poll already showed Home.
        void prefs.load().then(() => {
            if (session.signal.aborted || !deps.lifetime.isActive(actor) || readyRevision !== deps.readyRevision()) return;
            const page = document.querySelector<HTMLElement>('#indexPage:not(.hide)');
            if (page) home.show(page);
        });
    }
}

/**
 * Bind the live emitter and remove the exact listeners on its old instance.
 * @param state The current monitor state.
 * @param onSessionEvent The same callback used for registration and removal.
 * @param deps The live runtime owners.
 */
function bindSessionEvents(state: MonitorState, onSessionEvent: SessionListener, deps: SessionDependencies): void {
    const events = deps.exposedEvents(), client = deps.api();
    // A stock 12.x connection manager can be internal to the Jellyfin bundle.
    const exposed = deps.exposedManager();
    const manager = exposed && typeof exposed.currentApiClient === 'function' ? exposed : null;
    const prior = state.clientEvents;
    if (prior && prior.events === events && prior.client === client && prior.manager === manager) return;
    if (prior) {
        prior.bindings.forEach(([owner, name]) => {
            try { state.clientEvents!.events.off(owner, name, onSessionEvent); }
            catch (err) { console.debug('[Velvetfin] session listener cleanup failed', err); }
        });
        state.clientEvents = null;
    }
    if (!events || typeof events.on !== 'function' || typeof events.off !== 'function') return;
    const record: ClientEvents = { events, client, manager, bindings: [] };
    state.clientEvents = record;
    listen(client, 'serveraddresschanged');
    if (manager) ['localusersignedin', 'localusersignedout', 'connected', 'apiclientcreated'].forEach(name => { listen(manager, name); });

    /**
     * Attach one emitter event to its original client or manager.
     * @param owner The emitter's client or manager.
     * @param name The native emitter event name.
     */
    function listen(owner: unknown, name: string) {
        if (!owner) return;
        try { record.events.on(owner, name, onSessionEvent); record.bindings.push([owner, name]); }
        catch (err) { console.debug('[Velvetfin] session notifications unavailable', err); }
    }
}

/**
 * Reconcile the current account and native route through the same maintenance pass.
 * @param deps The live runtime owners.
 * @returns The callbacks registered by the runtime.
 */
export function createSessionMonitor(deps: SessionDependencies) {
    const lastUser = (deps.api() && deps.userId()) || null, lastActor = deps.data.scope();
    deps.lifetime.adopt(lastActor);
    const state: MonitorState = { lastUser, lastActor, clientEvents: null };
    const { browse } = deps;
    let maintenanceRunning = false;

    // Delayed events from retired clients always read the live actor.
    const onSessionEvent = () => { runMaintenance(); };
    observeNativeLogout(onSessionEvent);
    const watchSessionEvents = () => { bindSessionEvents(state, onSessionEvent, deps); };

    /**
     * Coalesce synchronous re-entry while processing the current session.
     * @param historyTraversal Whether native history is still restoring its position.
     */
    function runMaintenance(historyTraversal = false) {
        if (maintenanceRunning) return;
        maintenanceRunning = true;
        try {
            reconcileSession(state, deps);
            watchSessionEvents();
            // Jellyfin can replace its Home URL without a browser event.
            if (browse.node && browse.inUrl && !browse.urlKey()) browse.sync({ historyTraversal });
        } finally { maintenanceRunning = false; }
    }

    return { runMaintenance, watchSessionEvents };
}
