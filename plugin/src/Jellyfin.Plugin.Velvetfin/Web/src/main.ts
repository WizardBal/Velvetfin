'use strict';

import { VisibilityChangedError } from './visibility/errors';
import { CARD_SIZE_FACTORS } from './prefs/card-sizes';
import { createCustomizeRuntime } from './ui/customize/runtime';
import { clearStaleCustomizePreview, invalidateCustomizeServiceViews } from './ui/customize/runtime-effects';
import { createDataRuntime } from './data/runtime';
import { velvetfinThemeGate } from './theme/theme-gate';
import { createItemCache } from './data/item-cache';
import { createItemReader, stateRequest, stampState } from './data/item-request';
import { createHomeReads } from './data/home-reads';
import { createPlaybackPresentation } from './media/playback';
import type { PlaybackItem } from './media/playback';
import { createArtworkRuntime } from './media/artwork-runtime';
import { createImageElement } from './ui/cards/image';
import { createUserStateRuntime } from './ui/cards/user-state-runtime';
import { createFeaturedController } from './ui/hero/controller';
import { createPreviewRuntime } from './ui/preview/runtime';
import { createHeroSeen } from './ui/hero/hero-seen';
import { installRuntimePublicSurface } from './core/runtime-public';
import { installChunkHost } from './core/chunk-host';
import { scheduleFrame } from './core/scheduler';
import { createLazy } from './ui/rows/lazy';
import { createHomeBrowseRuntime } from './ui/rows/home-browse-runtime';
import { bindRuntimeResize } from './router/wiring';
import { startRuntimeLifecycle } from './router/runtime-lifecycle';
import { createCardRowRuntime } from './ui/rows/card-row-runtime';
import { createServiceRuntime, SERVICES, NETWORKS } from './ui/rows/service-runtime';
import { cardDataSaverEnabled, createCardImages } from './ui/cards/deferred-images';
import { createServiceGroups } from './prefs/service-groups';
import { createPreferenceRuntime } from './prefs/runtime';
import { createVisibilityRuntime } from './visibility/runtime';
import { readRuntimeConfig } from './config/config';
import { createDetailsRuntime } from './ui/details/runtime';
import { createNativeRepairs } from './accessibility/native-repairs';
import { createSidebarRuntime } from './ui/sidebar/runtime';
import { createStartupReadiness } from './session/startup-readiness';
import { api, userId, exposedEvents, exposedManager } from './session/native-client';
import { createSessionLifetime } from './session/lifetime';

declare global {
    interface Window {
        __velvetfinHome?: boolean;
    }
}

type Preferences = Parameters<typeof createPreferenceRuntime>[0];
type Visibility = Parameters<typeof createVisibilityRuntime>[0];
type Data = Parameters<typeof createDataRuntime>[0];
type RuntimePlaybackItem = PlaybackItem & NonNullable<Parameters<ReturnType<Data['userState']>['read']>[0]>;

type RuntimeCoreDependencies = Pick<Preferences, 'refreshDetails' | 'refreshLibrary'> &
    Pick<Visibility, 'home' | 'browse'> & Pick<Data, 'userState'> & {
        observeImage: Parameters<typeof createImageElement>[1];
        services: Data['services'] & Visibility['services'];
    };

const readSessionActor = () => {
    const client = api();
    return { uid: userId(), client, server: client && typeof client.serverId === 'function' ? client.serverId() : null };
};

/**
 * Construct the shared browser state before installing the runtime surfaces.
 * @param deps Deferred access to the surfaces installed later in startup.
 * @returns The live shared owners and their existing callbacks.
 */
