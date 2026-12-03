import { objectRecord } from '../../prefs/service-groups';
import { waitForView } from '../../session/lifetime';

/** Minimal Jellyfin API client surface shared by inline Dashboard admin panels. */
export interface AdminClient {
    getUrl(path: string, params?: Record<string, unknown>): string;
    getJSON(url: string): Promise<unknown>;
    ajax(options: { type: 'POST' | 'PUT' | 'DELETE'; url: string; data?: string; contentType?: string; dataType?: string }): Promise<unknown>;
}

/** Inline Dashboard host target handed from plugin config page to Velvetfin.customize(). */
export interface AdminInlineRequest {
    kind: 'users' | 'serviceLogos';
    host: HTMLElement;
}

const DASHBOARD_INLINE_KEY = '__velvetfinAdminInline';

/**
 * Resolve the Jellyfin API client from the active preference scope or global ApiClient.
 * @param preferenceScope Active preference scope holding the client reference.
 * @returns Client methods required by admin tools, or null if unavailable.
 */
export const resolveAdminClient = (preferenceScope: unknown): AdminClient | null => {
    const candidate = (objectRecord(preferenceScope) ? preferenceScope.client : null) || (window as { ApiClient?: unknown }).ApiClient;
    if (!objectRecord(candidate)) return null;
    const client = candidate as Partial<AdminClient>;
    return typeof client.getUrl === 'function' && typeof client.getJSON === 'function' && typeof client.ajax === 'function'
        ? candidate as unknown as AdminClient : null;
};

/**
 * Verify that the signed-in Jellyfin user is an administrator.
 * @param client Active Jellyfin API client.
 * @param signal Cancellation signal bound to the inline panel lifetime.
 * @returns True when `Users/Me` reports `Policy.IsAdministrator === true`.
 */
export const isCurrentUserAdmin = async (client: AdminClient, signal: AbortSignal): Promise<boolean> => {
    try {
        const me = await waitForView(Promise.resolve(client.getJSON(client.getUrl('Users/Me'))), signal);
        return objectRecord(me) && objectRecord(me.Policy) && me.Policy.IsAdministrator === true;
    } catch {
        return false;
    }
};

/**
 * Consume a same-route Dashboard inline host handoff when set by Velvetfin's plugin configuration page.
 * @returns The inline host target and kind, or null when opened normally.
 */
export function consumeDashboardAdminInline(): AdminInlineRequest | null {
    const requested: unknown = Reflect.get(window, DASHBOARD_INLINE_KEY);
    Reflect.deleteProperty(window, DASHBOARD_INLINE_KEY);
    if (!objectRecord(requested) || requested.url !== location.href) return null;
    const host = requested.host;
    if (!(host instanceof HTMLElement && host.isConnected)) return null;
    return { kind: requested.kind === 'serviceLogos' ? 'serviceLogos' : 'users', host };
}
