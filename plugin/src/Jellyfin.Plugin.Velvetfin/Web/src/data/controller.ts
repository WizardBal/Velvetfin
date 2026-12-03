import { loadChunk } from '../core/chunk-loader';
import { requireCurrentSession, waitForSession } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import { createContinueWatchingLoaders } from './continue-watching';
import { createFeaturedLoader } from './featured';
import type { createGenreLoaders } from './genres';
import { createItemMerge } from './item-merge';
import { createItemQueries } from './item-queries';
import { createQueryPolicy } from './query-policy';
import { createRowLoaders } from './row-loaders';
import { compareServiceCodeUnits } from './service-settings';
import type { createServiceCatalogLoaders } from './services-catalog';

type Genres = Parameters<typeof createGenreLoaders>[0];
type Continue = Parameters<typeof createContinueWatchingLoaders>[0];
type Catalog = Parameters<typeof createServiceCatalogLoaders>[0];
type Merge = Parameters<typeof createItemMerge>[0];
type Items = Parameters<typeof createItemQueries>[0];
type Featured = Parameters<typeof createFeaturedLoader>[0];
type Rows = Parameters<typeof createRowLoaders>[0];
type Policy = Parameters<typeof createQueryPolicy>[0];
type LibraryProofs = ThisParameterType<ReturnType<typeof createQueryPolicy>['emptyParent']>['emptyParents'];
type GenreOwner = ThisParameterType<ReturnType<typeof createGenreLoaders>['genreList']>;
type JsonReader = Genres['getJSON'] & Continue['getJSON'] & Catalog['getJSON'] &
    Merge['getJSON'] & Items['getJSON'] & Rows['getJSON'] & Policy['getJSON'];
type Visibility = Genres['visibility'] & Continue['visibility'] & Catalog['visibility'] &
    Merge['visibility'] & Items['visibility'] & Featured['visibility'] & Rows['visibility'] & Policy['visibility'];
type AcceptItem = Items['accept'] & Catalog['accept'] & Rows['accept'] & Featured['userState']['accept'];

interface DataDependencies {
    api(this: void): { serverId?: () => unknown } | null | undefined;
    userId: Continue['userId'];
    fields: string;
    imageTypes: string;
    visibility: Visibility;
    sessionLifetime: Genres['sessionLifetime'];
    getJSON: JsonReader;
    config: Featured['config'];
    prefs: Featured['prefs'];
    history: Featured['history'];
    logoUrl: Featured['logoUrl'];
    daySeed: Genres['daySeed'];
    minGenreTitles: number;
    parseDate: Rows['parseDate'];
    userState: { accept: AcceptItem; read: Policy['userState']['read'] & Rows['userState']['read'] };
    titleRecord: Catalog['titleRecord'];
    playedGeneration: Merge['playedGeneration'];
    flushPaint: Items['flushPaint'];
    all: Genres['all'];
    allSettled: Continue['allSettled'];
    VisibilityChangedError: new () => Error;
    VisibilityUnknownError: new () => Error;
}

/**
 * Read and compare the live Data actor.
 * @param api The current native client accessor.
 * @param userId The current native user accessor.
 * @returns The ownership methods installed on Data.
 */
function createDataOwnership(api: DataDependencies['api'], userId: DataDependencies['userId']) {
    let identity: ActorScope | null = null, controller: AbortController | null = null;
    return {
        scope(): ActorScope {
            const client = api();
            const next = { uid: userId(), client, server: client && typeof client.serverId === 'function' ? client.serverId() : null };
            if (!identity || identity.uid !== next.uid || identity.client !== next.client || identity.server !== next.server) {
                identity = next;
                controller?.abort();
                controller = null;
            }
            if (!controller) controller = new AbortController();
            return Object.assign({}, next, { signal: controller.signal });
        }
    };
}

type CatalogLoaders = ReturnType<typeof createServiceCatalogLoaders>;
type CatalogController = ThisParameterType<CatalogLoaders['serviceCatalogPage']> & CatalogLoaders;
interface ServicesCatalogModule {
    createServiceCatalogLoaders?: typeof createServiceCatalogLoaders;
}

/**
 * Defer bundling service catalog paging until a service catalog or discovery query runs.
 * @param deps Visibility, JSON transport, and item projection dependencies.
 * @param target Lazy lookup for the mutable Data controller receiving mounted loaders.
 * @returns Live or on-demand `serviceCatalogPage` and `allServiceTitles` loaders.
 */
function createLazyServiceCatalogLoaders(deps: Catalog, target: () => CatalogLoaders): CatalogLoaders {
    const preloaded = (window.__velvetfinChunks?.services as ServicesCatalogModule | undefined)?.createServiceCatalogLoaders;
    if (typeof preloaded === 'function') return preloaded(deps);
    let mounted = false;
    const ensure = async (signal?: AbortSignal): Promise<void> => {
        requireCurrentSession(signal);
        const mod = await waitForSession(loadChunk<ServicesCatalogModule>('services.js', 'services'), signal);
        requireCurrentSession(signal);
        if (!mounted) {
            Object.assign(target(), mod.createServiceCatalogLoaders!(deps));
            mounted = true;
        }
    };
    return {
        serviceCatalogPage(this: CatalogController, params, scan, views, scope, signal) {
            return ensure(signal).then(() => this.serviceCatalogPage(params, scan, views, scope, signal));
        },
        allServiceTitles(this: CatalogController, scan, signal) {
            return ensure(signal).then(() => this.allServiceTitles(scan, signal));
        }
    };
}

type GenreLoaders = ReturnType<typeof createGenreLoaders>;
type GenreController = GenreOwner & GenreLoaders;
interface BrowseGenreModule {
    createGenreLoaders?: typeof createGenreLoaders;
}

