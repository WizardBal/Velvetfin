import type { ActorScope } from '../storage/scope';
import { isLoginRoute } from './hash';

type Ready = (key: string, callback: () => void) => void;
type Prepare = (page: HTMLElement | null) => unknown;
const nativeLibraryPageSelector = '.libraryPage:not(#indexPage, #itemDetailPage, #videoOsdPage)';

interface ResizeDependencies {
    customize: { ensureButton(): void };
    home: { root: HTMLElement | null; topOffset(tab: HTMLElement): number };
    setArtworkViewportWidth: (width: number) => void;
    frame(callback: FrameRequestCallback): number;
}

interface RouterDependencies {
    runMaintenance(historyTraversal?: boolean): void;
    updateMaintenanceTimer(): void;
    userId(this: void): unknown;
    userState: { ensure(actor: ActorScope): void; invalidate(): void };
    data: { scope(): ActorScope };
    customize: { refreshButton(): void };
    home: { hide(): void; resumeTab(): void };
    browse: { node: HTMLElement | null; sync(options?: { historyTraversal?: boolean }): void; syncLibrary(page?: HTMLElement | null, tabIndex?: number): void;
        detachLibrary(page?: HTMLElement | null): void; onScroll(): void; homeClick(event: MouseEvent): void; onClick(event: MouseEvent): void;
        urlKey(): string | null; close(options: { fromUrl: boolean }): void; setUrl(key: null, push: boolean): unknown };
    pop: { root: HTMLElement | null; cancel(): void; close(immediate: boolean): void; attach(root: HTMLElement): void; touchActivate(event: MouseEvent): boolean };
    libraryHover: { prepare: Prepare; eligible(page: HTMLElement | null): boolean; stopArtwork: Prepare };
    trackSelects: { close(): void };
    details: { prepare(page: HTMLElement, params: unknown): void; hide(page: HTMLElement): void; modal: { page: HTMLElement } | null; closeModal(restore: boolean): void };
    playback: { shown(page: HTMLElement): void; restoreBackground: Prepare };
    metadataTree: { mount: Prepare; stop: Prepare };
    themeGate: { libraryRoute(): unknown };
    services: { homeRoute(): unknown };
    visibility: { releaseInventory(): void };
    whenReady: Ready;
    showReadyHome(this: void): void;
}

interface BootstrapDependencies {
    whenReady: Ready;
    showReadyHome(this: void): void;
    metadataTree: { mount: Prepare };
    details: { watchClient(): void };
    visibility: { watchClient(): void };
    prefs: { load(): Promise<unknown> };
    privateSettings: { load(): Promise<unknown> };
    config: { home: boolean };
    browse: Pick<RouterDependencies['browse'], 'syncLibrary'>;
    services: RouterDependencies['services'];
    libraryHover: RouterDependencies['libraryHover'];
    pop: Pick<RouterDependencies['pop'], 'attach'>;
    customize: { watch(): void };
}

/**
 * Install the original single-frame resize handler before creating readiness.
 * @param deps The live Home and Customize owners.
 */
export function bindRuntimeResize(deps: ResizeDependencies): void {
    let resizeQueued = false;
    window.addEventListener('resize', function () {
        deps.setArtworkViewportWidth(window.innerWidth);
        if (resizeQueued) return;
        resizeQueued = true;
        deps.frame(function () {
            resizeQueued = false;
            deps.customize.ensureButton();
            const root = deps.home.root;
            const tab = root && root.isConnected && root.parentElement;
            if (tab) root.style.setProperty('--mqh-top', deps.home.topOffset(tab) + 'px');
        });
    });
}

/**
 * Preserve native preparation order before the next page is shown.
 * @param deps The live page and preview owners.
 * @param event The native view event.
 */
function beforeRuntimeViewShow(deps: RouterDependencies, event: Event): void {
    const native = event as CustomEvent<{ params?: unknown } | null>;
    const page = native.target as HTMLElement | null;
    if (page && !page.isConnected && page.matches?.(nativeLibraryPageSelector)) return;
    deps.runMaintenance();
    deps.trackSelects.close();
    deps.pop.cancel(); deps.pop.close(true);
    if (page && page.id === 'itemDetailPage') deps.details.prepare(page, native.detail && native.detail.params);
    else deps.libraryHover.prepare(page);
}

/**
 * Release enhancements owned by the outgoing native page.
 * @param deps The live page and preview owners.
 * @param event The native view event.
 */
function beforeRuntimeViewHide(deps: RouterDependencies, event: Event): void {
    deps.runMaintenance();
    const page = event.target as HTMLElement | null;
    deps.playback.restoreBackground(page);
    deps.browse.detachLibrary(page);
    deps.metadataTree.stop(page);
    deps.trackSelects.close();
    deps.libraryHover.stopArtwork(page);
    if (page?.id === 'itemDetailPage') deps.details.hide(page);
    if (deps.details.modal && deps.details.modal.page === page) deps.details.closeModal(false);
    if (deps.pop.root && (deps.pop.root === page || page && page.contains && page.contains(deps.pop.root))) deps.pop.root = null;
}

/**
 * Ignore Details events that finish after the active surface has changed.
 * @param page The native page sending viewshow.
 * @param deps The live route checks.
 * @returns Whether the event belongs to retired Details.
 */
function staleRuntimeDetails(page: HTMLElement, deps: RouterDependencies): boolean {
    return page.id === 'itemDetailPage' &&
        (!page.isConnected || page.classList.contains('hide') || !!deps.themeGate.libraryRoute() || !!deps.services.homeRoute());
}

