import { loadChunk } from './chunk-loader';
import { createDeferredJob } from './deferred-job';
import { bindDragScroll, hasHorizontalOverflow } from './drag-scroll';
import { bindClick, el } from './dom';
import { ensureStylesheet } from './lazy-style';
import { monotonicNow, scheduleFrame } from './scheduler';
import { norm, shuffle, uniqueBy } from '../data/collections';
import { hasLocalTrailers, loadLocalTrailer } from '../data/local-trailers';
import { compareServiceCodeUnits, normalizeServiceName, readServiceSettings } from '../data/service-settings';
import { icon } from '../icons/icons';
import { duration, episodeLabel } from '../media/playback';
import { createSpecBadge, extractMediaSpecs } from '../media/specs';
import { hashParts, setUrl, urlKey } from '../router/hash';
import { createViewLifetime, requireCurrentSession, waitForSession, waitForView } from '../session/lifetime';
import { storageGet, storageSet } from '../storage/browser-storage';
import { watchPanelRoute } from '../ui/customize/history';

export interface ChunkHost {
    readonly el: typeof el;
    readonly bindClick: typeof bindClick;
    readonly icon: typeof icon;
    readonly loadChunk: typeof loadChunk;
    readonly ensureStylesheet: typeof ensureStylesheet;
    readonly duration: typeof duration;
    readonly episodeLabel: typeof episodeLabel;
    readonly extractMediaSpecs: typeof extractMediaSpecs;
    readonly createSpecBadge: typeof createSpecBadge;
    readonly norm: typeof norm;
    readonly hasLocalTrailers: typeof hasLocalTrailers;
    readonly loadLocalTrailer: typeof loadLocalTrailer;
    readonly shuffle: typeof shuffle;
    readonly uniqueBy: typeof uniqueBy;
    readonly compareServiceCodeUnits: typeof compareServiceCodeUnits;
    readonly normalizeServiceName: typeof normalizeServiceName;
    readonly readServiceSettings: typeof readServiceSettings;
    readonly hashParts: typeof hashParts;
    readonly setUrl: typeof setUrl;
    readonly urlKey: typeof urlKey;
    readonly bindDragScroll: typeof bindDragScroll;
    readonly hasHorizontalOverflow: typeof hasHorizontalOverflow;
    readonly createDeferredJob: typeof createDeferredJob;
    readonly monotonicNow: typeof monotonicNow;
    readonly scheduleFrame: typeof scheduleFrame;
    readonly createViewLifetime: typeof createViewLifetime;
    readonly waitForView: typeof waitForView;
    readonly waitForSession: typeof waitForSession;
    readonly requireCurrentSession: typeof requireCurrentSession;
    readonly storageGet: typeof storageGet;
    readonly storageSet: typeof storageSet;
    readonly watchPanelRoute: typeof watchPanelRoute;
}

/**
 * Expose shared runtime utility functions so on-demand UI chunks do not duplicate them.
 */
export function installChunkHost(): void {
    window.__velvetfinChunks = window.__velvetfinChunks || {};
    window.__velvetfinChunks.host = {
        el,
        bindClick,
        icon,
        loadChunk,
        ensureStylesheet,
        duration,
        episodeLabel,
        extractMediaSpecs,
        createSpecBadge,
        norm,
        hasLocalTrailers,
        loadLocalTrailer,
        shuffle,
        uniqueBy,
        compareServiceCodeUnits,
        normalizeServiceName,
        readServiceSettings,
        hashParts,
        setUrl,
        urlKey,
        bindDragScroll,
        hasHorizontalOverflow,
        createDeferredJob,
        monotonicNow,
        scheduleFrame,
        createViewLifetime,
        waitForView,
        waitForSession,
        requireCurrentSession,
        storageGet,
        storageSet,
        watchPanelRoute
    };
}
