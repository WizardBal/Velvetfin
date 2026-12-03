import { loadChunk } from '../../core/chunk-loader';
import { hashParts, setUrl, urlKey } from '../../router/hash';
import type { ActorScope } from '../../storage/scope';
import type { BrowseChunkFactory, BrowseChunkResult, BrowseDependencies, BrowseOwner } from './chunk';
import type { FeedItem } from './types';

interface PendingBrowse {
    actor: ActorScope;
    href: string;
    run(): void;
}

interface BrowseChunkModule {
    createBrowseChunk: BrowseChunkFactory;
    createGenreLoaders?: unknown;
}

interface BrowseShellState {
    loading: boolean;
    pending: PendingBrowse | null;
    readonly deps: BrowseDependencies;
    readonly browse: BrowseOwner;
    readonly definitions: BrowseChunkResult['definitions'];
    sortItems: BrowseChunkResult['sortItems'];
}

const noop = (): void => { /* Browse is inactive before browse.js mounts. */ };
const returnFalse = (): boolean => false;
const returnNull = (): null => null;

const mountBrowseChunk = (state: BrowseShellState, factory: BrowseChunkFactory): void => {
    const result = factory(state.deps);
    Object.assign(state.browse, result.browse);
    Object.assign(state.definitions, result.definitions);
    state.sortItems = result.sortItems;
};

const requestBrowseChunk = (state: BrowseShellState, run?: () => void): void => {
    if (run) state.pending = { actor: state.deps.data.scope(), href: location.href, run };
    if (state.loading) return;
    state.loading = true;
    void loadChunk<BrowseChunkModule>('browse.js', 'browse').then(mod => {
        state.loading = false;
        const queued = state.pending;
        state.pending = null;
        mountBrowseChunk(state, mod.createBrowseChunk);
        if (queued && state.deps.sessionLifetime.isActive(queued.actor) && location.href === queued.href) queued.run();
    }, () => {
        state.loading = false;
        state.pending = null;
    });
};

/**
 * Construct the lightweight pre-mount Browse owner with synchronous hash-route helpers.
 * @param state Shared mutable shell state for mounting and pending opens.
 * @returns The pre-mount Browse owner replaced on demand when `browse.js` loads.
 */
function createShellBrowse(state: BrowseShellState): BrowseOwner {
    const { deps } = state;
    const clearPending = (): null => { state.pending = null; return null; };
    return {
        node: null, key: null, def: null, state: null, lifetime: null, backPending: false, io: null,
        inUrl: false, path: null, routeUrl: null, homeReturn: null,
        last: null, dialogHold: null, frozen: false, stopHomeReturn: null, stopScrollRestore: null, refreshPosition: null,
        hashParts: function () { return hashParts(location.hash || '', query => deps.parseQuery(query)); },
        urlKey, setUrl,
        isOpenIn: returnFalse, isOpen: returnFalse, hasLibraryUpdate: returnFalse, queueLibraryRefresh: returnFalse,
        owner: returnNull, activeDialog: returnNull,
        close: clearPending, detach: clearPending, reset: clearPending,
        rememberRefresh: noop, favoriteChanged: noop, playedChanged: noop, onScroll: noop, freeze: noop, onClick: noop, homeClick: noop,
        detachLibrary: noop,
        open(key: string, opts?: Parameters<BrowseOwner['open']>[1]): void { requestBrowseChunk(state, () => state.browse.open(key, opts)); },
        syncLibrary(page?: HTMLElement | null, tabIndex?: number): void {
            const hash = location.hash;
            if (!tabIndex && /^#\/(?:movies|tv|mixed|(?:home|music)videos)(?:[/?]|$)/i.test(hash) &&
                !/[?&]mqClassic=1(?:&|$)/.test(hash) && deps.prefs.themeOn() && deps.prefs.libraryBrowseOn() && deps.userId()) {
                requestBrowseChunk(state, () => state.browse.syncLibrary(page, tabIndex));
            }
        },
        sync(this: BrowseOwner, opts?: Parameters<BrowseOwner['sync']>[0]): void {
            if (this.urlKey()) requestBrowseChunk(state, () => state.browse.sync(opts));
            else this.syncLibrary();
        }
    } as unknown as BrowseOwner;
}

/**
 * Create the deferred Browse shell while keeping lightweight hash-route helpers synchronous until Browse opens.
 * @param deps Live Browse dependencies from the runtime.
 * @returns Browse, its service-aware resolver, and the existing sorter.
 */
export function createBrowseController(deps: BrowseDependencies) {
    const definitions = { resolve: returnNull } as BrowseChunkResult['definitions'];
    const state: BrowseShellState = {
        loading: false,
        pending: null,
        deps,
        browse: null!,
        definitions,
        sortItems: (items: FeedItem[]) => items.slice()
    };
    const browse = createShellBrowse(state);
    (state as { browse: BrowseOwner }).browse = browse;
    const preloaded = (window.__velvetfinChunks?.browse as BrowseChunkModule | undefined)?.createBrowseChunk;
    if (typeof preloaded === 'function') mountBrowseChunk(state, preloaded);
    return {
        browse,
        definitions,
        sortItems: (items: FeedItem[], sort?: string | null) => state.sortItems(items, sort)
    };
}
