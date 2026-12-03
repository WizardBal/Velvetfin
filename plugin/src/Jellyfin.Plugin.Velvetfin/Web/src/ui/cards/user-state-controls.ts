import { bindClick, el } from '../../core/dom';
import { norm } from '../../data/collections';
import type { ResolvedField } from '../../data/user-state-fields';
import type { UserStateToggleField, UserStateWritePreview } from '../../data/user-state-writes';
import { icon } from '../../icons/icons';
import { waitForView, type SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { paintCardBadge } from './badges';
import { paintFavoriteControl } from './favorite-control-presentation';

interface ControlUserData {
    IsFavorite?: boolean;
    Played?: boolean;
    UnplayedItemCount?: number | null;
}

interface StateControlItem {
    Id?: string;
}

type StateControlData = ControlUserData & { __mqUnknown: string[] };
type DirtyFeed = 'mylist' | 'continue' | 'rewatch';
type PlaybackSelection<Item> = ((item: Item) => void) & { activate: () => void };
type StateButton<Item, Control extends HTMLElement = HTMLButtonElement> = Control & {
    _mqItem?: Item;
    _mqInvalidate?: () => void;
    _mqActivate?: () => void;
    _mqPaint?: () => void;
};
type FavoriteButton = StateButton<StateControlItem> & {
    _mqSetLayout(className: string, showLabel: boolean): void;
};

interface ActionClient {
    ajax(request: { type: 'POST' | 'DELETE'; url: string }): Promise<unknown>;
    getUrl(path: string, query: { userId: string }): string;
    markPlayed(userId: string, itemId: string, at: Date): Promise<ControlUserData | null>;
    markUnplayed(userId: string, itemId: string, at: Date): Promise<ControlUserData | null>;
}

interface StateControlDependencies<Owner, Write> {
    data: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    userState: {
        capture(scope: ActorScope): Owner;
        isCurrentActor(owner: Owner): boolean;
        read(item: StateControlItem): StateControlData;
        readPlaybackPosition(item: StateControlItem): ResolvedField;
        readFavorite(item: StateControlItem): ResolvedField;
        resolve(item: StateControlItem, force: boolean): Promise<unknown>;
        startWrite(scope: ActorScope, id: string, field: UserStateToggleField): Write | null;
        previewWrite(item: StateControlItem, write: Write, want: boolean, before: UserStateWritePreview): void;
        rejectWrite(item: StateControlItem, write: Write): void;
        finishWrite(item: StateControlItem, patch: ControlUserData, write: Write): void;
        cancelWrite(write: Write): void;
        paintWatchedBadges(button: HTMLElement, data: StateControlData, played: boolean, uncertain: boolean): void;
    };
    markDirty(this: void, key: DirtyFeed): void;
}

interface StateControlActions<Owner> {
    item: StateControlItem;
    button: StateButton<StateControlItem>;
    owner: Owner;
    recover(force: boolean): void;
    paint(): void;
    setPending(value: boolean | null): void;
}

/**
 * Keep native playback delegation inactive until the current position is known.
 * @param button The real native action target.
 * @param initial The initial title.
 * @param ready Updates the native action and progress for a confirmed title.
 * @param defer Wait for the existing warm-up before resolving unknown state.
 * @param signal The optional lifetime of the control surface.
 * @param deps The live UserState and Data owners.
 * @returns The title selection function and its warm-up callback.
 */
function attachGuardedPlayback<Item extends StateControlItem, Owner, Write>(
    button: StateButton<Item, HTMLElement>, initial: Item, ready: (item: Item) => void, defer: boolean | undefined,
    signal: AbortSignal | undefined, deps: StateControlDependencies<Owner, Write>
): PlaybackSelection<Item> {
    const { data, userState } = deps;
    const owner = userState.capture(data.scope());
    let item = initial, generation = 0, attempted = false, waiting = false, active = !defer;
    const known = () => userState.readPlaybackPosition(item).known;
    const retry = (force: boolean): void => {
        if (waiting || !userState.isCurrentActor(owner)) return;
        attempted = true;
        waiting = true;
        const requested = item, version = generation;
        void userState.resolve(requested, force).then(() => {
            if (version !== generation || requested !== item) return;
            waiting = false;
            if (typeof document !== 'undefined' && document && userState.isCurrentActor(owner)) paint();
        });
    };
    const paint = (): void => {
        if (signal?.aborted || !userState.isCurrentActor(owner)) return;
        button._mqItem = item;
        button.setAttribute('data-mq-userstate-id', norm(item.Id));
        if (known()) {
            button.classList.add('itemAction');
            button.removeAttribute('title');
            ready(item);
            return;
        }
        button.classList.remove('itemAction');
        button.removeAttribute('data-action');
        button.setAttribute('aria-label', 'Refresh playback status');
        button.setAttribute('title', 'Refresh playback status');
        const label = button.querySelector('.mqh-play-label');
        if (label) label.textContent = 'Refresh';
        if (active && !attempted) retry(false);
    };
    bindClick(button, event => {
        if (userState.isCurrentActor(owner) && known()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        retry(true);
    }, signal);
    const releaseAction = (): void => { button.classList.remove('itemAction'); };
    if (signal?.aborted) releaseAction();
    else signal?.addEventListener('abort', releaseAction, { once: true });
    button._mqInvalidate = () => { generation++; attempted = false; waiting = false; };
    button._mqPaint = paint;
    paint();
    const select = (next: Item): void => {
        item = next; generation++; attempted = false; waiting = false; active = true;
        paint();
    };
    return Object.assign(select, { activate: () => { active = true; paint(); } });
}

/**
 * Refresh an unknown value and paint it only while the original control is live.
 * @param actions The mounted control and its callbacks.
 * @param userState The current UserState owner.
 * @param force Whether this is a deliberate retry.
 * @param signal The control surface's lifetime, when mounted.
 */
function refreshStateControl<Owner, Write>(
    actions: Pick<StateControlActions<Owner>, 'button' | 'item' | 'owner' | 'paint'>,
    userState: StateControlDependencies<Owner, Write>['userState'], force: boolean, signal?: AbortSignal
): void {
    const { button, item, owner } = actions;
    const request = userState.resolve(item, force);
    const pending = signal ? waitForView(request, signal) : request;
    void pending.then(() => {
        if (!signal?.aborted && button.isConnected && userState.isCurrentActor(owner)) actions.paint();
    });
}

/**
 * Save the next favorite value through the original actor-bound write.
 * @param event The button activation.
 * @param actions The mounted favorite control and its callbacks.
 * @param deps The live UserState, Data, and Home owners.
 */
async function saveFavoriteControl<Owner, Write>(
    event: MouseEvent, actions: StateControlActions<Owner>,
    deps: StateControlDependencies<Owner, Write>
): Promise<void> {
    const { button, item, owner } = actions;
    const { data, userState } = deps;
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled || !userState.isCurrentActor(owner)) return;
    const before = userState.readFavorite(item);
    if (!before.known) { actions.recover(true); return; }
    const scope = data.scope(), client = scope.client as ActionClient, uid = scope.uid as string;
    const write = userState.startWrite(scope, norm(item.Id), 'IsFavorite');
    if (!write) return;
    const { signal } = deps.sessionLifetime.adopt(scope);
    button.disabled = true;
    const want = !before.value;
    actions.setPending(want);
    userState.previewWrite(item, write, want, { previous: !want });
    actions.paint();
    try {
        await waitForView(client.ajax({
            type: want ? 'POST' : 'DELETE', url: client.getUrl('UserFavoriteItems/' + item.Id, { userId: uid })
        }), signal);
        if (!signal.aborted && userState.isCurrentActor(owner)) {
            actions.setPending(null);
            userState.finishWrite(item, { IsFavorite: want }, write);
            deps.markDirty('mylist');
        }
    } catch (err) {
        userState.rejectWrite(item, write);
        actions.setPending(null);
        if (userState.isCurrentActor(owner)) actions.paint();
        if (userState.isCurrentActor(owner)) console.warn('[Velvetfin] could not update My List', err);
    } finally {
        userState.cancelWrite(write);
        actions.setPending(null);
        if (userState.isCurrentActor(owner)) actions.paint();
        button.disabled = false;
    }
}

/**
 * Create a Favorites or My List control with the existing optimistic write ownership.
 * @param item The title.
 * @param cls The button classes for the surface.
 * @param labelled Include the visible My List label.
 * @param heart Use native Favorites wording and artwork.
 * @param defer Wait for the existing warm-up before resolving unknown state.
 * @param signal The optional lifetime of the control surface.
 * @param deps The live UserState, Data, and Home owners.
 * @returns The button attached to the title.
 */
function createFavoriteControl<Owner, Write>(
    item: StateControlItem, cls: string | undefined, labelled: boolean, heart: boolean, defer: boolean,
    signal: AbortSignal | undefined, deps: StateControlDependencies<Owner, Write>
): FavoriteButton {
    const { data, userState } = deps;
    const owner = userState.capture(data.scope());
    let pending: boolean | null = null, attempted = false, active = !defer;
    let showLabel = labelled;
    const button: StateButton<StateControlItem> = el('button', {
        type: 'button', class: cls, 'data-mq-userstate-id': norm(item.Id),
        'aria-label': heart ? 'Favorites' : 'My List'
    });
    const recover = (force: boolean): void => {
        attempted = true;
        refreshStateControl({ button, item, owner, paint }, userState, force, signal);
    };
    const paint = (): void => {
        if (signal?.aborted) return;
        const state: ResolvedField = pending === null ? userState.readFavorite(item) : { known: true, value: pending };
        const on = state.known && Boolean(state.value), uncertain = !state.known;
        paintFavoriteControl(button, heart, showLabel, on, uncertain);
        if (uncertain && active && !attempted && userState.isCurrentActor(owner)) recover(false);
    };
    button._mqItem = item;
    button._mqInvalidate = () => { attempted = false; };
    button._mqActivate = () => { active = true; paint(); };
    button._mqPaint = paint;
    paint();
    const actions = { button, item, owner, recover, paint,
        setPending: (value: boolean | null) => { pending = value; } };
    bindClick(button, event => { void saveFavoriteControl(event, actions, deps); }, signal);
    return Object.assign(button, {
        _mqSetLayout(className: string, labelled: boolean): void {
            button.className = className;
            showLabel = labelled;
            paint();
        }
    });
}

/**
 * Save the next watched value through the original actor-bound write.
 * @param event The button activation.
 * @param actions The mounted watched control and its callbacks.
 * @param deps The live UserState, Data, and Home owners.
 */
async function saveWatchedControl<Owner, Write>(
    event: MouseEvent, actions: StateControlActions<Owner>, deps: StateControlDependencies<Owner, Write>
): Promise<void> {
    const { button, item, owner } = actions;
    const { data, userState } = deps;
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled || !userState.isCurrentActor(owner)) return;
    const scope = data.scope(), client = scope.client as ActionClient, uid = scope.uid as string;
    const before = userState.read(item);
    if (before.__mqUnknown.includes('Played')) { actions.recover(true); return; }
    const write = userState.startWrite(scope, norm(item.Id), 'Played');
    if (!write) return;
    const { signal } = deps.sessionLifetime.adopt(scope);
    const want = !before.Played;
    actions.setPending(want);
    button.disabled = true;
    userState.previewWrite(item, write, want, { previous: before.Played, data: before });
    actions.paint();
    try {
        const result = await waitForView(client[want ? 'markPlayed' : 'markUnplayed'](uid, item.Id as string, new Date()), signal);
        if (!signal.aborted && userState.isCurrentActor(owner)) {
            // A concurrent Favorites save owns IsFavorite.
            const patch: ControlUserData = { Played: want };
            if (result && result.UnplayedItemCount !== undefined) patch.UnplayedItemCount = result.UnplayedItemCount;
            actions.setPending(null);
            userState.finishWrite(item, patch, write);
            deps.markDirty('continue');
            deps.markDirty('rewatch');
        }
    } catch (err) {
        userState.rejectWrite(item, write);
        if (userState.isCurrentActor(owner)) console.warn('[Velvetfin] could not update watched status', err);
    } finally {
        userState.cancelWrite(write);
        actions.setPending(null);
        if (userState.isCurrentActor(owner)) actions.paint();
        button.disabled = false;
    }
}

