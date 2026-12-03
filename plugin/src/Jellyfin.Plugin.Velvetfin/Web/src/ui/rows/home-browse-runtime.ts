import { DECADES, MIN_GENRE_TITLES, ROW_NAMES } from '../../config/home-choices';
import { scheduleFrame } from '../../core/scheduler';
import { newEpisodesTag } from '../../data/item-dates';
import { homeVisible } from '../../router/home-route';
import { sessionGet, sessionSet } from '../../storage/browser-storage';
import { VisibilityChangedError, VisibilityUnknownError } from '../../visibility/errors';
import { createBrowseController } from '../browse/controller';
import { cardFocus, restoreCardFocus } from '../cards/focus';
import { createHomeController } from './home-controller';
import { createHomeRoot } from './home-root';
import { NETWORKS, SERVICES } from './service-runtime';

type Home = Parameters<typeof createHomeController>[0];
type Browse = Parameters<typeof createBrowseController>[0];
type HomeBrowseDependencies = Omit<Home, 'browse' | 'rowNames' | 'decades' | 'minGenreTitles' | 'newEpisodesTag' |
    'VisibilityChangedError' | 'VisibilityUnknownError' | 'frame' | 'loadSettings' | 'createRoot' |
    'homeVisible' | 'cardFocus' | 'restoreCardFocus' | 'prefs' | 'settings' | 'data' | 'userState'> &
    Pick<Browse, 'visibility' | 'services' | 'pop' | 'userId' | 'cardsFor' | 'releaseImages' | 'releaseTracks' | 'retryVisibility' | 'libraryHover'> & {
        data: Home['data'] & Browse['data'];
        userState: Home['userState'] & Browse['userState'];
        prefs: Home['prefs'] & { load(): Promise<unknown>; themeOn(): boolean; infiniteScrollOn(): boolean; libraryBrowseOn(): boolean; values?: { cardTitles?: string | null } | null };
        settings: Home['settings'] & { load(): Promise<unknown> };
    };

/**
 * Compose Home before Browse, with the same deferred link between their owners.
 * @param deps Live item, visibility, preferences and presentation owners.
 * @returns The Home owner and the corresponding Browse controller.
 */
export function createHomeBrowseRuntime(deps: HomeBrowseDependencies) {
    const { data, pop, prefs, settings, visibility, services, userState, config, userId, sessionLifetime,
        releaseTracks, retryVisibility, newHero, phone, skeleton, fillRow, lazy, cardsFor, releaseImages, libraryHover } = deps;
    const Home = createHomeController({
        data, browse: function (): ReturnType<typeof createBrowseController>['browse'] { return Browse; },
        pop, prefs, settings, visibility, services, userState, config, userId, sessionLifetime, releaseTracks,
        retryVisibility, homeVisible, cardFocus, restoreCardFocus, newHero, phone, skeleton, fillRow, rowNames: ROW_NAMES,
        decades: DECADES, minGenreTitles: MIN_GENRE_TITLES, newEpisodesTag, VisibilityChangedError, VisibilityUnknownError, lazy,
        frame: scheduleFrame,
        // Jellyfin Web already requires promises.
        loadSettings: function () { return Promise.all([settings.load(), prefs.load()]); },
        createRoot: createHomeRoot
    });
    const browseController = createBrowseController({
        data, visibility, services, home: Home, pop, prefs, userState, libraryHover, sessionLifetime,
        rowNames: ROW_NAMES, decades: DECADES, builtins: SERVICES, other: NETWORKS, newEpisodesTag, VisibilityChangedError,
        retryVisibility, cardsFor, cardFocus, restoreCardFocus, sessionGet, sessionSet, releaseImages,
        observerAvailable: function () { return 'IntersectionObserver' in window; },
        // Browse checks observerAvailable before constructing an observer.
        createObserver: function (callback) { return new IntersectionObserver(callback, { rootMargin: '1200px 0px 1200px 0px' }); },
        frame: scheduleFrame,
        homeOn: function () { return prefs.homeOn(); },
        homeVisible, userId, releaseTracks,
        // Keep the native URL parsers used by Jellyfin's route.
        parseUrl: function (value, base) { return new URL(value, base); },
        parseQuery: function (query) { return new URLSearchParams(query); }
    });
    const { browse: Browse } = browseController;
    return { Home, browseController };
}
