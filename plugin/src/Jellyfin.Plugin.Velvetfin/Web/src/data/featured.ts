import { shuffle } from './collections';
import { waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

interface FeaturedItem {
    Id: string;
    Name: string;
    _kicker?: string;
}
interface HistoryEntry { id: string; at: number }
type FeaturedQuery = Record<string, unknown>;
type CurrentRender = () => boolean;
type ReadTitles = (params: FeaturedQuery) => Promise<FeaturedItem[]>;

interface FeaturedOwner {
    scope(): ActorScope;
    query(params: FeaturedQuery, scope?: null, deferAccept?: boolean, signal?: AbortSignal): Promise<FeaturedItem[]>;
    items(params: FeaturedQuery, scan?: undefined, signal?: AbortSignal): Promise<FeaturedItem[]>;
    hero(override?: string | null, current?: CurrentRender, signal?: AbortSignal): Promise<FeaturedItem[]>;
}

interface FeaturedDependencies {
    sessionLifetime: SessionLifetime;
    config: { heroSource?: string | null; heroCollection?: string | null; heroTag?: string | null; heroCount?: number | null };
    prefs: { values: { hero?: string | null; homeWatched?: string | null } | null };
    visibility: {
        ready(): Promise<unknown>;
        verified(items: FeaturedItem[], scope: ActorScope): Promise<FeaturedItem[]>;
    };
    userState: { accept(item: FeaturedItem): void };
    history: {
        read(uid: ActorScope['uid']): HistoryEntry[];
        prioritize(items: FeaturedItem[], history: HistoryEntry[]): FeaturedItem[];
        select(items: FeaturedItem[], count: number, limitFranchise?: boolean): FeaturedItem[];
        record(uid: ActorScope['uid'], items: FeaturedItem[]): void;
    };
    logoUrl(item: FeaturedItem, width: number): unknown;
    all(promises: Promise<FeaturedItem[]>[]): Promise<FeaturedItem[][]>;
    fields: string;
}

const label = (items: FeaturedItem[], kicker: string): FeaturedItem[] =>
    items.map(item => Object.assign({}, item, { _kicker: kicker }));

/**
 * Interleave the three balanced native pools, with logos and unseen titles first.
 * @param pools The existing movie, series and highly rated result sets.
 * @param count The configured Featured count.
 * @param history The actor's recent Featured history.
 * @param deps The current history and artwork dependencies.
 * @returns The original ordered, labelled candidates.
 */
function balancedTitles(pools: FeaturedItem[][], count: number, history: HistoryEntry[], deps: FeaturedDependencies): FeaturedItem[] {
    const prioritize = (items: FeaturedItem[], kicker: string): FeaturedItem[] =>
        label(deps.history.prioritize(items.filter(item => deps.logoUrl(item, 1))
            .concat(items.filter(item => !deps.logoUrl(item, 1))), history), kicker);
    const lanes = [prioritize(pools[0], 'Newly added'), prioritize(pools[1], 'New episodes'), prioritize(pools[2], 'Highly rated')];
    const list: FeaturedItem[] = [];
    for (let i = 0; i < count * 3; i++) {
        for (const lane of lanes) {
            const item = Reflect.get<FeaturedItem[], number>(lane, i);
            if (item) list.push(item);
        }
    }
    return list;
}

type FeaturedRead =
    | { balanced: true; pending: Promise<FeaturedItem[][]> }
    | { balanced: false; pending: Promise<FeaturedItem[]>; kicker: string; shuffled: boolean };

/**
 * Start the source-specific reads without adding an asynchronous boundary.
 * @param read The view-owned item reader.
 * @param source The effective Featured source.
 * @param base The Featured item fields and limits.
 * @param count The configured Featured count.
 * @param deps The current Featured dependencies.
 * @returns The pending source, or no read for an unset tag.
 */
function featuredQuery(read: ReadTitles, source: string, base: FeaturedQuery, count: number, deps: FeaturedDependencies): FeaturedRead | null {
    if (source === 'collection') return null;
    const titles = { IncludeItemTypes: 'Movie,Series' };
    switch (source) {
        case 'latest':
            return { balanced: false, kicker: 'Newly added', shuffled: false, pending: read(Object.assign({}, base, titles, { SortBy: 'DateCreated', SortOrder: 'Descending', IsPlayed: false })) };
        case 'random':
            return { balanced: false, kicker: 'Featured', shuffled: true, pending: read(Object.assign({}, base, titles, { SortBy: 'Random', IsPlayed: false, MinCommunityRating: 6 })) };
        case 'favorites':
            return { balanced: false, kicker: 'From My List', shuffled: true, pending: read(Object.assign({}, base, titles, { IsFavorite: true, SortBy: 'Random' })) };
        case 'tag':
            return deps.config.heroTag ? { balanced: false, kicker: 'Featured', shuffled: true, pending: read(Object.assign({}, base, titles, { Tags: deps.config.heroTag, SortBy: 'Random' })) } : null;
        default:
            return { balanced: true, pending: deps.all([
                read(Object.assign({}, base, { IncludeItemTypes: 'Movie', SortBy: 'DateCreated', SortOrder: 'Descending', IsPlayed: false, Limit: count * 3 })),
                read(Object.assign({}, base, { IncludeItemTypes: 'Series', SortBy: 'DateLastContentAdded', SortOrder: 'Descending', Limit: count * 3 },
                    deps.prefs.values?.homeWatched === 'on' ? null : { IsPlayed: false })),
                read(Object.assign({}, base, { IncludeItemTypes: 'Movie,Series', SortBy: 'Random', IsPlayed: false, MinCommunityRating: 7.2, Limit: count * 3 }))
            ]) };
    }
}

const labelSource = (candidate: FeaturedRead, items: FeaturedItem[] | FeaturedItem[][],
    count: number, seen: HistoryEntry[], deps: FeaturedDependencies): FeaturedItem[] => {
    if (candidate.balanced) return balancedTitles(items as FeaturedItem[][], count, seen, deps);
    const titles = items as FeaturedItem[];
    return label(candidate.shuffled ? shuffle(titles) : titles, candidate.kicker);
};

const pickCollection = (sets: FeaturedItem[] | null, name: string): FeaturedItem | undefined =>
    sets?.find(set => set.Name.toLowerCase() === name.toLowerCase()) || sets?.[0];

const acceptCollection = (deps: FeaturedDependencies, active: () => boolean, items: FeaturedItem[], name: string): FeaturedItem[] => {
    if (!active()) return [];
    items.forEach(item => { deps.userState.accept(item); });
    return label(items, name);
};

const selectFeatured = (deps: FeaturedDependencies, source: string, list: FeaturedItem[], count: number, history: HistoryEntry[]): FeaturedItem[] =>
    deps.history.select(source === 'auto' ? list : deps.history.prioritize(list, history), count, ['auto', 'latest', 'random'].includes(source));

const retired = (ok: () => boolean, value: unknown): boolean => value !== null && !ok();

const fallbackQuery = (base: FeaturedQuery, source: string): FeaturedQuery =>
    Object.assign({}, base, { IncludeItemTypes: 'Movie,Series', SortBy: 'Random' }, source === 'random' ? { IsPlayed: false } : {});

/**
 * Bind Featured selection to the runtime's current Data receiver.
 * @param deps The current Featured dependencies.
 * @returns The live Featured loader.
 */
export function createFeaturedLoader(deps: FeaturedDependencies) {
    return async function hero(this: FeaturedOwner, override?: string | null, current?: CurrentRender, signal?: AbortSignal): Promise<FeaturedItem[]> {
        const scope = this.scope(), uid = scope.uid;
        const source = String(override || deps.prefs.values?.hero || deps.config.heroSource || 'random').toLowerCase();
        const active = () => deps.sessionLifetime.isActive(scope) && !signal?.aborted && (!current || current());
        if (!current || source === 'collection') await waitForSession(deps.visibility.ready(), signal);
        if (!active()) return [];
        const history = deps.history.read(uid), count = deps.config.heroCount || 7;
        const base = { Recursive: true, ImageTypes: 'Backdrop', Fields: deps.fields + ',ProviderIds,MediaSources', Limit: count * 3 };
        let list: FeaturedItem[] = [];
        const name = source === 'collection' ? (deps.config.heroCollection || '').trim() : '';
        const read = (params: FeaturedQuery) => this.items(params, undefined, signal);
        const candidate = featuredQuery(read, source, base, count, deps);
        // Keep the collection's three awaits here so history is checked in the same turn.
        const sets = name ? await this.query({ IncludeItemTypes: 'BoxSet', Recursive: true, SearchTerm: name, Limit: 10 }, null, false, signal) : null;
        if (retired(active, sets)) return [];
        const match = pickCollection(sets, name);
        const members = match ? await this.query(Object.assign({}, base, { ParentId: match.Id, SortBy: 'Random' }), null, true, signal) : null;
        if (retired(active, members)) return [];
        if (match && members) list = acceptCollection(deps, active, await waitForSession(deps.visibility.verified(members, scope), signal), match.Name);
        if (candidate) list = labelSource(candidate, await candidate.pending, count, history, deps);
        if (!active()) return [];
        let usable = selectFeatured(deps, source, list, count, history);
        if (!usable.length && source === 'favorites') return this.hero('auto', current, signal);
        if (!usable.length) usable = deps.history.select(label(await read(fallbackQuery(base, source)), 'Featured'), count);
        if (!active()) return [];
        deps.history.record(uid, usable);
        return usable;
    };
}
