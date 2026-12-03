import type { ScheduleDeadline } from '../core/scheduler';
import { createViewLifetime, requireCurrentSession, waitForSession, type SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';
import { compareServiceCodeUnits, normalizeServiceName, readServiceSettings, type RawServiceSettings, type ServiceDefinition, type ServiceSettings } from './service-settings';
import type { VisibilityRevision } from '../visibility/readiness';

type Title = Record<string, unknown>;
type Scan = VisibilityRevision;
type ForceOptions = { force?: boolean };
type DiscoveryOptions = ForceOptions & { signal?: AbortSignal };
type NameSource = { Name?: unknown };

type Definition = ServiceDefinition;
type RawSettings = RawServiceSettings;
interface Group { key: string; name: string; description?: string; shows: Title[] }
interface CatalogEntry {
    key: string;
    scope: ActorScope;
    at: number;
    scan: Scan;
    titles: Title[];
    groups?: WeakSet<Group[]>;
    shows?: WeakSet<Title[]>;
}
interface CatalogRequest {
    key: string;
    scope: ActorScope;
    lifetime: AbortController;
    promise: Promise<CatalogEntry> | null;
}
interface GroupEntry { key: string; client: unknown; fingerprint: string; at: number; groups: Group[]; catalog: CatalogEntry }
interface HomeState { cache?: { rows?: { services?: Group[] } | null } | null }
interface BrowseState { all?: readonly unknown[] | null; _serviceCatalogExpired?: boolean }
interface BrowseOwner { node: Element | null; state: BrowseState | null; last: { key: string; state: BrowseState } | null }

export type ServiceInventoryOwner = InventoryOwner;
interface InventoryOwner {
    generation: number;
    catalogCache?: CatalogEntry | null;
    catalogPending?: CatalogRequest | null;
    catalogExpiry?: { cancel(): void } | null;
    cache?: GroupEntry | null;
    titleRecord(item: Title): Title;
    normalizeName(this: void, name: unknown): string;
    settings(): ServiceSettings;
    fingerprint(): string;
    invalidate(): void;
    clearCatalogExpiry(): void;
    expireCatalog(entry: CatalogEntry): void;
    scheduleCatalogExpiry(entry: CatalogEntry): void;
    catalog(options?: ForceOptions): Promise<CatalogEntry>;
}

interface InventoryDependencies {
    data: {
        scope(): ActorScope;
        allServiceTitles(scan: Scan, signal: AbortSignal): Promise<Title[]>;
    };
    sessionLifetime: SessionLifetime;
    visibility: { hidden(): string[]; isCurrentRevision(scan: VisibilityRevision): boolean };
    prefs: { hasCurrentValues(): boolean; values: { serviceGroups?: RawSettings } | null };
    services: Definition[];
    networks: Definition;
    recordMarker: symbol;
    home(): { idle: HomeState; roots: Set<{ _mqHome?: HomeState }> };
    browse(): BrowseOwner;
    userState(): { copyCatalogUserData(item: Title): Record<string, unknown> | undefined };
    normalizeName(name: string): string;
    serviceCustomOrder(custom: Record<string, unknown>, order: unknown): string[];
    stateRequest(item: Title): unknown;
    stampState(item: Title, token: unknown): void;
    retryVisibility<T>(load: () => Promise<T>, scope: ActorScope, retries: number): Promise<T>;
    VisibilityChangedError: new () => Error;
}

const CATALOG_LIFETIME = 300000;
const TITLE_FIELDS = ['Id', 'Name', 'SortName', 'Type', 'ServerId', 'MediaType', 'IsFolder', 'ChannelId', 'CollectionType',
    'DateCreated', 'DateLastMediaAdded', 'PremiereDate', 'CommunityRating', 'ProductionYear',
    'OfficialRating', 'RunTimeTicks', 'ChildCount', 'Overview',
    'ParentBackdropItemId', 'ParentLogoItemId', 'ParentLogoImageTag'];
const studioName = (studio: unknown): unknown => studio && (studio as NameSource).Name;
const names = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/**
 * Keep only the artwork fields used after service classification.
 * @param item The native title.
 * @param record The projected copy.
 */
function copyArtworkTags(item: Title, record: Title): void {
    if (item.ImageTags && typeof item.ImageTags === 'object') {
        const tags = record.ImageTags = {};
        ['Primary', 'Thumb', 'Logo'].forEach(key => {
            if (typeof Reflect.get(item.ImageTags as object, key) === 'string') Reflect.set(tags, key, Reflect.get(item.ImageTags as object, key));
        });
    }
}

/**
 * Retain strings from a bounded native list.
 * @param item The native title.
 * @param record The projected copy.
 * @param key The list field.
 * @param limit The number of entries retained, when bounded.
 */
function copyListField(item: Title, record: Title, key: string, limit?: number): void {
    if (!Array.isArray(Reflect.get(item, key))) return;
    const values = (Reflect.get(item, key) as unknown[]).filter(value => typeof value === 'string');
    Reflect.set(record, key, limit === undefined ? values.slice(0) : values.slice(0, limit));
}

/**
 * Project the fields consumed by grouping, cards, previews and Browse.
 * @param item The native title or previously projected record.
 * @param deps The runtime's shared marker and user state.
 * @returns A bounded copy, or the same previously projected record.
 */
function titleRecord(item: Title, deps: InventoryDependencies): Title {
    if (Reflect.get(item, deps.recordMarker)) return item;
    const record: Title = {};
    TITLE_FIELDS.forEach(key => {
        const value: unknown = Reflect.get(item, key);
        if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) Reflect.set(record, key, value);
    });
    copyArtworkTags(item, record);
    copyListField(item, record, 'BackdropImageTags', 1);
    copyListField(item, record, 'ParentBackdropImageTags', 1);
    copyListField(item, record, 'Genres', 3);
    copyListField(item, record, 'Tags');
    if (Array.isArray(item.Studios)) record.Studios = item.Studios.filter((studio: unknown) => typeof studioName(studio) === 'string')
        .map((studio: NameSource) => ({ Name: studio.Name }));
    const userData = deps.userState().copyCatalogUserData(item);
    if (userData) record.UserData = userData;
    // Preserve field revisions and actor ownership when retaining user data.
    const token = deps.stateRequest(item);
    if (token) deps.stampState(record, token);
    Object.defineProperty(record, deps.recordMarker, { value: true });
    return record;
}

