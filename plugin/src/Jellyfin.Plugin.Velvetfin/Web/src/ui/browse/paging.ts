import { createDeferredJob } from '../../core/scheduler';
import { norm } from '../../data/collections';
import type { ActorScope } from '../../storage/scope';
import { waitForView } from '../../session/lifetime';
import type { HomeRoot } from '../rows/home-state';
import { applyFiltersToQuery, browseStorageKey, defaultOrderFor, emptyFilters, facetsFromItems, matchesFilters, sanitizeFilters, sortFetched } from './filter-query';
import type { BrowsePagingDependencies, BrowsePagingOwner, FeedDefinition, FeedItem, FeedItems, FeedNode,
    FeedPage, FeedQuery, FeedState, FeedUI, PagingCursor, SortOrder, WindowResult } from './types';

const PAGE_SIZE = 48;

/**
 * Translate the chosen order, direction, type, and filters to native server query parameters.
 * @param def The current feed definition.
 * @param state The current paging state.
 * @returns The query for the next page.
 */
function pageParams(def: FeedDefinition, state: FeedState): FeedQuery {
    const query: FeedQuery = Object.assign({}, def.source.query);
    const primaryOrder = state.order === 'asc' ? 'Ascending' : 'Descending';
    const fields: Record<string, [string, boolean]> = {
        rating: ['CommunityRating,SortName', true],
        added: [(def.addedBy || 'DateCreated') + ',SortName', true],
        premiere: ['PremiereDate,SortName', true],
        name: ['SortName', false],
        played: ['DatePlayed,SortName', true]
    };
    const spec = Reflect.get<Record<string, [string, boolean]>, string>(fields, state.sort!);
    if (spec) {
        query.SortBy = spec[0];
        query.SortOrder = spec[1] ? primaryOrder + ',Ascending' : primaryOrder;
    }
    if (state.type) query.IncludeItemTypes = state.type;
    return applyFiltersToQuery(query, state.filters);
}

const retired = (state: FeedState) => state._favoriteInvalid || state._playedInvalid || state._libraryInvalid;
const stopped = (state: FeedState) => state.loading || state.done || state.error || retired(state);

const pagedStart = (state: FeedState): number =>
    state.pageOffsets && typeof state.pageOffsets[state.page - 1] === 'number'
        ? state.pageOffsets[state.page - 1]
        : Math.max(0, state.page - 1) * PAGE_SIZE;

