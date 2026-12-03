import type { ItemsEnvelope } from './item-request';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import type { LibraryView } from '../visibility/library-views';
import type { VisibilityRevision } from '../visibility/readiness';

interface RowItem {
    Id?: string;
    Type?: string;
    Name?: string;
    SeriesId?: string;
    SeriesName?: string;
    PremiereDate?: string;
    _released?: string;
    _tag?: string;
}

type RowQuery = Record<string, unknown>;
type SimilarPath = `Items/${string}/Similar`;
interface EpisodeScan { scope?: ActorScope }
interface ReleaseOptions { movies?: number; series?: number; out?: number; episodes?: number; unwatched?: boolean }
interface ReleaseLimits { movies: number; series: number; out: number; episodes?: number; unwatched?: boolean }
type ReleaseRange = { MinPremiereDate: string; MaxPremiereDate: string };
interface RowOwner {
    scope(): ActorScope;
    items(params: RowQuery, scan?: EpisodeScan & { container?: boolean }, signal?: AbortSignal): Promise<RowItem[]>;
    query(params: RowQuery, scan?: null, deferAccept?: boolean, signal?: AbortSignal, beforeSerialRead?: () => void): Promise<RowItem[]>;
}
interface RowDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        ready(): Promise<unknown>;
        verified(items: RowItem[], scope: ActorScope): Promise<RowItem[]>;
        getViews(): Promise<LibraryView[]>;
        captureRevision(scan: VisibilityRevision, scope: ActorScope): void;
        isCurrentRevision(scan: VisibilityRevision): boolean;
    };
    userState: { read(item: RowItem): { Played?: unknown } };
    getJSON(path: SimilarPath, params: RowQuery, signal?: AbortSignal): Promise<ItemsEnvelope>;
    accept(item: RowItem): void;
    parseDate(date: unknown): number;
    all(pending: Promise<RowItem[]>[]): Promise<RowItem[][]>;
    fields: string;
    imageTypes: string;
    VisibilityChangedError: new () => Error;
}

/**
 * Read the bounded episode pages used to select current-year series.
 * @param deps The current query and visibility dependencies.
 * @param owner The live Data receiver.
 * @param scope The original account.
 * @param scan The shared episode scan.
 * @param range The native local-calendar query range.
 * @param withinYear The matching item date predicate.
 * @param limits The current row limits.
 * @param signal The owning view's lifetime when reading for See all.
 * @param played Optional played filter when Home hides watched titles.
 * @returns The retained episodes in native order.
 */
async function releaseEpisodes(deps: RowDependencies, owner: RowOwner, scope: ActorScope, scan: EpisodeScan, range: ReleaseRange,
    withinYear: (item: RowItem) => boolean, limits: ReleaseLimits, signal?: AbortSignal, played?: { IsPlayed: false } | null): Promise<RowItem[]> {
    const all: RowItem[] = [], series = new Set<string>(), size = limits.episodes || 200;
    for (let pass = 0; pass < (limits.episodes ? 1 : 5); pass++) {
        const page = await owner.items(Object.assign({
            IncludeItemTypes: 'Episode', Recursive: true, SortBy: 'PremiereDate', SortOrder: 'Descending',
            StartIndex: pass * size, Limit: size, Fields: 'SeriesId,PremiereDate', EnableImages: false, EnableUserData: false
        }, range, played), scan, signal);
        requireCurrentSession(signal);
        if (!scan.scope) deps.visibility.captureRevision(scan, scope);
        if (!deps.sessionLifetime.isActive(scope) || !deps.visibility.isCurrentRevision(scan)) return [];
        for (const episode of page.filter(withinYear)) {
            all.push(episode);
            if (episode.SeriesId) series.add(episode.SeriesId);
        }
        if (series.size >= limits.series || page.length < size) break;
    }
    return all;
}

/**
 * Read the movie and latest episode releases in the viewer's current calendar year.
 * @param owner The live Data receiver.
 * @param opts Optional bounds for this row or feed.
 * @param deps The current query and visibility dependencies.
 * @param signal The owning Browse view when reading for See all.
 * @returns Verified movie and series cards.
 */
