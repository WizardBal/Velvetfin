import { waitForSession, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { homeCacheIsFresh } from './home-state';

import type { VisibilityRevision as FeaturedScan } from '../../visibility/readiness';

interface FeaturedCache<Item> {
    actor: ActorScope | null;
    key: string;
    at: number;
    hero: Item[] | null;
}

interface FeaturedCarousel<Item> {
    node: HTMLElement;
    ambient: HTMLElement;
    stage: HTMLElement;
    controls: HTMLElement;
    render: (items: Item[]) => void;
}

interface FeaturedLoadDependencies<Item> {
    data: {
        sessionLifetime: SessionLifetime;
        hero: (source?: string | null, current?: () => boolean, signal?: AbortSignal) => Promise<Item[]>;
    };
    visibility: {
        settingsKnown: () => boolean;
        unknown: ReadonlySet<string>;
        viewsGeneration: number;
        hidden: () => string[];
        captureRevision: (scan: FeaturedScan, actor: ActorScope) => void;
        isCurrentRevision: (scan: FeaturedScan) => boolean;
    };
    VisibilityChangedError: new () => Error;
}

interface EarlyFeatured<Item> {
    scan: FeaturedScan;
    promise: Promise<{ items?: Item[]; error?: unknown }> | null;
    signal: AbortSignal;
    after?: Promise<unknown>;
}

interface FeaturedPublication<Item> {
    cache: FeaturedCache<Item>;
    hero: FeaturedCarousel<Item>;
    early: EarlyFeatured<Item>;
    actor: ActorScope;
    current: () => boolean;
    heroReady: (art: HTMLImageElement | null) => void;
    rowError: (placeholder: HTMLElement, error: unknown, retry: () => void) => void;
}

type ReadFeatured<Item> = (actor: ActorScope, current: () => boolean, signal: AbortSignal, after?: Promise<unknown>) => Promise<Item[]>;

/**
 * Start a speculative Featured request before the existing visibility wait.
 * @param cache The previous render cache.
 * @param key The current settings fingerprint.
 * @param actor The actor captured by this render.
 * @param current Whether this render is still valid before it owns a cache.
 * @param signal The mounted Home's lifetime.
 * @param after Outstanding same-account reads retired by a native library refresh.
 * @param read Start an actor-owned Featured read.
 * @param deps The runtime dependencies.
 * @returns The first scan and its optional in-flight request.
 */
function prepareHomeFeatured<Item>(cache: FeaturedCache<Item> | null, key: string, actor: ActorScope, current: () => boolean,
    signal: AbortSignal, after: Promise<unknown> | undefined, read: ReadFeatured<Item>, deps: FeaturedLoadDependencies<Item>): EarlyFeatured<Item> {
    const reusable = cache?.actor && deps.data.sessionLifetime.isActive(cache.actor) && cache.key === key && homeCacheIsFresh(cache.at) && cache.hero;
    const scan = {};
    deps.visibility.captureRevision(scan, actor);
    const promise = !reusable && deps.visibility.settingsKnown()
        ? read(actor, current, signal, after).then(items => ({ items }), (error: unknown) => ({ error }))
        : null;
    return { scan, promise, signal, after };
}

/**
 * Adopt the first visibility index only when the speculative request still uses the same inputs.
 * @param early The speculative Featured request and scan.
 * @param actor The actor captured by this render.
 * @param deps The runtime dependencies.
 */
function reconcileHomeFeatured<Item>(early: EarlyFeatured<Item>, actor: ActorScope, deps: FeaturedLoadDependencies<Item>): void {
    const { scan, promise } = early, { visibility } = deps;
    if (promise && !scan.index && !scan.views && !scan.unknown && !visibility.unknown.size &&
        scan.generation === visibility.viewsGeneration && scan.hidden === visibility.hidden().join(',')) visibility.captureRevision(scan, actor);
}

/**
 * Restore a failed Featured container and start the existing row-ready image handoff.
 * @param hero The carousel owned by the current Home render.
 * @param items The accepted Featured result.
 * @param heroReady The row staging handoff.
 */
function paintHomeFeatured<Item>(hero: FeaturedCarousel<Item>, items: Item[], heroReady: (art: HTMLImageElement | null) => void): void {
    if (hero.node.isConnected) {
        if (hero.node.classList.contains('mqh-load-error')) {
            hero.node.textContent = '';
            hero.node.classList.remove('mqh-load-error');
            hero.node.append(hero.ambient, hero.stage, hero.controls);
        }
        hero.render(items);
    }
    heroReady(hero.stage.querySelector<HTMLImageElement>('.mqh-slide.is-active img'));
}

/**
 * Attach Featured publication to the current Home cache without delaying row registration.
 * @param publication The current render and its Featured handoff.
 * @param read Start an actor-owned Featured read.
 * @param deps The runtime dependencies.
 */
function publishHomeFeatured<Item>(publication: FeaturedPublication<Item>, read: ReadFeatured<Item>, deps: FeaturedLoadDependencies<Item>): void {
    const { cache, hero, early, actor, current, heroReady, rowError } = publication;
    const { visibility, VisibilityChangedError } = deps;
    let promise: Promise<Item[]>;
    if (cache.hero) promise = Promise.resolve(cache.hero);
    else if (early.promise) promise = early.promise.then(result => {
        // Preserve the original rejection value and the existing promise continuation.
        if (result.error) throw result.error as Error;
        return result.items!;
    });
    else promise = read(actor, current, early.signal, early.after);

    const scan = {};
    visibility.captureRevision(scan, actor);
    const load = (pending: Promise<Item[]>, attemptScan: FeaturedScan, attempts = 0): void => {
        const restart = () => { tryAgain(0); };
        const tryAgain = (nextAttempts: number) => {
            const next = {};
            visibility.captureRevision(next, actor);
            load(read(actor, current, early.signal), next, nextAttempts);
        };
        const retry = (error: unknown) => {
            if (!current()) return;
            if (attempts >= 2) { rowError(hero.node, error, restart); return; }
            tryAgain(attempts + 1);
        };
        void pending.then(items => {
            if (!current()) return;
            if (!visibility.isCurrentRevision(attemptScan)) { retry(new VisibilityChangedError()); return; }
            cache.hero = items;
            paintHomeFeatured(hero, items, heroReady);
        }).catch((error: unknown) => {
            if (error instanceof VisibilityChangedError) retry(error);
            else if (current()) rowError(hero.node, error, restart);
        });
    };
    load(promise, early.promise ? early.scan : scan);
}

/**
 * Bind the Featured loader while keeping both Home visibility waits with the existing render.
 * @param deps The runtime dependencies.
 * @returns The three synchronous steps around the existing Home visibility wait.
 */
export function createHomeFeaturedLoader<Item>(deps: FeaturedLoadDependencies<Item>) {
    const pending = new Set<{ actor: ActorScope; promise: Promise<Item[]> }>();
    const read: ReadFeatured<Item> = (actor, current, signal, after) => {
        const start = () => {
            if (!current()) return Promise.resolve([]);
            const request = { actor, promise: deps.data.hero(null, current, signal) };
            pending.add(request);
            return request.promise.finally(() => { pending.delete(request); });
        };
        return after ? waitForSession(after, signal).then(start) : start();
    };
    return {
        afterPendingReads: () => {
            const reads = [...pending].filter(request => deps.data.sessionLifetime.isActive(request.actor));
            const settled = () => { /* Retired data and errors stay with their previous render. */ };
            return reads.length ? Promise.all(reads.map(request => request.promise.then(settled, settled))) : undefined;
        },
        prepare: (cache: FeaturedCache<Item> | null, key: string, actor: ActorScope, current: () => boolean, signal: AbortSignal, after?: Promise<unknown>) =>
            prepareHomeFeatured(cache, key, actor, current, signal, after, read, deps),
        reconcile: (early: EarlyFeatured<Item>, actor: ActorScope) => { reconcileHomeFeatured(early, actor, deps); },
        publish: (publication: FeaturedPublication<Item>) => { publishHomeFeatured(publication, read, deps); }
    };
}
