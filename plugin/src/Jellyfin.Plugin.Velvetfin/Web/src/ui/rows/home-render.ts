import { el, reserveMinHeight } from '../../core/dom';
import { createDeferredJob } from '../../core/scheduler';
import { createViewLifetime, waitForView, type SessionLifetime } from '../../session/lifetime';
import type { createServiceInventory } from '../../data/service-inventory';
import type { ArtworkItem } from '../../media/artwork';
import type { ActorScope } from '../../storage/scope';
import type { PinnedRow } from '../../prefs/normalization';
import type { createHomeFeaturedLoader } from './home-featured';
import { registerHomeRows } from './home-rows';
import { createHomeRowStaging } from './home-staging';
import { homeCacheIsFresh, releaseHomeRowStaging } from './home-state';
import type { HomeCache as HomeRenderCache, HomeHero, HomeRenderInputs, HomeRenderRequest,
    HomeRoot as HomeRenderRoot, HomeState as HomeRenderState } from './home-state';
import type { LazyController, LazyNode } from './lazy';

type ServiceGroup = Awaited<ReturnType<ReturnType<typeof createServiceInventory>['groups']>>[number];
type RowRegistration = Parameters<typeof registerHomeRows<ArtworkItem, ServiceGroup>>[1];
type RowDefinition = NonNullable<ReturnType<RowRegistration['definition']>> & { title?: string; sub?: string };
type RowResult = ArtworkItem[] | { title?: string; items?: ArtworkItem[] } | null;
type RetryRow = () => void | Promise<void>;
type RowPlaceholder = LazyNode & { _mqRetryAttempts?: number };
type FeaturedLoader = ReturnType<typeof createHomeFeaturedLoader<ArtworkItem>>;
const ROW_RETRY_DELAYS = new Map([[0, 30000], [1, 120000], [2, 600000]]);

/**
 * Keep a failed row's retry with its render until the retained Home is visible.
 * @param timers The current render's existing retry slots.
 * @param delay The row's next backoff.
 * @param current Whether the failed row still belongs to the installed render.
 * @param visible Whether the installed Home is visible.
 * @param retry Start the failed row's existing loader.
 */
function queueHomeRowRetry(timers: HomeRenderState['timers'], delay: number, current: () => boolean,
    visible: () => boolean, retry: RetryRow): void {
    const timer = createDeferredJob();
    let due = false;
    const job = {
        finish() {
            timer.finish();
            due = false;
            timers.delete(job);
        },
        resume() {
            if (!due) return;
            if (!current()) { job.finish(); return; }
            if (!visible()) return;
            job.finish();
            void retry();
        }
    };
    timers.add(job);
    timer.schedule(delay, () => {
        timer.finish();
        due = true;
        job.resume();
    });
}

interface HomeRenderOwner {
    root: HomeRenderRoot | null;
    state(root?: HomeRenderRoot | null): HomeRenderState;
    clearRowRetries(state: HomeRenderState): void;
    cached<Result>(cache: HomeRenderCache, key: string, load: (signal?: AbortSignal) => Promise<Result>, fresh?: boolean): Promise<Result>;
    renderInputs(): HomeRenderInputs;
    render(root: HomeRenderRoot, featuredAfter?: Promise<unknown>): Promise<void>;
    rowError(placeholder: RowPlaceholder, error: unknown, retry: RetryRow | null | undefined, current: () => boolean, state?: HomeRenderState): void;
    fill(placeholder: RowPlaceholder, key: string, definition: RowDefinition, result: RowResult): void;
}

