import { waitForView, type SessionLifetime } from '../session/lifetime';
import { requireDisplayPreferencesRecord } from './normalization';
import type { createPreferenceNormalization, DisplayPreferencesRecord, PreferenceValues } from './normalization';
import { objectRecord, own, type createServiceGroups } from './service-groups';

type RecordValues = Record<string, unknown>;
type Acceptance = () => boolean;
type Validation = (error: Error) => void;
type PreferenceResult = PreferenceValues | null;

interface PreferenceClient {
    getUrl(route: string, params: { userId: string; client: string }): string;
    getJSON(url: string): Promise<unknown>;
    ajax(options: { type: string; url: string; data: string; contentType: string }): Promise<unknown>;
}

interface PreferenceScope {
    uid: string | null;
    client: PreferenceClient | null;
    server: string | null;
    readonly signal?: AbortSignal;
}

interface KnownScope extends PreferenceScope { uid: string; client: PreferenceClient; server: string }
interface PreferenceLoad { uid: string; scope?: PreferenceScope; promise: Promise<PreferenceResult> }
interface SaveQueue { scope: PreferenceScope; key: string | null; pending: number; promise: Promise<boolean> | null }

interface PersistenceOwner {
    sessionLifetime: SessionLifetime;
    values: PreferenceResult;
    loadedFor: string | null;
    loadedScope: PreferenceScope | null;
    failedReadScope: PreferenceScope | null;
    themeScope: PreferenceScope | null;
    cachedFor: string | null;
    cachedScope: PreferenceScope | null;
    unconfirmed: boolean;
    loading: PreferenceLoad | null;
    saving: Promise<boolean | void>;
    saveQueues: SaveQueue[];
    pendingSaves: number;
    revision: number;
    scope(): PreferenceScope;
    identityReady(scope: PreferenceScope): scope is KnownScope;
    sameScope(first: PreferenceScope, second: PreferenceScope): boolean;
    persistenceKey(scope: PreferenceScope): string | null;
    queueFor(scope: PreferenceScope): SaveQueue | null;
    pendingFor(scope: PreferenceScope): number;
    hasCurrentValues(): boolean;
    localKey(scope: PreferenceScope): string | null;
    readLocalRecord: ReturnType<typeof createPreferenceNormalization>['readLocalRecord'];
    readRecord(uid: string, accept?: Acceptance): Promise<DisplayPreferencesRecord | null>;
    blank(): PreferenceValues;
    sanitize(cached: unknown): PreferenceValues;
    decode(record: unknown): PreferenceValues;
    load(fresh?: boolean): Promise<PreferenceResult>;
    fetch(uid: string, scope: PreferenceScope): Promise<PreferenceResult>;
    commit(patch: RecordValues, uid: string | null, client: PreferenceClient | null, scope: PreferenceScope,
        signal: AbortSignal, accept?: Acceptance, onValidation?: Validation): Promise<boolean>;
    writeLocal(): void;
    apply(): void;
}

interface PersistenceDependencies {
    appearanceStamp(): string;
    themeGate: { sync(): void; retire(): void };
    applySignedOutTheme(): void;
    cardSizeKeys: readonly string[];
    serviceChoices: Pick<ReturnType<typeof createServiceGroups>, 'ServiceValidationError' | 'mergeServiceGroups'>;
}

const preferenceRoute = 'DisplayPreferences/velvetfin';
const routeParams = (userId: string) => ({ userId, client: 'velvetfin' });

const parseRecord = (input: string): unknown => JSON.parse(input);

const retainConfirmed = (owner: PersistenceOwner, values: PreferenceValues, uid: string, scope: PreferenceScope): void => {
    owner.values = values;
    owner.loadedFor = uid;
    owner.loadedScope = scope;
    owner.failedReadScope = null;
    owner.themeScope = scope;
    owner.unconfirmed = false;
    owner.writeLocal();
};

/**
 * Read only the authenticated record and reject any unreadable current value.
 * @param uid The requested user.
 * @param accept Whether the requesting panel still owns the action.
 * @returns The verified native record, or null if the request retired.
 */
async function readRecord(this: PersistenceOwner, uid: string, accept?: Acceptance): Promise<DisplayPreferencesRecord | null> {
    const scope = this.scope();
    if (!this.identityReady(scope) || !uid || uid !== scope.uid || accept && !accept()) return null;
    const { signal } = this.sessionLifetime.adopt(scope);
    const dp = await waitForView(scope.client.getJSON(scope.client.getUrl(preferenceRoute, routeParams(uid))), signal);
    if (!this.sessionLifetime.isActive(signal) || !this.sessionLifetime.isActive(scope) || accept && !accept()) return null;
    return requireDisplayPreferencesRecord(dp);
}