function createRuntimeCore(deps: RuntimeCoreDependencies) {
    const { userState, observeImage, refreshDetails, refreshLibrary, home, browse, services } = deps;
    const themeGate = velvetfinThemeGate();

    const CFG = readRuntimeConfig();

    const FINE_POINTER = window.matchMedia('(hover: hover) and (pointer: fine)');
    const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
    const PHONE = window.matchMedia('(max-width: 699px)');

    const { remaining, progress } = createPlaybackPresentation<RuntimePlaybackItem>(function (item) { return userState().readPlaybackState(item); });

    const USER_STATE_UNKNOWN = Symbol('userStateUnknown');
    const SERVICE_TITLE_RECORD = Symbol('serviceTitleRecord');

    const { artwork, LogoTone } = createArtworkRuntime(function () { return PrivateSettings.textTitles; });
    const { imageUrl, uncroppedCardUrl, uncroppedCardSrcset, dpr, landscapeArt, backdropUrl, posterUrl, logoUrl } = artwork;
    const img = createImageElement(LogoTone, observeImage);

    const {
        SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT, SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT,
        serviceText, ServiceValidationError, serviceGroups,
        cleanServiceDefinition, serviceCustomOrder, cleanServiceGroups, mergeServiceGroups
    } = createServiceGroups({
        getBuiltins: function () { return SERVICES.concat([NETWORKS]); }
    });
    const sessionLifetime = createSessionLifetime(readSessionActor);
    const { prefs: Prefs, Look, applyCardSizes, applySignedOutTheme, settings: PrivateSettings } = createPreferenceRuntime({
        api, userId, config: CFG, themeGate, reducedMotion: REDUCED_MOTION, cleanServiceGroups, sessionLifetime,
        serviceChoices: { ServiceValidationError, mergeServiceGroups },
        refreshDetails, refreshLibrary
    });
    REDUCED_MOTION.addEventListener?.('change', function () { Prefs.apply(); });

    const homeRead = createHomeReads(() => Data.scope(), () => CFG.homeReads === true && Prefs.homeOn(), sessionLifetime);
    // Jellyfin Web already requires promises for native item reads.
    const getJSON = createItemReader(function () { return Data; }, userState, function (value) { return Promise.resolve(value); }, homeRead);
    const Visibility = createVisibilityRuntime({
        prefs: Prefs, settings: PrivateSettings, getJSON, sessionLifetime,
        userState, home, browse,
        data: function () { return Data; }, services
    });
    const { HeroSeen } = createHeroSeen(userId);

    const { data: Data, retryVisibility } = createDataRuntime({
        visibility: Visibility, sessionLifetime, getJSON, config: CFG, prefs: Prefs, history: HeroSeen, logoUrl,
        userState, services
    });

    const { Items, remember } = createItemCache(Data, userState);

    return {
        themeGate, CFG, FINE_POINTER, REDUCED_MOTION, PHONE, remaining, progress, USER_STATE_UNKNOWN, SERVICE_TITLE_RECORD,
        LogoTone, imageUrl, uncroppedCardUrl, uncroppedCardSrcset, dpr, landscapeArt, backdropUrl, posterUrl, logoUrl, img,
        SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT, SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT, serviceText, ServiceValidationError,
        serviceGroups, cleanServiceDefinition, serviceCustomOrder, Prefs, Look, applyCardSizes, applySignedOutTheme, PrivateSettings,
        sessionLifetime, Visibility, Data, retryVisibility, Items, remember
    };
}

type HomeBrowseOwners = ReturnType<typeof createHomeBrowseRuntime>;
type RuntimePresentationDependencies = Pick<ReturnType<typeof createRuntimeCore>,
    'themeGate' | 'CFG' | 'FINE_POINTER' | 'REDUCED_MOTION' | 'PHONE' | 'remaining' | 'progress' | 'USER_STATE_UNKNOWN' |
    'SERVICE_TITLE_RECORD' | 'LogoTone' | 'imageUrl' | 'uncroppedCardUrl' | 'dpr' | 'landscapeArt' | 'backdropUrl' | 'posterUrl' |
    'logoUrl' | 'img' | 'serviceCustomOrder' | 'Prefs' | 'sessionLifetime' | 'Visibility' | 'Data' | 'retryVisibility' | 'Items' | 'remember'> & {
        home: () => HomeBrowseOwners['Home'];
        browse: () => HomeBrowseOwners['browseController']['browse'];
        startArtwork: Parameters<typeof createPreviewRuntime>[0]['startArtwork'];
    };