interface HomeRenderDependencies {
    config: { heroSource?: string | null };
    data: RowRegistration['data'] & { scope(): ActorScope; sessionLifetime: SessionLifetime };
    settings: { defaultHidden: unknown; textTitles: Iterable<unknown>; loading: unknown };
    prefs: {
        values: { hero?: string | null; homeWatched?: string | null; pinnedRows?: readonly PinnedRow[] } | null;
        loading: unknown;
        rowsOn(): string[];
        serviceStyle(): string;
    };
    visibility: { hidden(): string[]; settingsKnown(): boolean; ready(): Promise<unknown>; retry(): void };
    services: RowRegistration['services'] & { fingerprint(): string; homeRoute(): string | null };
    browse(): {
        isOpenIn(root: HomeRenderRoot): boolean;
        hasLibraryUpdate(): boolean;
        rememberRefresh(height: number): void;
        detach(): void;
        sync(options: { fresh: boolean; preserveFocus: boolean; preserveScroll: boolean }): void;
        isOpen(): boolean;
    };
    lazy: LazyController;
    featured: FeaturedLoader;
    newHero(root: HomeRenderRoot): HomeHero;
    attachPreview(root: HomeRenderRoot): void;
    homeVisible(root: HomeRenderRoot | null): boolean;
    phone(): boolean;
    userId(this: void): ActorScope['uid'];
    frame(callback: FrameRequestCallback): number;
    loadSettings(): Promise<unknown>;
    sessionLifetime: SessionLifetime;
    releaseTracks: RowRegistration['releaseTracks'];
    skeleton: RowRegistration['skeleton'];
    definition(this: void, key: string): RowDefinition | undefined;
    decades: RowRegistration['decades'];
    minGenreTitles: number;
    fillRow(placeholder: RowPlaceholder, key: string, kind: string, title: string | undefined, items: ArtworkItem[] | null | undefined,
        options: { minimum?: number; sub?: string; browse: string | null; tagFor?: ((item: ArtworkItem) => string | null) | null }): void;
    newEpisodesTag(this: void, item: ArtworkItem): string | null;
    VisibilityUnknownError: new () => Error;
}

/**
 * Identify the Home data reused by a render's current preferences.
 * @param uid The owning user.
 * @param deps The live Home render inputs.
 * @returns The existing cache key.
 */
function homeFeedCacheKey(uid: ActorScope['uid'], deps: HomeRenderDependencies): string {
    const { visibility, prefs, config, services } = deps;
    return (uid as string) + '|' + visibility.hidden().join(',') + '|' + prefs.serviceStyle() + '|' +
        ((prefs.values && prefs.values.hero) || config.heroSource) + '|' + services.fingerprint() + '|' +
        (prefs.values?.homeWatched === 'on' ? '1' : '0') + '|' + JSON.stringify(prefs.values?.pinnedRows);
}

/**
 * Coalesce only the same render input and actor for this connected root.
 * @param owner The live Home owner.
 * @param root The Home to show.
 * @param deps The live runtime collaborators.
 * @param featuredAfter Outstanding Featured reads from the same account, for a native library refresh.
 * @returns The exact in-flight or newly published render promise.
 */
function startHomeRender(owner: HomeRenderOwner, root: HomeRenderRoot, deps: HomeRenderDependencies, featuredAfter?: Promise<unknown>): Promise<void> {
    const state = owner.state(root), actor = deps.data.scope(), input = owner.renderInputs();
    deps.attachPreview(root);
    const prior = state.pending;
    if (prior && prior.seq === state.seq && prior.root === root && root.isConnected && deps.data.sessionLifetime.isActive(prior.actor) &&
        prior.featuredAfter === featuredAfter && prior.input.key === input.key && prior.input.prefsLoading === input.prefsLoading &&
        prior.input.settingsLoading === input.settingsLoading) return prior.promise;
    const request = { root, actor, input, featuredAfter } as HomeRenderRequest;
    request.promise = owner.render(root, featuredAfter).finally(() => {
        if (state.pending === request) state.pending = null;
    });
    request.seq = state.seq;
    state.pending = request;
    return request.promise;
}

interface HomePaint {
    owner: HomeRenderOwner;
    root: HomeRenderRoot;
    state: HomeRenderState;
    actor: ActorScope;
    seq: number;
    hero: HomeHero;
    rowsNode: HTMLElement;
    earlyFeatured: ReturnType<FeaturedLoader['prepare']>;
}

/**
 * Draw the active Home's Featured and rows using one render generation.
 * @param view The current Home render and its owned state.
 * @param deps The live runtime collaborators.
 */