/**
 * Keep a stable persistence lane for the same user and server across client replacements.
 * @param scope The captured preference owner.
 * @returns The durable identity without authentication query parameters.
 */
function persistenceKey(this: PersistenceOwner, scope: PreferenceScope): string | null {
    if (!this.identityReady(scope)) return null;
    try {
        // Preserve the native URL parser used by the existing preference lane.
        const endpoint = new URL(scope.client.getUrl(preferenceRoute, routeParams(scope.uid)));
        if (!/^https?:$/.test(endpoint.protocol)) return null;
        return JSON.stringify([scope.server, scope.uid, endpoint.origin, endpoint.pathname, 'velvetfin']);
    } catch { return null; }
}

/**
 * Read the device cache when confirmed in-memory preferences cannot be reused.
 * @param owner The live preference controller.
 * @param scope The current owner.
 * @returns The validated cached values, if present.
 */
function readCached(owner: PersistenceOwner, scope: KnownScope) {
    const key = owner.localKey(scope);
    try { return (key ? owner.readLocalRecord(localStorage.getItem(key), scope) : null)?.values || null; }
    catch { return null; }
}

/**
 * Confirm this actor's choices without overwriting a newer load or save.
 * @param owner The live preference controller.
 * @param uid The requested user.
 * @param captured The originally captured owner, when provided.
 * @returns The currently published values.
 */
async function fetchPreferences(owner: PersistenceOwner, uid: string, captured?: PreferenceScope): Promise<PreferenceResult> {
    const scope = captured || owner.scope(), revision = owner.revision;
    if (uid !== scope.uid || !owner.identityReady(scope) || !owner.sessionLifetime.isActive(scope)) return owner.values;
    const cached = readCached(owner, scope);
    if (!owner.hasCurrentValues() || !owner.sessionLifetime.isActive(owner.themeScope)) {
        owner.cachedFor = cached ? uid : null;
        owner.cachedScope = owner.cachedFor ? scope : null;
        owner.values = owner.sanitize(cached);
        owner.themeScope = cached && (cached.theme === 'on' || cached.theme === 'off') ? scope : null;
        owner.loadedFor = null;
        owner.unconfirmed = true;
    }
    owner.apply();
    try {
        const dp = await owner.readRecord(uid);
        if (dp === null || !owner.sessionLifetime.isActive(scope) || revision !== owner.revision) return owner.values;
        retainConfirmed(owner, owner.decode(dp), uid, scope);
    } catch (err) {
        if (owner.sessionLifetime.isActive(scope) && revision === owner.revision) owner.failedReadScope = scope;
        console.debug('[Velvetfin] preferences unavailable; cached choices are unconfirmed', err);
    }
    if (!owner.sessionLifetime.isActive(scope) || revision !== owner.revision) return owner.values;
    owner.apply();
    return owner.values;
}

const mergeCardSizes = (dp: DisplayPreferencesRecord, sizes: unknown, keys: readonly string[]): RecordValues => {
    const saved = Object.create(null) as RecordValues;
    try {
        const parsed = parseRecord(dp.CustomPrefs.cardSizes || '{}');
        if (objectRecord(parsed)) Object.assign(saved, parsed);
    } catch { /* Invalid saved sizes use defaults. */ }
    if (objectRecord(sizes)) keys.forEach(key => {
        if (!own(sizes, key)) return;
        const value: unknown = Reflect.get(sizes, key);
        if (value === null || value === 'medium') Reflect.deleteProperty(saved, key);
        else if (value === 'small' || value === 'large' || value === 'x-large') Reflect.set(saved, key, value);
    });
    return saved;
};

interface MergeRecordDependencies {
    cardSizeKeys: readonly string[];
    serviceChoices: { mergeServiceGroups(raw: string | null | undefined, change: unknown): unknown };
}

/**
 * Encode only requested keys, retaining untouched native and plugin preferences.
 * @param dp The current native record to update.
 * @param patch The changes captured when save was requested.
 * @param owner The live preference controller.
 * @param deps The size and service rules.
 * @returns The sanitized values to publish after the POST succeeds.
 */
