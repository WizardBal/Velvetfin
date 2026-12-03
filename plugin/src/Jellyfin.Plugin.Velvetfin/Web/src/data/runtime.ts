import { MIN_GENRE_TITLES } from '../config/home-choices';
import { api, userId } from '../session/native-client';
import { VisibilityChangedError, VisibilityUnknownError } from '../visibility/errors';
import { createDataController } from './controller';
import { daySeed, parseDate } from './item-dates';
import { FIELDS, IMAGE_TYPES } from './item-fields';
import type { createUserStateController } from './user-state';

type Data = Parameters<typeof createDataController>[0];
type UserState = ReturnType<typeof createUserStateController>;
type RuntimeDependencies = Pick<Data, 'visibility' | 'sessionLifetime' | 'getJSON' | 'config' | 'prefs' | 'history' | 'logoUrl'> & {
    userState(this: void): UserState;
    services(this: void): { titleRecord: Data['titleRecord'] };
};

/**
 * Bind Data's query policy to its live visibility and user-state owners.
 * @param deps The existing endpoint reader and later state and service owners.
 * @returns The live Data controller and its visibility retry operation.
 */
export function createDataRuntime(deps: RuntimeDependencies) {
    const { visibility, sessionLifetime, getJSON, config, prefs, history, logoUrl, userState, services } = deps;
    const runtime = createDataController({
        api, userId, fields: FIELDS, imageTypes: IMAGE_TYPES, visibility, sessionLifetime, getJSON,
        config, prefs, history, logoUrl, daySeed, minGenreTitles: MIN_GENRE_TITLES, parseDate,
        userState: {
            accept: function (item) { userState().accept(item); },
            read: function (item) { return userState().read(item); }
        },
        titleRecord: function (item) { return services().titleRecord(item); },
        playedGeneration: function () { return userState().playedGeneration; },
        flushPaint: function () { userState().flushPaint(); },
        // Jellyfin Web already relies on native promises for item loading.
        all: function (pending) { return Promise.all(pending); },
        allSettled: function (pending) { return Promise.allSettled(pending); },
        VisibilityChangedError, VisibilityUnknownError
    });
    return runtime;
}
