import { norm } from '../data/collections';
import { waitForSession, type SessionLifetime } from '../session/lifetime';
import type { NativeJsonClient } from '../session/native-client';
import type { ActorScope } from '../storage/scope';

interface SettingsOwner {
    scope(): ActorScope;
}

interface FeaturedConfig {
    heroCollection: string;
    heroTag: string;
}

interface SettingsRequest {
    uid: ActorScope['uid'];
    scope: ActorScope;
    signal: AbortSignal;
    promise: Promise<void>;
}

interface PrivateSettings {
    loadedFor: ActorScope['uid'];
    loadedScope: ActorScope | null;
    activeScope: ActorScope | null;
    failedAt: number;
    failedScope: ActorScope | null;
    defaultHidden: string[] | null;
    textTitles: Set<string>;
    loading: SettingsRequest | null;
    load(): Promise<void>;
}

/**
 * Read a settings property from either supported server field spelling.
 * @param response - The server response.
 * @param lower - The preferred camelCase field name.
 * @param upper - The older PascalCase field name.
 * @param fallback - The value used when both fields are missing.
 * @returns The first defined field value, including null.
 */
function field(response: object, lower: string, upper: string, fallback?: unknown): unknown {
    if (Reflect.get(response, lower) !== undefined) return Reflect.get(response, lower);
    return Reflect.get(response, upper) === undefined ? fallback : Reflect.get(response, upper);
}

/**
 * Check that a settings value is an array of strings.
 * @param value - The untrusted field value.
 * @returns Whether it contains only strings.
 */
function strings(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

/**
 * Validate all settings before publishing any of them to the runtime.
 * @param response - The untrusted server response.
 * @returns The validated settings values.
 */
function parseSettings(response: unknown) {
    if (!response || typeof response !== 'object' || Array.isArray(response)) throw new Error('Invalid settings response');
    const hidden = field(response, 'defaultHidden', 'DefaultHidden');
    const titles = field(response, 'textTitles', 'TextTitles', []);
    const collection = field(response, 'heroCollection', 'HeroCollection', '');
    const tag = field(response, 'heroTag', 'HeroTag', '');
    if (!strings(hidden) || !strings(titles) || typeof collection !== 'string' || typeof tag !== 'string') throw new Error('Invalid settings response');
    return { hidden, titles, collection, tag };
}

/**
 * Read the signed-in user's server settings under the current preference owner.
 * @param owner - The runtime preference owner.
 * @param config - The runtime configuration updated by signed-in settings.
 * @param lifetime - The current Jellyfin session owner.
 * @returns The settings controller for this runtime.
 */
export function createPrivateSettings(owner: SettingsOwner, config: FeaturedConfig, lifetime: SessionLifetime): PrivateSettings {
    return {
        loadedFor: null,
        loadedScope: null,
        activeScope: null,
        failedAt: 0,
        failedScope: null,
        defaultHidden: null,
        textTitles: new Set<string>(),
        loading: null,
        load() {
            const scope = owner.scope();
            const { uid, client } = scope as ActorScope & { client: NativeJsonClient | null | undefined };
            if (!uid || !client) return Promise.resolve();
            const { signal } = lifetime.adopt(scope);
            if ((this.loadedFor === uid && lifetime.isActive(this.loadedScope)) || (this.failedAt > Date.now() && lifetime.isActive(this.failedScope))) return Promise.resolve();
            if (this.loading?.signal === signal) return this.loading.promise;
            if (this.activeScope && !lifetime.isActive(this.activeScope)) {
                this.loadedFor = null;
                this.defaultHidden = null;
                this.textTitles = new Set();
                config.heroCollection = '';
                config.heroTag = '';
            }
            this.activeScope = scope;
            const current = () => lifetime.isActive(signal) && lifetime.isActive(scope);
            // Jellyfin Web already requires native promises. Defer the read until the owner can be rechecked.
            const promise = Promise.resolve().then(async () => {
                try {
                    if (!current()) return;
                    // Resolve the native result as the original await did.
                    const response = await waitForSession(Promise.resolve(client.getJSON(client.getUrl('Velvetfin/Settings'))), signal);
                    if (!current()) return;
                    const settings = parseSettings(response);
                    config.heroCollection = settings.collection;
                    config.heroTag = settings.tag;
                    this.defaultHidden = settings.hidden;
                    this.loadedFor = uid;
                    this.loadedScope = scope;
                    this.textTitles = new Set(settings.titles.map(norm));
                } catch (error) {
                    if (!current()) return;
                    this.failedAt = Date.now() + 1000;
                    this.failedScope = scope;
                    console.debug('[Velvetfin] settings endpoint unavailable', error);
                }
            }).finally(() => {
                if (this.loading && this.loading.promise === promise) this.loading = null;
            });
            this.loading = { uid, scope, signal, promise };
            return promise;
        }
    };
}
