import { createDeferredJob } from '../core/deferred-job';
import { norm } from './collections';
import type { ActorScope } from '../storage/scope';

interface HydrationItem { Id?: string; UserData?: Record<string, unknown> }
type HydrationId = Exclude<Parameters<typeof norm>[0], undefined>;
interface HydrationRequest { Id?: HydrationId }
interface HydrationToken { revision: number }
interface HydrationActor { scope: ActorScope; epoch: number }
interface HydrationClient {
    getItem?(userId: ActorScope['uid'], itemId: HydrationId): Promise<HydrationItem | null | undefined>;
}
type ItemRead = Promise<HydrationItem | null>;
type FinishRead = (item: HydrationItem | null) => void;
interface WaitingRead {
    id: string;
    itemId: HydrationId;
    owner: HydrationActor;
    promise: ItemRead;
    done: FinishRead;
    job: ReturnType<typeof createDeferredJob>;
}
interface HydrationOwner<Token extends HydrationToken> {
    activeRequests: number;
    activeKeys: Set<string>;
    activeReads: Set<() => void>;
    failures: Map<string, number>;
    pending: Map<string, ItemRead>;
    queued: Map<string, WaitingRead>;
    epoch: number;
    floor: number;
    generation: number;
    ensure(scope: ActorScope): void;
    begin(scope: ActorScope): Token;
    capture(scope: ActorScope): HydrationActor;
    isCurrentActor(owner: HydrationActor): boolean;
    isCurrentRevision(token: unknown): token is Token;
    valid(field: string, value: unknown): boolean;
    publish(id: string, data: Record<string, unknown>, token: Token): boolean;
    read(item: HydrationItem): Record<string, unknown>;
    flushPaint(): void;
    recordFailure(id: string): void;
    drainQueue(): void;
    deferred(): { promise: ItemRead; done: FinishRead };
    queueLoad(scope: ActorScope, id: string, itemId: HydrationId): ItemRead;
    load(item: HydrationRequest | null | undefined): ItemRead;
}
interface HydrationDependencies<Token extends HydrationToken> {
    data: { scope(): ActorScope };
    stateRequest(item: HydrationItem): unknown;
    stampState(item: HydrationItem, token: Token): void;
}

const READ_DEADLINE = 30000;
const ACTIVE_LIMIT = 64;
const WAITING_LIMIT = 5000;
const FAILURE_LIMIT = 5000;

/**
 * Record a failed hydration with bounded, oldest-first eviction.
 * @param this The live UserState receiver.
 * @param id The normalized item identifier.
 */
function recordFailure(this: Pick<HydrationOwner<HydrationToken>, 'failures'>, id: string): void {
    this.failures.delete(id);
    this.failures.set(id, Date.now() + READ_DEADLINE);
    if (this.failures.size > FAILURE_LIMIT) this.failures.delete(this.failures.keys().next().value!);
}

/**
 * Retire all queued logical reads, leaving issued native calls counted.
 * @param this The live UserState receiver.
 */
function clearQueue(this: Pick<HydrationOwner<HydrationToken>, 'queued'>): void {
    for (const task of this.queued.values()) { task.job.finish(); task.done(null); }
    this.queued.clear();
}

/**
 * Start waiting reads in queue order as native requests release capacity.
 * @param this The live UserState receiver.
 */
function drainQueue<Token extends HydrationToken>(this: HydrationOwner<Token>): void {
    for (const task of this.queued.values()) {
        if (this.activeRequests >= ACTIVE_LIMIT) break;
        if (this.activeKeys.has(task.owner.epoch + '|' + task.id)) continue;
        this.queued.delete(task.id);
        task.job.finish();
        if (this.pending.get(task.id) === task.promise) this.pending.delete(task.id);
        if (!this.isCurrentActor(task.owner)) { task.done(null); continue; }
        void this.load({ Id: task.itemId }).then(task.done);
    }
}

/**
 * Join the bounded queue for a new item or an older native request still in flight.
 * @param this The live UserState receiver.
 * @param scope The actor requesting the item.
 * @param id The normalized identifier used for coalescing.
 * @param itemId The original identifier passed to Jellyfin.
 * @returns The pending logical result.
 */
function queueLoad<Token extends HydrationToken>(this: HydrationOwner<Token>, scope: ActorScope, id: string, itemId: HydrationId): ItemRead {
    if (this.queued.size >= WAITING_LIMIT) return Promise.resolve(null);
    const { done, promise } = this.deferred();
    const job = createDeferredJob();
    const task: WaitingRead = { id, itemId, owner: this.capture(scope), done, promise, job };
    job.schedule(READ_DEADLINE, () => {
        job.finish();
        if (this.queued.get(id) !== task) return;
        this.queued.delete(id);
        if (this.pending.get(id) === task.promise) this.pending.delete(id);
        task.done(null);
    });
    this.queued.set(id, task);
    this.pending.set(id, promise);
    return promise;
}

/**
 * Stamp an accepted native response and keep the existing cooldown for incomplete state.
 * @param owner The live UserState receiver.
 * @param deps The current state metadata adapter.
 * @param fresh The native response.
 * @param token The actor's read token.
 * @param id The normalized identifier.
 */
function rememberRead<Token extends HydrationToken>(owner: HydrationOwner<Token>, deps: HydrationDependencies<Token>,
    fresh: HydrationItem, token: Token, id: string): void {
    deps.stampState(fresh, token);
    if (token.revision <= owner.floor) return;
    const data = fresh.UserData;
    if (!data || !owner.valid('IsFavorite', data.IsFavorite) || !owner.valid('Played', data.Played) ||
        !owner.valid('PlaybackPositionTicks', data.PlaybackPositionTicks)) owner.recordFailure(id);
    else owner.failures.delete(id);
}

