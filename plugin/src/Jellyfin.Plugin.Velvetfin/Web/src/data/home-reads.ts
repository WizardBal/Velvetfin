import { createDeferredJob } from '../core/scheduler';
import { createViewLifetime, requireCurrentSession, StaleSessionError, waitForSession, type SessionLifetime } from '../session/lifetime';
import { isRetiringClient, type NativeItemQuery, type NativeJsonClient } from '../session/native-client';
import { sameScope, type ActorScope } from '../storage/scope';
import { FIELDS } from './item-fields';

interface Query { operation: string; parameters: Record<string, string> }
interface Pending {
    query: Query;
    url: string;
    signal?: AbortSignal;
    resolve(value: unknown): void;
    reject(reason: unknown): void;
}
interface BatchOwner {
    scope: ActorScope;
    client: NativeJsonClient;
    token: unknown;
    signal: AbortSignal;
    currentScope(): ActorScope;
    queue: Pending[];
    wakeup?: ReturnType<typeof createDeferredJob>;
    cancelQueued: () => void;
    retire(): void;
    transports: Set<AbortController>;
    retired: boolean;
    active: boolean;
    unavailable: boolean;
}
interface ReadResult { status: number; body?: { Items?: unknown } }

const itemFields = new Set((FIELDS + ',ProviderIds,SeriesId,SeriesName,Studios,Tags').toLowerCase().split(','));
const common = ['fields', 'limit', 'startindex', 'enabletotalrecordcount', 'enableimagetypes', 'imagetypelimit'];
const operations = new Map([
    ['UserViews', new Set<string>()],
    ['Items', new Set([...common, 'isplayed', 'enableimages', 'recursive', 'mincommunityrating', 'parentid', 'enableuserdata',
        'maxpremieredate', 'isfavorite', 'includeitemtypes', 'sortorder', 'sortby', 'genreids', 'minpremieredate', 'imagetypes', 'years', 'filters', 'tags'])],
    ['UserItems/Resume', new Set([...common, 'mediatypes'])],
    ['Shows/NextUp', new Set([...common, 'nextupdatecutoff', 'enableresumable', 'enablerewatching'])],
    ['Genres', new Set([...common, 'parentid', 'includeitemtypes', 'recursive', 'sortby', 'enableimages'])]
]);

const permittedRoute = () => {
    const [path, search] = location.hash.split('?');
    if (path !== '#/home') return false;
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    return !params.has('mq') && (tab === null || tab === '0');
};

const supportsParameter = (operation: string, key: string, value: string, allowed: Set<string>) => {
    if (!allowed.has(key) || value.length > 512) return false;
    if (key === 'fields') {
        const fields = value.toLowerCase().split(',');
        if (operation === 'Genres') return fields.every(field => field === 'itemcounts');
        // Keep the above-fold Featured query out of the row queue.
        return !fields.includes('providerids') && fields.every(field => itemFields.has(field));
    }
    if (key === 'includeitemtypes') return value.toLowerCase() !== 'boxset';
    if (key === 'limit') {
        const max = operation === 'Genres' ? 100000 : 500;
        return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max;
    }
    return true;
};

const batchQuery = (operation: string, url: string): Query | null => {
    const allowed = operations.get(operation)!;
    // Use the native client's serialization for dates, booleans and lists.
    const native = new URL(url, location.href).searchParams;
    const parameters: Query['parameters'] = {};
    let hasLimit = false;
    for (const [key, value] of native) {
        const lower = key.toLowerCase();
        if (lower === 'userid') continue;
        if (!supportsParameter(operation, lower, value, allowed)) return null;
        hasLimit ||= lower === 'limit';
        Object.defineProperty(parameters, key, { value, enumerable: true, configurable: true });
    }
    return operation === 'UserViews' || hasLimit ? { operation, parameters } : null;
};

const usable = (batch: BatchOwner, read: Pending) => {
    const current = !batch.retired && !batch.signal.aborted && sameScope(batch.scope, batch.currentScope()) &&
        !isRetiringClient(batch.client) && batch.client.accessToken?.() === batch.token;
    if (current && !read.signal?.aborted) return true;
    read.reject(new StaleSessionError());
    return false;
};

const readTransport = async (batch: BatchOwner, request: () => unknown) => {
    const lifetime = createViewLifetime(batch.signal);
    batch.transports.add(lifetime);
    try {
        requireCurrentSession(lifetime.signal);
        // Jellyfin Web already needs native promises for data requests.
        return await waitForSession(Promise.resolve(request()), lifetime.signal);
    } finally {
        batch.transports.delete(lifetime);
        lifetime.abort();
    }
};

const direct = async (batch: BatchOwner, read: Pending) => {
    if (!usable(batch, read)) return;
    try {
        const result = await readTransport(batch, () => batch.client.getJSON(read.url));
        if (usable(batch, read)) read.resolve(result);
    } catch (error) {
        if (usable(batch, read)) read.reject(error);
    }
};