/**
 * Construct card presentation and the shared user-facing controllers before view setup.
 * @param deps Shared core state and deferred access to the later view owners.
 * @returns The presentation owners required to set up and run the views.
 */
function createRuntimePresentation(deps: RuntimePresentationDependencies) {
    const {
        themeGate, CFG, FINE_POINTER, REDUCED_MOTION, PHONE, remaining, progress, USER_STATE_UNKNOWN,
        SERVICE_TITLE_RECORD, LogoTone, imageUrl, uncroppedCardUrl, dpr, landscapeArt, backdropUrl, posterUrl,
        logoUrl, img, serviceCustomOrder, Prefs, sessionLifetime, Visibility, Data, retryVisibility, Items, remember,
        home, browse, startArtwork
    } = deps;

    /** Native image lazy loading prefetches beyond clipped rows; only expose visible card sources. */
    const CardImages = createCardImages(Data, Visibility, cardDataSaverEnabled);

    /** Loads rows as they come near the screen, so long homes stay quick. */
    const Lazy = createLazy(Data);

    const { cardFactory, rowPresentation } = createCardRowRuntime({
        api, userState: function () { return UserState; }, playback: function () { return PlaybackGuard; },
        prefs: Prefs, serviceTitleRecord: SERVICE_TITLE_RECORD, remember, img, posterUrl, logoUrl, landscapeArt, imageUrl,
        dpr, remaining, progress, lazy: Lazy, cardImages: CardImages, reducedMotion: REDUCED_MOTION,
        openBrowse: function (key) { browse().open(key); }
    });
    const { shortcutAttrs, setShortcutAttrs, setViewportWidth: setArtworkViewportWidth } = cardFactory;
    const { releaseTracks, buildTrack, homePoster, buildRow, skeletonRow, cardsFor, moreCard, fillRow } = rowPresentation;

    const Services = createServiceRuntime({
        data: Data, prefs: Prefs, visibility: Visibility, sessionLifetime, recordMarker: SERVICE_TITLE_RECORD,
        home, browse, userState: function () { return UserState; },
        history: function () { return PanelHistory; }, serviceCustomOrder, stateRequest, stampState, retryVisibility, VisibilityChangedError,
        buildTrack, cardsFor, moreCard, releaseTracks, homePoster, posterUrl, img, lazy: Lazy, buildRow
    });

    const { UserState, PlaybackGuard, favButton, watchedButton } = createUserStateRuntime({
        data: Data, sessionLifetime, unknownField: USER_STATE_UNKNOWN,
        browse, markDirty: function (key) { home().markDirty(key); }
    });

    const Hero = createFeaturedController({
        data: Data, prefs: Prefs, config: CFG, phone: PHONE, favButton, sessionLifetime,
        posterUrl, backdropUrl, logoUrl, logoTone: LogoTone, progress, remaining,
        shortcutAttrs, setShortcutAttrs, playback: PlaybackGuard, userState: UserState, remember
    });

    const { LibraryHover, Pop, PanelHistory } = createPreviewRuntime({
        api, userId, libraryRoute: () => themeGate.libraryRoute(), themeOn: () => Prefs.themeOn(),
        librarySize: () => Prefs.values?.cardSizes?.library,
        cardSizeFactor: size => CARD_SIZE_FACTORS[size!], data: Data, userState: UserState, items: Items, remember,
        startArtwork, browse, sessionLifetime,
        finePointer: FINE_POINTER, reducedMotion: REDUCED_MOTION, uncroppedCardUrl,
        playback: PlaybackGuard, shortcutAttrs, setShortcutAttrs, posterUrl, landscapeArt, backdropUrl, logoUrl,
        imageUrl, dpr, img, progress, remaining, favButton, watchedButton
    });

    return {
        CardImages, Lazy, releaseTracks, skeletonRow, cardsFor, fillRow, Services, UserState, Hero,
        LibraryHover, Pop, PanelHistory, setArtworkViewportWidth
    };
}