/**
 * Defer bundling genre discovery loaders until a genre row or Browse genre query runs.
 * @param deps Visibility, session, JSON transport, and ranking dependencies.
 * @param target Lazy lookup for the mutable Data controller receiving mounted loaders.
 * @returns Live or on-demand genre discovery methods.
 */
function createLazyGenreLoaders(deps: Genres, target: () => GenreLoaders): GenreLoaders {
    const preloaded = (window.__velvetfinChunks?.browse as BrowseGenreModule | undefined)?.createGenreLoaders;
    if (typeof preloaded === 'function') return preloaded(deps);
    let mounted = false;
    const ensure = async (signal?: AbortSignal): Promise<void> => {
        requireCurrentSession(signal);
        const mod = await waitForSession(loadChunk<BrowseGenreModule>('browse.js', 'browse'), signal);
        requireCurrentSession(signal);
        if (!mounted) {
            Object.assign(target(), mod.createGenreLoaders!(deps));
            mounted = true;
        }
    };
    return {
        genreList(this: GenreController, signal) {
            requireCurrentSession(signal);
            return ensure(signal).then(() => this.genreList(signal));
        },
        hiddenGenreKey() {
            return JSON.stringify(deps.visibility.hidden().slice().sort(compareServiceCodeUnits));
        },
        loadGenres(this: GenreController, pending) {
            return ensure(pending.signal).then(() => this.loadGenres(pending));
        },
        genreId(this: GenreController, name, signal) {
            return ensure(signal).then(() => this.genreId(name, signal));
        },
        genreTooSmall() { return false; },
        genre(this: GenreController, name, signal, unwatched) {
            return ensure(signal).then(() => this.genre(name, signal, unwatched));
        }
    };
}

/**
 * Assemble the Data owner with the existing query and row methods.
 * @param deps The live runtime collaborators.
 * @returns The mutable query owner.
 */
function buildData(deps: DataDependencies) {
    const { api, userId, fields, imageTypes, visibility, sessionLifetime, getJSON, all, allSettled,
        config, prefs, history, logoUrl, daySeed, minGenreTitles, parseDate,
        userState, titleRecord, playedGeneration, flushPaint, VisibilityChangedError, VisibilityUnknownError } = deps;
    const accept: AcceptItem = item => { userState.accept(item); };
    const genreLoaders = createLazyGenreLoaders({ visibility, sessionLifetime, getJSON, daySeed, minGenreTitles, VisibilityChangedError, all }, () => data);
    const playbackLoaders = createContinueWatchingLoaders({ sessionLifetime, visibility, getJSON, userId, fields, imageTypes, VisibilityChangedError, all, allSettled });
    const catalogLoaders = createLazyServiceCatalogLoaders({ sessionLifetime, visibility, getJSON, VisibilityChangedError, all, accept, titleRecord }, () => data);
    const mergeLoaders = createItemMerge({ sessionLifetime, visibility, getJSON, VisibilityChangedError, all, playedGeneration, isCurrentProof });
    const queries = createItemQueries({ visibility, sessionLifetime, getJSON, VisibilityChangedError, VisibilityUnknownError, all, accept, flushPaint });
    const hero = createFeaturedLoader({ sessionLifetime, config, prefs, visibility, history, logoUrl, fields, userState, all });
    const rowLoaders = createRowLoaders({ sessionLifetime, visibility, userState, getJSON, parseDate, fields, imageTypes, VisibilityChangedError, accept, all });
    const policy = createQueryPolicy({ visibility, getJSON, userState, sessionLifetime });
    const data = {
        ...createDataOwnership(api, userId),
        sessionLifetime,
        getJSON,
        base<Extra extends object>(extra: Extra) {
            return Object.assign({ userId: userId(), Fields: fields, EnableImageTypes: imageTypes,
                ImageTypeLimit: 1, EnableTotalRecordCount: false }, extra);
        },
        ...queries, ...policy,
        emptyParents: new Map() as LibraryProofs,
        ...mergeLoaders, ...catalogLoaders, hero, ...playbackLoaders, ...rowLoaders,
        genreIds: new Map<string, string>(),
        genresFor: null as unknown,
        genresOwner: null as unknown,
        genresServer: null as unknown,
        genresRequest: 0,
        genreEvidence: null as GenreOwner['genreEvidence'],
        genresPending: null as GenreOwner['genresPending'],
        ...genreLoaders
    };
    /**
     * Verify a pending merge proof against the live session.
     * @param scope The captured actor.
     * @returns Whether the actor still owns the merge.
     */
    function isCurrentProof(scope: ActorScope): boolean { return sessionLifetime.isActive(scope); }
    return data;
}

/**
 * Create the Data controller and its existing visibility retry.
 * @param deps The live runtime collaborators.
 * @returns The query owner and visibility retry.
 */
export function createDataController(deps: DataDependencies) {
    const data = buildData(deps);
    const { VisibilityChangedError, sessionLifetime } = deps;
    /**
     * Repeat a visibility-invalidated read only while it belongs to this session.
     * @param load The original read.
     * @param scope The captured actor.
     * @param retries The original retry bound.
     * @returns The result of a still-owned read.
     */
    async function retryVisibility<T>(load: () => T | Promise<T>, scope: ActorScope, retries?: number): Promise<T> {
        const limit = retries === undefined ? 2 : retries;
        for (let attempt = 0; ; attempt++) {
            try { return await load(); }
            catch (error) {
                if (!(error instanceof VisibilityChangedError) || attempt >= limit || !sessionLifetime.isActive(scope)) throw error;
            }
        }
    }
    return { data, retryVisibility };
}