const readResults = (value: unknown, length: number): value is ReadResult[] =>
    Array.isArray(value) && value.length === length && value.every((result: ReadResult | null) =>
        result && Number.isInteger(result.status) && (result.status !== 200 || Array.isArray(result.body?.Items)));

const settle = (batch: BatchOwner, reads: Pending[], results: ReadResult[]) => {
    const ordered = results.values();
    for (const read of reads) {
        const result = ordered.next().value as ReadResult;
        if (!usable(batch, read)) continue;
        if (result.status === 200) read.resolve(result.body);
        else read.reject(Object.assign(new Error('Home read failed'), { status: result.status }));
    }
};

const dispatch = async (batch: BatchOwner, reads: Pending[]) => {
    try {
        const results = await readTransport(batch, () => batch.client.ajax!({ type: 'POST', url: batch.client.getUrl('Velvetfin/HomeReads'),
            contentType: 'application/json', dataType: 'json', data: JSON.stringify(reads.map(read => read.query)) }));
        if (!readResults(results, reads.length)) throw new Error('Invalid authenticated Home read response');
        settle(batch, reads, results);
    } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (batch.retired || batch.signal.aborted || status === 401 || status === 403) {
            for (const read of reads) if (usable(batch, read)) read.reject(error);
            return;
        }
        batch.unavailable = true;
        for (const read of reads) void direct(batch, read);
    }
};

const releaseWakeup = (batch: BatchOwner) => {
    batch.wakeup?.finish();
    batch.wakeup = undefined;
    batch.signal.removeEventListener('abort', batch.cancelQueued);
};

const schedule = (batch: BatchOwner, libraryListFirst = false) => {
    const wakeup = batch.wakeup;
    if (batch.active || !wakeup) return;
    const flush = () => {
        const reads: Pending[] = [];
        let scanned = 0;
        for (const read of batch.queue) {
            scanned++;
            if (usable(batch, read)) reads.push(read);
            if (reads.length === 8) break;
        }
        batch.queue.splice(0, scanned);
        if (!batch.queue.length) releaseWakeup(batch);
        if (batch.unavailable || reads.length === 0 || !permittedRoute()) {
            for (const read of reads) void direct(batch, read);
            schedule(batch);
            return;
        }
        batch.active = true;
        void dispatch(batch, reads).finally(() => { batch.active = false; schedule(batch); });
    };
    if (libraryListFirst) {
        // Rows wait on this list. Let callers in this turn join without a timer delay.
        void Promise.resolve().then(() => { if (batch.wakeup === wakeup) flush(); });
    } else wakeup.schedule(0, flush);
};

const createBatchOwner = (scope: ActorScope, client: NativeJsonClient, token: unknown, signal: AbortSignal,
    currentScope: () => ActorScope): BatchOwner => {
    const batch: BatchOwner = {
        scope, client, token, signal, currentScope, queue: [], transports: new Set(),
        active: false, unavailable: false, retired: false,
        retire: () => {
            batch.retired = true;
            batch.cancelQueued();
            for (const transport of batch.transports) transport.abort();
        },
        cancelQueued: () => {
            releaseWakeup(batch);
            for (const read of batch.queue.splice(0)) read.reject(new StaleSessionError());
        }
    };
    return batch;
};

/**
 * Combine nearby Home reads within one authenticated Jellyfin account and session.
 * @param currentScope The current native user, server and client.
 * @param advertised Whether this server and account have Home batching enabled.
 * @param lifetime The runtime's native account lifetime.
 * @returns A scoped transport that lets unsupported reads use the normal native GET.
 */
export function createHomeReads(currentScope: () => ActorScope, advertised: () => boolean, lifetime: SessionLifetime) {
    let owner: BatchOwner | undefined;
    return (scope: ActorScope, path: string, params: NativeItemQuery | undefined, signal?: AbortSignal): Promise<unknown> | null => {
        requireCurrentSession(signal);
        if (!advertised() || !permittedRoute() || !scope.uid || params?.userId !== scope.uid || !operations.has(path)) return null;
        const client = scope.client as NativeJsonClient, token = client.accessToken?.();
        if (typeof client.ajax !== 'function' || !token) return null;
        const url = client.getUrl(path, params), query = batchQuery(path, url);
        if (!query) return null;
        const session = lifetime.adopt(scope);
        if (!owner || owner.signal !== session.signal || owner.token !== token) {
            owner?.retire();
            owner = createBatchOwner(scope, client, token, session.signal, currentScope);
        }
        const batch = owner;
        if (batch.unavailable) return null;
        // Jellyfin Web already uses native promises for item reads.
        return new Promise((resolve, reject) => {
            batch.queue.push({ query, url, signal, resolve, reject });
            if (!batch.wakeup) {
                batch.wakeup = createDeferredJob();
                batch.signal.addEventListener('abort', batch.cancelQueued, { once: true });
                schedule(batch, query.operation === 'UserViews');
            }
        });
    };
}