function publishHomeRows(view: HomePaint, deps: HomeRenderDependencies): void {
    const { owner, root, state, actor, seq, hero, rowsNode, earlyFeatured } = view;
    const { data, prefs, services, lazy, featured, userId } = deps;
    const uid = userId(), key = homeFeedCacheKey(uid, deps);
    const previous = state.cache;
    const reuse = previous?.actor && data.sessionLifetime.isActive(previous.actor) && previous.key === key && homeCacheIsFresh(previous.at);
    const cache = reuse ? Object.assign(previous, { reused: true }) :
        { key, uid, actor, serviceFingerprint: services.fingerprint(), at: Date.now(), hero: null, rows: {}, reused: false };
    state.cache = cache;
    cache.root = root;
    cache.dirty = state.dirty;
    const current = () => !earlyFeatured.signal.aborted && root._mqHome === state && seq === state.seq &&
        state.cache === cache && data.sessionLifetime.isActive(actor) && root.isConnected;
    const rowError = (placeholder: RowPlaceholder, error: unknown, retry: RetryRow | null | undefined) => {
        owner.rowError(placeholder, error, retry, current, state);
    };
    const { stageRow, readyRow, watchRow, failedRow, commitRows, heroReady, drainRows, releaseRender } = createHomeRowStaging({
        root, current, lazy,
        homeRoute: () => services.homeRoute(),
        visible: () => deps.homeVisible(root),
        browsing: () => deps.browse().isOpenIn(root),
        phone: () => deps.phone(),
        frame: callback => deps.frame(callback),
        rowError
    });
    state.releaseRender = releaseRender;
    state.drainRows = drainRows;
    featured.publish({ cache, hero, early: earlyFeatured, actor, current, heroReady, rowError });
    registerHomeRows(prefs.rowsOn(), {
        parent: rowsNode, staging: { stageRow, watchRow, readyRow, failedRow }, current, el,
        cached: (rowKey, load, fresh) => owner.cached(cache, rowKey, load, fresh),
        skeleton: deps.skeleton,
        observe: node => { lazy.observe(node); },
        releaseTracks: deps.releaseTracks,
        failGenre: rowError,
        fill: (placeholder, rowKey, def, result) => { owner.fill(placeholder, rowKey, def, result); },
        fillLandscape: (placeholder, rowKey, title, items) => {
            deps.fillRow(placeholder, rowKey, 'landscape', title, items, { minimum: deps.minGenreTitles, browse: rowKey });
        },
        definition: deps.definition, decades: deps.decades, minGenreTitles: deps.minGenreTitles,
        data, hideWatched: () => prefs.values?.homeWatched !== 'on', serviceStyle: () => prefs.serviceStyle(), services
    });
    commitRows();
}

/**
 * Replace the rendered Home and restore the open feed within the same height handoff.
 * @param view The current Home render and its owned state.
 * @param deps The live runtime collaborators.
 */
function mountHomeRender(view: HomePaint, deps: HomeRenderDependencies): void {
    const { root, state, hero, rowsNode, actor } = view;
    const refreshing = root.querySelector(':scope > .mqh-refresh');
    const restoreFocus = Boolean(refreshing?.contains(document.activeElement));
    const releaseHeight = reserveMinHeight(root, refreshing ? root.getBoundingClientRect().height : 0);
    try {
        const browse = deps.browse();
        const browsing = browse.isOpenIn(root);
        if (browsing) {
            if (browse.hasLibraryUpdate()) browse.rememberRefresh(root.getBoundingClientRect().height);
            browse.detach();
        }
        deps.releaseTracks(root);
        state.refreshLifetime?.abort();
        delete state.refreshLifetime;
        root.textContent = '';
        root.classList.remove('is-browsing', 'mqh-no-hero');
        root._mqhHero = hero;
        root._mqActor = actor;
        root.append(hero.node, rowsNode);
        publishHomeRows(view, deps);
        browse.sync({ fresh: browsing, preserveFocus: Boolean(refreshing) && !restoreFocus, preserveScroll: Boolean(refreshing) });
        if (restoreFocus && !browse.isOpen() && root.isConnected) {
            root.setAttribute('tabindex', '-1');
            root.focus({ preventScroll: true });
        }
    } finally { releaseHeight(); }
}

/**
 * Settle settings and visibility before handing the DOM to a new Home render.
 * @param owner The live Home owner.
 * @param root The Home to render.
 * @param deps The live runtime collaborators.
 * @param featuredAfter Outstanding Featured reads from the same account, for a native library refresh.
 */
