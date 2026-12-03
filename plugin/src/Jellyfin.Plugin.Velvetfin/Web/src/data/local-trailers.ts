import { waitForView, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

/** Item DTO subset needed to dispatch local trailer playback via native Jellyfin actions. */
export interface LocalTrailerItem {
    Id: string;
    Name?: string;
    ServerId?: string;
    Type?: string;
    MediaType?: string;
    IsFolder?: boolean;
}

interface TrailerCandidateItem {
    Id?: string | number | boolean | null;
    LocalTrailerCount?: number | null;
}

interface TrailerClient {
    getLocalTrailers?(userId: unknown, itemId: string): Promise<unknown>;
    getUrl?(path: string): string;
    getJSON?(url: string): unknown;
}

interface TrailerActorCache {
    client: unknown;
    uid: unknown;
    server: unknown;
    entries: Map<string, Promise<LocalTrailerItem | null>>;
}

const MAX_TRAILER_CACHE = 100;
let actorCache: TrailerActorCache | null = null;

const getActorEntries = (scope: ActorScope): Map<string, Promise<LocalTrailerItem | null>> => {
    if (!actorCache || actorCache.client !== scope.client || actorCache.uid !== scope.uid || actorCache.server !== scope.server) {
        actorCache = { client: scope.client, uid: scope.uid, server: scope.server, entries: new Map() };
    }
    return actorCache.entries;
};

const rememberEntry = (entries: Map<string, Promise<LocalTrailerItem | null>>, key: string, value: Promise<LocalTrailerItem | null>): void => {
    entries.delete(key);
    entries.set(key, value);
    if (entries.size > MAX_TRAILER_CACHE) entries.delete(entries.keys().next().value!);
};

const pickFirstLocalTrailer = (payload: unknown): LocalTrailerItem | null => {
    const rows = payload && typeof (payload as readonly unknown[]).find === 'function'
        ? payload as readonly (LocalTrailerItem | null | undefined)[]
        : null;
    const match = rows?.find(entry => typeof entry?.Id === 'string' && entry.Id.length > 0);
    return match ?? null;
};

const fetchLocalTrailers = (client: TrailerClient, uid: unknown, itemId: string): Promise<unknown> | null => {
    if (typeof client.getLocalTrailers === 'function') return Promise.resolve(client.getLocalTrailers(uid, itemId));
    if (typeof client.getJSON !== 'function' || typeof client.getUrl !== 'function') return null;
    if (typeof uid !== 'string' && typeof uid !== 'number') return null;
    const url = client.getUrl('Users/' + encodeURIComponent(String(uid)) + '/Items/' + encodeURIComponent(itemId) + '/LocalTrailers');
    return Promise.resolve(client.getJSON(url));
};

/**
 * Determine whether Jellyfin reports at least one local trailer for this item.
 * @param item Jellyfin item metadata.
 * @returns True when `LocalTrailerCount` is a positive number.
 */
export function hasLocalTrailers(item: { LocalTrailerCount?: number | null } | null | undefined): boolean {
    return typeof item?.LocalTrailerCount === 'number' && item.LocalTrailerCount > 0;
}

/**
 * Fetch the first local trailer stored on the user's Jellyfin server for an item, cached per actor.
 * Remote trailers are intentionally ignored so Velvetfin makes zero external requests.
 * @param item Source item metadata.
 * @param scope Active user and client scope.
 * @param sessionLifetime Shared session validity checker.
 * @param signal Optional view or slide abort signal.
 * @returns First local trailer item, or null when unavailable or aborted.
 */
export function loadLocalTrailer(
    item: TrailerCandidateItem | null | undefined,
    scope: ActorScope,
    sessionLifetime: SessionLifetime,
    signal?: AbortSignal
): Promise<LocalTrailerItem | null> {
    const itemId = typeof item?.Id === 'string' ? item.Id : '';
    if (!itemId || !hasLocalTrailers(item) || !scope.uid || !scope.client || signal?.aborted || !sessionLifetime.isActive(scope)) {
        return Promise.resolve(null);
    }
    const entries = getActorEntries(scope);
    let pending = entries.get(itemId);
    if (!pending) {
        const request = fetchLocalTrailers(scope.client, scope.uid, itemId);
        if (!request) return Promise.resolve(null);
        const created = request.then(pickFirstLocalTrailer).catch((err: unknown) => {
            if (entries.get(itemId) === created) entries.delete(itemId);
            console.debug('[Velvetfin] local trailers unavailable', err);
            return null;
        });
        pending = created;
        rememberEntry(entries, itemId, pending);
    }
    const watched = signal ? waitForView(pending, signal) : pending;
    return watched.then(
        found => (!signal?.aborted && sessionLifetime.isActive(scope) ? (found ?? null) : null),
        () => null
    );
}
