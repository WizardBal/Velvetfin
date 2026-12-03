import { stateRequest, stampState } from '../../data/item-request';
import { deferItemRead } from '../../data/user-state-hydration';
import { createUserStateController } from '../../data/user-state';
import type { SessionLifetime } from '../../session/lifetime';
import { api } from '../../session/native-client';
import { createUserStateControls, paintWatchedBadges } from './user-state-controls';

type UserStateRuntimeDependencies = Pick<Parameters<typeof createUserStateController>[0], 'data' | 'browse' | 'markDirty' | 'unknownField'> & {
    sessionLifetime: SessionLifetime;
};

/**
 * Compose the owned user state and the controls that read or update it.
 * @param deps Live actor and deferred Home and Browse collaborators.
 * @returns The shared state and its native playback, favorite, and watched controls.
 */
export function createUserStateRuntime(deps: UserStateRuntimeDependencies) {
    const { data, browse, markDirty, unknownField, sessionLifetime } = deps;
    const UserState = createUserStateController({
        api, data, stateRequest, stampState, unknownField,
        browse, markDirty, deferred: deferItemRead, paintWatchedBadges
    });
    // A missing resume position must not become a native Play action at zero.
    const { PlaybackGuard, favButton, watchedButton } = createUserStateControls({ data, userState: UserState, markDirty, sessionLifetime });
    return { UserState, PlaybackGuard, favButton, watchedButton };
}
