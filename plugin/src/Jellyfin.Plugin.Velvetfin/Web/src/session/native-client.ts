import type { norm } from '../data/collections';
import type { createSessionMonitor } from './account-monitor';

type SessionDependencies = Parameters<typeof createSessionMonitor>[0];
type NativeEvents = Exclude<ReturnType<SessionDependencies['exposedEvents']>, undefined>;
type NativeManager = Exclude<ReturnType<SessionDependencies['exposedManager']>, undefined>;

interface SessionWindow extends Window {
    ApiClient?: NativeClient | null;
    Events?: NativeEvents;
    connectionManager?: NativeManager;
    ConnectionManager?: NativeManager;
}

export type NativeItemQuery = { userId?: unknown } & Record<string, unknown>;

/** The item read returned to Jellyfin without changing its arguments or result. */
export type NativeItemMethod = (this: unknown, ...args: unknown[]) => Promise<unknown>;

/** The native JSON transport used by actor-scoped reads. */
export interface NativeJsonClient {
    getUrl(path: string, params?: NativeItemQuery): string;
    getJSON(url: string): unknown;
    accessToken?(): unknown;
    ajax?(options: { type: 'POST'; url: string; data: string; contentType: 'application/json'; dataType: 'json' }): unknown;
}

export type NativeServerId = Parameters<typeof norm>[0];

/** Native identity may be unavailable during client handoff. */
export interface NativeServerIdentity {
    serverId?(): NativeServerId;
}

interface NativeClient extends Partial<NativeJsonClient>, NativeServerIdentity {
    getItem?: NativeItemMethod;
    getCurrentUserId?(): unknown;
    accessToken?(): unknown;
    logout?: NativeLogout;
}

type NativeLogout = (this: unknown, ...args: unknown[]) => unknown;
interface LogoutIdentity { uid: unknown; server: unknown; token: unknown }
interface LogoutBinding { client: NativeClient; method: NativeLogout; wrapper: NativeLogout; own: boolean }

const retiring = new WeakMap<NativeClient, LogoutIdentity>();
let watchLogout: ((client: NativeClient | null | undefined) => void) | undefined;
const nativeClient = () => (window as SessionWindow).ApiClient;
const nativeUser = (client: NativeClient) => client.getCurrentUserId ? client.getCurrentUserId() : null;

/** @returns The native client currently exposed by Jellyfin. */
export function api(): NativeClient | null | undefined {
    const client = nativeClient();
    watchLogout?.(client);
    return client;
}

/** @returns The current Velvetfin user, or null during native sign-out. */
export function userId(): unknown {
    const client = api();
    if (!client) return null;
    const uid = nativeUser(client), pending = retiring.get(client);
    if (!pending) return uid;
    if (uid === pending.uid && client.serverId?.() === pending.server && client.accessToken?.() === pending.token) return null;
    retiring.delete(client);
    return uid;
}

/**
 * Check the transport after its owner reads the live actor through userId.
 * @param client The client about to dispatch a Velvetfin read.
 * @returns Whether that exact actor is waiting for native sign-out.
 */
export function isRetiringClient(client: NativeJsonClient): boolean { return retiring.has(client); }

/**
 * Reconcile the pending logout independently of Jellyfin's native call.
 * @param reconcile The normal account maintenance pass.
 */
function reconcileLogout(reconcile: () => void): void {
    try { reconcile(); }
    catch (error) { console.debug('[Velvetfin] logout session reconciliation failed', error); }
}

/**
 * Create a native logout wrapper that acts only for the current client.
 * @param client The client whose method is observed.
 * @param original The native method to call without changing its result.
 * @param isCurrent Whether this wrapper still belongs to the active client's method.
 * @param reconcile The normal account maintenance pass.
 * @returns The method installed on this client.
 */
function wrapLogout(client: NativeClient, original: NativeLogout, isCurrent: () => boolean, reconcile: () => void): NativeLogout {
    return function (this: unknown, ...args) {
        let started: LogoutIdentity | undefined;
        try {
            if (this === client && nativeClient() === client && isCurrent()) {
                const uid = userId();
                if (uid) {
                    started = { uid, server: client.serverId?.(), token: client.accessToken?.() };
                    retiring.set(client, started);
                    reconcileLogout(reconcile);
                }
            }
        } catch (error) { console.debug('[Velvetfin] could not retire the current session before logout', error); }
        try { return original.apply(this, args); }
        catch (error) {
            if (started && retiring.get(client) === started) {
                retiring.delete(client);
                reconcileLogout(reconcile);
            }
            throw error;
        }
    };
}

/**
 * Observe the actual native logout entry before it revokes still-visible credentials.
 * @param reconcile Retire Velvetfin work through its normal account maintenance.
 */
export function observeNativeLogout(reconcile: () => void): void {
    let binding: LogoutBinding | undefined;
    const originals = new WeakMap<NativeLogout, NativeLogout>();
    watchLogout = client => {
        try {
            const method = client?.logout, previous = binding;
            if (previous?.client === client && previous?.wrapper === method) return;
            binding = undefined;
            if (previous && previous.client.logout === previous.wrapper) {
                if (previous.own) previous.client.logout = previous.method;
                else delete previous.client.logout;
            }
            if (!client || typeof method !== 'function') return;
            const original = originals.get(method) ?? method;
            const own = Object.prototype.hasOwnProperty.call(client, 'logout');
            const wrapper: NativeLogout = wrapLogout(client, original,
                () => binding?.wrapper === wrapper && client.logout === wrapper, reconcile);
            originals.set(wrapper, original);
            client.logout = wrapper;
            binding = { client, method, wrapper, own };
        } catch (error) { console.debug('[Velvetfin] native logout observation unavailable', error); }
    };
}

/** @returns The live Jellyfin event emitter when exposed. */
export function exposedEvents(): NativeEvents | undefined {
    return (window as SessionWindow).Events;
}

/** @returns The live connection manager in Jellyfin's original preference order. */
export function exposedManager(): NativeManager | undefined {
    const native = window as SessionWindow;
    return native.connectionManager || native.ConnectionManager;
}
