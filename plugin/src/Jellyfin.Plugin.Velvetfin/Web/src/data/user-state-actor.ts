import type { createDeferredJob } from '../core/scheduler';
import type { SessionLifetime } from '../session/lifetime';
import { sameScope } from '../storage/scope';
import type { ActorScope } from '../storage/scope';

interface ActorGeneration { scope: ActorScope; epoch: number }
interface StateRevision extends ActorGeneration { revision: number; kind: string; at: number }
interface ActorOwner {
    actor: ActorScope | null;
    identity: string | null;
    client: unknown;
    epoch: number;
    revision: number;
    floor: number;
    generation: number;
    playedGeneration: number;
    subscription: (() => void) | null;
    subscriptionScope: ActorScope | null;
    retryAt: number;
    paintTimer: ReturnType<typeof createDeferredJob> | null;
    paintIds: Set<string>;
    paintAll: boolean;
    values: Map<string, unknown>;
    pending: Map<string, unknown>;
    failures: Map<string, unknown>;
    writes: Map<string, unknown>;
    activeReads: Set<() => void>;
    detachSocket(): void;
    clearQueue(): void;
    ensure(scope: ActorScope): void;
}
interface ActorData { sessionLifetime: SessionLifetime }

/**
 * Retire the previous actor's subscription, logical reads, writes and field data.
 * @param this The live UserState receiver.
 * @param scope The new current actor.
 */
function ensureUserStateActor(this: ActorOwner, scope: ActorScope): void {
    const identity = (scope.server as string) + '|' + (scope.uid as string);
    if (sameScope(this.actor, scope)) return;
    if (typeof this.subscription === 'function') {
        try { this.subscription(); } catch (err) { console.debug('[Velvetfin] user-data unsubscribe failed', err); }
    }
    this.detachSocket();
    this.subscription = null;
    this.subscriptionScope = null;
    this.retryAt = 0;
    this.paintTimer?.finish();
    this.paintTimer = null;
    this.paintIds.clear();
    this.paintAll = false;
    this.clearQueue();
    this.activeReads.forEach(cancel => { cancel(); });
    this.generation++;
    this.values.clear();
    this.pending.clear();
    this.failures.clear();
    this.writes.clear();
    this.identity = identity;
    this.client = scope.client;
    this.actor = scope;
    this.epoch++;
    this.revision = 0;
    this.floor = 0;
    this.playedGeneration = 0;
}

/**
 * Allocate the next revision for the current actor and operation.
 * @param this The live UserState receiver.
 * @param scope The actor producing the revision.
 * @param kind The operation producing the revision.
 * @returns The new actor-owned revision.
 */
function beginUserStateRevision(this: ActorOwner, scope: ActorScope, kind?: string): StateRevision {
    this.ensure(scope);
    return { scope, epoch: this.epoch, revision: ++this.revision, kind: kind || 'read', at: Date.now() };
}

/**
 * Capture an actor's current generation for a later asynchronous check.
 * @param this The live UserState receiver.
 * @param scope The actor being captured.
 * @returns The current generation for the actor.
 */
function captureUserStateActor(this: ActorOwner, scope: ActorScope): ActorGeneration {
    this.ensure(scope);
    return { scope, epoch: this.epoch };
}

/**
 * Bind actor and revision checks to UserState's live owner.
 * @param data The runtime's current actor check.
 * @returns The methods used by state readers, writes and native clients.
 */
export function createUserStateActor(data: ActorData) {
    return {
        ensure: ensureUserStateActor,
        begin: beginUserStateRevision,
        capture: captureUserStateActor,
        isCurrentActor(this: ActorOwner, owner: ActorGeneration | null | undefined) {
            return !!owner && owner.epoch === this.epoch && !!owner.scope.uid && data.sessionLifetime.isActive(owner.scope);
        },
        isCurrentRevision(this: ActorOwner, token: Partial<StateRevision> | null | undefined): token is StateRevision {
            return !!token && !!token.scope && !!token.scope.uid && !!token.scope.client && token.epoch === this.epoch &&
                Number.isSafeInteger(token.revision) && token.revision! > 0 && token.revision! <= this.revision && data.sessionLifetime.isActive(token.scope);
        }
    };
}
