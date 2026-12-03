import { createHomeRoot } from '../rows/home-root';
import { norm } from '../../data/collections';
import type { ItemsEnvelope } from '../../data/item-request';
import { hashParts } from '../../router/hash';
import { requireCurrentSession, type SessionLifetime } from '../../session/lifetime';
import { storageGet } from '../../storage/browser-storage';
import type { ActorScope } from '../../storage/scope';
import type { FeedItem, FeedNode, FeedPage, FeedQuery, FeedState } from './types';

type LibraryCollectionType = 'movies' | 'tvshows' | 'mixed' | 'homevideos' | 'musicvideos';

interface LibraryRoute {
    path: string;
    parentId: string;
    collectionType: LibraryCollectionType;
    key: string;
}

const LIBRARY_ROUTE_TYPES = new Map<string, LibraryCollectionType>([
    ['#/movies', 'movies'],
    ['#/tv', 'tvshows'],
    ['#/mixed', 'mixed'],
    ['#/homevideos', 'homevideos'],
    ['#/musicvideos', 'musicvideos']
]);

const DEFAULT_LIBRARY_TABS = new Set(['', '0', 'movies', 'series', 'shows', 'media', 'videos']);

const parseLibraryRoute = (hash: string, makeParams: (query: string) => URLSearchParams): LibraryRoute | null => {
    const parts = hashParts(hash, makeParams);
    if (!parts) return null;
    let end = parts.path.length;
    while (end > 2 && parts.path.charCodeAt(end - 1) === 47) end--;
    const basePath = parts.path.slice(0, end).toLowerCase();
    const collectionType = LIBRARY_ROUTE_TYPES.get(basePath);
    if (!collectionType || parts.params.get('mqClassic') === '1') return null;
    if (!DEFAULT_LIBRARY_TABS.has((parts.params.get('tab') || '').toLowerCase())) return null;
    const parentId = (parts.params.get('topParentId') || parts.params.get('parentId') || '').trim();
    if (!parentId) return null;
    return { path: basePath, parentId, collectionType, key: 'library:' + collectionType + ':' + parentId };
};

interface LibraryHostPage extends HTMLElement {
    _mqLibraryRoot?: HTMLElement | null;
}

interface LibraryViewDescriptor {
    Id: string;
    Name?: string | null;
}

interface LibraryBrowseOwner {
    node: FeedNode | null;
    key: string | null;
    state: FeedState | null;
    def: { library?: { parentId: string; collectionType: string } } | null;
    open(key: string, opts?: { fromUrl?: boolean; targetRoot?: HTMLElement; preserveFocus?: boolean }): void;
    detach(): HTMLElement | null;
    setTitle(title: string): void;
}

interface LibraryHostDependencies {
    sessionLifetime: SessionLifetime;
    data: {
        scope(): ActorScope;
        base<Extra extends object>(extra: Extra): Extra;
        getJSON(path: 'Items', params: Record<string, unknown>, signal?: AbortSignal): Promise<ItemsEnvelope>;
    };
    acceptItem?(item: FeedItem): void;
    visibility: {
        views: LibraryViewDescriptor[] | null;
        getViews(): Promise<LibraryViewDescriptor[]>;
    };
    pop: {
        root: HTMLElement | null;
        cancel(): void;
        close(immediate: boolean): void;
        attach(root: HTMLElement): void;
    };
    libraryHover?: {
        eligible(page: HTMLElement | null): boolean;
        prepare(page: HTMLElement | null): void;
        stopArtwork(page: HTMLElement | null): void;
    };
    themeOn(): boolean;
    libraryBrowseOn(): boolean;
    userId(): ActorScope['uid'];
    parseQuery(query: string): URLSearchParams;
}

const VISIBLE_LIBRARY_SELECTOR = '.libraryPage:not(.hide):not(#indexPage):not(#itemDetailPage):not(#videoOsdPage)';

