import { shuffle, uniqueBy } from './collections';
import type { ItemsEnvelope } from './item-request';
import type { ArtworkItem } from '../media/artwork';
import { requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

interface GenreView { Id: string }
interface GenreRow { Id?: string; Name?: string; ChildCount?: unknown }
interface GenreItem extends ArtworkItem { Genres?: string[] }
type GenreParams = Record<string, unknown>;
type GenreViews = GenreView[] | null;

interface GenreViewStamp {
    views: GenreViews;
    viewsAt: number;
    viewKey: string;
}

interface GenrePending extends GenreViewStamp {
    scope: ActorScope;
    signal: AbortSignal;
    hidden: string;
    generation: number;
    promise: Promise<string[]> | null;
}

interface GenreEvidence extends GenreViewStamp {
    scope: ActorScope;
    request: number;
    current(): boolean;
    at: number;
    viewOwner: unknown;
    viewUser: unknown;
    viewServer: unknown;
    complete: boolean;
    parents: Array<Map<string, unknown>>;
    ids: Map<string, string>;
}

interface GenreOwner {
    genreIds: Map<string, string>;
    genresFor: unknown;
    genresOwner: unknown;
    genresServer: unknown;
    genresRequest: number;
    genreEvidence: GenreEvidence | null;
    genresPending: GenrePending | null;
    scope(): ActorScope;
    items(params: GenreParams, scan?: undefined, signal?: AbortSignal): Promise<GenreItem[]>;
    hiddenGenreKey(): string;
    genreList(signal?: AbortSignal): Promise<string[]>;
    loadGenres(owner: GenrePending): Promise<string[]>;
    genreId(name: string, signal?: AbortSignal): Promise<string | null | undefined>;
}

interface GenreDependencies {
    sessionLifetime: SessionLifetime;
    visibility: {
        views: GenreViews;
        viewsAt: number;
        viewsGeneration: number;
        viewsOwner: unknown;
        viewsFor: unknown;
        viewsServer: unknown;
        unknown: Set<string>;
        hidden(): string[];
        ready(): Promise<void>;
        requireKnown(): void;
        settingsKnown(): boolean;
        visibleLibsFor(types: string): Promise<GenreView[]>;
    };
    getJSON(this: void, path: 'Genres', params: GenreParams, signal?: AbortSignal): Promise<ItemsEnvelope>;
    daySeed(this: void): number;
    all<T extends readonly unknown[]>(this: void, pending: T): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }>;
    minGenreTitles: number;
    VisibilityChangedError: new () => Error;
}

type Visibility = GenreDependencies['visibility'];
const GENRE_LIFETIME = 5 * 60000;

const codeUnitOrder = (first: string, second: string): number => Number(first > second) - Number(first < second);
const hiddenKey = (visibility: Visibility): string => JSON.stringify(visibility.hidden().slice().sort(codeUnitOrder));

const readViewStamp = (visibility: Visibility): Omit<GenreViewStamp, 'viewKey'> => {
    const { views, viewsAt } = visibility;
    return { views, viewsAt };
};

const sameViews = (left: GenreViewStamp, right: GenreViewStamp): boolean =>
    left.views === right.views && left.viewsAt === right.viewsAt && left.viewKey === right.viewKey;

const currentViews = (stamp: GenreViewStamp, visibility: Visibility): boolean =>
    stamp.views === visibility.views && stamp.viewsAt === visibility.viewsAt && stamp.viewKey === JSON.stringify(visibility.views);

const inFlight = (next: GenrePending, pending: GenrePending): boolean =>
    pending.signal === next.signal && pending.hidden === next.hidden &&
    pending.generation === next.generation && sameViews(pending, next);

const genreList = ({ visibility, sessionLifetime }: GenreDependencies, owner: GenreOwner): Promise<string[]> => {
    const scope = owner.scope(), hidden = owner.hiddenGenreKey();
    const { signal } = sessionLifetime.adopt(scope);
    const { views, viewsAt } = readViewStamp(visibility), generation = visibility.viewsGeneration, viewKey = JSON.stringify(views);
    const next: GenrePending = { scope, signal, hidden, views, viewsAt, viewKey, generation, promise: null };
    const pending = owner.genresPending;
    if (pending && inFlight(next, pending)) return pending.promise!;
    next.promise = owner.loadGenres(next).catch(error => {
        if (signal.aborted) return [];
        throw error;
    }).finally(() => {
        if (owner.genresPending === next) owner.genresPending = null;
    });
    owner.genresPending = next;
    return next.promise;
};

const readParent = (getJSON: GenreDependencies['getJSON'], view: GenreView, uid: ActorScope['uid'], signal: AbortSignal): Promise<ItemsEnvelope> =>
    getJSON('Genres', {
        userId: uid, ParentId: view.Id, IncludeItemTypes: 'Movie,Series', Recursive: true, SortBy: 'SortName',
        Fields: 'ItemCounts', StartIndex: 0, Limit: 100000, EnableImages: false, EnableTotalRecordCount: true
    }, signal);