/**
 * Release only rendered or saved groups still holding this catalog's exact arrays.
 * @param entry The expired catalog.
 * @param deps The live Home and Browse owners.
 */
function releaseGroupReferences(entry: CatalogEntry, deps: InventoryDependencies): void {
    const home = deps.home();
    [home.idle].concat(Array.from(home.roots, root => root._mqHome!)).forEach(state => {
        if (entry.groups && state && state.cache && state.cache.rows && entry.groups.has(state.cache.rows.services!)) delete state.cache.rows.services;
    });
    const browse = deps.browse(), last = browse.last, state = last && last.state;
    if (last && last.key && last.key.indexOf('service:') === 0 && state && entry.shows && entry.shows.has(state.all as Title[])) {
        if (browse.node && browse.state === state) state._serviceCatalogExpired = true;
        else browse.last = null;
    }
}

const catalogKey = (visibility: InventoryDependencies['visibility'], uid: unknown, server: unknown): string =>
    (uid as string) + '|' + (server as string) + '|' + visibility.hidden().slice().sort(compareServiceCodeUnits).join(',');

const cacheFresh = (at: number): boolean => Date.now() >= at && Date.now() - at < CATALOG_LIFETIME;

/**
 * Load and publish a single catalog only while the original scan still owns the result.
 * @param owner The live Services owner.
 * @param request The pending scan identity.
 * @param uid The user captured before reading or replacing the catalog.
 * @param deps The current actor and visibility dependencies.
 * @returns The projected shared catalog entry.
 */
async function loadCatalog(owner: InventoryOwner, request: CatalogRequest, uid: unknown, deps: InventoryDependencies): Promise<CatalogEntry> {
    const { key, scope, lifetime } = request, scan = {};
    const records = await deps.data.allServiceTitles(scan, lifetime.signal);
    requireCurrentSession(lifetime.signal);
    if (!deps.sessionLifetime.isActive(scope) ||
        key !== catalogKey(deps.visibility, uid, scope.server) || !deps.visibility.isCurrentRevision(scan)) throw new deps.VisibilityChangedError();
    const titles = records.map(item => owner.titleRecord(item));
    const entry = owner.catalogCache = { key, scope, at: Date.now(), scan, titles, groups: new WeakSet<Group[]>(), shows: new WeakSet<Title[]>() };
    owner.scheduleCatalogExpiry(entry);
    return entry;
}

