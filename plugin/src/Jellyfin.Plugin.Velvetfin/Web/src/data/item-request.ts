import { requireCurrentSession, StaleSessionError, waitForView } from '../session/lifetime';
import { isRetiringClient, type NativeItemQuery, type NativeJsonClient } from '../session/native-client';
import { sameScope, type ActorScope } from '../storage/scope';

interface StateOwner<Token> {
    begin(scope: ActorScope): Token;
    isCurrentRevision(token: Token): boolean;
}
interface NativeItemsResponse {
    Items?: unknown;
    TotalRecordCount?: unknown;
    StartIndex?: unknown;
}
export type ItemsEnvelope = NativeItemsResponse & { Items: unknown[] };

const requestStamp = Symbol('userStateRequest');

/**
 * Read the request token carried by an item or a shallow copy.
 * @param item The native item.
 * @returns Its request token, if it has one.
 */
export function stateRequest(item: object): unknown { return Reflect.get(item, requestStamp); }

/**
 * Keep request provenance across the existing shallow item copies.
 * @param item The native item.
 * @param token The originating request token.
 */
export function stampState(item: object, token: unknown): void {
    Object.defineProperty(item, requestStamp, { value: token, writable: true, enumerable: true, configurable: true });
}

/**
 * Read a native item envelope and stamp each object with its request ownership.
 * @param data The live actor owner.
 * @param userState A late reader for the current user-state owner.
 * @param resolve Assimilate the native result or thenable.
 * @param homeRead The scoped Home transport, when available.
 * @returns The shared reader for Data and Visibility.
 */
export function createItemReader<Token>(data: () => { scope(): ActorScope }, userState: () => StateOwner<Token>, resolve: (result: unknown) => Promise<unknown>,
    homeRead: (scope: ActorScope, path: string, params: NativeItemQuery | undefined, signal?: AbortSignal) => Promise<unknown> | null) {
    const serialReads = new WeakMap<NativeJsonClient, Map<string, { token: unknown; finished: Promise<void> }>>();
    const readInOrder = (scope: ActorScope, url: string, signal: AbortSignal | undefined, beforeRead: () => void): Promise<unknown> => {
        const client = scope.client as NativeJsonClient, token = client.accessToken?.();
        let reads = serialReads.get(client);
        if (!reads) { reads = new Map(); serialReads.set(client, reads); }
        const pending = reads;
        const authorized = () => !isRetiringClient(client) && client.accessToken?.() === token;
        const start = async (): Promise<unknown> => {
            requireCurrentSession(signal);
            if (!sameScope(scope, data().scope())) return { Items: [] };
            if (!authorized()) throw new StaleSessionError();
            beforeRead();
            return resolve(client.getJSON(url));
        };
        const previous = pending.get(url);
        const request = previous && previous.token === token ? previous.finished.then(start) : start();
        // Keep the slot until transport settles. The view wait below can still retire early.
        const release = () => { if (pending.get(url) === entry) pending.delete(url); };
        const entry = { token, finished: request.then(release, release) };
        pending.set(url, entry);
        return request.then(value => {
            if (!authorized()) throw new StaleSessionError();
            return value;
        });
    };
    return function getJSON(path: string, params?: NativeItemQuery, signal?: AbortSignal, beforeSerialRead?: () => void): Promise<ItemsEnvelope> {
        requireCurrentSession(signal);
        const scope = data().scope(), client = scope.client as NativeJsonClient;
        if (isRetiringClient(client)) throw new StaleSessionError();
        const started = userState().begin(scope);
        const pending = beforeSerialRead ? readInOrder(scope, client.getUrl(path, params), signal, beforeSerialRead) :
            homeRead(scope, path, params, signal) ?? resolve(client.getJSON(client.getUrl(path, params)));
        const resultForView = signal ? waitForView(pending, signal) : pending;
        return resultForView.then(result => {
            requireCurrentSession(signal);
            const value = result as NativeItemsResponse | null | undefined;
            // A malformed item response must fail instead of appearing to be an empty library.
            if (!value || !Array.isArray(value.Items)) throw new Error('Invalid JSON response for ' + path);
            const owner = params && params.userId === scope.uid && userState().isCurrentRevision(started);
            value.Items.forEach((item: unknown) => {
                if (item && typeof item === 'object') stampState(item, owner ? started : {});
            });
            return value as ItemsEnvelope;
        }, error => {
            requireCurrentSession(signal);
            throw error;
        });
    };
}