/**
 * Read one paginated batch directly for an explicit built-in library view without Home feed exclusions.
 * @param deps Active session, actor, and query builder dependencies.
 * @param params Items query parameters targeting a single library ParentId.
 * @param start First item index to fetch.
 * @param limit Maximum number of items to return.
 * @param signal Active view cancellation signal.
 * @returns Normalized page envelope for Browse paging.
 */
export async function readDirectLibraryPage(deps: Pick<LibraryHostDependencies, 'data' | 'acceptItem' | 'sessionLifetime'>,
    params: FeedQuery, start: number, limit: number, signal: AbortSignal): Promise<FeedPage> {
    requireCurrentSession(signal);
    const scope = deps.data.scope(), uid = typeof scope.uid === 'string' ? scope.uid : '';
    if (!uid || !scope.client || !deps.sessionLifetime.isActive(scope)) return { items: [], next: start, done: true, total: 0 };
    const query = deps.data.base(Object.assign({}, params, { StartIndex: start, Limit: limit, EnableTotalRecordCount: true }));
    const res = await deps.data.getJSON('Items', query, signal);
    requireCurrentSession(signal);
    if (!deps.sessionLifetime.isActive(scope)) return { items: [], next: start, done: true, total: 0 };
    const items = res.Items as FeedItem[];
    items.forEach(item => deps.acceptItem?.(item));
    const total = typeof res.TotalRecordCount === 'number' ? res.TotalRecordCount : null;
    const next = start + items.length;
    return { items, next, done: items.length < limit || (total !== null && next >= total), total };
}

const visibleLibraryPage = (candidate?: HTMLElement | null): LibraryHostPage | null => {
    if (candidate && candidate.classList.contains('libraryPage') && candidate.id !== 'indexPage' &&
        candidate.id !== 'itemDetailPage' && candidate.id !== 'videoOsdPage' &&
        candidate.isConnected && !candidate.classList.contains('hide')) {
        return candidate;
    }
    return document.querySelector<LibraryHostPage>(VISIBLE_LIBRARY_SELECTOR);
};

const unmountLibraryRoot = (owner: LibraryBrowseOwner, deps: LibraryHostDependencies, target?: HTMLElement | null): void => {
    const page = (target as LibraryHostPage | null) || owner.node?.closest<LibraryHostPage>('.libraryPage') || null;
    if (owner.node && (!target || owner.node.closest('.libraryPage') === target)) owner.detach();
    document.querySelectorAll<LibraryHostPage>('.libraryPage.mqh-library-mounted').forEach(mounted => {
        if (target && mounted !== target) return;
        const root = mounted._mqLibraryRoot;
        if (root) {
            if (deps.pop.root === root) { deps.pop.cancel(); deps.pop.close(true); deps.pop.root = null; }
            root.remove();
        }
        mounted.classList.remove('mqh-library-mounted');
    });
    if (!document.querySelector('.libraryPage.mqh-library-mounted')) document.documentElement.classList.remove('mqh-library-active');
    if (page && !page.classList.contains('hide') && page.isConnected && deps.libraryHover?.eligible(page)) {
        deps.libraryHover.prepare(page);
        deps.pop.attach(page);
    }
};

const applyResolvedTitle = (owner: LibraryBrowseOwner, deps: LibraryHostDependencies, key: string, parentId: string): void => {
    const applyFrom = (views: LibraryViewDescriptor[] | null | undefined): boolean => {
        const match = views?.find(view => norm(view.Id) === norm(parentId));
        if (!match?.Name || owner.key !== key || !owner.state) return false;
        owner.state.title = match.Name;
        owner.setTitle(match.Name);
        return true;
    };
    if (applyFrom(deps.visibility.views)) return;
    void deps.visibility.getViews().then(views => { applyFrom(views); }, () => { /* keep fallback title */ });
};

const createLibraryRoot = (): HTMLElement => {
    const root = createHomeRoot();
    root.classList.add('mqh-library-root');
    return root;
};

