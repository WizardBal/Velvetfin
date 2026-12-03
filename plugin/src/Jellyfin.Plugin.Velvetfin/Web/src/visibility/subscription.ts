import { createDeferredJob } from '../core/scheduler';
import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

interface LibraryEvent { Data?: { ItemsAdded?: { length: number }; ItemsRemoved?: { length: number } } | null }
interface LibraryClient { subscribe?(types: string[], callback: (event?: LibraryEvent | null) => void): (() => void) | null }
interface LibraryRefresh {
    job: ReturnType<typeof createDeferredJob>;
    queued: boolean;
}
interface LibrarySubscription {
    subscription: (() => void) | null;
    subscribedClient: unknown;
    subscriptionScope: ActorScope | null;
    libraryRefresh: LibraryRefresh | null;
}
interface VisibilityOwner extends LibrarySubscription {
    retryAttempts: number;
    retryScope: ActorScope | null;
    retryStartup: boolean | null;
    recovering: boolean;
    recoveryLifetime: AbortController | null;
    viewsGeneration: number;
    viewsAt: number;
    views: unknown;
    viewsFor: unknown;
    viewsOwner: unknown;
    viewsServer: unknown;
    viewsLoading: { lifetime: AbortController } | null;
    settingsRead: { lifetime: AbortController } | null;
    index: unknown;
    indexScope: ActorScope | null;
    actorScope: ActorScope | null;
    indexKey: string | null;
    building: { lifetime: AbortController } | null;
    builtAt: number;
    unknown: Set<string>;
    failures: Map<string, unknown>;
    membershipCache: unknown;
    cancelMembershipRead(): void;
    clearMembershipExpiry(): void;
    cancelReadinessRetry(): void;
    concealNow(): boolean;
    hidden(): string[];
    settingsKnown(): boolean;
}
interface SubscriptionDependencies {
    prefs: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    userState(): { watchClient(): void };
    home(): { queueFeeds(): void; isStarting(): boolean; invalidateVisibility(): void; refreshAll(source?: 'library-change'): void };
    browse(): { node: unknown; last: unknown; queueLibraryRefresh(): void; hasLibraryUpdate(): boolean };
    clearEmptyParents(): void;
    invalidateServices(): void;
}

const LIBRARY_NOTIFICATION_WINDOW = 5000;

/**
 * Cancel the current subscription's queued library refresh.
 * @param owner The live visibility receiver.
 */
function cancelLibraryRefresh(owner: LibrarySubscription): void {
    owner.libraryRefresh?.job.finish();
    owner.libraryRefresh = null;
}

/**
 * Immediately refresh a cleared or still-empty Home and coalesce subsequent changes.
 * @param owner The live visibility receiver.
 * @param scope The native subscription's actor.
 * @param starting Whether Home is still rendering its first visible content.
 * @param conceal Whether loaded media must be concealed for re-verification.
 * @param deps The runtime's current Home and Browse collaborators.
 */
function scheduleLibraryRefresh(owner: VisibilityOwner, scope: ActorScope, starting: boolean, conceal: boolean,
    deps: SubscriptionDependencies): void {
    const refresh = () => {
        if (owner.subscriptionScope === scope && deps.sessionLifetime.isActive(scope) && !deps.browse().hasLibraryUpdate()) deps.home().refreshAll('library-change');
    };
    // A cleared page may return immediately. Keep a Home people already use in place.
    const current = owner.libraryRefresh?.job.pending ? owner.libraryRefresh : null;
    const cleared = conceal && owner.settingsKnown();
    const refreshNow = cleared ? !current : starting && (!current || conceal);
    if (refreshNow) refresh();
    else if (conceal && current) current.queued = true;
    // Start one window at the first change, even if later changes keep arriving.
    if (owner.libraryRefresh?.job.pending || owner.subscriptionScope !== scope || !deps.sessionLifetime.isActive(scope)) return;
    const { signal } = deps.sessionLifetime.adopt(scope);
    const next = { job: createDeferredJob(signal), queued: conceal && !refreshNow };
    owner.libraryRefresh = next;
    next.job.schedule(LIBRARY_NOTIFICATION_WINDOW, () => {
        cancelLibraryRefresh(owner);
        if (next.queued) refresh();
    });
}

/**
 * Release the current inventory and prevent its outstanding reads from publishing.
 * @param owner The live visibility receiver.
 * @param deps The caches that depend on the same library generation.
 */
function invalidateLibraryInventory(owner: VisibilityOwner, deps: SubscriptionDependencies): void {
    owner.viewsGeneration++;
    owner.viewsAt = 0;
    owner.builtAt = 0;
    owner.cancelMembershipRead();
    owner.membershipCache = null;
    owner.clearMembershipExpiry();
    deps.clearEmptyParents();
    deps.invalidateServices();
}

