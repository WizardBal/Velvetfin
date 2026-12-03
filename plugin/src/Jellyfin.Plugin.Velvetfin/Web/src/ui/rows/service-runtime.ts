import { loadChunk } from '../../core/chunk-loader';
import type { ScheduleDeadline } from '../../core/scheduler';
import { normalizeServiceName, readServiceSettings } from '../../data/service-settings';
import { requireCurrentSession, waitForSession } from '../../session/lifetime';
import type { ServicesChunkDependencies, ServicesOwner } from './service-chunk';

type ServiceGroup = Parameters<ServicesOwner['showsTrack']>[0];
type ServiceDependencies = Omit<ServicesChunkDependencies, 'services' | 'networks' | 'owner'>;

interface ServicesChunkModule {
    createServicesChunk: (deps: ServicesChunkDependencies) => ServicesOwner;
    createServiceCatalogLoaders: unknown;
}

interface ServicesShellState {
    mounted: boolean;
    scheduleDeadline: ScheduleDeadline | null;
    readonly deps: ServiceDependencies;
    readonly services: ServicesOwner;
}

export const SERVICES: ServicesChunkDependencies['services'] = [
    { key: 'netflix', name: 'Netflix', test: /^netflix\b/i },
    { key: 'hbo', name: 'HBO Max', test: /^(hbo\b|max$|max originals|cinemax)/i },
    { key: 'prime', name: 'Prime Video', test: /^(prime video|amazon prime|amazon$|amazon (mgm )?studios|amazon freevee|freevee|imdb tv)/i },
    { key: 'apple', name: 'Apple TV', test: /^apple tv\b/i },
    { key: 'hulu', name: 'Hulu', test: /^hulu$/i },
    { key: 'paramount', name: 'Paramount+', test: /^(paramount\+|paramount plus|cbs all access)/i },
    { key: 'disney', name: 'Disney+', test: /^(disney\+|disney plus)/i },
    { key: 'showtime', name: 'Showtime', test: /^(showtime\b|paramount\+ with showtime)/i },
    { key: 'peacock', name: 'Peacock', test: /^peacock$/i }
];
export const NETWORKS = { key: 'networks', name: 'Other', description: 'Titles without a configured service match' };

const homePaths = new Set(['#/', '#/home', '#/home/', '#/home.html', '#/home.html/']);

const noop = (): void => { /* Services stay inactive before services.js mounts. */ };

/**
 * Upgrade the lazy shell owner in place once `services.js` finishes loading.
 * @param state Mutable shell state holding pending clock and mount status.
 * @param mod The loaded `services.js` chunk exports.
 */
function mountServicesChunk(state: ServicesShellState, mod: ServicesChunkModule): void {
    const generation = state.services.generation;
    mod.createServicesChunk({ ...state.deps, services: SERVICES, networks: NETWORKS, owner: state.services });
    state.services.generation = generation;
    if (state.scheduleDeadline) state.services.bindCatalogClock(state.scheduleDeadline);
    state.mounted = true;
}

/**
 * Load and mount the deferred `services.js` chunk once for the current session.
 * @param state Mutable shell state holding pending clock and mount status.
 * @param signal Optional caller abort signal.
 */
async function ensureServicesChunk(state: ServicesShellState, signal?: AbortSignal): Promise<void> {
    requireCurrentSession(signal);
    const mod = await waitForSession(loadChunk<ServicesChunkModule>('services.js', 'services'), signal);
    requireCurrentSession(signal);
    if (!state.mounted) mountServicesChunk(state, mod);
}

/**
 * Construct the lightweight pre-mount Services owner that keeps settings, route, and label helpers synchronous.
 * @param state Shared mutable shell state for mounting and clock handoff.
 * @returns The pre-mount Services owner upgraded in place when `services.js` loads.
 */
function createShellServices(state: ServicesShellState): ServicesOwner {
    const { deps } = state;
    return {
        generation: 0,
        bindCatalogClock(schedule: ScheduleDeadline) { state.scheduleDeadline = schedule; },
        titleRecord(item: Parameters<ServicesOwner['titleRecord']>[0]) { return item; },
        normalizeName: normalizeServiceName,
        settings(this: ServicesOwner) { return readServiceSettings(this, { ...deps, services: SERVICES, networks: NETWORKS }); },
        fingerprint(this: ServicesOwner) { return JSON.stringify(this.settings()); },
        definitions(this: ServicesOwner) { return SERVICES.concat(this.settings().custom, [NETWORKS]); },
        invalidateGroups: noop,
        invalidate(this: ServicesOwner) {
            this.generation++;
            this.cache = null;
            this.catalogCache = null;
            this.catalogPending = null;
        },
        clearCatalogExpiry: noop,
        expireCatalog: noop,
        scheduleCatalogExpiry: noop,
        catalog(this: ServicesOwner, options?: Parameters<ServicesOwner['catalog']>[0]) { return ensureServicesChunk(state).then(() => this.catalog(options)); },
        discover(this: ServicesOwner, options?: Parameters<ServicesOwner['discover']>[0]) { return ensureServicesChunk(state, options?.signal).then(() => this.discover(options)); },
        groups(this: ServicesOwner, signal?: AbortSignal) { return ensureServicesChunk(state, signal).then(() => this.groups(signal)); },
        homeGroups<G extends { shows: unknown[] }>(groups: G[]) { return groups; },
        countLabel(n: number | undefined): string { return n + (n === 1 ? ' title' : ' titles'); },
        title(group: ServiceGroup): string { return group.key === NETWORKS.key ? group.name : 'On ' + group.name; },
        homeRoute(): string | null {
            const parts = deps.browse().hashParts();
            if (!parts || !homePaths.has(parts.path) ||
                (parts.params.has('tab') && parts.params.get('tab') !== '0')) return null;
            parts.params.delete('mq');
            return location.origin + location.pathname + location.search + parts.path + '?' + parts.params.toString();
        },
        resumeRows: noop,
        refreshRows(this: ServicesOwner, root: Parameters<ServicesOwner['refreshRows']>[0]) { return ensureServicesChunk(state).then(() => this.refreshRows(root)); },
        render(this: ServicesOwner, placeholder: HTMLElement, groups: ServiceGroup[], style: string) {
            if (!placeholder.isConnected) return;
            if (!groups.length || style === 'off') {
                deps.releaseTracks(placeholder);
                placeholder.remove();
                return;
            }
            const actor = deps.data.scope();
            void ensureServicesChunk(state).then(() => {
                if (placeholder.isConnected && deps.data.sessionLifetime.isActive(actor)) this.render(placeholder, groups, style);
            }, () => { /* Leave the slot untouched when services.js cannot load. */ });
        }
    } as unknown as ServicesOwner;
}

/**
 * Compose the Services runtime shell so cold above-the-fold Home defers loading inventory and panel code until needed.
 * @param deps Live runtime collaborators, including later Home and Browse owners.
 * @returns The Services owner shared by Home, Browse, and Customize.
 */
export function createServiceRuntime(deps: ServiceDependencies): ServicesOwner {
    const state: ServicesShellState = { mounted: false, scheduleDeadline: null, deps, services: null! };
    const services = createShellServices(state);
    (state as { services: ServicesOwner }).services = services;
    const preloaded = window.__velvetfinChunks?.services as ServicesChunkModule | undefined;
    if (typeof preloaded?.createServicesChunk === 'function') mountServicesChunk(state, preloaded);
    return services;
}
