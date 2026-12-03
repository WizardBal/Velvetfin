import type { createDeferredJob } from '../../core/scheduler';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { VisibilityRevision } from '../../visibility/readiness';
import type { FilterFacets } from './filter-query';

export type SortOrder = 'asc' | 'desc';
export type FilterKey = 'played' | 'favorite' | 'genre' | 'year' | 'rating' | 'letter' | 'query';

export interface BrowseFilters {
    played: '' | 'unplayed' | 'played';
    favorite: boolean;
    genre: string;
    year: string;
    rating: string;
    letter: string;
    query: string;
}

export interface FeedItem {
    Id?: string;
    Type?: string;
    SortName?: string;
    Name?: string;
    SeriesName?: string;
    CommunityRating?: number;
    PremiereDate?: string;
    EndDate?: string;
    ProductionYear?: number;
    OfficialRating?: string;
    Genres?: readonly string[];
    UserData?: { Played?: boolean; IsFavorite?: boolean };
    DateLastMediaAdded?: string | null;
    DateCreated?: string;
    _released?: string;
}
export type FeedItems = FeedItem[] & { _mqPartial?: boolean; title?: string };
export type FeedQuery = Record<string, unknown>;
type Read<T> = () => T | Promise<T>;
export interface FeedPage { items: FeedItems; next: number; done: boolean; total?: number | null; cursor?: unknown }
export interface FeedDefinition {
    kind: string;
    sorts: readonly [string, string][];
    defaultSort: string | null;
    types?: readonly [string, string][] | null;
    filterable?: boolean;
    fixedFilters?: readonly FilterKey[];
    library?: { parentId: string; collectionType: string };
    source: { query?: FeedQuery; window?: (signal?: AbortSignal) => WindowResult | Promise<WindowResult>; cancelWait?: true };
    addedBy?: string;
    genreName?: string;
    tagFor?: (item: FeedItem) => string | null;
}
export type WindowResult = FeedItems | { items?: FeedItems; title?: string } | null | undefined;
export interface PagingCursor {
    next: number;
    done: boolean;
    total: number | null;
    cursor: unknown;
    all: FeedItems | null;
    view: FeedItem[] | null;
    title: string | null;
}
export interface FeedState extends PagingCursor {
    sort: string | null;
    order: SortOrder;
    type: string;
    filters: BrowseFilters;
    page: number;
    pageOffsets?: number[];
    pageCursors?: unknown[];
    paged?: boolean;
    titles?: string;
    items: FeedItem[];
    seen: Set<string>;
    loading: boolean;
    error: boolean;
    _favoriteInvalid?: boolean;
    _playedInvalid?: boolean;
    _libraryInvalid?: boolean;
    _restartPaging?: boolean;
    _reconcileFocus?: unknown;
    _mqPartialJob?: ReturnType<typeof createDeferredJob> | null;
    _mqPartialPending?: boolean;
}
export interface FeedPager {
    node: HTMLElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
    status: HTMLElement;
}
export interface FeedUI {
    grid: HTMLElement;
    title: HTMLElement;
    sentinel: Element;
    pager: FeedPager;
    sub: HTMLElement;
    skel: HTMLElement;
    end: HTMLElement;
    update: HTMLElement;
    filtersBar?: HTMLElement | null;
    syncControls?: () => void;
    setFacets?: (facets: FilterFacets) => void;
    cleanup?: () => void;
}
export type FeedNode = HTMLElement & { _ui: FeedUI };
export interface BrowsePagingOwner {
    node: FeedNode | null;
    def: FeedDefinition | null;
    state: FeedState | null;
    lifetime: AbortController | null;
    key: string | null;
    io: IntersectionObserver | null;
    routeUrl: string | null;
    last: { state: FeedState; ctx: string; at: number } | null;
    owner(): ActorScope | null;
    context(key?: string | null): string;
    params(): FeedQuery;
    paint(): void;
    setTitle(title: string): void;
    watch(): void;
    load(): Promise<void>;
    retryPartial(state: FeedState, actor: ActorScope): void;
}

/** Runtime-owned dependencies used for paging, rendering and visibility. */
export interface BrowsePagingDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        captureRevision(scan: VisibilityRevision, actor: ActorScope): void;
        isCurrentRevision(scan: VisibilityRevision): boolean;
    };
    data: {
        scope(): ActorScope;
        continueWatching(signal?: AbortSignal): Promise<FeedItems>;
        genreId(name: string, signal?: AbortSignal): Promise<string | null | undefined>;
        page(params: FeedQuery, next: number, size: number, cursor: unknown, current: () => boolean, signal?: AbortSignal): Promise<FeedPage>;
        sortMerged(items: FeedItem[], sort: string): FeedItem[];
    };
    libraryPage?(params: FeedQuery, start: number, size: number, signal: AbortSignal): Promise<FeedPage>;
    userState: { read(item: FeedItem): { Played?: unknown; IsFavorite?: unknown } };
    retryVisibility<T>(read: Read<T>, actor: ActorScope): Promise<T>;
    cardsFor(items: FeedItem[], kind: string, options: { tagFor: FeedDefinition['tagFor']; poster: boolean; caption?: boolean }): Node[];
    cardFocus(root: HTMLElement): unknown;
    restoreCardFocus(root: HTMLElement, saved: unknown): void;
    releaseImages(root: HTMLElement): void;
    infiniteScrollOn(): boolean;
    cardTitles(): string;
    homeVisible(): boolean;
    sessionGet(this: void, key: string): string | null;
    observerAvailable(): boolean;
    createObserver(callback: IntersectionObserverCallback): IntersectionObserver;
}