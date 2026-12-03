import { monotonicNow } from '../../core/scheduler';
import { waitForView, type SessionLifetime } from '../../session/lifetime';
import type { NativeJsonClient } from '../../session/native-client';
import type { ActorScope } from '../../storage/scope';
import type { BrowseFilters, FeedItem, FeedQuery, SortOrder } from './types';

export interface FilterFacets {
    genres: string[];
    ratings: string[];
    years: number[];
}

export interface FacetVisibility {
    ready(): Promise<unknown>;
    settingsKnown(): boolean;
    hidden(): string[];
    unknown?: ReadonlySet<string>;
    visibleLibsFor(types?: string | null): Promise<{ Id?: string }[]>;
}

interface FacetEntry {
    at: number;
    facets: FilterFacets;
}

interface RawFilters2 {
    Genres?: unknown;
    OfficialRatings?: unknown;
    Years?: unknown;
}

const FACET_TTL = 5 * 60000;
const MAX_FACET_CACHE = 48;
const facetCache = new Map<string, FacetEntry>();
const BROWSE_STORAGE_PREFIX = 'velvetfin:browse:';

/**
 * Build the actor-scoped sessionStorage key for a Browse feed.
 * @param actor Current account and server scope.
 * @param key Feed key.
 * @returns Actor-scoped storage key.
 */
export const browseStorageKey = (actor: Pick<ActorScope, 'server' | 'uid'>, key: string): string =>
    BROWSE_STORAGE_PREFIX + (typeof actor.server === 'string' ? actor.server : '') + ':' +
    (typeof actor.uid === 'string' ? actor.uid : '') + ':' + key;

/** Clear all actor-scoped Browse sort/filter sessionStorage entries. */
export const clearBrowseStorage = (): void => {
    try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
            const name = sessionStorage.key(i);
            if (name && name.startsWith(BROWSE_STORAGE_PREFIX)) sessionStorage.removeItem(name);
        }
    } catch { /* ignore storage restrictions */ }
};

/** Clear cached Items/Filters facets on account or session retirement. */
export const clearFilterFacetCache = (): void => { facetCache.clear(); };

const byName = (a: FeedItem, b: FeedItem): number =>
    String(a.SortName || a.Name || '').localeCompare(String(b.SortName || b.Name || ''));

const newest = (get: (item: FeedItem) => string | undefined) =>
    (a: FeedItem, b: FeedItem) => String(get(b) || '').localeCompare(String(get(a) || '')) || byName(a, b);

const oldest = (get: (item: FeedItem) => string | undefined) =>
    (a: FeedItem, b: FeedItem) => String(get(a) || '\uffff').localeCompare(String(get(b) || '\uffff')) || byName(a, b);

interface SortData {
    sortMerged(items: FeedItem[], sort: string): FeedItem[];
}

/**
 * Sort a copy of a fetched list, retaining relevance or unknown sort order.
 * @param data The runtime's native merge sorter.
 * @param list The fetched list.
 * @param sort The current sort choice.
 * @param order The active sort direction.
 * @returns The locally ordered titles.
 */
export function sortFetched(data: SortData, list: FeedItem[],
    sort?: string | null, order: SortOrder = defaultOrderFor(sort)): FeedItem[] {
    const out = list.slice();
    const asc = order === 'asc';
    switch (sort) {
        case 'name': return out.sort((a, b) => (asc ? 1 : -1) * byName(a, b));
        case 'rating': return out.sort((a, b) => (asc ? (a.CommunityRating || 0) - (b.CommunityRating || 0)
            : (b.CommunityRating || 0) - (a.CommunityRating || 0)) || byName(a, b));
        case 'premiere': return out.sort((asc ? oldest : newest)(item => item._released || item.PremiereDate));
        case 'added': return out.sort((asc ? oldest : newest)(item => item.DateLastMediaAdded || item.DateCreated));
        case 'played': {
            const sorted = data.sortMerged(out, 'DatePlayed');
            return asc ? sorted.slice().reverse() : sorted;
        }
        default: return out;
    }
}

/**
 * Create an empty filter selection.
 * @returns Blank Browse filters.
 */
