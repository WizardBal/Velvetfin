import { norm } from './collections';
import type { SessionLifetime } from '../session/lifetime';
import type { ActorScope } from '../storage/scope';

type NotificationData = Record<string, unknown> & { ItemId?: string | number | boolean | null };
interface Notification { Data?: { UserId?: unknown; UserDataList?: (NotificationData | null | undefined)[] } }
type SocketEvent = 'open' | 'close';
interface Socket {
    addEventListener?(type: SocketEvent, callback: () => void): void;
    removeEventListener?(type: SocketEvent, callback: () => void): void;
}
interface NotificationClient {
    _webSocket?: Socket | null;
    isWebSocketOpen?(): unknown;
    subscribe?(types: string[], callback: (event: Notification | null | undefined) => void): unknown;
}
interface EventToken { revision: number }
interface StateEntry { state?: Map<string, unknown>; versions?: Map<string, number> }
interface SocketOwner {
    client: unknown;
    socket: Socket | null | undefined;
    socketHandlers: Record<SocketEvent, () => void> | null;
    socketOpen: boolean | null;
    invalidate(): void;
    releaseSocketHandlers(): void;
}
interface NotificationOwner<Token extends EventToken> extends SocketOwner {
    subscriptionScope: ActorScope | null;
    subscription: unknown;
    retryAt: number;
    values: Map<string, StateEntry>;
    ensure(scope: ActorScope): void;
    watchLists(client: unknown): void;
    observeSocket(scope: ActorScope): void;
    begin(scope: ActorScope, kind: 'event'): Token;
    publish(id: string, data: NotificationData, token: Token): boolean;
    valid(field: string, value: unknown): boolean;
    flushPaint(): void;
    playedChanged(scope: ActorScope): void;
}
interface NotificationDependencies {
    data: { scope(): ActorScope; sessionLifetime: SessionLifetime };
    favoriteChanged(scope: ActorScope): void;
    markDirty(key: 'mylist' | 'continue' | 'rewatch'): void;
}
interface EventChanges { favorite: boolean; favoriteChanged: boolean; watched: boolean; playedChanged: boolean }

const SUBSCRIPTION_RETRY_MS = 5000;

/**
 * Remove the actual callbacks installed on the retired native socket.
 * @param this The live UserState receiver.
 */
function releaseSocketHandlers(this: SocketOwner): void {
    try {
        if (this.socket && this.socketHandlers && typeof this.socket.removeEventListener === 'function') {
            this.socket.removeEventListener('open', this.socketHandlers.open);
            this.socket.removeEventListener('close', this.socketHandlers.close);
        }
    } catch (err) { console.debug('[Velvetfin] socket listener removal failed', err); }
    this.socket = null;
    this.socketHandlers = null;
}

/**
 * Release the native socket and reset the observed status for the next actor.
 * @param this The live UserState receiver.
 */
function detachSocket(this: SocketOwner): void {
    this.releaseSocketHandlers();
    this.socketOpen = null;
}

/**
 * Install status listeners once for the currently observed socket.
 * @param owner The live UserState receiver.
 * @param socket The newly observed native socket.
 * @param changed The current actor's status update callback.
 */
function replaceSocket(owner: SocketOwner, socket: Socket | null | undefined, changed: (open: boolean) => void): void {
    if (owner.socket && owner.socketHandlers && owner.socketOpen === true) owner.invalidate();
    owner.releaseSocketHandlers();
    owner.socket = socket;
    owner.socketHandlers = null;
    if (!socket || typeof socket.addEventListener !== 'function') return;
    const handlers = {
        open: () => { if (owner.socket === socket) changed(true); },
        close: () => { if (owner.socket === socket) changed(false); }
    };
    try {
        owner.socketHandlers = handlers;
        socket.addEventListener('open', handlers.open);
        socket.addEventListener('close', handlers.close);
    } catch (err) {
        owner.releaseSocketHandlers();
        owner.socket = socket;
        console.debug('[Velvetfin] socket observation unavailable', err);
    }
}

/**
 * Observe the native socket's status while its client and actor remain current.
 * @param owner The live UserState receiver.
 * @param scope The actor that owns the native client.
 * @param deps The existing actor checks.
 */
function observeUserStateSocket(owner: SocketOwner, scope: ActorScope, deps: NotificationDependencies): void {
    if (!scope.uid || !scope.client) return;
    const client = scope.client as NotificationClient;
    const changed = (open: boolean) => {
        if (!deps.data.sessionLifetime.isActive(scope) || owner.client !== client) return;
        const previous = owner.socketOpen;
        owner.socketOpen = open;
        if (previous !== null && previous !== open) owner.invalidate();
    };
    let socket: Socket | null | undefined;
    try { socket = client._webSocket; } catch { socket = null; }
    if (socket !== owner.socket) replaceSocket(owner, socket, changed);
    if (typeof client.isWebSocketOpen === 'function') {
        try { changed(!!client.isWebSocketOpen()); } catch { changed(false); }
    }
}

