import type { FilterKey } from './types';

type Sort = 'rating' | 'added' | 'premiere' | 'name' | 'played' | 'relevance';
type BrowseType = '' | 'Movie' | 'Series';
type BuiltinFeed = 'continue' | 'recent' | 'latestMovies' | 'latestShows' | 'because' | 'mylist' | 'rewatch' | 'gems';
type Query = Record<string, unknown>;
type PinnedEntry = { id: string; kind: 'collection' | 'playlist' | 'tag'; value: string; name: string };

interface BrowseItem {
    Id?: string;
    Type?: string;
    DateLastMediaAdded?: string | null;
}

type BrowseItems = BrowseItem[] & { _mqPartial?: boolean; title?: string };
type WindowResult = BrowseItems | { items?: BrowseItems; title?: string } | null | undefined;
type Source = { query: Query } | { window: (signal?: AbortSignal) => WindowResult | Promise<WindowResult>; cancelWait?: true };

interface FeedOptions {
    sub?: string;
    only?: Exclude<BrowseType, ''>;
    defaultSort?: Sort | null;
    addedBy?: string;
    tagFor?: (item: BrowseItem) => string | null;
    genreName?: string;
    filterable?: boolean;
    fixedFilters?: readonly FilterKey[];
    library?: { parentId: string; collectionType: string };
}

export interface BrowseDefinition extends FeedOptions {
    key: string;
    title: string;
    kind: 'continue' | 'poster';
    sorts: [Sort, string][];
    defaultSort: Sort | null;
    types: [BrowseType, string][] | null;
    source: Source;
}

interface Service {
    key: string;
    name: string;
}

interface FeedDependencies {
    rowNames: Record<BuiltinFeed, string>;
    decades: readonly (readonly [number, string])[];
    data: {
        continueWatching(signal?: AbortSignal): BrowseItems | Promise<BrowseItems>;
        recent(options: { movies: number; episodes: number; series: number; out: number }, signal?: AbortSignal): BrowseItems | Promise<BrowseItems>;
        because(limit: number, signal?: AbortSignal): WindowResult | Promise<WindowResult>;
        pinnedItems(pin: Pick<PinnedEntry, 'kind' | 'value'>, limit?: number, signal?: AbortSignal): BrowseItems | Promise<BrowseItems>;
    };
    pinnedRows?: () => readonly PinnedEntry[];
    services: {
        settings(): { hidden: readonly string[]; custom: readonly Service[] };
        title(service: Service): string;
    };
    builtins: readonly Service[];
    other: Service;
    serviceWindow(service: Service, fingerprint: string, signal?: AbortSignal): Promise<BrowseItems>;
    newEpisodesTag(this: void, item: BrowseItem): string | null;
}

const SORT_LABELS = new Map<Sort, string>([
    ['rating', 'Top rated'], ['added', 'Newest'], ['premiere', 'Release date'],
    ['name', 'A–Z'], ['played', 'Last watched'], ['relevance', 'For you']
]);
const BROWSE_TYPES: [BrowseType, string][] = [['', 'All'], ['Movie', 'Movies'], ['Series', 'Shows']];

/**
 * Build one Browse definition using the current feed identity.
 * @param key - The feed key in the browser hash.
 * @param title - The visible heading.
 * @param sorts - Available sorts in default order.
 * @param mixed - Whether the user can select Movies or Shows.
 * @param source - Native query or fetched window.
 * @param options - Additional options for a specific feed.
 * @returns The definition for this Browse view.
 */
function feed(key: string, title: string, sorts: Sort[] | null, mixed: boolean, source: Source, options?: FeedOptions): BrowseDefinition {
    const definition: BrowseDefinition = {
        key,
        title,
        kind: key === 'continue' ? 'continue' : 'poster',
        sorts: (sorts || []).map((id): [Sort, string] => [id, SORT_LABELS.get(id)!]),
        defaultSort: options?.defaultSort || (sorts ? sorts[0] : null),
        types: mixed ? BROWSE_TYPES : null,
        source
    };
    return Object.assign(definition, options);
}

