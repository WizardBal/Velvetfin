import { adminRoute, libraryRoute, nativeWeb } from './routes';

type Owner = () => boolean;

interface ThemeGate {
    set: (on: unknown, valid?: Owner, mode?: 'dashboard') => void;
    retire: () => void;
    sync: () => void;
    libraryRoute: () => boolean;
    signedOutPage: () => boolean;
    place?: () => void;
}

interface GateState {
    enabled: boolean;
    ownerValid: Owner | null;
    dashboard: boolean;
    shownPage: Element | null;
}

declare global {
    interface Window {
        __velvetfinThemeGate?: ThemeGate;
    }
}

/**
 * Remove the previous owner's appearance and authority.
 * @param state - The installed gate's state.
 */
function retireLook(state: GateState): void {
    state.enabled = false;
    state.ownerValid = null;
    state.dashboard = false;
    const root = document.documentElement;
    [
        '--mq-accent-rgb', '--mq-accent-hover-rgb', '--mq-on-accent-rgb', '--mq-focus-rgb',
        '--mq-accent-text-rgb', '--mq-bg-rgb', '--mq-raised-rgb', '--mq-play-bg-rgb',
        '--mq-play-fg-rgb', '--mq-radius', '--mq-blur'
    ].forEach(name => root.style.removeProperty(name));
    root.classList.remove('mq-look-on', 'mqh-still', 'mq-admin');
}

const syncLazySheet = (id: string, on: boolean, load: boolean): void => {
    const link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) return;
    const source = link.dataset.href;
    if (on && load && source && !link.hasAttribute('href')) link.href = source;
    link.disabled = !on;
};

/**
 * Apply the current owner's look to the active native route.
 * @param state - The installed gate's state.
 * @param gate - The shared gate with boot's optional stylesheet placement.
 */
function syncLook(state: GateState, gate: ThemeGate): void {
    const ownerValid = state.ownerValid;
    try {
        if (ownerValid && !ownerValid()) retireLook(state);
    } catch {
        retireLook(state);
    }
    document.documentElement.classList.toggle('mq-look-on', state.enabled && !state.dashboard);
    // React can recreate its theme outside the head during a native view change.
    gate.place?.();
    const themeLink = document.getElementById('velvetfin-theme') as HTMLLinkElement | null;
    const scoped = nativeWeb();
    const sheetOn = state.enabled;
    if (themeLink) themeLink.disabled = !sheetOn;
    const admin = sheetOn && scoped && adminRoute();
    syncLazySheet('velvetfin-dashboard', admin, admin);
    // Keep the loaded rules beside the look for cached Details views.
    syncLazySheet('velvetfin-details', sheetOn, scoped && !state.dashboard && /^#\/details(?:[/?]|$)/i.test(location.hash));
    document.documentElement.classList.toggle('mq-admin', admin);
}

/**
 * Install or adopt the singleton shared by boot and the runtime.
 * @returns The installed theme gate.
 */
export function velvetfinThemeGate(): ThemeGate {
    if (window.__velvetfinThemeGate) return window.__velvetfinThemeGate;
    const state: GateState = { enabled: false, ownerValid: null, dashboard: false, shownPage: null };
    const sync = () => syncLook(state, gate);
    const retire = () => {
        retireLook(state);
        sync();
    };
    const gate: ThemeGate = {
        set(on, valid, mode) {
            if (typeof valid !== 'function') {
                retire();
                return;
            }
            state.ownerValid = valid;
            state.dashboard = mode === 'dashboard';
            state.enabled = Boolean(on);
            sync();
        },
        retire,
        sync,
        libraryRoute,
        signedOutPage() {
            const page = state.shownPage;
            return Boolean(page?.classList?.contains('standalonePage') && page.id !== 'connectionErrorPage');
        }
    };
    const show = (event: Event) => {
        state.shownPage = event.target as Element | null;
        sync();
    };
    window.__velvetfinThemeGate = gate;
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    window.addEventListener('storage', sync);
    document.addEventListener('viewbeforeshow', show, true);
    document.addEventListener('viewshow', show, true);
    sync();
    return gate;
}
