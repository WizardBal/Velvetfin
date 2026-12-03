import type { createDeferredJob } from '../../core/scheduler';
import type { createServiceInventory } from '../../data/service-inventory';
import type { ArtworkItem } from '../../media/artwork';
import type { ActorScope } from '../../storage/scope';
import type { VisibilityRevision } from '../../visibility/readiness';
import type { createHomeFeaturedLoader } from './home-featured';

type ServiceTitle = Parameters<ReturnType<typeof createServiceInventory>['titleRecord']>[0];

export interface ServiceGroup<Item> { key: string; name: string; description?: string | null; shows: Item[] }

export interface ServiceRefresh<Item> {
    actor: ActorScope;
    hidden: string;
    fingerprint: string;
    generation: number;
    seq: number;
    promise: Promise<ServiceRefreshResult<Item>>;
}
export interface ServiceRefreshResult<Item> { groups: ServiceGroup<Item>[]; scan: VisibilityRevision; at: number }

export type HomeHero = Parameters<ReturnType<typeof createHomeFeaturedLoader<ArtworkItem>>['publish']>[0]['hero'] & {
    actor: ActorScope;
    index: number;
    destroy(): void;
    pause(paused: boolean): void;
    shouldPause(): boolean;
};

export interface HomeRenderInputs {
    key: string;
    prefsLoading: unknown;
    settingsLoading: unknown;
}

export interface HomeRenderRequest {
    featuredAfter?: Promise<unknown>;
    root: HomeRoot;
    actor: ActorScope;
    input: HomeRenderInputs;
    seq: number;
    promise: Promise<void>;
}

export interface HomeCache {
    key: string;
    uid: unknown;
    actor: ActorScope | null;
    serviceFingerprint: string;
    at: number;
    hero: ArtworkItem[] | null;
    rows: Record<string, unknown>;
    reused: boolean;
    root?: HomeRoot | null;
    dirty?: Set<string>;
    pending?: Record<string, Promise<unknown> | undefined>;
    livePending?: Record<string, Promise<unknown> | undefined>;
    liveQueued?: Record<string, boolean | undefined>;
    continueRetry?: ReturnType<typeof createDeferredJob> | null;
    disposed?: boolean;
}

/**
 * Check the shared Home and Featured cache window, including a clock rollback.
 * @param cachedAt The wall-clock time at which the cache was published.
 * @returns Whether the stored data is still reusable.
 */
export function homeCacheIsFresh(cachedAt: number): boolean {
    const age = Date.now() - cachedAt;
    return age >= 0 && age < 5 * 60_000;
}

export interface HomeState {
    seq: number;
    pending: HomeRenderRequest | null;
    cache: HomeCache | null;
    dirty: Set<string>;
    timers: Set<{ finish(): void; resume(): void }>;
    hero: HomeHero | null;
    awaitingPreferences?: boolean;
    lifetime?: AbortController;
    refreshLifetime?: AbortController;
    releaseRender?: (() => void) | null;
    drainRows?: (() => void) | null;
}

/**
 * Release both row callbacks when a render retires, including on saved native pages.
 * @param state - The Home state that owns the retiring render.
 */
export function releaseHomeRowStaging(state: HomeState): void {
    const release = state.releaseRender;
    state.drainRows = state.releaseRender = null;
    release?.();
}

export interface HomeRoot extends HTMLElement {
    refreshTimeout?: number | null;
    _mqActor?: ActorScope;
    _mqUser?: unknown;
    _mqHome?: HomeState;
    _mqhTab?: HomeTab;
    _mqhHero?: HomeHero | null;
    _mqServiceRefresh?: ServiceRefresh<ServiceTitle>;
}

export interface HomeTab extends HTMLElement {
    _mqhInset?: number;
}