async function renderHome(owner: HomeRenderOwner, root: HomeRenderRoot, deps: HomeRenderDependencies, featuredAfter?: Promise<unknown>): Promise<void> {
    const { data, visibility, featured } = deps;
    const state = owner.state(root);
    owner.clearRowRetries(state);
    const seq = ++state.seq, actor = data.scope();
    const { signal } = state.lifetime ??= createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
    if (signal.aborted) return;
    await waitForView(deps.loadSettings(), signal);
    if (signal.aborted || seq !== state.seq || !root.isConnected || !data.sessionLifetime.isActive(actor)) return;
    const request = state.pending;
    if (request && request.seq === seq && request.root === root && data.sessionLifetime.isActive(request.actor)) request.input = owner.renderInputs();
    const earlyCurrent = () => !signal.aborted && seq === state.seq && root.isConnected && data.sessionLifetime.isActive(actor);
    const earlyFeatured = featured.prepare(state.cache, homeFeedCacheKey(actor.uid, deps), actor, earlyCurrent, signal, featuredAfter);
    await waitForView(visibility.ready().catch(() => { /* row loaders retain fail-closed visibility */ }), signal);
    if (signal.aborted || seq !== state.seq || !root.isConnected || !data.sessionLifetime.isActive(actor)) return;
    featured.reconcile(earlyFeatured, actor);
    releaseHomeRowStaging(state);
    state.hero?.destroy();
    const hero = deps.newHero(root);
    state.hero = hero;
    const hold = root.querySelector('.mqh-card[data-id], .mqh-slide') ? '' : ' mqh-genre-hold';
    const rowsNode = el('div', { class: 'mqh-rows' + hold });
    mountHomeRender({ owner, root, state, actor, seq, hero, rowsNode, earlyFeatured }, deps);
}

/**
 * Bind Home rendering without changing its retained root owner.
 * @param deps The live runtime collaborators.
 * @returns The render, row error, and publication methods used by Home.
 */
export function createHomeRender(deps: HomeRenderDependencies) {
    return {
        renderInputs(): HomeRenderInputs {
            const { config, prefs, settings, visibility } = deps;
            return {
                key: JSON.stringify([config, prefs.values, settings.defaultHidden, Array.from(settings.textTitles), visibility.hidden(), visibility.settingsKnown()]),
                prefsLoading: prefs.loading, settingsLoading: settings.loading
            };
        },
        startRender(this: HomeRenderOwner, root: HomeRenderRoot, featuredAfter?: Promise<unknown>) { return startHomeRender(this, root, deps, featuredAfter); },
        render(this: HomeRenderOwner, root: HomeRenderRoot, featuredAfter?: Promise<unknown>) { return renderHome(this, root, deps, featuredAfter); },
        rowError(this: HomeRenderOwner, placeholder: RowPlaceholder, error: unknown, retry: RetryRow | null | undefined,
            current: () => boolean, state?: HomeRenderState): void {
            const load = placeholder._load;
            deps.releaseTracks(placeholder);
            if (load) placeholder._load = load;
            placeholder.classList.add('mqh-load-error');
            placeholder.textContent = "Couldn't load this row";
            if (error instanceof deps.VisibilityUnknownError) { deps.visibility.retry(); return; }
            const attempts = placeholder._mqRetryAttempts || 0;
            if (!retry || attempts >= 3) return;
            const delay = ROW_RETRY_DELAYS.get(attempts)!;
            placeholder._mqRetryAttempts = attempts + 1;
            const homeRoot = placeholder.closest<HomeRenderRoot>('.mqh-root');
            const timers = (state || this.state(this.root)).timers;
            queueHomeRowRetry(timers, delay, () => current() && placeholder.isConnected,
                () => deps.homeVisible(homeRoot), retry);
        },
        fill(placeholder: RowPlaceholder, key: string, def: RowDefinition, result: RowResult): void {
            if (!placeholder.isConnected) return;
            const browse = key === 'libraries' ? null : key;
            if (key === 'because') {
                if (!result) { placeholder.remove(); return; }
                const related = result as Exclude<RowResult, ArtworkItem[] | null>;
                deps.fillRow(placeholder, key, def.kind, related.title, related.items, { minimum: def.minimum, browse });
                return;
            }
            deps.fillRow(placeholder, key, def.kind, def.title, result as ArtworkItem[] | null, {
                minimum: def.minimum, sub: def.sub, browse, tagFor: key === 'latestShows' ? deps.newEpisodesTag : null
            });
        }
    };
}
