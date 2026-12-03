import { norm, shuffle } from './collections';
import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

type DateField = 'DateLastMediaAdded' | 'DateCreated' | 'PremiereDate';
interface MergedItem extends Partial<Record<DateField, string | null>> {
    Id?: string;
    CommunityRating?: number;
    SortName?: string;
    Name?: string;
}
interface LibraryView { Id?: string; CollectionType?: string }
interface ParentQuery { IncludeItemTypes?: string | null; Ids?: unknown }
interface CountResult { Items?: unknown; TotalRecordCount?: unknown }
interface EmptyParentProof {
    scope: ActorScope;
    parent: string;
    view: LibraryView;
    views: LibraryView[];
    viewsAt: number;
    hidden: string;
    at: number;
    promise: Promise<boolean> | null;
}
interface QueryPolicyOwner {
    emptyParents: Map<string, EmptyParentProof>;
}
interface QueryPolicyDependencies {
    visibility: { views: LibraryView[] | null; viewsAt: number; hidden(): string[] };
    userState: { read(item: MergedItem): { LastPlayedDate?: string | null } };
    sessionLifetime: SessionLifetime;
    getJSON(path: 'Items', params: Record<string, unknown>, signal?: AbortSignal): Promise<CountResult | null>;
}

const EMPTY_PARENT_LIFETIME = 5 * 60000;
const itemTypes = ['Movie', 'Series', 'Episode', 'Video', 'MusicVideo'];
const mixedLibraryTypes = ['mixed', 'homevideos'];

const newestFirst = (field: DateField) => (left: MergedItem, right: MergedItem): number =>
    String(Reflect.get<MergedItem, DateField>(right, field) || '').localeCompare(String(Reflect.get<MergedItem, DateField>(left, field) || ''));

const nameOrder = (left: MergedItem, right: MergedItem): number =>
    String(left.SortName || left.Name || '').localeCompare(String(right.SortName || right.Name || ''));

const ratingOrder = (left: MergedItem, right: MergedItem): number => (right.CommunityRating || 0) - (left.CommunityRating || 0);

/**
 * Rank the merged native results with their existing first-matching sort rule.
 * @param list The retained items.
 * @param sortBy The native sort value.
 * @param userState The live actor's user-data reader.
 * @returns The sorted original list or a shuffled copy.
 */
function rankMerged<Item extends MergedItem>(list: Item[], sortBy: unknown, userState: QueryPolicyDependencies['userState']): Item[] {
    const sort = String((sortBy as string) || '');
    if (sort.indexOf('Random') !== -1) return shuffle(list);
    if (sort.indexOf('DateLastContentAdded') !== -1) return list.sort(newestFirst('DateLastMediaAdded'));
    if (sort.indexOf('DateCreated') !== -1) return list.sort(newestFirst('DateCreated'));
    if (sort.indexOf('PremiereDate') !== -1) return list.sort(newestFirst('PremiereDate'));
    if (sort.indexOf('DatePlayed') !== -1) return list.sort((left, right) =>
        String(userState.read(right).LastPlayedDate || '').localeCompare(String(userState.read(left).LastPlayedDate || '')));
    if (sort.indexOf('CommunityRating') !== -1) return list.sort(ratingOrder);
    if (sort.indexOf('SortName') !== -1) return list.sort(nameOrder);
    return list;
}

/**
 * Request one count proof for all item types supported by this mixed library.
 * @param scope The original actor.
 * @param parent The exact native library ID.
 * @param current Whether this proof still owns the shared slot.
 * @param deps The native query dependency.
 * @returns Whether a still-owned native response confirms zero items.
 */
async function readEmptyParent(scope: ActorScope, parent: string, current: () => boolean, deps: QueryPolicyDependencies): Promise<boolean> {
    const { signal } = deps.sessionLifetime.adopt(scope);
    try {
        const result = await deps.getJSON('Items', {
            userId: scope.uid, ParentId: parent, Recursive: true, IncludeItemTypes: itemTypes.join(','),
            StartIndex: 0, Limit: 1, Fields: '', EnableImages: false, EnableUserData: false, EnableTotalRecordCount: true
        }, signal);
        return current() && !!result && Array.isArray(result.Items) && result.Items.length === 0 &&
            Number.isSafeInteger(result.TotalRecordCount) && result.TotalRecordCount === 0;
    } catch { return false; }
}

/**
 * Share a complete zero-count proof only within its live actor and view list.
 * @param owner The live Data receiver.
 * @param view The native library descriptor.
 * @param params The caller's item types and selection.
 * @param scope The original query actor.
 * @param deps The current visibility and native query dependencies.
 * @returns Whether the parent can be skipped for this read.
 */
async function emptyParent(owner: QueryPolicyOwner, view: LibraryView | null | undefined, params: ParentQuery,
    scope: ActorScope, deps: QueryPolicyDependencies): Promise<boolean> {
    if (!view || typeof view.Id !== 'string' || !view.Id.trim()) return false;
    const types = String(params.IncludeItemTypes || '').split(',');
    if (params.Ids || !types.every(type => itemTypes.indexOf(type) !== -1) ||
        (view.CollectionType && mixedLibraryTypes.indexOf(view.CollectionType) === -1)) return false;
    const { visibility, sessionLifetime } = deps;
    const views = visibility.views, viewsAt = visibility.viewsAt, parent = view.Id;
    const hidden = visibility.hidden().join(','), now = Date.now(), key = norm(parent);
    if (!sessionLifetime.isActive(scope) || !views || views.indexOf(view) === -1 || !viewsAt || hidden.split(',').indexOf(key) !== -1) return false;
    const valid = (entry: EmptyParentProof): boolean =>
        owner.emptyParents.get(key) === entry && sessionLifetime.isActive(entry.scope) && visibility.views === entry.views &&
        visibility.viewsAt === entry.viewsAt && entry.viewsAt > 0 && entry.view === view && views.indexOf(view) !== -1 &&
        entry.parent === view.Id && visibility.hidden().join(',') === entry.hidden &&
        Date.now() >= entry.at && Date.now() - entry.at < EMPTY_PARENT_LIFETIME;
    const existing = owner.emptyParents.get(key);
    if (existing && valid(existing)) {
        const empty = await existing.promise;
        return valid(existing) && empty!;
    }
    const entry: EmptyParentProof = { scope, parent, view, views, viewsAt, hidden, at: now, promise: null };
    owner.emptyParents.set(key, entry);
    entry.promise = readEmptyParent(scope, parent, () => valid(entry), deps);
    return entry.promise;
}

/**
 * Bind mixed-library query policy to the current browser runtime.
 * @param deps The live query policy dependencies.
 * @returns The Data sorting and zero-count policy methods.
 */
export function createQueryPolicy(deps: QueryPolicyDependencies) {
    return {
        sortMerged<Item extends MergedItem>(list: Item[], sortBy: unknown) { return rankMerged(list, sortBy, deps.userState); },
        emptyParent(this: QueryPolicyOwner, view: LibraryView | null | undefined, params: ParentQuery, scope: ActorScope) {
            return emptyParent(this, view, params, scope, deps);
        }
    };
}
