import { loadChunk } from '../../core/chunk-loader';
import { ensureStylesheet } from '../../core/lazy-style';
import { isLoginRoute } from '../../router/hash';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';

export interface SidebarViewItem {
    Id?: string;
    Name?: string | null;
    CollectionType?: string | null;
}

interface SidebarController {
    sync(): void;
    unmount(): void;
}
type SidebarFactory = (deps: SidebarRuntimeDependencies) => SidebarController;

export interface SidebarRuntimeDependencies {
    prefs: { displayThemeOn(): boolean; values: { sidebar?: unknown } | null };
    visibility: { getViews(): Promise<SidebarViewItem[]>; hidden(): string[] };
    sessionLifetime: SessionLifetime;
    customize: { show(): Promise<void> };
    data: { scope(): ActorScope };
}

let activeSync: (() => void) | null = null;

/** Trigger desktop sidebar evaluation after preference or account changes. */
export function syncSidebar(): void {
    activeSync?.();
}

const isSidebarEligible = (deps: SidebarRuntimeDependencies): boolean => {
    const root = document.documentElement;
    return root.classList.contains('layout-desktop') &&
        !root.classList.contains('layout-mobile') &&
        !root.classList.contains('layout-tv') &&
        deps.prefs.displayThemeOn() &&
        deps.prefs.values?.sidebar === 'on' &&
        Boolean(deps.data.scope().uid) &&
        !isLoginRoute(location.hash) &&
        !/^#\/video(?:[/?]|$)/i.test(location.hash) &&
        !document.querySelector('#videoOsdPage:not(.hide)');
};

const envSignature = (root: HTMLElement): string =>
    [root.classList.contains('layout-desktop'), root.classList.contains('layout-mobile'),
        root.classList.contains('layout-tv'), root.classList.contains('mq-look-on')].join(',');

/**
 * Create the thin runtime shell that lazily loads the desktop sidebar chunk only when enabled.
 * @param deps Shared preference, visibility, session, customize, and actor dependencies.
 * @returns The shell's `sync` and `unmount` controls.
 */
export function createSidebarRuntime(deps: SidebarRuntimeDependencies) {
    let controller: SidebarController | null = null;
    let loading = false;

    const unmount = (): void => {
        document.documentElement.classList.remove('mq-sidebar-on', 'mq-sidebar-collapsed');
        controller?.unmount();
    };

    const sync = (): void => {
        if (!isSidebarEligible(deps)) { unmount(); return; }
        ensureStylesheet('sidebar.css', 'velvetfin-sidebar');
        if (controller) { controller.sync(); return; }
        if (loading) return;
        const actor = deps.data.scope();
        loading = true;
        void loadChunk<SidebarFactory>('sidebar.js', 'sidebar').then(factory => {
            loading = false;
            controller = factory(deps);
            if (deps.sessionLifetime.isActive(actor) && isSidebarEligible(deps)) controller.sync();
            else sync();
        }).catch((err: unknown) => {
            loading = false;
            console.debug('[Velvetfin] sidebar unavailable', err);
        });
    };

    let lastEnv = envSignature(document.documentElement);
    const observer = new MutationObserver(() => {
        const nextEnv = envSignature(document.documentElement);
        if (nextEnv === lastEnv) return;
        lastEnv = nextEnv;
        sync();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    activeSync = sync;
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    document.addEventListener('viewshow', sync);
    document.addEventListener('viewbeforehide', sync);

    return { sync, unmount };
}
