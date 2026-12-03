interface CacheOwner { Id: string; UserId: string }
interface BootCacheRecord { version?: unknown; serverId?: unknown; userId?: unknown }
interface BootCacheValues { theme?: unknown; home?: unknown; libsHidden?: unknown; look?: unknown }

/**
 * Validate the saved record for early theme authorization or native Home masking.
 * @param cache The server-scoped saved record.
 * @param owner The matching native credential.
 * @param values The record's saved preferences.
 * @param policy Which first-paint decision is being made.
 * @returns Whether the cache can supply the requested decision.
 */
export function validBootCache(cache: unknown, owner: CacheOwner, values: unknown, policy: 'theme' | 'home'): values is BootCacheValues {
    if (!cache || Array.isArray(cache)) return false;
    const { version, serverId, userId } = cache as BootCacheRecord;
    if (version !== 1 || serverId !== owner.Id || userId !== owner.UserId) return false;
    if (!values || typeof values !== 'object' || Array.isArray(values)) return false;
    const { theme, home, libsHidden } = values as BootCacheValues;
    if (policy === 'theme' ? theme !== 'on' && theme !== 'off' : home !== 'on') return false;
    return Object.prototype.hasOwnProperty.call(values, 'libsHidden') &&
        (libsHidden === null || (Array.isArray(libsHidden) && libsHidden.every((id: unknown) => typeof id === 'string')));
}
