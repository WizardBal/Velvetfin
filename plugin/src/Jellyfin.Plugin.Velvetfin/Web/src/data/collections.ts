/**
 * Shuffle a copy of a list, optionally using the current deterministic seed.
 * @param list - The input list.
 * @param seed - The optional deterministic seed.
 * @returns A shuffled copy.
 */
export function shuffle<T>(list: T[], seed?: number): T[] {
    const out = list.slice();
    let s = (seed as number) >>> 0 || 1;
    const rnd = seed === undefined ? Math.random : function () {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        // Both indices are bounded integers into this local array copy.
        // eslint-disable-next-line security/detect-object-injection
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * Keep the first item with each truthy key, in input order.
 * @param list - The input list.
 * @param key - A function selecting the identity key.
 * @returns The retained items.
 */
export function uniqueBy<T, K>(list: T[], key: (item: T) => K): T[] {
    const seen = new Set<K>();
    return list.filter(function (x) {
        const k = key(x);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}

/**
 * Normalize a Jellyfin identifier for case-insensitive comparisons.
 * @param id - The identifier.
 * @returns The normalized identifier.
 */
export function norm(id: string | number | boolean | null | undefined): string {
    return String(id || '').replace(/-/g, '').toLowerCase();
}
