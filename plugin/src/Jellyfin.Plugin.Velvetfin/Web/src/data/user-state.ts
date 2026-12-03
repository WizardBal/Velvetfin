import { createUserStateActor } from './user-state-actor';
import { createUserStateFields } from './user-state-fields';
import { createUserStateHydration } from './user-state-hydration';
import { createUserStateNativeLists } from './user-state-native-lists';
import { createUserStateNotifications } from './user-state-notifications';
import { createUserStatePaint } from './user-state-paint';
import { createUserStateWrites } from './user-state-writes';

type StateRevision = ReturnType<ReturnType<typeof createUserStateActor>['begin']>;
type Fields = ReturnType<typeof createUserStateFields<StateRevision>>;
type FieldOwner = ThisParameterType<Fields['read']>;
type FieldEntry = ReturnType<Fields['normalizeEntry']>;
type Hydration = ThisParameterType<ReturnType<typeof createUserStateHydration<StateRevision>>['load']>;
type Writes = ThisParameterType<ReturnType<typeof createUserStateWrites<StateRevision, FieldEntry>>['finishWrite']>;
type ListOwner = ThisParameterType<ReturnType<typeof createUserStateNativeLists<StateRevision>>['watchLists']>;
type Lists = Parameters<typeof createUserStateNativeLists<StateRevision>>[0];
type Notifications = Parameters<typeof createUserStateNotifications<StateRevision>>[0];
type NotificationOwner = ThisParameterType<ReturnType<typeof createUserStateNotifications<StateRevision>>['watchClient']>;
type PaintOwner = ThisParameterType<ReturnType<typeof createUserStatePaint<FieldEntry>>['refreshOnOpen']>;
type WriteDependencies = Parameters<typeof createUserStateWrites<StateRevision, FieldEntry>>[0];
type ActorOwner = ThisParameterType<ReturnType<typeof createUserStateActor>['ensure']>;
type SocketOwner = ThisParameterType<ReturnType<typeof createUserStateNotifications<StateRevision>>['observeSocket']>;

interface UserStateDependencies {
    api: Lists['api'];
    data: Notifications['data'];
    stateRequest: Lists['stateRequest'];
    stampState: Lists['stampState'];
    browse: WriteDependencies['browse'];
    markDirty: Notifications['markDirty'];
    unknownField: symbol;
    deferred: Hydration['deferred'];
    paintWatchedBadges(this: void, button: HTMLElement, data: ReturnType<Fields['read']>, played: boolean, uncertain: boolean): void;
}

/**
 * Assemble the live UserState receiver used by native callbacks and mounted controls.
 * @param deps The runtime's current actor, view and request provenance collaborators.
 * @returns One mutable owner shared by all user-state methods.
 */
export function createUserStateController(deps: UserStateDependencies) {
    const { api, data, stateRequest, stampState, browse, markDirty, unknownField, deferred, paintWatchedBadges } = deps;
    const state = {
        values: new Map() as FieldOwner['values'], pending: new Map() as Hydration['pending'], queued: new Map() as Hydration['queued'],
        failures: new Map<string, number>(), writes: new Map() as Writes['writes'], activeKeys: new Set<string>(), activeRequests: 0, generation: 0,
        activeReads: new Set<() => void>(),
        paintIds: new Set<string>(), paintTimer: null as ActorOwner['paintTimer'], paintAll: false,
        identity: null as ActorOwner['identity'], client: null as unknown, actor: null as ActorOwner['actor'],
        epoch: 0, revision: 0, floor: 0, playedGeneration: 0,
        subscription: null as ActorOwner['subscription'], subscriptionScope: null as ActorOwner['subscriptionScope'], retryAt: 0,
        socket: null as SocketOwner['socket'], socketHandlers: null as SocketOwner['socketHandlers'], socketOpen: null as SocketOwner['socketOpen'],
        fields: ['IsFavorite', 'Played', 'UnplayedItemCount', 'PlaybackPositionTicks', 'PlayedPercentage', 'PlayCount', 'LastPlayedDate'],
        ...createUserStateActor(data),
        ...createUserStateFields<StateRevision>({ data, stateRequest, unknownField }),
        ...createUserStateHydration<StateRevision>({ data, stateRequest, stampState }),
        ...createUserStateWrites<StateRevision, FieldEntry>({ data, browse, unknownField }),
        ...createUserStatePaint<FieldEntry>({ data, stateRequest, unknownField, markDirty }),
        ...createUserStateNotifications<StateRevision>({ data, favoriteChanged: scope => { browse().favoriteChanged(scope); }, markDirty }),
        ...createUserStateNativeLists<StateRevision>({ api, data, stateRequest, stampState }),
        deferred,
        paintWatchedBadges
    };
    const owner: ActorOwner & FieldOwner & Hydration & Writes & ListOwner & NotificationOwner & PaintOwner & typeof state = state;
    return owner;
}