export function mergeRecord(dp: DisplayPreferencesRecord, patch: RecordValues, owner: Pick<PersistenceOwner, 'decode' | 'sanitize'>, deps: MergeRecordDependencies): PreferenceValues {
    const savedSizes = mergeCardSizes(dp, patch.cardSizes, deps.cardSizeKeys);
    const savedGroups = own(patch, 'serviceGroups') ?
        deps.serviceChoices.mergeServiceGroups(dp.CustomPrefs.serviceGroups, patch.serviceGroups) : null;
    const merged: RecordValues = Object.assign({}, owner.decode(dp), patch, { cardSizes: savedSizes });
    if (savedGroups) merged.serviceGroups = savedGroups;
    const v = owner.sanitize(merged);
    const encoded = Object.assign({}, v, {
        rowsOff: v.rowsOff.join(','),
        rowsOrder: v.rowsOrder.join(','),
        pinnedRows: v.pinnedRows.length ? JSON.stringify(v.pinnedRows) : '',
        libsCustom: v.libsHidden ? '1' : '0', libsHidden: (v.libsHidden || []).join(','), services: v.services || '',
        look: v.look ? JSON.stringify(v.look) : '', hero: v.hero || '', cardSizes: JSON.stringify(savedSizes),
        serviceGroups: savedGroups && JSON.stringify(savedGroups)
    });
    dp.CustomPrefs = Object.assign({}, dp.CustomPrefs);
    Object.keys(patch).forEach(key => {
        if (!own(encoded, key)) return;
        Reflect.set(dp.CustomPrefs, key, Reflect.get(encoded, key));
        if (key === 'libsHidden') dp.CustomPrefs.libsCustom = encoded.libsCustom;
    });
    return v;
}

/**
 * Start after any existing write to this record, keeping other owners independent.
 * @param owner The live preference controller.
 * @param queue The matching record lane, when present.
 * @returns The original predecessor or a fresh resolved promise.
 */
function priorWrite(owner: PersistenceOwner, queue?: SaveQueue | null): Promise<unknown> {
    if (queue) return queue.promise!;
    if (!owner.saveQueues.length) return owner.saving;
    // Preserve the settled native Promise and its microtask order.
    return Promise.resolve(undefined);
}

/**
 * Share the existing load or wait for an accepted write to this record.
 * @param owner The live preference controller.
 * @param deps The native theme and signed-out dependencies.
 * @param fresh Whether the caller requested a fresh server snapshot.
 * @returns The owned preference snapshot.
 */
function loadPreferences(owner: PersistenceOwner, deps: PersistenceDependencies, fresh?: boolean): Promise<PreferenceResult> {
    deps.themeGate.sync();
    const scope = owner.scope(), uid = scope.uid, queue = owner.queueFor(scope);
    if (owner.pendingFor(scope)) {
        const { signal } = owner.sessionLifetime.adopt(scope);
        // The reader can retire without releasing a dispatched write's record lane.
        return waitForView(queue ? queue.promise! : owner.saving, signal).then(() =>
            owner.sessionLifetime.isActive(signal) && owner.sessionLifetime.isActive(scope) ? owner.load(fresh) : owner.values);
    }
    if (!uid) { deps.applySignedOutTheme(); return Promise.resolve(owner.blank()); }
    if (!owner.identityReady(scope)) { deps.themeGate.retire(); return Promise.resolve(owner.blank()); }
    if (!fresh && owner.loadedFor === uid && owner.values && owner.sessionLifetime.isActive(owner.loadedScope)) return Promise.resolve(owner.values);
    if (owner.loading && owner.sessionLifetime.isActive(owner.loading.scope)) return owner.loading.promise;
    const promise = priorWrite(owner).then(() => owner.sessionLifetime.isActive(scope) ? owner.fetch(uid, scope) : owner.values).finally(() => {
        if (owner.loading && owner.loading.promise === promise) owner.loading = null;
    });
    owner.loading = { uid, scope, promise };
    return promise;
}

/**
 * Test whether this owner has reached recovery without a usable preference record.
 * @param this The live Prefs receiver.
 * @returns Whether a settled failure belongs to the current unconfirmed owner.
 */
function hasFailedInitialRead(this: PersistenceOwner): boolean {
    return this.unconfirmed && this.sessionLifetime.isActive(this.failedReadScope) && !this.hasCurrentValues();
}

/**
 * Queue a read/modify/write against the captured server record.
 * @param changes The requested patch.
 * @param accept Whether the requester still owns the action.
 * @param onValidation The existing validation callback.
 * @returns The original promise for the pending save.
 */
