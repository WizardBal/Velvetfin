'use strict';

const DEFAULT_TRAILER = Object.freeze({
    Id: 'trailer-1',
    Name: 'Movie 0 - Official Trailer',
    Type: 'Trailer',
    MediaType: 'Video',
    ServerId: 'server',
    RunTimeTicks: 1500000000
});

/**
 * Return a shallow copy of an item carrying a synthetic local trailer count.
 * @param {Record<string, unknown>} item Source Jellyfin item DTO.
 * @param {readonly Record<string, unknown>[]} [trailers] Synthetic trailer DTOs.
 * @returns {Record<string, unknown>} Cloned item DTO with LocalTrailerCount.
 */
function withLocalTrailer(item, trailers = [DEFAULT_TRAILER]) {
    return { ...item, LocalTrailerCount: trailers.length };
}

/**
 * Build a `response(route, query)` handler for `tools/dom_runtime.cjs` that serves
 * `/Users/{uid}/Items/{id}/LocalTrailers` from an explicit per-item map and records reads.
 * @param {Record<string, unknown> | Map<string, unknown>} map Map of item ID -> trailer DTOs or handler function.
 * @returns {((route: string, query: URLSearchParams) => unknown) & { calls: { route: string; uid: string; itemId: string }[] }}
 */
function localTrailerResponse(map) {
    const table = map instanceof Map ? map : new Map(Object.entries(map || {}));
    const calls = [];
    const handler = route => {
        const match = /^Users\/([^/]+)\/Items\/([^/]+)\/LocalTrailers$/i.exec(route);
        if (!match) return undefined;
        const uid = decodeURIComponent(match[1]);
        const itemId = decodeURIComponent(match[2]);
        calls.push({ route, uid, itemId });
        if (!table.has(itemId)) return [];
        const entry = table.get(itemId);
        return typeof entry === 'function' ? entry(uid, itemId) : entry;
    };
    handler.calls = calls;
    return handler;
}

module.exports = { DEFAULT_TRAILER, withLocalTrailer, localTrailerResponse };