// Commit only after the cards are constructed for the live owner.
const publishPage = (deps: BrowsePagingDependencies, owner: BrowsePagingOwner, ui: FeedUI, state: FeedState, def: FeedDefinition,
    cursor: PagingCursor, batch: FeedItem[] | null, paged: boolean, current: () => boolean): boolean => {
    if (!batch) return false;
    const seen = paged ? new Set<string>() : new Set(state.seen || state.items.map(item => norm(item.Id)));
    const visible = batch.filter(item => {
        const id = item && norm(item.Id);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    const cards = deps.cardsFor(visible, def.kind, { tagFor: def.tagFor, poster: def.kind !== 'continue', caption: true });
    if (!current()) return false;
    if (paged) {
        deps.releaseImages(ui.grid);
        ui.grid.textContent = '';
    }
    const items = paged ? visible : state.items.concat(visible);
    const pageOffsets = paged ? (state.pageOffsets || [0]).slice() : state.pageOffsets;
    const pageCursors = paged ? (state.pageCursors || [null]).slice() : state.pageCursors;
    if (paged && pageOffsets) pageOffsets[state.page] = cursor.next;
    if (paged && pageCursors) pageCursors[state.page] = cursor.cursor || null;
    Object.assign(state, cursor, { seen, items, paged, titles: deps.cardTitles(), pageOffsets, pageCursors });
    if (cursor.title) owner.setTitle(cursor.title);
    ui.grid.append(...cards);
    if (state._reconcileFocus) {
        if (document.activeElement === ui.title) deps.restoreCardFocus(ui.grid, state._reconcileFocus);
        state._reconcileFocus = null;
    }
    return true;
};

const finishPage = (owner: BrowsePagingOwner, ui: FeedUI, state: FeedState): void => {
    state.loading = false;
    if (owner.last?.state === state) owner.last.at = Date.now();
    owner.paint();
    if (!state.done && !state.error) owner.watch();
    else if (owner.io) owner.io.unobserve(ui.sentinel);
};

const canLoad = (deps: BrowsePagingDependencies, owner: BrowsePagingOwner, actor: ActorScope, state: FeedState,
    context: string | null, key: string | null, url: string): boolean =>
    deps.sessionLifetime.isActive(actor) && context === owner.context(key) && owner.routeUrl === url && !stopped(state);

// Snapshot identity before every async branch. The original URL and context
// must still belong to this state even if the same DOM has been reused.
const ownedPage = (deps: BrowsePagingDependencies, owner: BrowsePagingOwner, node: FeedNode, state: FeedState,
    actor: ActorScope, context: string | null, key: string | null, url: string) =>
    () => state === owner.state && node === owner.node && node.isConnected && deps.sessionLifetime.isActive(actor) &&
        context === owner.context(key) && url === location.href && !retired(state);

const acceptedLoad = (deps: BrowsePagingDependencies, owner: BrowsePagingOwner) => {
    const state = owner.state, def = owner.def!;
    const node = owner.node, ui = node?._ui, actor = owner.owner(), key = owner.key;
    const context = owner.last && owner.last.ctx, url = location.href, signal = owner.lifetime?.signal;
    // A provisional Home can show the Browse controls while its preference retry is pending.
    const home: HomeRoot | null | undefined = node?.parentElement;
    if (home?._mqHome?.awaitingPreferences) return null;
    if (!state || !ui || !actor || !signal || signal.aborted || !canLoad(deps, owner, actor, state, context, key, url)) return null;
    const owned = ownedPage(deps, owner, node, state, actor, context, key, url);
    return { state, def, ui, actor, signal, current: () => !signal.aborted && owned() };
};

const readWindowBatch = async (deps: BrowsePagingDependencies, state: FeedState, def: FeedDefinition,
    cursor: PagingCursor, actor: ActorScope, signal: AbortSignal, current: () => boolean): Promise<FeedItem[] | null> => {
    const readWindow = def.source.window!;
    if (!cursor.all) {
        const result = await readFirstWindow(deps, readWindow, actor, signal, def.source.cancelWait);
        return revealReadWindow(deps, state, cursor, result, current);
    }
    return revealWindow(deps, state, cursor, cursor.all);
};

const readQueryBatch = async (deps: BrowsePagingDependencies, owner: BrowsePagingOwner, def: FeedDefinition,
    cursor: PagingCursor, actor: ActorScope, signal: AbortSignal, current: () => boolean): Promise<FeedItem[] | null> => {
    const params = owner.params();
    if (def.library && deps.libraryPage) {
        const result = await deps.retryVisibility(
            () => signal.aborted ? undefined : waitForView(deps.libraryPage!(params, cursor.next, PAGE_SIZE, signal), signal),
            actor);
        return finishNativePage(cursor, result, current);
    }
    let missingGenre = false;
    if (def.genreName) {
        const genreId = await deps.data.genreId(def.genreName, signal);
        params.GenreIds = genreId;
        missingGenre = !genreId;
    }
    if (!current()) return null;
    const result = missingGenre ? missingGenrePage(cursor) : await readNativePage(deps, params, cursor, actor, current, signal);
    return finishNativePage(cursor, result, current);
};

const initialCursor = (state: FeedState, paged: boolean): PagingCursor => {
    const start = paged ? pagedStart(state) : state.next;
    const savedCursor = paged && state.pageCursors && state.page > 1 && state.page - 1 < state.pageCursors.length
        ? state.pageCursors[state.page - 1]
        : undefined;
    const fallbackCursor = !paged || (start === state.next && state.page > 1) ? state.cursor : null;
    return {
        all: state.all, view: state.view, next: start,
        done: paged ? false : state.done, total: state.total, title: state.title,
        cursor: savedCursor !== undefined ? savedCursor : fallbackCursor
    };
};

/**
 * Read and publish one next page for the current view and actor.
 * @param deps Runtime dependencies.
 * @param owner The live Browse controller.
 */
async function loadPage(deps: BrowsePagingDependencies, owner: BrowsePagingOwner): Promise<void> {
    const accepted = acceptedLoad(deps, owner);
    if (!accepted) return;
    const { state, def, ui, actor, signal, current } = accepted;
    const paged = !deps.infiniteScrollOn();
    state.loading = true;
    owner.paint();
    try {
        const cursor = initialCursor(state, paged);
        const batch = def.source.window
            ? await readWindowBatch(deps, state, def, cursor, actor, signal, current)
            : await readQueryBatch(deps, owner, def, cursor, actor, signal, current);
        if (!publishPage(deps, owner, ui, state, def, cursor, batch, paged, current)) return;
        if (cursor.all) ui.setFacets?.(facetsFromItems(cursor.all));
        retryPartialWindow(owner, state, cursor, actor);
    } catch (err) {
        if (!current()) return;
        console.warn('[Velvetfin] browse ' + owner.key, err);
        state.error = true;
        state._restartPaging = !!(err as { restartPaging?: boolean }).restartPaging;
        state.done = false;
    }
    finishPage(owner, ui, state);
}

const missingGenrePage = (cursor: PagingCursor): FeedPage => ({ items: [], next: cursor.next, done: true, total: 0 });
const readFirstWindow = (deps: BrowsePagingDependencies, readWindow: NonNullable<FeedDefinition['source']['window']>,
    actor: ActorScope, signal: AbortSignal, cancelWait?: true): Promise<WindowResult> =>
    deps.retryVisibility(() => {
        if (signal.aborted) return;
        const pending = readWindow(signal);
        // Window providers may return values directly, while this view races a promise.
        return cancelWait ? waitForView(Promise.resolve(pending), signal) : pending;
    }, actor);

const readNativePage = (deps: BrowsePagingDependencies, params: FeedQuery, cursor: PagingCursor,
    actor: ActorScope, current: () => boolean, signal: AbortSignal): Promise<FeedPage | undefined> =>
    deps.retryVisibility(() => signal.aborted ? undefined :
        waitForView(deps.data.page(params, cursor.next, PAGE_SIZE, cursor.cursor, current, signal), signal), actor);

const finishNativePage = (cursor: PagingCursor, result: FeedPage | undefined, current: () => boolean): FeedItem[] | null =>
    result && current() ? recordPage(cursor, result) : null;

const revealReadWindow = (deps: BrowsePagingDependencies, state: FeedState, cursor: PagingCursor, result: WindowResult,
    current: () => boolean): FeedItem[] | null => {
    if (!current()) return null;
    cursor.all = Array.isArray(result) ? result : result?.items || [];
    if (result?.title) cursor.title = result.title;
    return revealWindow(deps, state, cursor, cursor.all);
};

const retryPartialWindow = (owner: BrowsePagingOwner, state: FeedState, cursor: PagingCursor, actor: ActorScope): void => {
    if (cursor.all?._mqPartial && owner.key === 'continue') owner.retryPartial(state, actor);
};

/**
 * Reveal another page from a fetched-once window.
 * @param deps Runtime dependencies.
 * @param state The captured paging state.
 * @param cursor The staged cursor.
 * @param all The fetched list.
 * @returns Raw items to publish.
 */
function revealWindow(deps: BrowsePagingDependencies, state: FeedState, cursor: PagingCursor, all: FeedItems): FeedItem[] {
    cursor.view ||= sortFetched(deps.data, all.filter(item =>
        (!state.type || item.Type === state.type) && matchesFilters(item, state.filters, row => deps.userState.read(row))), state.sort, state.order);
    const batch = cursor.view.slice(cursor.next, cursor.next + PAGE_SIZE);
    cursor.next += batch.length;
    cursor.total = cursor.view.length;
    cursor.done = cursor.next >= cursor.total;
    return batch;
}

/**
 * Stage the native page without substituting its offset with a deduplicated count.
 * @param cursor The staged cursor.
 * @param result The native page.
 * @returns Raw items to publish.
 */
function recordPage(cursor: PagingCursor, result: FeedPage): FeedItem[] {
    cursor.next = result.next;
    cursor.done = result.done;
    cursor.cursor = result.cursor || null;
    if (typeof result.total === 'number') cursor.total = result.total;
    return result.items;
}


/**
 * Replace a partially fetched Continue Watching list without losing keyboard focus.
 * @param deps Runtime dependencies.
 * @param owner The live Browse controller.
 * @param state The captured paging state.
 * @param items The newly fetched list.
 */
function paintContinue(deps: BrowsePagingDependencies, owner: BrowsePagingOwner, state: FeedState, items: FeedItems): void {
    state.all = items;
    state.view = sortFetched(deps.data, items.filter(item =>
        (!state.type || item.Type === state.type) && matchesFilters(item, state.filters, row => deps.userState.read(row))), state.sort, state.order);
    state.items = state.view.slice(0, Math.max(state.next, PAGE_SIZE));
    state.seen = new Set(state.items.map(item => norm(item.Id)));
    state.next = state.items.length;
    state.total = state.view.length;
    state.done = state.next >= state.total;
    state.error = false;
    const ui = owner.node!._ui, focus = deps.cardFocus(ui.grid);
    deps.releaseImages(ui.grid);
    ui.grid.textContent = '';
    ui.grid.append(...deps.cardsFor(state.items, owner.def!.kind, { tagFor: owner.def!.tagFor, poster: false, caption: true }));
    state.titles = deps.cardTitles();
    deps.restoreCardFocus(ui.grid, focus);
    owner.paint();
    if (!state.done) owner.watch();
}

/**
 * Read and publish both Continue Watching sources for the current view.
 * @param deps Runtime dependencies.
 * @param owner The live Browse controller.
 * @param state The captured paging state.
 * @param actor The account that started loading this view.
 * @param signal The Browse paging lifetime.
 * @param current Check whether this view still owns its result.
 */
async function readPartialContinue(deps: BrowsePagingDependencies, owner: BrowsePagingOwner, state: FeedState,
    actor: ActorScope, signal: AbortSignal, current: () => boolean): Promise<void> {
    state._mqPartialPending = true;
    let retry = true;
    const scan = {};
    deps.visibility.captureRevision(scan, actor);
    try {
        const items = await deps.retryVisibility(() => signal.aborted ? undefined :
            waitForView(deps.data.continueWatching(signal), signal), actor);
        if (!items || !current() || !deps.visibility.isCurrentRevision(scan)) return;
        paintContinue(deps, owner, state, items);
        retry = !!items._mqPartial;
    } catch {
        // Keep the current list and retry while it is still owned.
    } finally {
        state._mqPartialPending = false;
        if (retry && current()) owner.retryPartial(state, actor);
    }
}

/**
 * Retry an incomplete Continue Watching window while the same view is active.
 * @param deps Runtime dependencies.
 * @param owner The live Browse controller.
 * @param state The captured paging state.
 * @param actor The account that started loading this view.
 */
function retryContinue(deps: BrowsePagingDependencies, owner: BrowsePagingOwner, state: FeedState, actor: ActorScope): void {
    if (state._mqPartialJob?.pending || state._mqPartialPending) return;
    const node = owner.node, url = owner.routeUrl, context = owner.last && owner.last.ctx, signal = owner.lifetime?.signal;
    if (!signal) return;
    const current = () => !signal.aborted && !state._libraryInvalid && owner.state === state && owner.node === node && !!node?.isConnected &&
        owner.key === 'continue' && !!actor && deps.sessionLifetime.isActive(actor) && !!url && owner.routeUrl === url && location.href === url &&
        context === owner.context('continue') && deps.homeVisible();
    if (!current()) return;
    const job = createDeferredJob(signal);
    state._mqPartialJob = job;
    job.schedule(30000, () => {
        job.finish();
        state._mqPartialJob = null;
        if (current()) void readPartialContinue(deps, owner, state, actor, signal, current);
    });
}

/**
 * Observe the active end-of-list marker or use the existing timer fallback.
 * @param deps Runtime observer accessors.
 * @param owner The live Browse controller.
 */
function watchPage(deps: BrowsePagingDependencies, owner: BrowsePagingOwner): void {
    const ui = owner.node?._ui;
    if (!ui || !owner.state || owner.state._libraryInvalid) return;
    if (!deps.infiniteScrollOn()) {
        if (owner.io) owner.io.unobserve(ui.sentinel);
        return;
    }
    if (!deps.observerAvailable()) {
        const signal = owner.lifetime?.signal;
        if (!signal || signal.aborted) return;
        const job = createDeferredJob(signal);
        job.schedule(0, () => { job.finish(); void owner.load(); });
        return;
    }
    owner.io ||= deps.createObserver((entries, observer) => {
        if (owner.io !== observer) return;
        if (entries.some(entry => entry.isIntersecting)) void owner.load();
    });
    owner.io.unobserve(ui.sentinel);
    owner.io.observe(ui.sentinel);
}

/**
 * Create a fresh state using choices previously saved for this feed.
 * @param scope The current account and server scope.
 * @param get The session storage reader.
 * @param titles The active card title preference.
 * @param key The feed key.
 * @param def The feed definition.
 * @returns An empty list with validated sort and filter choices.
 */
function freshPage(scope: ActorScope, get: BrowsePagingDependencies['sessionGet'], titles: string, key: string, def: FeedDefinition): FeedState {
    let saved: { sort?: string; order?: string; type?: string; filters?: unknown } | null;
    try { saved = scope.uid ? JSON.parse(get(browseStorageKey(scope, key)) || 'null') as typeof saved : null; }
    catch { saved = null; }
    saved ||= {};
    const sort = def.sorts.some(option => option[0] === saved.sort) ? saved.sort! : def.defaultSort;
    const order: SortOrder = saved.order === 'asc' || saved.order === 'desc' ? saved.order : defaultOrderFor(sort);
    const type = def.types?.some(option => option[0] === saved.type) ? saved.type! : '';
    const filters = def.filterable === false ? emptyFilters() : sanitizeFilters(saved.filters);
    return { sort, order, type, filters, page: 1, titles, items: [], seen: new Set(), cursor: null, next: 0, done: false, total: null, all: null, view: null,
        loading: false, error: false, title: null };
}

/**
 * Create the paging methods used by the existing Browse controller.
 * @param deps Runtime data, rendering and session dependencies.
 * @returns Paging methods and the fetched-list sorter.
 */
export function createBrowsePaging(deps: BrowsePagingDependencies) {
    return {
        sortItems: (list: FeedItem[], sort?: string | null) => sortFetched(deps.data, list, sort),
        fresh: (key: string, def: FeedDefinition) => freshPage(deps.data.scope(), deps.sessionGet, deps.cardTitles(), key, def),
        params(this: BrowsePagingOwner) { return pageParams(this.def!, this.state!); },
        load(this: BrowsePagingOwner) { return loadPage(deps, this); },
        retryPartial(this: BrowsePagingOwner, state: FeedState, actor: ActorScope) { retryContinue(deps, this, state, actor); },
        watch(this: BrowsePagingOwner) { watchPage(deps, this); }
    };
}
