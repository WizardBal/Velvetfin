import type { ActorScope } from '../storage/scope';

interface ListResult { Items?: unknown }
type NativeListCall<Token> = ((this: unknown, ...args: unknown[]) => Promise<ListResult | null | undefined>) & {
    _mqUserLists?: ListWatch<Token>;
};
interface ListClient<Token> { getItems?: NativeListCall<Token> }
interface ListWatch<Token> {
    client: ListClient<Token>;
    original: NativeListCall<Token>;
    wrapper: unknown;
    active: boolean;
}
interface ListOwner<Token> {
    listWatch?: ListWatch<Token> | null;
    begin(scope: ActorScope): Token;
    isCurrentRevision(token: Token): boolean;
}
interface ListDependencies<Token> {
    api(): unknown;
    data: { scope(): ActorScope };
    stateRequest(item: object): unknown;
    stampState(item: object, token: Token | Record<string, never>): void;
}

/**
 * Attach request provenance to the native response while preserving its identity.
 * @param owner The live UserState receiver.
 * @param watch The wrapper that dispatched the request.
 * @param scope The actor that began the request.
 * @param requestedUser The user Jellyfin was asked to read.
 * @param token The original revision for the request.
 * @param result The native response.
 * @param deps The existing request provenance adapters.
 * @returns The original response.
 */
function stampListResult<Token>(owner: ListOwner<Token>, watch: ListWatch<Token>, scope: ActorScope, requestedUser: unknown, token: Token,
    result: ListResult | null | undefined, deps: ListDependencies<Token>): ListResult | null | undefined {
    const current = watch.active && requestedUser === scope.uid && owner.isCurrentRevision(token);
    if (result && Array.isArray(result.Items)) result.Items.forEach((item: unknown) => {
        // A reused object retains the age and revision of its first response.
        if (item && typeof item === 'object' && !deps.stateRequest(item)) deps.stampState(item, current ? token : {});
    });
    return result;
}

/**
 * Wrap the native API's existing list call, preserving its receiver and result.
 * @param owner The live UserState receiver.
 * @param client The currently observed native client.
 * @param deps The runtime's client and state dependencies.
 */
function watchNativeLists<Token>(owner: ListOwner<Token>, client: ListClient<Token> | null | undefined, deps: ListDependencies<Token>): void {
    const previous = owner.listWatch;
    if (previous && previous.client === client && client.getItems === previous.wrapper) return;
    if (previous) {
        previous.active = false;
        if (previous.client.getItems === previous.wrapper) previous.client.getItems = previous.original;
        owner.listWatch = null;
    }
    if (!client || typeof client.getItems !== 'function') return;
    const copied = client.getItems._mqUserLists;
    const original = copied && copied.wrapper === client.getItems ? copied.original : client.getItems;
    const watch: ListWatch<Token> = { client, original, wrapper: null, active: true };
    const wrapper: NativeListCall<Token> = function (...args) {
        if (!watch.active || this !== client || client !== deps.api()) return original.apply(this, args);
        const scope = deps.data.scope(), requestedUser = args[0], token = owner.begin(scope);
        return original.apply(this, args).then(result => stampListResult(owner, watch, scope, requestedUser, token, result, deps));
    };
    watch.wrapper = wrapper;
    wrapper._mqUserLists = watch;
    owner.listWatch = watch;
    client.getItems = wrapper;
}

/**
 * Bind legacy native list observations to the current UserState receiver.
 * @param deps The runtime's client and request provenance adapters.
 * @returns The native list lifecycle method used by UserState.
 */
export function createUserStateNativeLists<Token>(deps: ListDependencies<Token>) {
    return {
        watchLists(this: ListOwner<Token>, client: ListClient<Token> | null | undefined) { watchNativeLists(this, client, deps); }
    };
}
