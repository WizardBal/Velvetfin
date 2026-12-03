import { norm } from '../data/collections';
import type { ItemsEnvelope } from '../data/item-request';
import { isLoginRoute } from '../router/hash';
import { createViewLifetime, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

export interface LibraryView { Id: string; Name?: string | null; CollectionType?: string }
interface ViewRequest extends ActorScope { generation: number; lifetime: AbortController; promise?: Promise<LibraryView[]> }

interface ViewOwner {
    views: LibraryView[] | null;
    viewsAt: number;
    viewsFor: ActorScope['uid'];
    viewsOwner: ActorScope['client'];
    viewsServer: ActorScope['server'];
    viewsGeneration: number;
    viewsLoading: ViewRequest | null;
    hidden(): string[];
    getViews(): Promise<LibraryView[]>;
    feedViews(): Promise<LibraryView[]>;
}

type ViewSnapshot = Pick<ViewOwner, 'views' | 'viewsAt' | 'viewsFor' | 'viewsOwner' | 'viewsServer'>;

interface ViewDependencies {
    prefs: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    getJSON(path: 'UserViews', params: { userId: ActorScope['uid'] }, signal?: AbortSignal): Promise<ItemsEnvelope>;
    clearEmptyParents(): void;
    onViewsPublished(scope: ActorScope, generation: number): void;
}

const VIEW_LIFETIME = 5 * 60000;
const feedTypes = ['movies', 'tvshows', 'homevideos', 'musicvideos', 'mixed'];

const matchingViewActor = (scope: ActorScope, uid: unknown, client: unknown, server: unknown): boolean =>
    scope.uid === uid && scope.client === client && scope.server === server;

/**
 * Reuse a library list only within its original owner's five-minute window.
 * @param snapshot The current library list and its publication time.
 * @param scope The actor that needs the list.
 * @returns Whether the list can be used without another native read.
 */
export function hasFreshLibraryViews(snapshot: ViewSnapshot, scope: ActorScope): snapshot is ViewSnapshot & { views: LibraryView[] } {
    const age = Date.now() - snapshot.viewsAt;
    return Boolean(snapshot.views && snapshot.viewsAt > 0 && age >= 0 && age < VIEW_LIFETIME &&
        matchingViewActor(scope, snapshot.viewsFor, snapshot.viewsOwner, snapshot.viewsServer));
}

/**
 * Publish the native list only for its original owner and generation.
 * @param owner The live visibility controller.
 * @param scope The captured preference owner.
 * @param request The pending native request.
 * @param response The native views response.
 * @param deps The existing preference and data collaborators.
 * @returns The retained views or the replacement generation's pending list.
 */
function publishLibraryViews(owner: ViewOwner, scope: ActorScope, request: ViewRequest, response: ItemsEnvelope | null,
    deps: ViewDependencies): LibraryView[] | Promise<LibraryView[]> {
    if (owner.viewsLoading !== request || request.lifetime.signal.aborted || !deps.sessionLifetime.isActive(scope) || !response) return [];
    // A LibraryChanged notification requires a new native read before publishing.
    if (request.generation !== owner.viewsGeneration) {
        owner.viewsLoading = null;
        return owner.getViews();
    }
    deps.clearEmptyParents();
    owner.viewsAt = Date.now();
    // Membership scanners retain the exact list while a routine refresh agrees.
    if (!owner.views || JSON.stringify(owner.views) !== JSON.stringify(response.Items)) owner.views = response.Items as LibraryView[];
    owner.viewsFor = request.uid;
    owner.viewsOwner = request.client;
    owner.viewsServer = request.server;
    deps.onViewsPublished(scope, request.generation);
    return owner.views;
}

/**
 * Share a live UserViews read without crossing user, client or server identity.
 * @param owner The live visibility controller.
 * @param deps The existing native read and actor collaborators.
 * @returns The cached or in-flight views for the current owner.
 */
function getLibraryViews(owner: ViewOwner, deps: ViewDependencies): Promise<LibraryView[]> {
    const scope = deps.prefs.scope(), { uid, client, server } = scope;
    if (!client || !uid || isLoginRoute(location.hash)) return Promise.resolve([]);
    if (hasFreshLibraryViews(owner, scope)) return Promise.resolve(owner.views);
    const pending = owner.viewsLoading;
    const session = deps.sessionLifetime.adopt(scope);
    if (pending && !pending.lifetime.signal.aborted && matchingViewActor(pending, uid, client, server)) return pending.promise!;
    pending?.lifetime.abort();
    const lifetime = createViewLifetime(session.signal), { signal } = lifetime;
    const request: ViewRequest = { uid, client, server, lifetime, generation: owner.viewsGeneration };
    // Defer transport until the captured owner can be rechecked, as in the original Promise chain.
    const promise = Promise.resolve().then(() => {
        if (signal.aborted || !deps.sessionLifetime.isActive(scope)) return null;
        return deps.getJSON('UserViews', { userId: uid }, signal);
    }).then(response => publishLibraryViews(owner, scope, request, response, deps)).catch(error => {
        if (signal.aborted) return [];
        throw error;
    }).finally(() => {
        lifetime.abort();
        if (owner.viewsLoading === request) owner.viewsLoading = null;
    });
    request.promise = promise;
    owner.viewsLoading = request;
    return promise;
}

const acceptsType = (view: LibraryView, types: string): boolean => {
    switch (view.CollectionType) {
        case 'mixed':
        case 'homevideos': return true;
        case 'movies': return types.indexOf('Movie') !== -1 || !types;
        case 'tvshows': return types.indexOf('Series') !== -1 || types.indexOf('Episode') !== -1 || !types;
        case 'musicvideos': return types.indexOf('MusicVideo') !== -1 || !types;
        default: return !view.CollectionType;
    }
};

/**
 * Bind view reads and type filtering to the existing visibility controller.
 * @param deps The live request, preference and data dependencies.
 * @returns The methods installed on the visibility controller.
 */
export function createLibraryViews(deps: ViewDependencies) {
    return {
        getViews(this: ViewOwner) { return getLibraryViews(this, deps); },
        async feedViews(this: ViewOwner) {
            const scope = deps.prefs.scope(), views = await this.getViews();
            if (!deps.sessionLifetime.isActive(scope)) return [];
            return views.filter(view => !view.CollectionType || feedTypes.indexOf(view.CollectionType) !== -1);
        },
        async visibleLibsFor(this: ViewOwner, types?: string | null) {
            const scope = deps.prefs.scope();
            const views = await this.feedViews();
            if (!deps.sessionLifetime.isActive(scope)) return [];
            const hidden = this.hidden(), requested = String(types || '');
            return views.filter(view => hidden.indexOf(norm(view.Id)) === -1 && acceptsType(view, requested));
        }
    };
}