export function emptyFilters(): BrowseFilters {
    return { played: '', favorite: false, genre: '', year: '', rating: '', letter: '', query: '' };
}

/**
 * Validate and normalize persisted or caller-supplied Browse filters.
 * @param raw Raw serialized filters.
 * @returns Clean filter values.
 */
export function sanitizeFilters(raw: unknown): BrowseFilters {
    const out = emptyFilters();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const input = raw as Record<string, unknown>;
    if (input.played === 'unplayed' || input.played === 'played') out.played = input.played;
    if (input.favorite === true) out.favorite = true;
    if (typeof input.genre === 'string') out.genre = input.genre.trim();
    if (typeof input.year === 'string') out.year = input.year.trim();
    if (typeof input.rating === 'string') out.rating = input.rating.trim();
    if (typeof input.letter === 'string' && (/^[A-Z]$/.test(input.letter) || input.letter === '#')) out.letter = input.letter;
    if (typeof input.query === 'string') out.query = input.query.trim().slice(0, 120);
    return out;
}

/**
 * Check whether any filter pill currently narrows the feed.
 * @param filters Current filter selection.
 * @returns Whether at least one filter is active.
 */
export function hasActiveFilters(filters: BrowseFilters): boolean {
    return Boolean(filters.played || filters.favorite || filters.genre || filters.year || filters.rating || filters.letter || filters.query);
}

/**
 * Choose the natural initial direction for a Browse sort mode.
 * @param sort Current sort key.
 * @returns Ascending for A-Z, descending for dated and rated sorts.
 */
export function defaultOrderFor(sort: string | null | undefined): SortOrder {
    return sort === 'name' ? 'asc' : 'desc';
}

/**
 * Report whether clicking an already active sort pill can toggle asc/desc.
 * @param sort Current sort key.
 * @returns True for reversible sorts, false for relevance or absent sort.
 */
export function canToggleOrder(sort: string | null | undefined): boolean {
    return Boolean(sort && sort !== 'relevance');
}

const mergeCommaTokens = (existing: unknown, extra: readonly string[]): string => {
    const parts = typeof existing === 'string' ? existing.split(',').map(part => part.trim()).filter(Boolean) : [];
    for (const token of extra) {
        if (!parts.includes(token)) parts.push(token);
    }
    return parts.join(',');
};

const decadeYears = (decade: string): string => {
    const start = Number(decade.slice(0, 4));
    return Array.from({ length: 10 }, (_, offset) => start + offset).join(',');
};

/**
 * Apply active Browse filters onto a native Jellyfin Items query.
 * @param query Mutable Items query copy.
 * @param filters Active filter state.
 * @returns The updated query.
 */
export function applyFiltersToQuery(query: FeedQuery, filters: BrowseFilters): FeedQuery {
    const extra: string[] = [];
    if (filters.played === 'unplayed') extra.push('IsUnplayed');
    else if (filters.played === 'played') extra.push('IsPlayed');
    if (filters.favorite) extra.push('IsFavorite');
    if (extra.length) query.Filters = mergeCommaTokens(query.Filters, extra);
    if (filters.genre) query.Genres = filters.genre;
    if (filters.year === 'classic') query.MaxPremiereDate = '1979-12-31';
    else if (/^\d{4}s$/.test(filters.year)) query.Years = decadeYears(filters.year);
    else if (/^\d{4}$/.test(filters.year)) query.Years = filters.year;
    if (filters.rating) query.OfficialRatings = filters.rating;
    if (filters.letter === '#') query.NameLessThan = 'A';
    else if (/^[A-Z]$/.test(filters.letter)) query.NameStartsWith = filters.letter;
    if (filters.query) query.SearchTerm = filters.query;
    return query;
}

const itemYear = (item: FeedItem): number | null => {
    if (typeof item.ProductionYear === 'number' && Number.isFinite(item.ProductionYear)) return item.ProductionYear;
    const raw = item._released || item.PremiereDate;
    if (typeof raw !== 'string') return null;
    const year = Number(raw.slice(0, 4));
    return Number.isFinite(year) && year > 0 ? year : null;
};