/**
 * Create the preview's watched control and update its native badges.
 * @param item The title.
 * @param signal The preview's lifetime, when mounted.
 * @param deps The live UserState, Data, and Home owners.
 * @returns The button attached to the title.
 */
function createWatchedControl<Owner, Write>(item: StateControlItem, signal: AbortSignal | undefined,
    deps: StateControlDependencies<Owner, Write>): StateButton<StateControlItem> {
    const { data, userState } = deps;
    const owner = userState.capture(data.scope());
    let pending: boolean | null = null, attempted = false;
    const button: StateButton<StateControlItem> = el('button', {
        type: 'button', class: 'mqh-icon mqh-watched', 'data-mq-userstate-id': norm(item.Id)
    });
    const recover = (force: boolean): void => {
        attempted = true;
        refreshStateControl({ button, item, owner, paint }, userState, force, signal);
    };
    const paint = (): void => {
        if (signal?.aborted) return;
        const current = userState.read(item);
        const uncertain = pending === null && current.__mqUnknown.includes('Played');
        const played = pending === null ? !!current.Played : pending;
        let label = played ? 'Mark as unwatched' : 'Mark as watched';
        if (uncertain) label = 'Refresh watched status';
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
        userState.paintWatchedBadges(button, current, played, uncertain);
        if (uncertain && !attempted && userState.isCurrentActor(owner)) recover(false);
    };
    button.append(icon('check'));
    button._mqItem = item;
    button._mqInvalidate = () => { attempted = false; };
    button._mqPaint = paint;
    paint();
    const actions = { button, item, owner, recover, paint, setPending: (value: boolean | null) => { pending = value; } };
    bindClick(button, event => { void saveWatchedControl(event, actions, deps); }, signal);
    return button;
}

