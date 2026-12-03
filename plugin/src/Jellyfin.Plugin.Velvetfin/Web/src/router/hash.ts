/** Hash-route path and parsed query. */
export interface HashParts {
    path: string;
    params: URLSearchParams;
}

/** Browse route methods use the owning object's current parser. */
export interface HashRouteOwner {
    hashParts(): HashParts | null;
}

/**
 * Identify the native sign-in route even when Jellyfin adds a return query.
 * @param hash Jellyfin's current location hash.
 * @returns Whether the route is native Login.
 */
export function isLoginRoute(hash: string): boolean {
    return hash.split('?')[0] === '#/login';
}

/**
 * Parse a Jellyfin hash route.
 * @param hash - Browser hash, or an empty string.
 * @param makeParams - Browser query parser supplied by the caller.
 * @returns The path and query, or null for a non-route hash.
 */
export function hashParts(hash: string, makeParams: (query: string) => URLSearchParams): HashParts | null {
    if (hash.indexOf('#/') !== 0) return null;
    const q = hash.indexOf('?');
    return { path: q === -1 ? hash : hash.slice(0, q), params: makeParams(q === -1 ? '' : hash.slice(q + 1)) };
}

/**
 * Read the current feed key from the owner's parser.
 * @returns The feed key, or null when it is missing or empty.
 */
export function urlKey(this: HashRouteOwner): string | null {
    const parts = this.hashParts();
    return (parts && parts.params.get('mq')) || null;
}

/**
 * Set or remove the feed key while keeping unrelated route and history state.
 * @param key - Feed key, or null to remove it.
 * @param push - Whether to push a history entry instead of replacing it.
 * @returns Whether the history update succeeded.
 */
export function setUrl(this: HashRouteOwner, key: string | null, push: boolean): boolean {
    const parts = this.hashParts();
    if (!parts) return false;
    if (key) parts.params.set('mq', key);
    else parts.params.delete('mq');
    const query = parts.params.toString();
    const prev: unknown = history.state;
    const state = Object.assign({}, prev && typeof prev === 'object' ? prev : {}) as Record<string, unknown>;
    if (key) state.mqBrowse = key;
    else delete state.mqBrowse;
    try {
        const url = location.pathname + location.search + parts.path + (query ? '?' + query : '');
        if (push) history.pushState(state, '', url);
        else history.replaceState(state, '', url);
        return true;
    } catch {
        return false;
    }
}