/**
 * Query a combined movie and series feed.
 * @param extra - Filters specific to the feed.
 * @returns The native query source.
 */
function both(extra: Query): Source {
    return { query: Object.assign({ IncludeItemTypes: 'Movie,Series', Recursive: true }, extra) };
}

/**
 * Resolve one of the fixed Home feeds.
 * @param dependencies - The runtime's feed titles, tag formatter and live data methods.
 * @param key - The requested feed key.
 * @returns The feed, or null for a dynamic key.
 */
function builtinFeed(dependencies: FeedDependencies, key: string): BrowseDefinition | null {
    const { rowNames, data, newEpisodesTag } = dependencies;
    switch (key) {
        case 'continue': return feed(key, rowNames.continue, null, false, { window: signal => data.continueWatching(signal), cancelWait: true }, { filterable: false });
        case 'recent': return feed(key, rowNames.recent, ['premiere', 'rating', 'name'], true,
            { window: signal => data.recent({ movies: 240, episodes: 900, series: 120, out: 400 }, signal), cancelWait: true });
        case 'latestMovies': return feed(key, rowNames.latestMovies, ['added', 'rating', 'premiere', 'name'], false,
            { query: { IncludeItemTypes: 'Movie', Recursive: true } }, { only: 'Movie' });
        case 'latestShows': return feed(key, rowNames.latestShows, ['added', 'rating', 'premiere', 'name'], false,
            { query: { IncludeItemTypes: 'Series', Recursive: true } }, { only: 'Series', addedBy: 'DateLastContentAdded', tagFor: newEpisodesTag });
        case 'because': return feed(key, rowNames.because, ['relevance', 'rating', 'name'], true, { window: signal => data.because(120, signal) }, { filterable: false });
        case 'mylist': return feed(key, rowNames.mylist, ['added', 'rating', 'premiere', 'name'], true, both({ IsFavorite: true }), { fixedFilters: ['favorite'] });
        case 'rewatch': return feed(key, rowNames.rewatch, ['played', 'rating', 'name'], true, both({ Filters: 'IsPlayed' }), { fixedFilters: ['played'] });
        case 'gems': return feed(key, rowNames.gems, ['rating', 'added', 'premiere', 'name'], true,
            both({ IsPlayed: false, MinCommunityRating: 7.5 }), { fixedFilters: ['played'] });
        default: return null;
    }
}

/**
 * Resolve a decade feed without applying Home's minimum rating.
 * @param decades - The Home decade labels.
 * @param key - The full route key.
 * @param value - The starting year requested by the route.
 * @returns The decade feed, or null for an unsupported year.
 */
function decadeFeed(decades: FeedDependencies['decades'], key: string, value: string): BrowseDefinition | null {
    const decade = decades.find(([year]) => String(year) === value);
    if (!decade) return null;
    const [start, title] = decade;
    const years = Array.from({ length: 10 }, (_, offset) => start + offset);
    return feed(key, title, ['rating', 'premiere', 'added', 'name'], true, both({ Years: years.join(',') }), { fixedFilters: ['year'] });
}

/**
 * Resolve a service feed against the current saved settings.
 * @param dependencies - The runtime's service catalog and window loader.
 * @param key - The full route key.
 * @param value - The requested service key.
 * @returns The visible service feed, or null when unavailable.
 */
function serviceFeed(dependencies: FeedDependencies, key: string, value: string): BrowseDefinition | null {
    const settings = dependencies.services.settings(), fingerprint = JSON.stringify(settings);
    const service = dependencies.builtins.concat(settings.custom, [dependencies.other]).find(candidate => candidate.key === value);
    if (!service || settings.hidden.includes(value)) return null;
    return feed(key, dependencies.services.title(service), ['added', 'rating', 'premiere', 'name'], true, {
        window: signal => dependencies.serviceWindow(service, fingerprint, signal)
    });
}

