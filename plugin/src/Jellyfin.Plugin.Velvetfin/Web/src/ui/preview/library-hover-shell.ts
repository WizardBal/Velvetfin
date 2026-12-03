import { loadChunk } from '../../core/chunk-loader';
import type { createLibraryHover } from './library-hover';

type Hover = Parameters<typeof createLibraryHover>[0];
export type LibraryHoverController = ReturnType<typeof createLibraryHover>;
type LibraryPage = NonNullable<Parameters<LibraryHoverController['stopArtwork']>[0]>;

export interface LibraryHoverChunkModule {
    createLibraryHover?: typeof createLibraryHover;
}

const shellUpgraders = new WeakMap<LibraryHoverController, (mod: LibraryHoverChunkModule) => void>();

/**
 * Upgrade a deferred LibraryHover shell in place once `preview.js` has loaded.
 * @param owner The LibraryHover instance created by `createLibraryHoverRuntime`.
 * @param mod The loaded `preview.js` chunk exports.
 */
export function upgradeLibraryHoverShell(owner: LibraryHoverController, mod: LibraryHoverChunkModule): void {
    shellUpgraders.get(owner)?.(mod);
}

const isEligibleLibraryPage = (
    hoverDeps: Hover,
    page: LibraryPage | null | undefined,
    preparing?: boolean
): boolean => !!(
    page && !['itemDetailPage', 'indexPage', 'videoOsdPage'].includes(page.id) &&
    !page.classList.contains('mqh-library-mounted') && hoverDeps.libraryRoute() &&
    (preparing || !page.classList.contains('hide')) && page.classList.contains('libraryPage') &&
    hoverDeps.themeOn() && !document.documentElement.classList.contains('layout-tv')
);

const stopPageArtwork = (page: LibraryPage | null): void => {
    const record = page?._mqCardArtwork;
    if (!page || !record) return;
    record.cleanup?.();
    record.observers.forEach(observer => { observer.disconnect(); });
    record.restoreArtwork?.();
    page._mqCardArtwork = null;
};

const refreshShellPages = (
    hoverDeps: Hover,
    shell: LibraryHoverController,
    loadLibraryChunk: () => Promise<boolean>
): void => {
    const pages = document.querySelectorAll<LibraryPage>('.libraryPage:not(#itemDetailPage,#indexPage)');
    let activePage: LibraryPage | undefined;
    pages.forEach(candidate => { if (!candidate.classList.contains('hide')) activePage = candidate; });
    hoverDeps.browse().syncLibrary(activePage);
    let needsChunk = false;
    pages.forEach(candidate => {
        const mountedBrowse = candidate.classList.contains('mqh-library-mounted');
        const enabled = shell.eligible(candidate, true);
        candidate.classList.toggle('mqh-library-page', enabled);
        if (!enabled || mountedBrowse) shell.stopArtwork(candidate);
        else needsChunk = true;
    });
    if (needsChunk) {
        void loadLibraryChunk().then(ok => { if (ok) shell.refresh(); });
    }
};

/**
 * Mount `LibraryHover` synchronously when `preview.js` is preloaded, or defer it behind a cold-Home shell.
 * @param hoverDeps Live runtime dependencies for native library previews and artwork.
 * @returns The LibraryHover controller used across runtime surfaces.
 */
export function createLibraryHoverRuntime(hoverDeps: Hover): LibraryHoverController {
    const preloaded = (window.__velvetfinChunks?.preview as LibraryHoverChunkModule | undefined)?.createLibraryHover;
    if (typeof preloaded === 'function') return preloaded(hoverDeps);
    let mounted = false;
    let loading: Promise<boolean> | null = null;
    const upgrade = (mod: LibraryHoverChunkModule): boolean => {
        if (mounted || typeof mod.createLibraryHover !== 'function') return mounted;
        Object.assign(shell, mod.createLibraryHover(hoverDeps));
        mounted = true;
        return true;
    };
    const loadLibraryChunk = (): Promise<boolean> => {
        if (mounted) return Promise.resolve(true);
        if (!loading) {
            loading = loadChunk<LibraryHoverChunkModule>('preview.js', 'preview').then(upgrade, () => false).finally(() => {
                loading = null;
            });
        }
        return loading;
    };
    const shell: LibraryHoverController = {
        cache: new Map(),
        requests: new Map(),
        lists: new Map(),
        containers: new WeakSet(),
        renderActors: new WeakMap(),
        identity: null,
        owner: null,
        eligible(page, preparing) { return isEligibleLibraryPage(hoverDeps, page, preparing); },
        scope() {
            const client = hoverDeps.api(), key = client && client.serverId!() + ':' + (hoverDeps.userId() as string);
            if (this.owner !== client || this.identity !== key) {
                this.cache.clear(); this.requests.clear(); this.lists.clear(); this.owner = client; this.identity = key;
            }
            return key;
        },
        capture() { /* Deferred until preview.js mounts on an eligible native library page. */ },
        peek() { return null; },
        cardsHtml(html) { return html; },
        prepare(page) {
            if (!this.eligible(page, true)) return;
            void loadLibraryChunk().then(ok => {
                if (ok && page && page.isConnected && shell.eligible(page, true)) shell.prepare(page);
            });
        },
        load(card) { return loadLibraryChunk().then(ok => (ok ? shell.load(card) : null)); },
        host(card) { return card.closest<HTMLElement>('.itemsContainer'); },
        syncArtwork() { /* Deferred until preview.js mounts on an eligible native library page. */ },
        stopArtwork: stopPageArtwork,
        refresh() { refreshShellPages(hoverDeps, shell, loadLibraryChunk); }
    };
    shellUpgraders.set(shell, upgrade);
    return shell;
}
