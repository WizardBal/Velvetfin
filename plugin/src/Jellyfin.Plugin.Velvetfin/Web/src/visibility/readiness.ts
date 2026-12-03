import { createDeferredJob } from '../core/scheduler';
import { isLoginRoute } from '../router/hash';
import { createViewLifetime, waitForSession, waitForView, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

interface LibraryFailure { attempts: number; at: number; generation: number }
interface SettingsRead { lifetime: AbortController; promise: Promise<void> }
interface ReadinessBuild {
    key: string;
    scope: ActorScope;
    lifetime: AbortController;
    generation: number;
    promise: Promise<void> | null;
    completed?: boolean;
    index?: Set<string>;
    builtAt?: number;
}

export interface VisibilityRevision {
    scope?: ActorScope;
    sessionSignal?: AbortSignal;
    views?: unknown;
    viewsAt?: number;
    index?: object | null;
    builtAt?: number;
    hidden?: string;
    generation?: number;
    unknown?: string;
    invalid?: boolean;
}

interface ReadinessOwner {
    views: unknown;
    viewsAt: number;
    retryJob: ReturnType<typeof createDeferredJob> | null;
    retryScope: ActorScope | null;
    retryAttempts: number;
    retryStartup: boolean | null;
    recovering: boolean;
    recoveryLifetime: AbortController | null;
    actorScope: ActorScope | null;
    index: Set<string> | null;
    indexScope: ActorScope | null;
    indexKey: string | null;
    building: ReadinessBuild | null;
    settingsRead: SettingsRead | null;
    builtAt: number;
    viewsGeneration: number;
    unknown: Set<string>;
    failures: Map<string, LibraryFailure>;
    settingsKnown(): boolean;
    hidden(): string[];
    retry(): void;
    ready(): Promise<void>;
    reset(): void;
    feedViews(): Promise<unknown[]>;
}

interface ReadinessDependencies {
    sessionLifetime: SessionLifetime;
    prefs: {
        scope(): ActorScope;
        hasCurrentValues(): boolean;
        values: { libsHidden: string[] | null } | null;
        unconfirmed: boolean;
        load(fresh?: boolean): Promise<unknown>;
        hiddenLibs(): string[];
    };
    settings: { loadedScope: ActorScope | null; defaultHidden: string[] | null; load(): Promise<unknown> };
    browse(): { isOpen(): boolean; urlKey(): string | null };
    refreshHome(): void;
    coldHome(): boolean;
    all(pending: Promise<unknown>[]): Promise<unknown[]>;
    resolved(): Promise<void>;
    VisibilityUnknownError: new () => Error;
    VisibilityChangedError: new () => Error;
}

const LIBRARY_DELAYS = [30000, 120000, 600000];
const STARTUP_DELAYS = [1000, 2000, 4000, 30000, 120000, 600000];
const READINESS_LIFETIME = 5 * 60000;

// Hidden-library IDs use code unit ordering, independent of browser locale.
const compareHiddenIds = (left: string, right: string): number => {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
};

const readinessKey = (uid: unknown, hidden: string[]): string =>
    (uid as string) + '|' + hidden.slice().sort(compareHiddenIds).join(',');

const retryDelay = (delays: number[], attempt: number): number =>
    Reflect.get<number[], number>(delays, Math.min(attempt, delays.length - 1));

/**
 * Complete a still-owned recovery or schedule its next backoff.
 * @param owner The live visibility controller.
 * @param scope The retry's original actor.
 * @param deps The existing runtime collaborators.
 */
async function recoverReadiness(owner: ReadinessOwner, scope: ActorScope, deps: ReadinessDependencies): Promise<void> {
    if (!deps.sessionLifetime.isActive(scope) || isLoginRoute(location.hash)) return;
    owner.recoveryLifetime?.abort();
    const lifetime = owner.recoveryLifetime = createViewLifetime(deps.sessionLifetime.adopt(scope).signal);
    const { signal } = lifetime;
    const current = () => deps.sessionLifetime.isActive(signal) && deps.sessionLifetime.isActive(scope) && !isLoginRoute(location.hash);
    try {
        if (deps.prefs.unconfirmed) await waitForView(deps.prefs.load(true), signal);
        if (!current()) return;
        await waitForView(deps.settings.load(), signal);
        if (!current()) return;
        await waitForView(owner.ready(), signal);
        if (!current()) return;
        if (!owner.settingsKnown() || owner.unknown.size) { owner.retry(); return; }
        finishReadinessRecovery(owner, deps);
    } finally {
        lifetime.abort();
        if (owner.recoveryLifetime === lifetime) owner.recoveryLifetime = null;
    }
}

/**
 * Release a queued recovery before it starts reading native state.
 * @param owner The live visibility controller.
 */
function cancelReadinessRetry(owner: ReadinessOwner): void {
    owner.retryJob?.finish();
    owner.retryJob = null;
}

/**
 * Retire the pending recovery before refreshing Home.
 * @param owner The live visibility controller.
 * @param deps The existing runtime collaborators.
 */
function finishReadinessRecovery(owner: ReadinessOwner, deps: ReadinessDependencies): void {
    if (!owner.recovering) return;
    // Recovery may have queued another phase's timer while awaiting the reads.
    cancelReadinessRetry(owner);
    owner.recovering = false;
    owner.retryAttempts = 0;
    owner.retryStartup = null;
    deps.refreshHome();
}

/**
 * Clear only failures that a successful native library list resolves.
 * @param unknown The unverified library markers.
 * @param failures The scheduled library failures.
 * @param hidden The confirmed hidden libraries.
 */
function clearLibraryFailures(unknown: Set<string>, failures: Map<string, LibraryFailure>, hidden: string[]): void {
    unknown.delete('*'); failures.delete('*');
    // The separate membership verifier proves visible titles without reading hidden libraries.
    hidden.forEach(id => { unknown.delete(id); failures.delete(id); });
}

/**
 * Resume a still-empty Home from a successful Views read already owned by this revision.
 * @param owner The live visibility controller.
 * @param scope The actor that requested the native list.
 * @param generation The published Views revision.
 * @param deps The existing runtime collaborators.
 */
function resumeReadinessAfterViews(owner: ReadinessOwner, scope: ActorScope, generation: number, deps: ReadinessDependencies): void {
    const failure = owner.failures.get('*');
    const retryingViews = owner.retryJob?.pending && owner.retryStartup === false && owner.recovering && !owner.building;
    const failedRevision = failure?.generation === generation && owner.viewsGeneration === generation && owner.builtAt && owner.unknown.has('*');
    if (!retryingViews || !failedRevision) return;
    const ownsFailure = deps.sessionLifetime.isActive(scope) && deps.sessionLifetime.isActive(owner.retryScope) &&
        deps.sessionLifetime.isActive(owner.indexScope) && deps.sessionLifetime.isActive(owner.actorScope);
    if (!ownsFailure || !owner.settingsKnown()) return;
    const hidden = owner.hidden();
    if (owner.indexKey !== readinessKey(scope.uid, hidden) || !deps.coldHome()) return;
    clearLibraryFailures(owner.unknown, owner.failures, hidden);
    owner.builtAt = Date.now();
    if (!owner.unknown.size) finishReadinessRecovery(owner, deps);
}

/**
 * Queue the original phase-specific retry for the current actor.
 * @param owner The live visibility controller.
 * @param deps The existing runtime collaborators.
 */
function retryReadiness(owner: ReadinessOwner, deps: ReadinessDependencies): void {
    const scope = deps.prefs.scope();
    if (!scope.uid || isLoginRoute(location.hash)) return;
    const startup = !owner.settingsKnown();
    owner.recovering = true;
    if (owner.retryJob?.pending && deps.sessionLifetime.isActive(owner.retryScope) && owner.retryStartup === startup) return;
    cancelReadinessRetry(owner);
    if (!deps.sessionLifetime.isActive(owner.retryScope) || owner.retryStartup !== startup) owner.retryAttempts = 0;
    owner.retryStartup = startup;
    owner.retryScope = scope;
    const delay = retryDelay(startup ? STARTUP_DELAYS : LIBRARY_DELAYS, owner.retryAttempts++);
    const job = createDeferredJob(deps.sessionLifetime.adopt(scope).signal);
    owner.retryJob = job;
    job.schedule(delay, () => {
        cancelReadinessRetry(owner);
        void recoverReadiness(owner, scope, deps);
    });
}

/**
 * Read the settings needed to decide hidden libraries without crossing accounts.
 * @param owner The live visibility controller.
 * @param scope The actor before either settings read started.
 * @param deps The existing runtime collaborators.
 * @returns Completion of settings or the current readiness build.
 */
function loadReadinessSettings(owner: ReadinessOwner, scope: ActorScope, deps: ReadinessDependencies): Promise<void> {
    const session = deps.sessionLifetime.adopt(scope);
    const active = owner.settingsRead;
    if (active && !active.lifetime.signal.aborted) return active.promise;
    const settings = deps.all([deps.prefs.hasCurrentValues() ? deps.resolved() : deps.prefs.load(), deps.settings.load()]);
    const lifetime = createViewLifetime(session.signal), { signal } = lifetime;
    const promise = waitForView(settings, signal).then(() => {
        if (signal.aborted || !deps.sessionLifetime.isActive(scope)) return;
        if (owner.settingsKnown()) {
            if (owner.settingsRead === request) owner.settingsRead = null;
            return owner.ready();
        }
        owner.retry();
    }).finally(() => {
        lifetime.abort();
        if (owner.settingsRead === request) owner.settingsRead = null;
    });
    const request = owner.settingsRead = { lifetime, promise };
    return promise;
}

/**
 * Revalidate native library availability before clearing fail-closed state.
 * @param owner The live visibility controller.
 * @param build The in-flight readiness build.
 * @param uid The user captured before the build.
 * @param hidden The hidden list captured before the build.
 * @param deps The existing runtime collaborators.
 * @returns Completion of this build or its replacement after a revision change.
 */
async function readLibraryReadiness(owner: ReadinessOwner, build: ReadinessBuild, uid: unknown, hidden: string[],
    deps: ReadinessDependencies): Promise<void> {
    const { scope, key } = build, failures = new Map(owner.failures), unknown = new Set(owner.unknown);
    const { signal } = build.lifetime;
    const current = () => deps.sessionLifetime.isActive(signal) && owner.building === build && deps.sessionLifetime.isActive(scope) && owner.settingsKnown() &&
        build.generation === owner.viewsGeneration && key === readinessKey(uid, owner.hidden());
    try {
        await waitForSession(owner.feedViews(), signal);
        if (!current()) throw new deps.VisibilityChangedError();
        clearLibraryFailures(unknown, failures, hidden);
    } catch (err) {
        if (current()) {
            const attempts = (failures.get('*')?.attempts || 0) + 1;
            failures.set('*', { attempts, at: Date.now() + retryDelay(LIBRARY_DELAYS, attempts - 1), generation: build.generation });
            unknown.add('*');
            console.warn('[Velvetfin] library list unavailable; feeds wait until retry', err);
        }
    }
    if (signal.aborted || owner.building !== build || !deps.sessionLifetime.isActive(scope)) return;
    if (!current()) {
        owner.building = null;
        owner.builtAt = 0;
        return owner.ready();
    }
    build.completed = true;
    owner.building = null;
    owner.failures = failures;
    owner.unknown = unknown;
    if (!owner.index || owner.index.size) owner.index = new Set();
    owner.indexKey = key;
    owner.indexScope = scope;
    owner.builtAt = Date.now();
    build.index = owner.index;
    build.builtAt = owner.builtAt;
    if (unknown.size) owner.retry();
}

/**
 * Confirm current settings and reuse only readiness built for the same scope.
 * @param owner The live visibility controller.
 * @param deps The existing runtime collaborators.
 * @returns The existing shared build or a resolved readiness check.
 */
function prepareReadiness(owner: ReadinessOwner, deps: ReadinessDependencies): Promise<void> {
    if (isLoginRoute(location.hash)) return deps.resolved();
    const scope = deps.prefs.scope();
    if (owner.actorScope && !deps.sessionLifetime.isActive(owner.actorScope)) owner.reset();
    owner.actorScope = scope;
    if (!owner.settingsKnown()) return loadReadinessSettings(owner, scope, deps);
    const hidden = owner.hidden(), uid = scope.uid, key = readinessKey(uid, hidden), now = Date.now();
    const pending = owner.building;
    const session = deps.sessionLifetime.adopt(scope);
    if (pending && !pending.lifetime.signal.aborted && deps.sessionLifetime.isActive(pending.scope) && pending.key === key) return pending.promise!;
    pending?.lifetime.abort();
    owner.building = null;
    const retryDue = Array.from(owner.failures.values()).some(failure => now >= failure.at);
    if (owner.index && deps.sessionLifetime.isActive(owner.indexScope) && owner.indexKey === key && now - owner.builtAt < READINESS_LIFETIME && !retryDue) return deps.resolved();
    if (owner.indexKey !== key) {
        owner.unknown = new Set(hidden);
        owner.failures.clear();
    }
    if (!hidden.length) {
        if (!owner.index || owner.index.size || owner.indexKey !== key) owner.index = new Set();
        owner.indexScope = scope;
        owner.indexKey = key;
        owner.builtAt = now;
        return deps.resolved();
    }
    const lifetime = createViewLifetime(session.signal);
    const build: ReadinessBuild = { key, scope, lifetime, generation: owner.viewsGeneration, promise: null };
    build.promise = readLibraryReadiness(owner, build, uid, hidden, deps).finally(() => {
        lifetime.abort();
        if (owner.building === build) owner.building = null;
    });
    owner.building = build;
    return build.promise;
}

/**
 * Bind fail-closed settings and recovery to the live Visibility controller.
 * @param deps Existing runtime collaborators and errors.
 * @returns The original Visibility readiness methods.
 */
export function createVisibilityReadiness(deps: ReadinessDependencies) {
    return {
        concealNow(this: ReadinessOwner) {
            if (!this.settingsKnown()) return true;
            if (!this.hidden().length) return false;
            const browse = deps.browse();
            return browse.isOpen() || !!browse.urlKey();
        },
        retry(this: ReadinessOwner) { retryReadiness(this, deps); },
        cancelReadinessRetry(this: ReadinessOwner) { cancelReadinessRetry(this); },
        requireKnown(this: ReadinessOwner) {
            if (isLoginRoute(location.hash)) throw new deps.VisibilityChangedError();
            if (!this.settingsKnown() || this.unknown.size) { this.retry(); throw new deps.VisibilityUnknownError(); }
        },
        settingsKnown() {
            return deps.prefs.hasCurrentValues() && (!!deps.prefs.values!.libsHidden ||
                (deps.sessionLifetime.isActive(deps.settings.loadedScope) && deps.settings.defaultHidden !== null));
        },
        hidden() { return deps.prefs.hiddenLibs(); },
        ready(this: ReadinessOwner) { return prepareReadiness(this, deps); },
        resumeAfterViews(this: ReadinessOwner, scope: ActorScope, generation: number) { resumeReadinessAfterViews(this, scope, generation, deps); },
        captureRevision(this: ReadinessOwner, scan: VisibilityRevision, scope: ActorScope) {
            if (scan.sessionSignal?.aborted || !deps.sessionLifetime.isActive(scope)) { scan.invalid = true; return; }
            const { signal: sessionSignal } = deps.sessionLifetime.adopt(scope);
            Object.assign(scan, {
                scope, sessionSignal, views: this.views, viewsAt: this.viewsAt, index: this.index, builtAt: this.builtAt,
                hidden: this.hidden().join(','), generation: this.viewsGeneration, unknown: Array.from(this.unknown).join(',')
            });
        },
        isCurrentRevision(this: ReadinessOwner, scan: VisibilityRevision, ignoreViews?: boolean) {
            return !scan.invalid && !scan.sessionSignal?.aborted && (!scan.scope || (deps.sessionLifetime.isActive(scan.scope) &&
                (!scan.builtAt || !!this.builtAt) && this.viewsGeneration === scan.generation &&
                (ignoreViews || this.views === scan.views) && this.index === scan.index &&
                this.hidden().join(',') === scan.hidden && Array.from(this.unknown).join(',') === scan.unknown));
        }
    };
}