const matchesYearFilter = (item: FeedItem, yearFilter: string): boolean => {
    const year = itemYear(item);
    if (year === null) return false;
    if (yearFilter === 'classic') return year < 1980;
    if (/^\d{4}s$/.test(yearFilter)) {
        const start = Number(yearFilter.slice(0, 4));
        return year >= start && year < start + 10;
    }
    return String(year) === yearFilter;
};

const matchesLetterFilter = (item: FeedItem, letter: string): boolean => {
    const ch = String(item.SortName || item.Name || '').trim().charAt(0).toUpperCase();
    if (!ch) return false;
    return letter === '#' ? !/^[A-Z]$/.test(ch) : ch === letter;
};

const matchesUserStateFilter = (userData: { Played?: unknown; IsFavorite?: unknown } | undefined, filters: BrowseFilters): boolean => {
    if (filters.played === 'unplayed' && userData?.Played) return false;
    if (filters.played === 'played' && !userData?.Played) return false;
    return !filters.favorite || Boolean(userData?.IsFavorite);
};

const matchesQueryFilter = (item: FeedItem, query: string): boolean => {
    const needle = query.toLowerCase();
    return [item.Name, item.SeriesName, item.SortName].some(text => typeof text === 'string' && text.toLowerCase().includes(needle));
};

/**
 * Filter a locally held window feed against active Browse filters.
 * @param item Candidate title.
 * @param filters Active filter selection.
 * @param readUserData Optional live UserState reader to avoid stale cached UserData.
 * @returns Whether the title satisfies all selected filters.
 */
export function matchesFilters(item: FeedItem, filters: BrowseFilters,
    readUserData?: (item: FeedItem) => { Played?: unknown; IsFavorite?: unknown }): boolean {
    const userData = readUserData ? readUserData(item) : item.UserData;
    if (!matchesUserStateFilter(userData, filters)) return false;
    if (filters.genre && (!Array.isArray(item.Genres) || !item.Genres.includes(filters.genre))) return false;
    if (filters.year && !matchesYearFilter(item, filters.year)) return false;
    if (filters.rating && item.OfficialRating !== filters.rating) return false;
    if (filters.letter && !matchesLetterFilter(item, filters.letter)) return false;
    if (filters.query && !matchesQueryFilter(item, filters.query)) return false;
    return true;
}

/**
 * Create an empty facet collection.
 * @returns Empty genre, rating, and year lists.
 */
export const emptyFacets = (): FilterFacets => ({ genres: [], ratings: [], years: [] });
const cleanStrings = (values: unknown): string[] => {
    if (!Array.isArray(values)) return [];
    const out: string[] = [];
    for (const value of values) {
        let text = '';
        if (typeof value === 'string') text = value.trim();
        else if (value && typeof value === 'object' && typeof (value as { Name?: unknown }).Name === 'string') {
            text = (value as { Name: string }).Name.trim();
        }
        if (text) out.push(text);
    }
    return out;
};
const cleanYears = (values: unknown): number[] =>
    Array.isArray(values) ? values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).slice().sort((a, b) => b - a) : [];

/**
 * Derive available genre, rating, and year filter options from a loaded item window.
 * @param items Loaded titles in the window feed.
 * @returns Unique sorted facets present in the window.
 */
export function facetsFromItems(items: readonly FeedItem[]): FilterFacets {
    const genres = new Set<string>(), ratings = new Set<string>(), years = new Set<number>();
    for (const item of items) {
        if (Array.isArray(item.Genres)) item.Genres.forEach(g => { if (typeof g === 'string' && g.trim()) genres.add(g.trim()); });
        if (typeof item.OfficialRating === 'string' && item.OfficialRating.trim()) ratings.add(item.OfficialRating.trim());
        const year = itemYear(item);
        if (year !== null) years.add(year);
    }
    return {
        genres: Array.from(genres).sort((a, b) => a.localeCompare(b)),
        ratings: Array.from(ratings).sort((a, b) => a.localeCompare(b)),
        years: Array.from(years).sort((a, b) => b - a)
    };
}