const activeLibraryTabZero = (page: HTMLElement, parentId: string, uid: unknown, explicitTabIndex?: number): boolean => {
    if (typeof explicitTabIndex === 'number') return explicitTabIndex === 0;
    const activeTab = page.querySelector<HTMLElement>('.pageTabContent.is-active');
    if (activeTab) {
        const idx = activeTab.getAttribute('data-index');
        if (idx !== null) return idx === '0';
        const tabs = Array.from(page.querySelectorAll('.pageTabContent'));
        if (tabs.length > 1) return tabs.indexOf(activeTab) === 0;
    }
    const tabBtn = document.querySelector<HTMLElement>('.headerTabs .emby-tab-button-active[data-index]');
    if (tabBtn) return tabBtn.getAttribute('data-index') === '0';
    const tabHost = document.querySelector<HTMLElement & { selectedIndex?: unknown }>('.headerTabs [is="emby-tabs"]');
    if (typeof tabHost?.selectedIndex === 'number' && tabHost.selectedIndex >= 0) return tabHost.selectedIndex === 0;
    const landing = typeof uid === 'string' && uid ? storageGet(uid + '-landing-' + parentId) : null;
    return !(landing && !DEFAULT_LIBRARY_TABS.has(landing.toLowerCase()));
};

/**
 * Create the host coordinator that mounts Velvetfin Browse inside eligible video library pages.
 * @param deps Active session, visibility, navigation, and popup dependencies.
 * @returns Library route sync, detach, and classic-view fallback methods.
 */
export function createBrowseLibraryHost(deps: LibraryHostDependencies) {
    const host = {
        syncLibrary(owner: LibraryBrowseOwner, candidate?: HTMLElement | null, tabIndex?: number): void {
            const route = parseLibraryRoute(location.hash || '', query => deps.parseQuery(query));
            const page = visibleLibraryPage(candidate);
            const uid = deps.userId();
            const eligible = Boolean(route && page && deps.themeOn() && deps.libraryBrowseOn() &&
                !document.documentElement.classList.contains('layout-tv') && uid &&
                activeLibraryTabZero(page, route.parentId, uid, tabIndex));
            if (!eligible || !route || !page) {
                if (owner.def?.library || document.querySelector('.libraryPage.mqh-library-mounted')) {
                    unmountLibraryRoot(owner, deps, candidate || undefined);
                }
                return;
            }
            document.querySelectorAll<LibraryHostPage>('.libraryPage.mqh-library-mounted').forEach(other => {
                if (other !== page) unmountLibraryRoot(owner, deps, other);
            });
            const libRoot = page._mqLibraryRoot || (page._mqLibraryRoot = createLibraryRoot());
            if (libRoot.parentElement !== page) page.append(libRoot);
            page.classList.add('mqh-library-mounted');
            deps.libraryHover?.stopArtwork(page);
            document.documentElement.classList.add('mqh-library-active');
            deps.pop.attach(libRoot);
            if (!owner.node || owner.key !== route.key || owner.node.parentElement !== libRoot) {
                owner.open(route.key, { fromUrl: true, targetRoot: libRoot });
            }
            applyResolvedTitle(owner, deps, route.key, route.parentId);
        },
        detachLibrary(owner: LibraryBrowseOwner, target?: HTMLElement | null): void {
            if (!owner.def?.library && !document.querySelector('.libraryPage.mqh-library-mounted')) return;
            unmountLibraryRoot(owner, deps, target);
        },
        openClassic(owner: LibraryBrowseOwner): void {
            const parts = hashParts(location.hash || '', query => deps.parseQuery(query));
            if (!parts) return;
            parts.params.set('mqClassic', '1');
            const query = parts.params.toString();
            try {
                history.pushState(null, '', location.pathname + location.search + parts.path + '?' + query);
            } catch { /* ignore history restrictions */ }
            host.syncLibrary(owner);
        }
    };
    return host;
}
