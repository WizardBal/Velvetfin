import { homeVisible } from '../router/home-route';
import type { HomeRoot } from '../ui/rows/home-state';
import { createVisibilityController } from './controller';
import { VisibilityChangedError, VisibilityUnknownError } from './errors';

type Visibility = Parameters<typeof createVisibilityController>[0];
type RuntimeDependencies = Pick<Visibility, 'prefs' | 'settings' | 'getJSON' | 'sessionLifetime'> & {
    userState(this: void): ReturnType<Visibility['userState']>;
    home(this: void): ReturnType<Visibility['home']> & { root: HomeRoot | null };
    browse(this: void): ReturnType<Visibility['browse']> & { isOpen(): boolean; urlKey(): string | null };
    data(this: void): { emptyParents: { clear(): void } };
    services(this: void): { invalidate(): void };
};

/**
 * Bind library visibility to the current Home, Browse and library owners.
 * @param deps The existing endpoint reader and lazily resolved runtime owners.
 * @returns The live visibility controller.
 */
export function createVisibilityRuntime(deps: RuntimeDependencies) {
    const { prefs, settings, getJSON, sessionLifetime, userState, home, browse, data, services } = deps;
    return createVisibilityController({
        prefs, settings, getJSON, sessionLifetime, userState, home, browse,
        // Jellyfin Web already relies on native promises for item loading.
        all: function <T>(pending: Promise<T>[]) { return Promise.all(pending); },
        resolved: function () { return Promise.resolve(); },
        refreshHome: function () { home().refreshAll(); },
        coldHome: function () {
            const root = home().root;
            return !!(root && root._mqActor && sessionLifetime.isActive(root._mqActor) && homeVisible(root) && !browse().isOpen() && !browse().urlKey() &&
                !root.querySelector('.mqh-card[data-id]:not(.mqh-card--library), .mqh-slide[data-id]'));
        },
        clearEmptyParents: function () { data().emptyParents.clear(); },
        invalidateServices: function () { services().invalidate(); },
        VisibilityUnknownError, VisibilityChangedError
    });
}
