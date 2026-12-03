import { sameScope, type ActorScope } from '../storage/scope';

export interface Session {
    readonly server: ActorScope['server'];
    readonly userId: ActorScope['uid'];
    readonly client: ActorScope['client'];
    readonly generation: number;
    readonly signal: AbortSignal;
}

export type SessionTarget = ActorScope | AbortSignal | null | undefined;

export interface SessionLifetime {
    adopt(actor: ActorScope): Session;
    isActive(target: SessionTarget): boolean;
}

export class StaleSessionError extends Error {
    constructor() { super('The request owner has retired'); this.name = 'StaleSessionError'; }
}

/**
 * Reject native work whose session or view has retired.
 * @param signal The lifetime captured by the caller.
 */
export function requireCurrentSession(signal?: AbortSignal): void {
    if (signal?.aborted) throw new StaleSessionError();
}

const captureSession = (actor: ActorScope, generation: number, signal: AbortSignal): Session =>
    Object.freeze({ server: actor.server, userId: actor.uid, client: actor.client, generation, signal });

/**
 * Keep a distinct cancellation lifetime for each observed native account.
 * @param readActor Reads the current native account, client, and server tuple.
 * @returns The current actor's session owner.
 */
export function createSessionLifetime(readActor: () => ActorScope): SessionLifetime {
    let actor: ActorScope | undefined, controller: AbortController | null = null, current: Session | null = null;
    const adopt = (next: ActorScope): Session => {
        if (current && sameScope(actor, next)) return current;
        const previous = controller;
        actor = next;
        controller = new AbortController();
        current = captureSession(actor, current ? current.generation + 1 : 0, controller.signal);
        previous?.abort();
        return current;
    };
    return {
        adopt,
        isActive(target) {
            const live = readActor();
            if (!target) return false;
            if ('aborted' in target) return !target.aborted;
            return (!target.signal || !target.signal.aborted) && sameScope(target, live);
        }
    };
}

/**
 * Link one mounted view to its session and release the link when it unmounts.
 * @param parent The owning session signal.
 * @returns The view's controller.
 */
export function createViewLifetime(parent: AbortSignal): AbortController {
    const child = new AbortController();
    const retire = () => { child.abort(); };
    if (parent.aborted) retire();
    else {
        parent.addEventListener('abort', retire, { once: true });
        child.signal.addEventListener('abort', () => { parent.removeEventListener('abort', retire); }, { once: true });
    }
    return child;
}

/**
 * Stop a view waiting for shared work without cancelling the work itself.
 * @param pending The request still available to other owners.
 * @param signal The waiting view's lifetime.
 * @returns The result, or undefined when the view has retired.
 */
export async function waitForView<Result>(pending: Promise<Result>, signal: AbortSignal): Promise<Result | undefined> {
    let abort!: () => void;
    // Jellyfin Web already requires native promises for its data requests.
    const cancelled = new Promise<undefined>(resolve => { abort = () => { resolve(undefined); }; });
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    try {
        const result = await Promise.race([pending, cancelled]);
        return signal.aborted ? undefined : result;
    } finally { signal.removeEventListener('abort', abort); }
}

/**
 * Wait for shared work and report view retirement as a stale request.
 * @param pending The work that can still serve other callers.
 * @param signal The waiting owner's lifetime, when the read has one.
 * @returns The original result for a current owner.
 */
export function waitForSession<Result>(pending: Promise<Result>, signal?: AbortSignal): Promise<Result> {
    if (!signal) return pending;
    return waitForView(pending, signal).then(result => {
        requireCurrentSession(signal);
        return result as Result;
    }, error => {
        requireCurrentSession(signal);
        throw error;
    });
}