const watchedGenres = (owner: GenreOwner, signal: AbortSignal): Promise<GenreItem[]> => owner.items({
    Recursive: true, IncludeItemTypes: 'Movie,Series', Filters: 'IsPlayed', SortBy: 'DatePlayed',
    SortOrder: 'Descending', Limit: 80, Fields: 'Genres', EnableImages: false
}, undefined, signal).catch(() => []);

const validRow = (genre: GenreRow | null): genre is GenreRow & { Id: string; Name: string } =>
    !!genre && typeof genre.Id === 'string' && !!genre.Id.trim() &&
    typeof genre.Name === 'string' && !!genre.Name.trim();

const completeResponse = (res: ItemsEnvelope): boolean =>
    Number.isSafeInteger(res.TotalRecordCount) && (res.TotalRecordCount as number) >= 0 &&
    res.TotalRecordCount === res.Items.length && (res.StartIndex === undefined || res.StartIndex === 0);

/**
 * Check that the per-parent counts can bound the visible union.
 * @param responses The native genre envelope for each visible library.
 * @param libs The requested libraries in matching order.
 * @returns Count evidence and the verified name-to-ID relationships.
 */
function parentCounts(responses: ItemsEnvelope[], libs: GenreView[]) {
    const parents: GenreEvidence['parents'] = [], parentIds = new Set<string>();
    const idNames = new Map<string, string>(), nameIds = new Map<string, string>();
    let complete = true;
    for (const [index, response] of responses.entries()) {
        const parentId = libs.at(index)!.Id, counts = new Map<string, unknown>();
        if (typeof parentId !== 'string' || !parentId.trim() || parentIds.has(parentId)) complete = false;
        parentIds.add(parentId);
        if (!completeResponse(response)) {
            complete = false;
            continue;
        }
        for (const genre of response.Items as Array<GenreRow | null>) {
            if (!validRow(genre)) {
                complete = false;
                continue;
            }
            if (counts.has(genre.Id) || (idNames.has(genre.Id) && idNames.get(genre.Id) !== genre.Name) ||
                (nameIds.has(genre.Name) && nameIds.get(genre.Name) !== genre.Id)) complete = false;
            counts.set(genre.Id, genre.ChildCount);
            idNames.set(genre.Id, genre.Name);
            nameIds.set(genre.Name, genre.Id);
        }
        parents.push(counts);
    }
    return { complete, parents, ids: nameIds };
}

const genreNames = (responses: ItemsEnvelope[]): GenreRow[] =>
    uniqueBy(responses.flatMap(response => (response.Items as Array<GenreRow | null>).filter((genre): genre is GenreRow => !!genre)), genre => genre.Id);

/**
 * Rank genres using the current day's deterministic order and watched titles.
 * @param genres Unique native genre entries.
 * @param history Recent watched titles.
 * @param daySeed The runtime's local-day seed function.
 * @returns Display names in Home row order.
 */
function rankGenres(genres: GenreRow[], history: GenreItem[], daySeed: GenreDependencies['daySeed']): string[] {
    const watched = new Map<string, number>();
    for (const item of history) {
        for (const name of item.Genres || []) watched.set(name, (watched.get(name) || 0) + 1);
    }
    const skip = /^(tv movie|mini-?series)$/i;
    const names = genres.map(genre => genre.Name).filter((name): name is string => !!name && !skip.test(name));
    const month = new Date().getMonth();
    return shuffle(names, daySeed()).map((name, index) => {
        let score = (watched.get(name) || 0) * 3 + (names.length - index) / names.length * 4;
        if (month === 9 && /horror/i.test(name)) score += 100;
        return { name, score };
    }).sort((a, b) => b.score - a.score).map(genre => genre.name);
}

const viewActor = (visibility: Visibility) => ({
    viewOwner: visibility.viewsOwner, viewUser: visibility.viewsFor, viewServer: visibility.viewsServer
});

/**
 * Read a genre list without publishing data owned by a newer request.
 * @param deps Native metadata, visibility and the local-day seed.
 * @param owner The live Data controller.
 * @param pending The pending read token.
 * @returns This caller's current genre names.
 */