/**
 * Return whether this event actually changed the authoritative field value.
 * @param current The retained item state after publication.
 * @param field The native field being considered.
 * @param revision The revision allocated to this notification.
 * @param previous The prior field value.
 * @param next The native field value.
 * @returns Whether the accepted event changed the value.
 */
function fieldChanged(current: StateEntry, field: string, revision: number, previous: unknown, next: unknown): boolean {
    return current.versions!.get(field) === revision && previous !== next;
}

/**
 * Record valid fields and whether they change the relevant Browse membership.
 * @param owner The live UserState receiver.
 * @param data One native item update.
 * @param token The event revision and actor.
 * @param changes The accumulated updates for this notification.
 */
function applyNotificationItem<Token extends EventToken>(owner: NotificationOwner<Token>, data: NotificationData | null | undefined,
    token: Token, changes: EventChanges): void {
    if (!data?.ItemId) return;
    const id = norm(data.ItemId);
    if (!id || id.length > 128) return;
    const previous = owner.values.get(id)?.state;
    const priorFavorite = previous?.get('IsFavorite'), priorPlayed = previous?.get('Played'), priorDate = previous?.get('LastPlayedDate');
    const accepted = owner.publish(id, data, token), current = owner.values.get(id);
    if (!changes.favoriteChanged && accepted && owner.valid('IsFavorite', data.IsFavorite) && current) {
        changes.favoriteChanged = fieldChanged(current, 'IsFavorite', token.revision, priorFavorite, data.IsFavorite);
    }
    if (!changes.playedChanged && accepted && current) {
        changes.playedChanged = (owner.valid('Played', data.Played) && fieldChanged(current, 'Played', token.revision, priorPlayed, data.Played)) ||
            (owner.valid('LastPlayedDate', data.LastPlayedDate) && fieldChanged(current, 'LastPlayedDate', token.revision, priorDate, data.LastPlayedDate));
    }
    changes.favorite = changes.favorite || owner.valid('IsFavorite', data.IsFavorite);
    changes.watched = changes.watched || owner.valid('Played', data.Played) || owner.valid('PlaybackPositionTicks', data.PlaybackPositionTicks) ||
        owner.valid('LastPlayedDate', data.LastPlayedDate);
}

/**
 * Apply only notifications from the active subscription and the current user.
 * @param owner The live UserState receiver.
 * @param scope The actor captured when the callback was installed.
 * @param event The native socket notification.
 * @param deps The runtime's membership and Home callbacks.
 */
function applyUserStateNotification<Token extends EventToken>(owner: NotificationOwner<Token>, scope: ActorScope,
    event: Notification | null | undefined, deps: NotificationDependencies): void {
    if (owner.subscriptionScope !== scope || !deps.data.sessionLifetime.isActive(scope) || !event?.Data ||
        event.Data.UserId !== scope.uid || !Array.isArray(event.Data.UserDataList)) return;
    const token = owner.begin(scope, 'event');
    const changes = { favorite: false, favoriteChanged: false, watched: false, playedChanged: false };
    event.Data.UserDataList.forEach(data => { applyNotificationItem(owner, data, token, changes); });
    owner.flushPaint();
    if (changes.favoriteChanged) deps.favoriteChanged(scope);
    if (changes.playedChanged) owner.playedChanged(scope);
    if (changes.favorite) deps.markDirty('mylist');
    if (changes.watched) { deps.markDirty('continue'); deps.markDirty('rewatch'); }
}

/**
 * Bind native client monitoring to the existing actor and UserState receiver.
 * @param deps The runtime's current Data, Browse and Home collaborators.
 * @returns Socket and user-data event methods.
 */
export function createUserStateNotifications<Token extends EventToken>(deps: NotificationDependencies) {
    return {
        releaseSocketHandlers,
        detachSocket,
        observeSocket(this: SocketOwner, scope: ActorScope) { observeUserStateSocket(this, scope, deps); },
        watchClient(this: NotificationOwner<Token>) {
            const scope = deps.data.scope();
            this.ensure(scope);
            this.watchLists(scope.client);
            this.observeSocket(scope);
            const client = scope.client as NotificationClient | null | undefined;
            if (!scope.uid || !client || typeof client.subscribe !== 'function' || this.subscriptionScope || Date.now() < this.retryAt) return;
            try {
                this.subscriptionScope = scope;
                this.subscription = client.subscribe(['UserDataChanged'], event => { applyUserStateNotification(this, scope, event, deps); });
            } catch (err) {
                this.subscriptionScope = null;
                this.retryAt = Date.now() + SUBSCRIPTION_RETRY_MS;
                console.debug('[Velvetfin] user-data notifications unavailable', err);
            }
        }
    };
}
