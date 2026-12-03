import { appearanceStamp, appearanceTokens, type AppearanceConfig } from '../theme/appearance';
import type { velvetfinThemeGate } from '../theme/theme-gate';
import { matchingOwner, sameBootOwner } from './credentials';
import { validBootCache } from './cache-owner';
import { validCachedLook } from './cached-look';

type ThemeGate = ReturnType<typeof velvetfinThemeGate>;
type MatchedOwner = NonNullable<ReturnType<typeof matchingOwner>>;
interface NativeClient { getCurrentUserId?: () => unknown; serverId?: () => unknown }
interface SavedAppearance { version?: unknown; config?: unknown }
interface SavedRecord { values?: unknown; appearance?: SavedAppearance | null }

const nativeClient = (): NativeClient | undefined => (window as Window & { ApiClient?: NativeClient }).ApiClient;

const dashboardOwner = (): boolean => {
    const client = nativeClient();
    return /^#\/(?:login|selectserver|addserver|forgotpassword|forgotpasswordpin)(?:[/?]|$)/i.test(location.hash) &&
        (!client || typeof client.getCurrentUserId === 'function' && !client.getCurrentUserId());
};

const clientMatches = (client: NativeClient, owner: MatchedOwner['server']): boolean =>
    typeof client.getCurrentUserId === 'function' && typeof client.serverId === 'function' &&
    client.getCurrentUserId() === owner.UserId && client.serverId() === owner.Id;

const watchOwner = (match: MatchedOwner, webPath: RegExpMatchArray | null, cacheKey: string, cacheRaw: string | null) => {
    let initialClient = nativeClient() || null;
    return function stillOwner(): boolean {
        // Re-read the live URL and exact storage records before applying the appearance.
        const latest = matchingOwner(window.localStorage.getItem('jellyfin_credentials'), new URL(location.href), webPath);
        if (!sameBootOwner(latest, match) || window.localStorage.getItem(cacheKey) !== cacheRaw) return false;
        const client = nativeClient();
        if (initialClient && client !== initialClient) return false;
        if (client) {
            if (!clientMatches(client, match.server)) return false;
            initialClient = client;
        }
        return true;
    };
};

/**
 * Apply the confirmed owner's saved theme and inline appearance tokens.
 * @param gate The live theme gate.
 * @param config The dashboard's current appearance configuration.
 */
function installSavedAppearance(gate: ThemeGate, config: AppearanceConfig): void {
    // Preserve the native URL parser and the case-sensitive owner base path.
    const route = new URL(location.href);
    const webPath = /^(.*)\/web\/(?:index\.html)?$/i.exec(route.pathname);
    const match = matchingOwner(window.localStorage.getItem('jellyfin_credentials'), route, webPath);
    if (!match) return;
    const owner = match.server;
    const cacheKey = 'velvetfin:prefs:server:' + encodeURIComponent(owner.Id) + ':' + encodeURIComponent(owner.UserId);
    const cacheRaw = window.localStorage.getItem(cacheKey);
    const cache = cacheRaw && JSON.parse(cacheRaw) as SavedRecord | null;
    const values = cache && cache.values, appearance = cache && cache.appearance;
    if (!validBootCache(cache, owner, values, 'theme') || !appearance || appearance.version !== 1 || appearance.config !== appearanceStamp(config)) return;
    const cachedLook = values.look;
    if (!validCachedLook(cachedLook)) return;
    const stillOwner = watchOwner(match, webPath, cacheKey, cacheRaw);
    const on = config.theme !== false && !(config.userThemeOptOut !== false && values.theme === 'off');
    gate.set(on, stillOwner);
    if (!(on && stillOwner() && config.userLook !== false && cachedLook)) return;
    const defaults = { accent: '#e50914', background: 'graphite', play: 'white', radius: 14, blur: 24 };
    const look = Object.assign(defaults, config.look || {}, cachedLook);
    const properties = appearanceTokens(look, config);
    Object.keys(properties).forEach(name => {
        document.documentElement.style.setProperty(name, Reflect.get<Record<string, string>, string>(properties, name));
    });
}

/**
 * Apply signed-out defaults or the confirmed native owner's saved first-paint appearance.
 * @param gate The live singleton shared with the runtime.
 * @param config The dashboard configuration read by boot.
 */
export function installBootAppearance(gate: ThemeGate, config: AppearanceConfig): void {
    try {
        if (dashboardOwner()) {
            gate.set(config.theme !== false, dashboardOwner, 'dashboard');
            return;
        }
        installSavedAppearance(gate, config);
    } catch {
        // An unreadable scoped record cannot authorize personal appearance.
        gate.retire();
    }
}