/**
 * Share a single filtered scan between grouping and the Customize chooser.
 * @param owner The live Services owner.
 * @param options Whether to force a fresh catalog.
 * @param deps The current actor and visibility dependencies.
 * @returns An owned catalog entry.
 */
async function catalog(owner: InventoryOwner, options: ForceOptions | undefined, deps: InventoryDependencies): Promise<CatalogEntry> {
    const scope = deps.data.scope(), uid = scope.uid, client = scope.client;
    if (!uid || !client) throw new deps.VisibilityChangedError();
    const session = deps.sessionLifetime.adopt(scope);
    if (options && options.force) owner.invalidate();
    const key = catalogKey(deps.visibility, uid, scope.server);
    const valid = (entry: CatalogEntry | null | undefined) => entry && entry.key === key && entry.scope.client === client &&
        deps.sessionLifetime.isActive(entry.scope) && deps.visibility.isCurrentRevision(entry.scan) && cacheFresh(entry.at);
    if (valid(owner.catalogCache)) return owner.catalogCache!;
    if (owner.catalogCache) owner.expireCatalog(owner.catalogCache);
    const pending = owner.catalogPending;
    if (pending?.key === key && !pending.lifetime.signal.aborted) return pending.promise!;
    pending?.lifetime.abort();
    const lifetime = createViewLifetime(session.signal), request: CatalogRequest = { key, scope, lifetime, promise: null };
    request.promise = loadCatalog(owner, request, uid, deps).catch(error => {
        if (lifetime.signal.aborted) throw new deps.VisibilityChangedError();
        throw error;
    }).finally(() => {
        lifetime.abort();
        if (owner.catalogPending === request) owner.catalogPending = null;
    });
    owner.catalogPending = request;
    return request.promise;
}

/**
 * Keep the first display spelling of each valid detected name.
 * @param values Studio or tag names in catalog order.
 * @param deps The live service normalizer.
 * @returns The detected display names in locale order.
 */
function uniqueNames(values: unknown[], deps: InventoryDependencies): string[] {
    const result = new Map<string, string>();
    values.forEach(value => {
        if (typeof value !== 'string') return;
        const label = value.trim().replace(/\s+/g, ' '), key = deps.normalizeName(label);
        if (key && label.length <= 80 && !result.has(key)) result.set(key, label);
    });
    return Array.from(result.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Put each title in every matching service, or in Other when there are no matches.
 * @param data The shared catalog entry.
 * @param settings The settings captured before loading.
 * @param owner The live normalizer.
 * @param deps The built-in service definitions.
 * @returns Nonempty visible groups in configured order.
 */
function classify(data: CatalogEntry, settings: ServiceSettings, owner: InventoryOwner, deps: InventoryDependencies): Group[] {
    const definitions = deps.services.concat(settings.custom, [deps.networks]);
    const buckets = new Map<string, Title[]>(definitions.map(service => [service.key, []]));
    for (const item of data.titles) {
        const matches = names(item.Studios).map(studioName).concat(names(item.Tags)).map(owner.normalizeName).filter(Boolean);
        const hits = definitions.filter(service => service.key !== deps.networks.key && matches.some(name =>
            service.test ? service.test.test(name) : service.aliases!.indexOf(name) !== -1));
        if (hits.length) hits.forEach(service => buckets.get(service.key)!.push(item));
        else buckets.get(deps.networks.key)!.push(item);
    }
    return definitions.map(service => ({ key: service.key, name: service.name, description: service.description, shows: buckets.get(service.key)! }))
        .filter(group => group.shows.length > 0 && settings.hidden.indexOf(group.key) === -1);
}

/**
 * Reuse an owned group entry or publish the current visible classification.
 * @param owner The live Services owner.
 * @param deps The actor, visibility and catalog collaborators.
 * @param signal The consumer's view lifetime.
 * @returns Groups backed by the current catalog.
 */
async function groups(owner: InventoryOwner, deps: InventoryDependencies, signal?: AbortSignal): Promise<Group[]> {
    requireCurrentSession(signal);
    const scope = deps.data.scope(), uid = scope.uid, client = scope.client;
    if (!uid || !client) return [];
    const key = catalogKey(deps.visibility, uid, scope.server);
    const settings = owner.settings(), fingerprint = JSON.stringify(settings);
    if (owner.cache && owner.cache.key === key && owner.cache.client === client && owner.cache.fingerprint === fingerprint &&
        cacheFresh(owner.cache.at) && owner.catalogCache && deps.visibility.isCurrentRevision(owner.catalogCache.scan)) return owner.cache.groups;
    const data = await deps.retryVisibility(() => {
        requireCurrentSession(signal);
        return waitForSession(owner.catalog(), signal);
    }, scope, 1);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope) || key !== catalogKey(deps.visibility, uid, scope.server) ||
        fingerprint !== owner.fingerprint() || !deps.visibility.isCurrentRevision(data.scan)) throw new deps.VisibilityChangedError();
    const result = classify(data, settings, owner, deps);
    if (data.groups) data.groups.add(result);
    if (data.shows) result.forEach(group => data.shows!.add(group.shows));
    owner.cache = { key, client, fingerprint, at: Date.now(), groups: result, catalog: data };
    return result;
}

