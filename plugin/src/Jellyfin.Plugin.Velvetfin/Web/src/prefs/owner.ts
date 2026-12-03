import { norm } from '../data/collections';
import type { SessionLifetime } from '../session/lifetime';
import { sameScope } from '../storage/scope';
import type { ActorScope } from '../storage/scope';
import type { PreferenceValues } from './normalization';

interface PreferenceActor extends ActorScope { ownerGeneration?: number }
type CurrentActor = PreferenceActor & { ownerGeneration: number; signal: AbortSignal };
type KnownActor = PreferenceActor & { uid: string; server: string; client: object };
interface PreferenceOwner {
    sessionLifetime: SessionLifetime;
    values: PreferenceValues | null;
    ownerIdentity: ActorScope | null;
    ownerGeneration: number;
    prefLifetime: AbortController | null;
    loadedFor: ActorScope['uid'];
    loadedScope: PreferenceActor | null;
    failedReadScope: PreferenceActor | null;
    cachedFor: ActorScope['uid'];
    cachedScope: PreferenceActor | null;
    themeScope: PreferenceActor | null;
    lookPreview: unknown;
    unconfirmed: boolean;
    scope(): CurrentActor;
    sameScope(first: PreferenceActor | null | undefined, second: PreferenceActor | null | undefined): boolean;
    identityReady(scope: PreferenceActor | null | undefined): scope is KnownActor;
    hasCurrentValues(): boolean;
}
interface OwnerDependencies {
    api(): { serverId?(): unknown } | null | undefined;
    userId(): ActorScope['uid'];
    config: { home: boolean; userHomeOptOut?: boolean; rows: string[]; serviceStyle?: string | null };
    themeGate: { retire(): void };
    settings(): { loadedScope: PreferenceActor | null; defaultHidden: string[] | null };
}

/**
 * Match the current native actor and a preference generation when both are available.
 * @param first The captured preference or native actor.
 * @param second The current actor.
 * @returns Whether both actors identify the same preference owner.
 */
function samePreferenceScope(first: PreferenceActor | null | undefined, second: PreferenceActor | null | undefined): boolean {
    return sameScope(first, second) && (first!.ownerGeneration === undefined || second!.ownerGeneration === undefined ||
        first!.ownerGeneration === second!.ownerGeneration);
}

/**
 * Test whether the actor can address a server preference record.
 * @param scope The actor to check.
 * @returns Whether the user, native client and server are known.
 */
function preferenceIdentityReady(scope: PreferenceActor | null | undefined): scope is KnownActor {
    return !!(scope && typeof scope.uid === 'string' && scope.uid && scope.client && typeof scope.server === 'string' && scope.server);
}

/**
 * Return the current preferences' actor, including changes since the last access.
 * @param owner The live Prefs receiver.
 * @param deps The runtime's native actor accessors.
 * @returns A fresh actor snapshot and its preference generation.
 */
function capturePreferenceScope(owner: PreferenceOwner, deps: OwnerDependencies): CurrentActor {
    const client = deps.api();
    const next = { uid: deps.userId(), client, server: client && typeof client.serverId === 'function' ? client.serverId() : null };
    if (!sameScope(owner.ownerIdentity, next)) {
        ++owner.ownerGeneration;
        owner.ownerIdentity = next;
        owner.prefLifetime?.abort();
        owner.prefLifetime = null;
    }
    if (!owner.prefLifetime) owner.prefLifetime = new AbortController();
    return Object.assign({}, next, { ownerGeneration: owner.ownerGeneration, signal: owner.prefLifetime.signal });
}

/**
 * Test whether confirmed or actor-matched cached values can be used.
 * @param this The live Prefs receiver.
 * @returns Whether current values belong to the active actor.
 */
function hasCurrentPreferenceValues(this: PreferenceOwner): boolean {
    const scope = this.scope();
    return !!(this.identityReady(scope) && this.values && ((!this.unconfirmed && this.sessionLifetime.isActive(this.loadedScope)) ||
        (this.unconfirmed && this.cachedFor === scope.uid && this.sessionLifetime.isActive(this.cachedScope))));
}

/**
 * Form the existing server- and user-specific local storage key.
 * @param this The live Prefs receiver.
 * @param scope The captured actor or the live actor when omitted.
 * @returns The local key for this record.
 */
function preferenceLocalKey(this: PreferenceOwner, scope?: PreferenceActor | null): string | null {
    scope = scope || this.scope();
    return scope.uid && typeof scope.server === 'string' && scope.server
        ? 'velvetfin:prefs:server:' + encodeURIComponent(scope.server) + ':' + encodeURIComponent(scope.uid as string) : null;
}

/**
 * Retire the owned records and appearance after a storage or session change.
 * @param owner The live Prefs receiver.
 * @param deps The runtime's native theme gate.
 */
function invalidatePreferenceOwner(owner: PreferenceOwner, deps: OwnerDependencies): void {
    owner.scope();
    ++owner.ownerGeneration;
    owner.prefLifetime?.abort();
    owner.prefLifetime = null;
    owner.loadedFor = null;
    owner.loadedScope = null;
    owner.failedReadScope = null;
    owner.cachedFor = null;
    owner.cachedScope = null;
    owner.themeScope = null;
    owner.values = null;
    owner.lookPreview = null;
    deps.themeGate.retire();
}

const orderRows = (available: readonly string[], saved?: readonly string[]): string[] =>
    [...new Set((saved || []).filter(row => available.includes(row)).concat(available))];

/**
 * Bind preference ownership and effective choices to the live Prefs receiver.
 * @param deps The runtime's native actor, settings and theme dependencies.
 * @returns The actor, local key and current preference methods.
 */
export function createPreferenceOwner(deps: OwnerDependencies) {
    const { config } = deps;
    return {
        scope(this: PreferenceOwner) { return capturePreferenceScope(this, deps); },
        sameScope: samePreferenceScope,
        identityReady: preferenceIdentityReady,
        invalidateOwner(this: PreferenceOwner) { invalidatePreferenceOwner(this, deps); },
        hasCurrentValues: hasCurrentPreferenceValues,
        localKey: preferenceLocalKey,
        homeOn(this: PreferenceOwner) { return config.home && !(config.userHomeOptOut && this.values && this.values.home === 'off'); },
        infiniteScrollOn(this: PreferenceOwner) { return !(this.values && this.values.infiniteScroll === 'off'); },
        libraryBrowseOn(this: PreferenceOwner) { return !(this.values && this.values.libraryBrowse === 'off'); },
        rowsOn(this: PreferenceOwner) {
            const off = this.values?.rowsOff || [];
            const available = config.rows.concat((this.values?.pinnedRows || []).map(pin => 'pin:' + pin.id));
            return orderRows(available, this.values?.rowsOrder).filter(row => !off.includes(row));
        },
        hiddenLibs(this: PreferenceOwner) {
            const own = this.hasCurrentValues() && this.values!.libsHidden;
            const settings = deps.settings();
            const defaults = this.sessionLifetime.isActive(settings.loadedScope) && settings.defaultHidden;
            return (own || defaults || []).map(norm);
        },
        serviceStyle(this: PreferenceOwner) { return this.values?.services || config.serviceStyle || 'tiles'; }
    };
}
