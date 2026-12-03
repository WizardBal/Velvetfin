/** Identity fields used by the current preference ownership guard. */
export interface ActorScope {
    uid: unknown;
    client: unknown;
    server: unknown;
    readonly signal?: AbortSignal;
}

/**
 * Compare the exact account, client object, and server for two actors.
 * @param first - The captured actor.
 * @param second - The current actor.
 * @returns Whether both actors match exactly.
 */
export function sameScope(first: ActorScope | null | undefined, second: ActorScope | null | undefined): boolean {
    return !!first && !!second && first.uid === second.uid && first.client === second.client && first.server === second.server;
}