/**
 * Ignore native cached library events after their page hides or leaves the document.
 * @param page The native page sending viewshow.
 * @returns Whether the event belongs to an unavailable native library page.
 */
function staleRuntimeLibrary(page: HTMLElement): boolean {
    return (!page.isConnected || page.classList.contains('hide')) && page.matches(nativeLibraryPageSelector);
}

const syncLibraryView = (deps: Pick<BootstrapDependencies, 'browse' | 'libraryHover' | 'pop'>, page: HTMLElement | null): boolean => {
    if (!page) return false;
    deps.browse.syncLibrary(page);
    if (page.classList.contains('mqh-library-mounted')) return true;
    if (deps.libraryHover.eligible(page)) { deps.libraryHover.prepare(page); deps.pop.attach(page); return true; }
    return false;
};

/**
 * Apply the current native surface's mounted behaviors in their existing order.
 * @param deps The live page owners and startup gate.
 * @param event The native view event.
 */
function runtimeViewShown(deps: RouterDependencies, event: Event): void {
    deps.runMaintenance();
    const page = event.target as HTMLElement | null;
    if (!page || !page.classList || staleRuntimeDetails(page, deps) || staleRuntimeLibrary(page)) return;
    if (page.id === 'loginPage' && isLoginRoute(location.hash) && page.getClientRects().length) {
        deps.visibility.releaseInventory();
    }
    deps.playback.shown(page);
    deps.metadataTree.mount(page);
    if (page.id === 'indexPage') {
        if (deps.browse.node && !deps.browse.urlKey()) { deps.browse.close({ fromUrl: true }); deps.browse.setUrl(null, false); }
        deps.whenReady('home', deps.showReadyHome);
    } else {
        deps.home.hide();
        if (!syncLibraryView(deps, page)) deps.pop.root = null;
    }
    deps.whenReady('customize', function () { deps.customize.refreshButton(); });
}

const syncLibraryTabSwitch = (deps: RouterDependencies, event: Event, detachOnly: boolean): void => {
    const { target, detail } = event as CustomEvent<{ selectedTabIndex?: number }>;
    const idx = detail?.selectedTabIndex;
    if (!(target instanceof HTMLElement) || !target.matches('.headerTabs [is="emby-tabs"]')) return;
    if (deps.services.homeRoute()) { if (!detachOnly && idx === 0) deps.home.resumeTab(); }
    else if (!detachOnly || (typeof idx === 'number' && idx !== 0)) deps.browse.syncLibrary(null, idx);
};

const bindLibraryTabBeforeChange = (deps: RouterDependencies): void => {
    document.addEventListener('beforetabchange', (event: Event) => { syncLibraryTabSwitch(deps, event, true); }, true);
};

/**
 * Register native routing and page events on their existing targets and phases.
 * @param deps Live state, route, and page owners.
 */
export function bindRuntimeNavigation(deps: RouterDependencies): void {
    const reconcileNavigation = function (event: Event) {
        const historyTraversal = event.type === 'popstate';
        deps.runMaintenance(historyTraversal);
        deps.browse.sync({ historyTraversal });
    };
    window.addEventListener('popstate', reconcileNavigation);
    window.addEventListener('hashchange', reconcileNavigation);
    // Native Home and Favorites share one page and switch without a viewshow.
    document.addEventListener('tabchange', (event: Event) => { syncLibraryTabSwitch(deps, event, false); }, true);
    window.addEventListener('scroll', function () { deps.browse.onScroll(); }, { passive: true });
    document.addEventListener('click', function (e) {
        if (deps.pop.touchActivate(e)) return;
        deps.browse.homeClick(e); deps.browse.onClick(e);
    }, true);
    let userStateWasHidden = document.hidden;
    document.addEventListener('visibilitychange', function () {
        deps.runMaintenance();
        deps.updateMaintenanceTimer();
        if (document.hidden) { userStateWasHidden = true; return; }
        if (userStateWasHidden && deps.userId()) { deps.userState.ensure(deps.data.scope()); deps.userState.invalidate(); }
        userStateWasHidden = false;
    }, true);
    document.addEventListener('viewbeforeshow', function (e) { beforeRuntimeViewShow(deps, e); }, true);
    document.addEventListener('viewbeforehide', function (e) { beforeRuntimeViewHide(deps, e); }, true);
    document.addEventListener('viewshow', function (e) { runtimeViewShown(deps, e); });
    bindLibraryTabBeforeChange(deps);
}

/**
 * Register bootstrap work and the existing Customize watcher after routing.
 * @param deps Live readiness and startup owners.
 */
export function startRuntimeViews(deps: BootstrapDependencies): void {
    deps.whenReady('bootstrap', function () {
        deps.metadataTree.mount(document.querySelector<HTMLElement>('.metadataEditorPage:not(.hide)'));
        deps.details.watchClient();
        deps.visibility.watchClient();
        void deps.prefs.load();
        if (deps.config.home && deps.services.homeRoute() && !document.documentElement.classList.contains('layout-tv')) {
            void deps.privateSettings.load();
        }
        syncLibraryView(deps, document.querySelector<HTMLElement>(nativeLibraryPageSelector + ':not(.hide)'));
    });
    deps.whenReady('home', deps.showReadyHome);
    if (document.body) deps.customize.watch();
    else document.addEventListener('DOMContentLoaded', function () { deps.customize.watch(); });
}