/**
 * Create the state controls for the runtime's existing actor and revision owner.
 * @param deps The live UserState, Data, and Home owners.
 * @returns The controls used on Home and in previews.
 */
export function createUserStateControls<Owner, Write>(deps: StateControlDependencies<Owner, Write>) {
    return {
        PlaybackGuard: {
            attach: <Item extends StateControlItem>(
                button: StateButton<Item, HTMLElement>, item: Item, ready: (target: Item) => void, defer?: boolean, signal?: AbortSignal
            ) => attachGuardedPlayback(button, item, ready, defer, signal, deps)
        },
        favButton: (item: StateControlItem, cls?: string, labelled = false, heart = false, defer = false, signal?: AbortSignal) =>
            createFavoriteControl(item, cls, labelled, heart, defer, signal, deps),
        watchedButton: (item: StateControlItem, signal?: AbortSignal) => createWatchedControl(item, signal, deps)
    };
}

/**
 * Keep native watched and count badges in step with the preview's live button.
 * @param button The existing watched button.
 * @param data The current viewer state and its unknown fields.
 * @param data.__mqUnknown The fields waiting for native confirmation.
 * @param data.UnplayedItemCount The current count when known.
 * @param played Whether the viewer marked the title watched.
 * @param uncertain Whether the viewer's watched state is unconfirmed.
 */