/**
 * Retire readiness and pending views when their page or account goes away.
 * @param owner The live visibility receiver.
 */
function releaseLibraryReadiness(owner: VisibilityOwner): void {
    owner.cancelReadinessRetry();
    owner.retryAttempts = 0;
    owner.retryScope = null;
    owner.retryStartup = null;
    owner.recovering = false;
    owner.recoveryLifetime?.abort();
    owner.recoveryLifetime = null;
    owner.viewsLoading?.lifetime.abort();
    owner.viewsLoading = null;
    owner.settingsRead?.lifetime.abort();
    owner.settingsRead = null;
    owner.building?.lifetime.abort();
    owner.building = null;
}

/**
 * Invalidate visibility proof before publishing any change to the current view.
 * @param owner The live visibility receiver.
 * @param scope The actor whose subscription received the message.
 * @param event The native library notification.
 * @param deps The runtime's current visibility and presentation collaborators.
 */
function libraryChanged(owner: VisibilityOwner, scope: ActorScope, event: LibraryEvent | null | undefined,
    deps: SubscriptionDependencies): void {
    if (owner.subscriptionScope !== scope || !deps.sessionLifetime.isActive(scope)) return;
    const change = event?.Data;
    if (change?.ItemsAdded?.length || change?.ItemsRemoved?.length) deps.home().queueFeeds();
    invalidateLibraryInventory(owner, deps);
    const starting = deps.home().isStarting(), conceal = owner.concealNow();
    if (conceal) deps.home().invalidateVisibility();
    else {
        if (owner.hidden().length && !deps.browse().node) deps.browse().last = null;
        deps.browse().queueLibraryRefresh();
    }
    scheduleLibraryRefresh(owner, scope, starting, conceal, deps);
}

/**
 * Detach any active LibraryChanged subscription and pending refresh job.
 * @param owner The live visibility receiver.
 */
function clearLibrarySubscription(owner: LibrarySubscription): void {
    if (owner.subscription) owner.subscription();
    cancelLibraryRefresh(owner);
    owner.subscription = null;
    owner.subscribedClient = null;
    owner.subscriptionScope = null;
}

/**
 * Observe the native client for the same actor that owns the library inventory.
 * @param owner The live visibility receiver.
 * @param deps The runtime's current client and visibility collaborators.
 */
function watchVisibilityClient(owner: VisibilityOwner, deps: SubscriptionDependencies): void {
    const scope = deps.prefs.scope(), client = scope.client as LibraryClient | null | undefined;
    deps.userState().watchClient();
    if (!client || !scope.uid || typeof client.subscribe !== 'function') {
        clearLibrarySubscription(owner);
        return;
    }
    if (deps.sessionLifetime.isActive(owner.subscriptionScope)) return;
    clearLibrarySubscription(owner);
    try {
        owner.subscription = client.subscribe(['LibraryChanged'], event => { libraryChanged(owner, scope, event, deps); });
        owner.subscribedClient = client;
        owner.subscriptionScope = scope;
    } catch (err) { console.debug('[Velvetfin] library notifications unavailable', err); }
}

/**
 * Retire library view and membership evidence after the actor changes.
 * @param owner The live visibility receiver.
 * @param deps The runtime's current visibility collaborators.
 */
function resetVisibility(owner: VisibilityOwner, deps: SubscriptionDependencies): void {
    deps.clearEmptyParents();
    clearLibrarySubscription(owner);
    releaseLibraryReadiness(owner);
    owner.viewsGeneration++;
    owner.viewsAt = 0;
    owner.views = null;
    owner.viewsFor = null;
    owner.viewsOwner = null;
    owner.viewsServer = null;
    owner.index = null;
    owner.indexScope = null;
    owner.actorScope = null;
    owner.indexKey = null;
    owner.builtAt = 0;
    owner.unknown.clear();
    owner.failures.clear();
    owner.cancelMembershipRead();
    owner.membershipCache = null;
    owner.clearMembershipExpiry();
}

/**
 * Bind native notifications and actor reset to the shared Visibility owner.
 * @param deps The runtime's live visibility and view collaborators.
 * @returns The methods used by Visibility, Home and session lifecycle.
 */
export function createVisibilitySubscription(deps: SubscriptionDependencies) {
    return {
        watchClient(this: VisibilityOwner) { watchVisibilityClient(this, deps); },
        reset(this: VisibilityOwner) { resetVisibility(this, deps); },
        releaseInventory(this: VisibilityOwner) {
            releaseLibraryReadiness(this);
            invalidateLibraryInventory(this, deps);
        },
        cancelLibraryRefresh(this: VisibilityOwner) { cancelLibraryRefresh(this); }
    };
}