/**
 * Keep the catalog expiry on the shared maintenance clock.
 * @param owner The live Services inventory.
 * @param entry The catalog due to expire.
 * @param schedule The shared scheduler's deadline registration.
 */
function scheduleCatalogExpiry(owner: InventoryOwner, entry: CatalogEntry, schedule: ScheduleDeadline): void {
    owner.clearCatalogExpiry();
    owner.catalogExpiry = { cancel: schedule(CATALOG_LIFETIME, () => owner.expireCatalog(entry)) };
}

/**
 * Bind service classification and the shared catalog lifetime to the live runtime.
 * @param deps The runtime collaborators, with later controllers read on demand.
 * @returns The existing Services methods.
 */
export function createServiceInventory(deps: InventoryDependencies) {
    let scheduleDeadline: ScheduleDeadline;
    return {
        bindCatalogClock(schedule: ScheduleDeadline) {
            scheduleDeadline = schedule;
        },
        generation: 0,
        titleRecord(item: Title) { return titleRecord(item, deps); },
        normalizeName: normalizeServiceName,
        settings(this: InventoryOwner) { return readServiceSettings(this, deps); },
        fingerprint(this: InventoryOwner) { return JSON.stringify(this.settings()); },
        definitions(this: InventoryOwner) { return deps.services.concat(this.settings().custom, [deps.networks]); },
        invalidateGroups(this: InventoryOwner) { this.cache = null; },
        invalidate(this: InventoryOwner) {
            // Pending row previews can outlive the scan that supplied them.
            this.generation++;
            this.catalogPending?.lifetime.abort();
            if (this.catalogCache) this.expireCatalog(this.catalogCache);
            this.cache = null;
            this.clearCatalogExpiry();
            this.catalogCache = null;
            this.catalogPending = null;
        },
        clearCatalogExpiry(this: InventoryOwner) {
            this.catalogExpiry?.cancel();
            this.catalogExpiry = null;
        },
        expireCatalog(this: InventoryOwner, entry: CatalogEntry) {
            if (this.catalogCache !== entry) return;
            this.clearCatalogExpiry();
            this.catalogCache = null;
            if (this.cache && this.cache.catalog === entry) this.cache = null;
            releaseGroupReferences(entry, deps);
        },
        scheduleCatalogExpiry(this: InventoryOwner, entry: CatalogEntry) { scheduleCatalogExpiry(this, entry, scheduleDeadline); },
        catalog(this: InventoryOwner, options?: ForceOptions) { return catalog(this, options, deps); },
        async discover(this: InventoryOwner, options?: DiscoveryOptions) {
            const scope = deps.data.scope();
            const signal = options?.signal;
            let force = !!options?.force;
            const entry = await deps.retryVisibility(async () => {
                requireCurrentSession(signal);
                const refresh = force; force = false;
                const data = await waitForSession(this.catalog({ force: refresh }), signal);
                if (!deps.sessionLifetime.isActive(data.scope) || !deps.visibility.isCurrentRevision(data.scan)) throw new deps.VisibilityChangedError();
                return data;
            }, scope, 1);
            requireCurrentSession(signal);
            return {
                studios: uniqueNames(entry.titles.flatMap(item => names(item.Studios).map(studioName)), deps),
                tags: uniqueNames(entry.titles.flatMap(item => names(item.Tags)), deps)
            };
        },
        groups(this: InventoryOwner, signal?: AbortSignal) { return groups(this, deps, signal); }
    };
}