export function paintWatchedBadges(button: HTMLElement, data: { __mqUnknown: string[]; UnplayedItemCount?: unknown },
    played: boolean, uncertain: boolean): void {
    const preview = button.closest('.mqh-pop');
    const badge = preview?.querySelector<HTMLElement>('.mqh-native-watched');
    const count = preview?.querySelector<HTMLElement>('.mqh-native-count');
    if (badge) badge.hidden = uncertain || !played;
    if (count) {
        const unknown = data.__mqUnknown.includes('UnplayedItemCount');
        // UserState validates this field before publishing it.
        const remaining = data.UnplayedItemCount as number | null | undefined;
        if (unknown) count.textContent = '';
        else if (remaining !== undefined) count.textContent = String(remaining || '');
        count.hidden = unknown || played || !count.textContent;
    }
    const id = !uncertain && button.isConnected ? button.getAttribute('data-mq-userstate-id') : null;
    if (!id) return;
    const state = { __mqUnknown: data.__mqUnknown, Played: played, UnplayedItemCount: data.UnplayedItemCount };
    document.querySelectorAll('.mqh-card[data-id]:not(.mqh-card--continue)').forEach(card => {
        if (norm(card.getAttribute('data-id')) === id) paintCardBadge(card.querySelector('.mqh-art'), card.getAttribute('data-type'), state);
    });
}