const LIBRARY_SPECS = new Map<string, { title: string; types: string; only?: Exclude<BrowseType, ''>; mixed?: boolean; addedBy?: string; seriesTag?: boolean }>([
    ['movies', { title: 'Movies', types: 'Movie', only: 'Movie' }],
    ['tvshows', { title: 'TV Shows', types: 'Series', only: 'Series', addedBy: 'DateLastContentAdded', seriesTag: true }],
    ['mixed', { title: 'Library', types: 'Movie,Series', mixed: true }],
    ['homevideos', { title: 'Videos', types: 'Video,Movie' }],
    ['musicvideos', { title: 'Music Videos', types: 'MusicVideo' }]
]);

/**
 * Resolve one user-pinned Collection, Playlist, or Tag feed.
 * @param dependencies - Live pinned list and loader dependencies.
 * @param key - Full `pin:<id>` route key.
 * @param id - Pinned row identifier.
 * @returns Browse definition, or null when missing.
 */
function pinnedFeed(dependencies: FeedDependencies, key: string, id: string): BrowseDefinition | null {
    const pin = dependencies.pinnedRows?.().find(entry => entry.id === id);
    if (!pin) return null;
    if (pin.kind === 'tag') return feed(key, pin.name, ['added', 'rating', 'premiere', 'name'], true, both({ Tags: pin.value }));
    return feed(key, pin.name, ['added', 'rating', 'premiere', 'name'], true, {
        window: signal => dependencies.data.pinnedItems(pin, 200, signal)
    });
}

/**
 * Resolve a built-in video library Browse feed on its main tab.
 * @param dependencies - The live catalog dependencies.
 * @param key - The full route key.
 * @param value - The collection type and library parent ID pair.
 * @returns The matching library feed definition, or null when unsupported.
 */
function libraryFeed(dependencies: FeedDependencies, key: string, value: string): BrowseDefinition | null {
    const sep = value.indexOf(':');
    if (sep <= 0) return null;
    const collectionType = value.slice(0, sep), parentId = value.slice(sep + 1);
    const spec = LIBRARY_SPECS.get(collectionType);
    if (!spec || !parentId) return null;
    const options: FeedOptions = {
        only: spec.only,
        defaultSort: 'name',
        addedBy: spec.addedBy,
        tagFor: spec.seriesTag ? dependencies.newEpisodesTag : undefined,
        library: { parentId, collectionType }
    };
    return feed(key, spec.title, ['added', 'rating', 'premiere', 'name'], !!spec.mixed,
        { query: { ParentId: parentId, IncludeItemTypes: spec.types, Recursive: true } }, options);
}

/**
 * Create the runtime's Browse definition resolver.
 * @param dependencies - The Home labels and live catalog readers.
 * @returns A resolver for built-in, decade, genre, service and library feeds.
 */
export function createBrowseDefinitions(dependencies: FeedDependencies) {
    return {
        resolve(key: string | null | undefined): BrowseDefinition | null {
            const requested = String(key || '');
            const fixed = builtinFeed(dependencies, requested);
            if (fixed) return fixed;
            const colon = requested.indexOf(':');
            if (colon < 0) return null;
            const kind = requested.slice(0, colon), value = requested.slice(colon + 1);
            if (kind === 'decade') return decadeFeed(dependencies.decades, requested, value);
            if (kind === 'genre' && value) return feed(requested, value, ['rating', 'added', 'premiere', 'name'], true, both({}), { genreName: value, fixedFilters: ['genre'] });
            if (kind === 'service') return serviceFeed(dependencies, requested, value);
            if (kind === 'pin' && value) return pinnedFeed(dependencies, requested, value);
            if (kind === 'library') return libraryFeed(dependencies, requested, value);
            return null;
        }
    };
}