const mergeFacetResponses = (responses: readonly (RawFilters2 | null)[]): FilterFacets => {
    const genres = new Set<string>(), ratings = new Set<string>(), years = new Set<number>();
    for (const raw of responses) {
        if (!raw || typeof raw !== 'object') continue;
        cleanStrings(raw.Genres).forEach(g => genres.add(g));
        cleanStrings(raw.OfficialRatings).forEach(r => ratings.add(r));
        cleanYears(raw.Years).forEach(y => years.add(y));
    }
    return {
        genres: Array.from(genres).sort((a, b) => a.localeCompare(b)),
        ratings: Array.from(ratings).sort((a, b) => a.localeCompare(b)),
        years: Array.from(years).sort((a, b) => b - a)
    };
};

const resolveFacetScope = async (actor: ActorScope, parentId: string, includeItemTypes: string,
    visibility: FacetVisibility, sessionLifetime: SessionLifetime, signal: AbortSignal): Promise<{ parentIds: string[]; hiddenKey: string } | null> => {
    if (parentId) return { parentIds: [parentId], hiddenKey: '' };
    if (!visibility.settingsKnown()) return null;
    await waitForView(Promise.resolve(visibility.ready()), signal);
    if (signal.aborted || !sessionLifetime.isActive(actor)) return null;
    if (!visibility.settingsKnown() || visibility.unknown?.has('*')) return null;
    const hidden = visibility.hidden(), hiddenKey = hidden.slice().sort((a, b) => a.localeCompare(b)).join(',');
    if (!hidden.length) return { parentIds: [''], hiddenKey };
    const visible = await waitForView(visibility.visibleLibsFor(includeItemTypes || null), signal);
    if (signal.aborted || !sessionLifetime.isActive(actor) || !visible) return null;
    const parentIds = visible.map(v => String(v.Id || '').trim()).filter(Boolean);
    return parentIds.length ? { parentIds, hiddenKey } : null;
};

/**
 * Load available genres, official ratings, and release years from Jellyfin Items/Filters.
 * @param actor Current native account scope.
 * @param query Base Items query defining parent library and item types.
 * @param visibility Live library visibility coordinator.
 * @param sessionLifetime Shared active-actor guard.
 * @param signal Active view cancellation signal.
 * @returns Parsed facets, or empty facets on failure.
 */
export async function readFilterFacets(actor: ActorScope, query: FeedQuery, visibility: FacetVisibility,
    sessionLifetime: SessionLifetime, signal: AbortSignal): Promise<FilterFacets> {
    const uid = typeof actor.uid === 'string' ? actor.uid : '', server = typeof actor.server === 'string' ? actor.server : '';
    if (!uid || !actor.client || !sessionLifetime.isActive(actor) || signal.aborted) return emptyFacets();
    const client = actor.client as NativeJsonClient;
    const parentId = typeof query.ParentId === 'string' ? query.ParentId : '';
    const includeItemTypes = typeof query.IncludeItemTypes === 'string' ? query.IncludeItemTypes : '';
    try {
        const resolved = await resolveFacetScope(actor, parentId, includeItemTypes, visibility, sessionLifetime, signal);
        if (!resolved) return emptyFacets();
        const cacheKey = [server, uid, resolved.parentIds.join(','), includeItemTypes, resolved.hiddenKey].join('|');
        const cached = facetCache.get(cacheKey), now = monotonicNow();
        if (cached && now >= cached.at && now - cached.at < FACET_TTL) return cached.facets;
        const responses = await waitForView(Promise.all(resolved.parentIds.map(pid => {
            const params: Record<string, string | boolean> = { userId: uid };
            if (pid) params.parentId = pid;
            if (includeItemTypes) params.includeItemTypes = includeItemTypes;
            return Promise.resolve(client.getJSON(client.getUrl('Items/Filters', params)));
        })), signal) as (RawFilters2 | null)[] | undefined;
        if (signal.aborted || !sessionLifetime.isActive(actor) || !responses) return emptyFacets();
        const facets = mergeFacetResponses(responses);
        if (!facetCache.has(cacheKey) && facetCache.size >= MAX_FACET_CACHE) {
            const oldestKey = facetCache.keys().next().value;
            if (oldestKey !== undefined) facetCache.delete(oldestKey);
        }
        facetCache.set(cacheKey, { at: monotonicNow(), facets });
        return facets;
    } catch {
        return emptyFacets();
    }
}