async function releaseTitles(owner: RowOwner, opts: ReleaseOptions | undefined, deps: RowDependencies, signal?: AbortSignal): Promise<RowItem[]> {
    requireCurrentSession(signal);
    const scope = owner.scope(), { visibility, sessionLifetime } = deps;
    await waitForSession(visibility.ready(), signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    const limits = Object.assign({ movies: 24, series: 24, out: 24 }, opts);
    const played = limits.unwatched ? { IsPlayed: false as const } : null;
    const now = new Date();
    const start = Date.UTC(now.getFullYear(), 0, 1);
    const end = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
    const range = { MinPremiereDate: new Date(start).toISOString(), MaxPremiereDate: new Date(end).toISOString() };
    const withinYear = (item: RowItem): boolean => {
        const date = deps.parseDate(item.PremiereDate);
        return date >= start && date <= end;
    };
    const episodeScan: EpisodeScan = {};
    const [movieItems, episodes] = await deps.all([
        owner.items(Object.assign({ IncludeItemTypes: 'Movie', Recursive: true, SortBy: 'PremiereDate', SortOrder: 'Descending', Limit: limits.movies }, range, played), undefined, signal),
        releaseEpisodes(deps, owner, scope, episodeScan, range, withinYear, limits, signal, played)
    ]);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return [];
    if (!visibility.isCurrentRevision(episodeScan)) throw new deps.VisibilityChangedError();
    const unwatched = (item: RowItem): boolean => !limits.unwatched || !deps.userState.read(item).Played;
    const movies = movieItems.filter(withinYear).filter(unwatched);
    const latestBySeries = new Map<string, string | undefined>();
    for (const episode of episodes) {
        if (episode.SeriesId && !latestBySeries.has(episode.SeriesId)) latestBySeries.set(episode.SeriesId, episode.PremiereDate);
    }
    const seriesIds = Array.from(latestBySeries.keys()).slice(0, limits.series);
    let shows: RowItem[] = [];
    if (seriesIds.length) {
        const series = await owner.query({ Ids: seriesIds.join(',') }, null, true, signal, () => {
            if (!visibility.isCurrentRevision(episodeScan)) throw new deps.VisibilityChangedError();
        });
        requireCurrentSession(signal);
        shows = series.filter(item => latestBySeries.has(item.Id!) && unwatched(item)).map(item =>
            Object.assign(item, { _released: latestBySeries.get(item.Id!), _tag: 'New episode' }));
    }
    if (!sessionLifetime.isActive(scope)) return [];
    if (!visibility.isCurrentRevision(episodeScan)) throw new deps.VisibilityChangedError();
    movies.forEach(movie => { movie._released = movie.PremiereDate; });
    const safeShows = await waitForSession(visibility.verified(shows, scope), signal);
    requireCurrentSession(signal);
    if (!visibility.isCurrentRevision(episodeScan)) {
        if (!sessionLifetime.isActive(scope)) return [];
        throw new deps.VisibilityChangedError();
    }
    safeShows.forEach(item => { deps.accept(item); });
    return movies.concat(safeShows).sort((left, right) => String(right._released).localeCompare(String(left._released))).slice(0, limits.out);
}

/**
 * Read Similar titles for the current actor's latest watched item.
 * @param owner The live Data receiver.
 * @param limit Optional native and visible result limits.
 * @param deps The current query and visibility dependencies.
 * @param signal The owning Home or Browse view.
 * @returns The verified row and label, or no qualifying history.
 */
async function becauseTitles(owner: RowOwner, limit: number | undefined, deps: RowDependencies, signal?: AbortSignal) {
    requireCurrentSession(signal);
    const scope = owner.scope(), { visibility, sessionLifetime } = deps;
    await waitForSession(visibility.ready(), signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return null;
    const scan = {}; visibility.captureRevision(scan, scope);
    const last = await owner.items({ Recursive: true, IncludeItemTypes: 'Movie,Episode', Filters: 'IsPlayed', SortBy: 'DatePlayed', SortOrder: 'Descending', Limit: 6, Fields: 'SeriesName' }, undefined, signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return null;
    if (!visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const pick = last[0];
    if (!pick) return null;
    const baseId = pick.Type === 'Episode' ? pick.SeriesId : pick.Id;
    const baseName = pick.Type === 'Episode' ? pick.SeriesName : pick.Name;
    if (!baseId) return null;
    const similar = await deps.getJSON(('Items/' + baseId + '/Similar') as SimilarPath, {
        userId: scope.uid, Limit: limit || 36, Fields: deps.fields, EnableImageTypes: deps.imageTypes,
        ImageTypeLimit: 1, EnableTotalRecordCount: false
    }, signal);
    requireCurrentSession(signal);
    if (!sessionLifetime.isActive(scope)) return null;
    if (!visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const candidates = (similar.Items as RowItem[]).filter(item => item.Id !== baseId && !deps.userState.read(item).Played);
    const items = await waitForSession(visibility.verified(candidates, scope), signal);
    requireCurrentSession(signal);
    if (!visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    return { title: 'Because you watched ' + baseName, items: items.slice(0, limit || 24) };
}

/**
 * Bind the existing Home row and feed loaders to the live Data receiver.
 * @param deps Current query, visibility and item dependencies.
 * @returns The row loaders installed on Data.
 */
export function createRowLoaders(deps: RowDependencies) {
    return {
        pinnedItems(this: RowOwner, pin: { kind: string; value: string }, limit?: number, signal?: AbortSignal, unwatched?: boolean) {
            const max = limit || 24;
            if (pin.kind === 'tag') {
                return this.items(Object.assign({ IncludeItemTypes: 'Movie,Series', Recursive: true, Tags: pin.value, SortBy: 'DateCreated', SortOrder: 'Descending', Limit: max },
                    unwatched ? { IsPlayed: false } : null), undefined, signal);
            }
            return this.items({ ParentId: pin.value, Recursive: pin.kind === 'collection', Limit: max }, { container: true }, signal);
        },
        recent(this: RowOwner, opts?: ReleaseOptions, signal?: AbortSignal) { return releaseTitles(this, opts, deps, signal); },
        latest(this: RowOwner, type: string, limit?: number, signal?: AbortSignal, unwatched?: boolean) {
            return this.items(Object.assign({
                IncludeItemTypes: type, Recursive: true,
                SortBy: type === 'Series' ? 'DateLastContentAdded,SortName' : 'DateCreated,SortName',
                SortOrder: 'Descending', Limit: limit
            }, unwatched ? { IsPlayed: false } : null), undefined, signal);
        },
        because(this: RowOwner, limit?: number, signal?: AbortSignal) { return becauseTitles(this, limit, deps, signal); },
        rewatch(this: RowOwner, signal?: AbortSignal) {
            return this.items({ Recursive: true, IncludeItemTypes: 'Movie,Series', Filters: 'IsPlayed', SortBy: 'DatePlayed', SortOrder: 'Descending', Limit: 24 }, undefined, signal);
        },
        myList(this: RowOwner, signal?: AbortSignal) {
            return this.items({ Recursive: true, IncludeItemTypes: 'Movie,Series', IsFavorite: true, SortBy: 'DateCreated', SortOrder: 'Descending', Limit: 30 }, undefined, signal);
        },
        gems(this: RowOwner, signal?: AbortSignal) {
            return this.items({ Recursive: true, IncludeItemTypes: 'Movie,Series', IsPlayed: false, MinCommunityRating: 7.5, SortBy: 'Random', Limit: 24 }, undefined, signal);
        },
        decade(this: RowOwner, start: number, signal?: AbortSignal, unwatched?: boolean) {
            const years: number[] = [];
            for (let year = start; year < start + 10; year++) years.push(year);
            return this.items(Object.assign({
                Recursive: true, IncludeItemTypes: 'Movie,Series', Years: years.join(','), MinCommunityRating: 6, SortBy: 'Random', Limit: 24
            }, unwatched ? { IsPlayed: false } : null), undefined, signal);
        },
        libraries(signal?: AbortSignal) {
            requireCurrentSession(signal);
            return waitForSession(deps.visibility.getViews(), signal);
        }
    };
}