type RuntimeSurfaceDependencies = Pick<ReturnType<typeof createRuntimeCore>,
    'themeGate' | 'CFG' | 'PHONE' | 'LogoTone' | 'uncroppedCardUrl' | 'uncroppedCardSrcset' | 'backdropUrl' |
    'SERVICE_BUILTIN_KEYS' | 'SERVICE_GROUP_LIMIT' | 'SERVICE_ALIAS_LIMIT' | 'SERVICE_TEXT_LIMIT' | 'serviceText' |
    'ServiceValidationError' | 'serviceGroups' | 'cleanServiceDefinition' | 'serviceCustomOrder' | 'Prefs' | 'Look' |
    'PrivateSettings' | 'sessionLifetime' | 'Visibility' | 'Data' | 'retryVisibility' | 'Items'> &
    Omit<ReturnType<typeof createRuntimePresentation>, 'setArtworkViewportWidth'>;

/**
 * Construct the view owners before activating the browser lifecycle.
 * @param deps The shared core and presentation owners.
 * @returns The views used by the deferred callbacks and lifecycle wiring.
 */
function createRuntimeSurfaces(deps: RuntimeSurfaceDependencies) {
    const {
        themeGate, CFG, PHONE, LogoTone, uncroppedCardUrl, uncroppedCardSrcset, backdropUrl, SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT,
        SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT, serviceText, ServiceValidationError, serviceGroups, cleanServiceDefinition, serviceCustomOrder,
        Prefs, Look, PrivateSettings, sessionLifetime, Visibility, Data, retryVisibility, Items, CardImages, Lazy, releaseTracks,
        skeletonRow, cardsFor, fillRow, Services, UserState, Hero, LibraryHover, Pop, PanelHistory
    } = deps;

    const Customize = createCustomizeRuntime({
        config: CFG, history: PanelHistory, userId, data: Data, prefs: Prefs, settings: PrivateSettings, visibility: Visibility,
        sessionSignal: actor => sessionLifetime.adopt(actor).signal,
        services: Services, validation: { SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT, SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT,
            serviceText, ServiceValidationError, serviceGroups, cleanServiceDefinition, serviceCustomOrder },
        nativeRepairs: function () {
            return { cards: NativeCards, library: NativeLibraryControls, editor: NativeEditorControls, playback: NativePlaybackControls, admin: NativeAdmin };
        },
        clearStalePreview: function () { clearStaleCustomizePreview(Prefs, Look, themeGate, Data, Details); },
        invalidateServiceViews: function () { invalidateCustomizeServiceViews(Services, Browse); },
        refreshHome: function () { Home.refreshAll(); }
    });

    const { Home, browseController } = createHomeBrowseRuntime({
        data: Data, pop: Pop, libraryHover: LibraryHover, prefs: Prefs, settings: PrivateSettings, visibility: Visibility, services: Services,
        userState: UserState, config: CFG, userId, sessionLifetime, releaseTracks, retryVisibility, lazy: Lazy,
        newHero: function (root) { return new Hero(root); }, phone: function () { return PHONE.matches; },
        skeleton: skeletonRow, fillRow, cardsFor, releaseImages: function (root) { CardImages.release(root); }
    });
    const { browse: Browse } = browseController;

    const { details: Details, tracks: TrackSelects, artwork: CardArtwork } = createDetailsRuntime({
        getClient: api, data: Data, userState: UserState, stampState, items: Items, prefs: Prefs, backdropUrl, sessionLifetime,
        logoTone: LogoTone, libraryHover: LibraryHover, history: PanelHistory, pop: Pop, uncroppedCardUrl, uncroppedCardSrcset
    });

    const {
        playback: NativePlaybackControls, library: NativeLibraryControls, cards: NativeCards,
        admin: NativeAdmin, editor: NativeEditorControls, metadataTree: MetadataTree
    } = createNativeRepairs();

    return { Customize, Home, Browse, Details, TrackSelects, CardArtwork, NativePlaybackControls, MetadataTree };
}