function savePreferences(this: PersistenceOwner, changes?: RecordValues, accept?: Acceptance, onValidation?: Validation): Promise<boolean> {
    const scope = this.scope(), uid = scope.uid, client = scope.client;
    const { signal } = this.sessionLifetime.adopt(scope);
    const patch = parseRecord(JSON.stringify(changes || this.values || this.blank())) as RecordValues;
    ++this.revision;
    ++this.pendingSaves;
    let queue = this.queueFor(scope);
    const previous = priorWrite(this, queue);
    if (!queue) { queue = { scope, key: this.persistenceKey(scope), pending: 0, promise: null }; this.saveQueues.push(queue); }
    const lane = queue;
    ++lane.pending;
    const pendingLoad = this.loading && (!this.loading.scope || this.sameScope(this.loading.scope, scope)) && this.loading.promise.catch(() => { /* Commit reads again. */ });
    const saving = previous.catch(() => { /* Read afresh even after a failed save. */ }).then<unknown>(() => pendingLoad)
        .then(() => this.commit(patch, uid, client, scope, signal, accept, onValidation)).finally(() => {
            --this.pendingSaves;
            if (!--lane.pending) this.saveQueues = this.saveQueues.filter(entry => entry !== lane);
        });
    this.saving = saving;
    lane.promise = saving;
    // A retired caller can leave while a dispatched POST still owns the record lane.
    return waitForView(saving, signal).then(result => result ?? false);
}

/**
 * Bind native reads, local persistence and the serial write lane to the live Prefs owner.
 * @param deps Existing preference collaborators.
 * @returns Methods installed on the runtime preference controller.
 */
export function createPreferencePersistence(deps: PersistenceDependencies) {
    return {
        persistenceKey,
        queueFor(this: PersistenceOwner, scope: PreferenceScope) {
            const key = this.persistenceKey(scope);
            return key ? this.saveQueues.find(queue => queue.key === key) || null : null;
        },
        pendingFor(this: PersistenceOwner, scope: PreferenceScope) {
            const queue = this.queueFor(scope);
            if (queue) return queue.pending;
            return this.saveQueues.length ? 0 : this.pendingSaves;
        },
        readRecord,
        hasFailedInitialRead,
        load(this: PersistenceOwner, fresh?: boolean) { return loadPreferences(this, deps, fresh); },
        fetch(this: PersistenceOwner, uid: string, scope?: PreferenceScope) { return fetchPreferences(this, uid, scope); },
        writeLocal(this: PersistenceOwner) {
            if (!this.hasCurrentValues() || !this.sessionLifetime.isActive(this.themeScope)) return;
            const scope = this.scope(), key = this.localKey(scope);
            this.cachedFor = null;
            this.cachedScope = null;
            if (!key) return;
            try {
                const raw = localStorage.getItem(key);
                if (raw === null || this.readLocalRecord(raw, scope)) {
                    const appearance = { version: 1, config: deps.appearanceStamp() };
                    localStorage.setItem(key, JSON.stringify({ version: 1, serverId: scope.server, userId: scope.uid, values: this.values, appearance }));
                    this.cachedFor = scope.uid;
                    this.cachedScope = scope;
                }
            } catch { /* Preserve unreadable or unavailable storage. */ }
        },
        save: savePreferences,
        async commit(this: PersistenceOwner, patch: RecordValues, uid: string | null, client: PreferenceClient | null,
            scope: PreferenceScope, signal: AbortSignal, accept?: Acceptance, onValidation?: Validation) {
            const current = () => this.sessionLifetime.isActive(signal) && this.sessionLifetime.isActive(scope);
            if (!uid || !client || !this.identityReady(scope) || !current() || accept && !accept()) return false;
            try {
                const dp = await this.readRecord(uid, accept);
                if (!current() || !dp || accept && !accept()) return false;
                const values = mergeRecord(dp, patch, this, deps);
                await client.ajax({ type: 'POST', url: client.getUrl(preferenceRoute, routeParams(uid)), data: JSON.stringify(dp), contentType: 'application/json' });
                if (!current()) return false;
                retainConfirmed(this, values, uid, scope);
                this.apply();
                return true;
            } catch (err) {
                if (!current() || accept && !accept()) return false;
                if (err instanceof deps.serviceChoices.ServiceValidationError) {
                    if (onValidation) onValidation(err);
                    return false;
                }
                this.unconfirmed = true;
                this.loadedFor = null;
                console.warn('[Velvetfin] preferences could not be confirmed and saved; existing server choices were preserved', err);
                return false;
            }
        }
    };
}