async function loadGenres(deps: GenreDependencies, owner: GenreOwner, pending: GenrePending): Promise<string[]> {
    const { visibility, sessionLifetime, getJSON, daySeed, all } = deps;
    const { scope, signal } = pending, request = ++owner.genresRequest;
    await waitForSession(visibility.ready(), signal);
    if (!sessionLifetime.isActive(scope)) return [];
    visibility.requireKnown();
    const hidden = hiddenKey(visibility), libs = await waitForSession(visibility.visibleLibsFor('Movie,Series'), signal);
    if (!sessionLifetime.isActive(scope) || hidden !== hiddenKey(visibility)) return [];
    const { views, viewsAt } = readViewStamp(visibility);
    const stamp = { views, viewsAt, viewKey: JSON.stringify(views) };
    if (owner.genresPending === pending) Object.assign(pending, stamp, { generation: visibility.viewsGeneration });
    const actor = viewActor(visibility);
    const current = () => sessionLifetime.isActive(scope) && hidden === hiddenKey(visibility) && currentViews(stamp, visibility) &&
        actor.viewOwner === visibility.viewsOwner && actor.viewUser === visibility.viewsFor && actor.viewServer === visibility.viewsServer;
    const [responses, history] = await all([
        all(libs.map(view => readParent(getJSON, view, scope.uid, signal))),
        watchedGenres(owner, signal)
    ] as const);
    requireCurrentSession(signal);
    // A visibility revision triggers retry instead of hiding the genre band.
    if (!current()) {
        if (sessionLifetime.isActive(scope)) throw new deps.VisibilityChangedError();
        return [];
    }
    const genres = genreNames(responses);
    if (request === owner.genresRequest) {
        const counts = parentCounts(responses, libs);
        owner.genreEvidence = { scope, request, current, at: Date.now(), ...stamp, ...actor, ...counts };
        owner.genreIds = new Map(genres.filter(genre => genre.Name && genre.Id).map(genre => [genre.Name!, genre.Id!]));
        owner.genresFor = scope.uid;
        owner.genresOwner = scope.client;
        owner.genresServer = scope.server;
    }
    return rankGenres(genres, history, daySeed);
}

const needsGenreRead = (owner: GenreOwner, scope: ActorScope, name: string): boolean =>
    owner.genresFor !== scope.uid || owner.genresOwner !== scope.client || owner.genresServer !== scope.server || !owner.genreIds.has(name) ||
    !!(owner.genreEvidence && (!owner.genreEvidence.current() || Date.now() - owner.genreEvidence.at >= GENRE_LIFETIME));

const currentEvidence = (owner: GenreOwner, visibility: Visibility, evidence: GenreEvidence, now: number): boolean =>
    evidence.request === owner.genresRequest && evidence.current() && evidence.complete &&
    visibility.settingsKnown() && !visibility.unknown.has('*') && Array.isArray(evidence.views) &&
    evidence.viewOwner === evidence.scope.client && evidence.viewUser === evidence.scope.uid && evidence.viewServer === evidence.scope.server &&
    Number.isFinite(evidence.viewsAt) && now - evidence.viewsAt >= 0 && now - evidence.viewsAt < GENRE_LIFETIME &&
    now - evidence.at >= 0 && now - evidence.at < GENRE_LIFETIME;

/**
 * Use complete, fresh visible-parent counts to suppress a small Home row.
 * @param deps Current visibility and the minimum Home row size.
 * @param owner The live Data controller.
 * @param name The requested genre.
 * @returns Whether the upper bound is below the minimum.
 */
function genreTooSmall(deps: GenreDependencies, owner: GenreOwner, name: string): boolean {
    const evidence = owner.genreEvidence, now = Date.now();
    if (!evidence || !currentEvidence(owner, deps.visibility, evidence, now) || !evidence.ids.has(name)) return false;
    const id = evidence.ids.get(name)!;
    if (owner.genreIds.get(name) !== id) return false;
    let bound = 0;
    for (const parent of evidence.parents) {
        const count = (parent.has(id) ? parent.get(id) : 0) as number;
        if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(bound + count)) return false;
        bound += count;
    }
    return bound < deps.minGenreTitles;
}

/**
 * Create genre methods that use the Data controller's existing cache and actor.
 * @param deps The runtime's live visibility and native read dependencies.
 * @returns Genre metadata, lookup, budget and row methods.
 */
export function createGenreLoaders(deps: GenreDependencies) {
    return {
        genreList(this: GenreOwner, signal?: AbortSignal) {
            requireCurrentSession(signal);
            return waitForSession(genreList(deps, this), signal);
        },
        hiddenGenreKey() { return hiddenKey(deps.visibility); },
        loadGenres(this: GenreOwner, pending: GenrePending) { return loadGenres(deps, this, pending); },
        async genreId(this: GenreOwner, name: string, signal?: AbortSignal) {
            requireCurrentSession(signal);
            const scope = this.scope();
            if (needsGenreRead(this, scope, name)) await this.genreList(signal);
            requireCurrentSession(signal);
            return deps.sessionLifetime.isActive(scope) && (!this.genreEvidence || this.genreEvidence.current()) ? this.genreIds.get(name) : null;
        },
        genreTooSmall(this: GenreOwner, name: string) { return genreTooSmall(deps, this, name); },
        async genre(this: GenreOwner, name: string, signal?: AbortSignal, unwatched?: boolean) {
            const scope = this.scope(), id = await this.genreId(name, signal);
            requireCurrentSession(signal);
            if (!id || !deps.sessionLifetime.isActive(scope)) return [];
            return this.items(Object.assign({
                Recursive: true, IncludeItemTypes: 'Movie,Series', GenreIds: id, SortBy: 'Random', Limit: 24
            }, unwatched ? { IsPlayed: false } : null), undefined, signal);
        }
    };
}