/**
 * Let the caller retire before an already-issued native read releases its slot.
 * @param owner The UserState owner of this logical wait.
 * @returns The logical result, its job, and the physical completion callback.
 */
function activeReadWait(owner: Pick<HydrationOwner<HydrationToken>, 'activeReads' | 'deferred'>) {
    const { promise, done } = owner.deferred();
    const job = createDeferredJob();
    const finish = (result: HydrationItem | null): void => {
        job.finish();
        owner.activeReads.delete(cancel);
        done(result);
    };
    const cancel = (): void => { finish(null); };
    owner.activeReads.add(cancel);
    job.schedule(READ_DEADLINE, cancel);
    return { promise, job, finish };
}

/**
 * Read an item with a separate deadline for the caller and limit for the native request.
 * @param owner The live UserState receiver.
 * @param deps The current actor and state metadata adapters.
 * @param item The requested item.
 * @returns The shared logical read result.
 */
function loadUserStateItem<Token extends HydrationToken>(owner: HydrationOwner<Token>, deps: HydrationDependencies<Token>,
    item: HydrationRequest | null | undefined): ItemRead {
    const scope = deps.data.scope();
    owner.ensure(scope);
    const id = norm(item && item.Id), client = scope.client as HydrationClient | null | undefined;
    if (!scope.uid || !client || typeof client.getItem !== 'function' || !id || id.length > 128) return Promise.resolve(null);
    if (owner.pending.has(id)) return owner.pending.get(id)!;
    const key = owner.epoch + '|' + id;
    if (owner.activeKeys.has(key)) return owner.queueLoad(scope, id, item!.Id!);
    if (owner.activeRequests >= ACTIVE_LIMIT) return owner.queueLoad(scope, id, item!.Id!);
    const token = owner.begin(scope);
    const wait = activeReadWait(owner);
    owner.activeRequests++;
    owner.activeKeys.add(key);
    const physical = (async () => {
        // Jellyfin Web already requires native promises. Recheck the actor after the existing microtask boundary.
        await Promise.resolve();
        if (!owner.isCurrentRevision(token)) return null;
        return (scope.client as HydrationClient).getItem!(scope.uid, item!.Id!);
    })().then(fresh => {
        if (!wait.job.pending || !owner.isCurrentRevision(token) || !fresh || norm(fresh.Id) !== id) return null;
        rememberRead(owner, deps, fresh, token, id);
        return fresh;
    }).catch(() => null).finally(() => {
        owner.activeRequests--;
        owner.activeKeys.delete(key);
        owner.drainQueue();
    });
    void physical.then(wait.finish);
    const promise = wait.promise.finally(() => { if (owner.pending.get(id) === promise) owner.pending.delete(id); });
    owner.pending.set(id, promise);
    return promise;
}

/**
 * Resolve missing user data and publish only to the still-owned item and actor.
 * @param owner The live UserState receiver.
 * @param deps The current actor and state metadata adapters.
 * @param item The title requiring hydration.
 * @param force Whether a person explicitly requested another read.
 * @returns Whether the hydrated data was published.
 */
function resolveUserStateItem<Token extends HydrationToken>(owner: HydrationOwner<Token>, deps: HydrationDependencies<Token>,
    item: HydrationItem | null | undefined, force?: boolean): Promise<boolean> {
    const scope = deps.data.scope(), id = norm(item && item.Id);
    owner.ensure(scope);
    if (!scope.uid || !id || id.length > 128) return Promise.resolve(false);
    const actor = owner.capture(scope), generation = owner.generation;
    const until = owner.failures.get(id);
    if (!force && until && Date.now() < until && Date.now() >= until - READ_DEADLINE) return Promise.resolve(false);
    return owner.load(item).then(fresh => {
        if (!fresh || !owner.isCurrentRevision(deps.stateRequest(fresh)) || !fresh.UserData) {
            if (owner.isCurrentActor(actor) && owner.generation === generation) owner.recordFailure(id);
            return false;
        }
        const token = deps.stateRequest(fresh) as Token;
        if (!owner.publish(id, fresh.UserData, token)) return false;
        deps.stampState(item!, token);
        item!.UserData = owner.read(fresh);
        owner.flushPaint();
        return true;
    }).catch(() => false);
}

/**
 * Attach item hydration to the existing UserState receiver and its live request ledger.
 * @param deps The runtime's existing actor and state metadata collaborators.
 * @returns The hydration methods used by UserState.
 */
export function createUserStateHydration<Token extends HydrationToken>(deps: HydrationDependencies<Token>) {
    return {
        recordFailure, clearQueue, drainQueue, queueLoad,
        load(this: HydrationOwner<Token>, item: HydrationRequest | null | undefined) { return loadUserStateItem(this, deps, item); },
        resolve(this: HydrationOwner<Token>, item: HydrationItem | null | undefined, force?: boolean) { return resolveUserStateItem(this, deps, item, force); }
    };
}

/**
 * Create the promise owned by one queued item hydration.
 * @returns The original promise and its resolver.
 */
export function deferItemRead(): { promise: ItemRead; done: FinishRead } {
    let done!: FinishRead;
    // Jellyfin clients already require Promise for native item reads.
    const promise = new Promise<HydrationItem | null>(function (resolve) { done = resolve; });
    return { promise, done };
}