/** Install the browser runtime once per page. */
function startRuntime(): void {
    'use strict';

    if (window.__velvetfinHome) return;
    window.__velvetfinHome = true;
    installChunkHost();

    const runtimeCore = createRuntimeCore({
        userState: function () { return UserState; },
        observeImage: function (node, src, watch) { CardImages.observe(node, src, watch); },
        refreshDetails: function () { Details.refreshTheme(); },
        refreshLibrary: function () { LibraryHover.refresh(); },
        home: function () { return Home; },
        browse: function () { return Browse; },
        services: function () { return Services; }
    });
    const {
        themeGate, CFG, FINE_POINTER, REDUCED_MOTION, PHONE, remaining, progress, USER_STATE_UNKNOWN, SERVICE_TITLE_RECORD,
        LogoTone, imageUrl, uncroppedCardUrl, uncroppedCardSrcset, dpr, landscapeArt, backdropUrl, posterUrl, logoUrl, img,
        SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT, SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT, serviceText, ServiceValidationError,
        serviceGroups, cleanServiceDefinition, serviceCustomOrder, Prefs, Look, applyCardSizes, applySignedOutTheme, PrivateSettings,
        sessionLifetime, Visibility, Data, retryVisibility, Items, remember
    } = runtimeCore;

    const runtimePresentation = createRuntimePresentation({
        themeGate, CFG, FINE_POINTER, REDUCED_MOTION, PHONE, remaining, progress, USER_STATE_UNKNOWN,
        SERVICE_TITLE_RECORD, LogoTone, imageUrl, uncroppedCardUrl, dpr, landscapeArt, backdropUrl, posterUrl,
        logoUrl, img, serviceCustomOrder, Prefs, sessionLifetime, Visibility, Data, retryVisibility, Items, remember,
        home: function () { return Home; },
        browse: function () { return Browse; },
        startArtwork: (record, roots) => CardArtwork.start(record, roots)
    });
    const {
        CardImages, Lazy, releaseTracks, skeletonRow, cardsFor, fillRow, Services, UserState, Hero,
        LibraryHover, Pop, PanelHistory, setArtworkViewportWidth
    } = runtimePresentation;
    const runtimeSurfaces = createRuntimeSurfaces({
        themeGate, CFG, PHONE, LogoTone, uncroppedCardUrl, uncroppedCardSrcset, backdropUrl, SERVICE_BUILTIN_KEYS, SERVICE_GROUP_LIMIT,
        SERVICE_ALIAS_LIMIT, SERVICE_TEXT_LIMIT, serviceText, ServiceValidationError, serviceGroups, cleanServiceDefinition, serviceCustomOrder,
        Prefs, Look, PrivateSettings, sessionLifetime, Visibility, Data, retryVisibility, Items, CardImages, Lazy, releaseTracks,
        skeletonRow, cardsFor, fillRow, Services, UserState, Hero, LibraryHover, Pop, PanelHistory
    });
    const { Customize, Home, Browse, Details, TrackSelects, CardArtwork, NativePlaybackControls, MetadataTree } = runtimeSurfaces;
    const Sidebar = createSidebarRuntime({ prefs: Prefs, visibility: Visibility, sessionLifetime, customize: Customize, data: Data });
    // ── Wiring ────────────────────────────────────────────────────────────
    bindRuntimeResize({ customize: Customize, home: Home, setArtworkViewportWidth, frame: scheduleFrame });
    const { whenReady, showReadyHome, revision: readyHomeRevision } = createStartupReadiness({ api, userId, data: Data, home: Home });
    startRuntimeLifecycle({
        api, userId, whenReady, showReadyHome, readyRevision: readyHomeRevision, lifetime: sessionLifetime,
        exposedEvents, exposedManager, applySignedOutTheme, applyCardSizes, config: CFG, prefs: Prefs,
        privateSettings: PrivateSettings, visibility: Visibility, userState: UserState, home: Home,
        services: Services, data: Data, items: Items, browse: Browse, libraryHover: LibraryHover,
        cardImages: CardImages, details: Details, customize: Customize, metadataTree: MetadataTree,
        themeGate, pop: Pop, look: Look, trackSelects: TrackSelects, playback: NativePlaybackControls
    });
    Sidebar.sync();
    installRuntimePublicSurface({ config: CFG, prefs: Prefs, customize: Customize, home: Home, browse: Browse });
}

startRuntime();
