import { scheduleFrame } from '../../core/scheduler';
import { createPreviewCast } from './cast';
import { createPreviewController } from './controller';

type Preview = Parameters<typeof createPreviewController>[0];
type CastDeps = Parameters<typeof createPreviewCast>[0];
type Content = Omit<Preview['content'], 'data' | 'userState' | 'remember' | 'openCast' | 'searchParams'>;

export type PreviewChunkDependencies = Content &
    Pick<Preview, 'libraryHover' | 'api' | 'userId' | 'data' | 'userState' | 'items' | 'remember' | 'finePointer' | 'reducedMotion' | 'browse'> &
    Pick<Preview['content'], 'data' | 'userState' | 'remember'> &
    Pick<CastDeps, 'data' | 'imageUrl' | 'img' | 'sessionLifetime'> & {
    panelHistory: CastDeps['history'];
};

export interface PreviewChunkOwner {
    Pop: ReturnType<typeof createPreviewController>;
    Cast: ReturnType<typeof createPreviewCast>;
}

/**
 * Assemble the deferred Pop controller and Cast sheet on demand once preview interactions trigger `preview.js`.
 * @param deps Live LibraryHover, PanelHistory, runtime owners, and navigation callbacks.
 * @returns The mounted Pop and Cast controllers.
 */
export function createPreviewChunk(deps: PreviewChunkDependencies): PreviewChunkOwner {
    const { api, userId, data, userState, items, remember, browse, finePointer, reducedMotion, playback,
        shortcutAttrs, setShortcutAttrs, posterUrl, landscapeArt, backdropUrl, logoUrl, imageUrl, dpr, img,
        progress, remaining, favButton, watchedButton, sessionLifetime, libraryHover, panelHistory } = deps;
    const Pop = createPreviewController({
        libraryHover, userState, data, items, userId, api, remember, finePointer, reducedMotion, browse, sessionLifetime,
        // Keep the platform URL parser used by the native preview path.
        searchParams: function (query) { return new URLSearchParams(query); },
        parseUrl: function (href, base) { return new URL(href, base); },
        frame: scheduleFrame,
        cancelFrame: function (id) { cancelAnimationFrame(id); },
        content: {
            data, userState, playback, remember, shortcutAttrs, setShortcutAttrs,
            posterUrl, landscapeArt, backdropUrl, logoUrl, imageUrl, dpr, img, progress, remaining, favButton, watchedButton,
            openCast: function (item, opener) { Cast.open(item, opener); },
            searchParams: function (query) { return new URLSearchParams(query as Record<string, string>); }
        }
    });
    const Cast = createPreviewCast({
        data, history: panelHistory, pop: function () { return Pop; }, imageUrl, img, sessionLifetime,
        // Jellyfin Web already relies on native promises for item loading.
        defer: function (read) { return Promise.resolve().then(read); }
    });
    return { Pop, Cast };
}
