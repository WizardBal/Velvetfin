import { el } from '../../core/dom';
import { norm } from '../../data/collections';
import { icon } from '../../icons/icons';
import { createViewLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { storageGet, storageSet } from '../../storage/browser-storage';
import type { SidebarRuntimeDependencies, SidebarViewItem } from './runtime';

const COLLAPSED_KEY = 'velvetfin:sidebar:collapsed';
const LIBRARY_ROUTES = new Map<string, string>([
    ['movies', '#/movies?topParentId='],
    ['tvshows', '#/tv?topParentId='],
    ['music', '#/music?topParentId='],
    ['books', '#/books?topParentId=']
]);

const libraryHref = (view: SidebarViewItem & { Id: string }): string => {
    const id = encodeURIComponent(view.Id);
    const prefix = view.CollectionType ? LIBRARY_ROUTES.get(view.CollectionType) : undefined;
    return (prefix || '#/list?parentId=') + id;
};

const activeRouteKey = (): string => {
    const hash = location.hash || '#/home';
    const q = hash.indexOf('?');
    const path = (q === -1 ? hash : hash.slice(0, q)).toLowerCase();
    const params = new URLSearchParams(q === -1 ? '' : hash.slice(q + 1));
    if (path === '#/home' || path === '#/index.html' || path === '#/' || path === '') {
        return params.get('tab') === '1' ? 'favorites' : 'home';
    }
    if (path === '#/search') return 'search';
    const libId = params.get('topParentId') || params.get('parentId');
    return libId ? 'lib:' + norm(libId) : '';
};

const navLink = (href: string, routeKey: string, iconName: string, label: string): HTMLAnchorElement =>
    el('a', { href, class: 'mq-sidebar-item', 'data-route': routeKey },
        el('span', { class: 'mq-sidebar-icon', 'aria-hidden': 'true' }, icon(iconName)),
        el('span', { class: 'mq-sidebar-label', text: label }));

const buildSidebarDom = (customizeShow: () => Promise<void>) => {
    const toggle = el('button', { type: 'button', class: 'mq-sidebar-toggle', 'aria-expanded': 'true', 'aria-label': 'Collapse navigation sidebar', title: 'Collapse sidebar' });
    const brand = el('span', { class: 'mq-sidebar-brand', text: 'Velvetfin' });
    const head = el('div', { class: 'mq-sidebar-head' }, brand, toggle);

    const primary = el('div', { class: 'mq-sidebar-group', role: 'group', 'aria-label': 'Primary' },
        navLink('#/home', 'home', 'home', 'Home'),
        navLink('#/home?tab=1', 'favorites', 'heart', 'Favorites'),
        navLink('#/search', 'search', 'search', 'Search')
    );

    const libsHeading = el('h2', { class: 'mq-sidebar-heading', text: 'Libraries' });
    const libsList = el('div', { class: 'mq-sidebar-libraries', role: 'group', 'aria-label': 'Libraries' });
    const customize = el('button', { type: 'button', class: 'mq-sidebar-item mq-sidebar-action' },
        el('span', { class: 'mq-sidebar-icon', 'aria-hidden': 'true' }, icon('tune')),
        el('span', { class: 'mq-sidebar-label', text: 'Customize' }));
    customize.addEventListener('click', () => { void customizeShow(); });

    const footer = el('div', { class: 'mq-sidebar-footer' }, customize);
    const nav = el('nav', { id: 'mq-sidebar', class: 'mq-sidebar', 'aria-label': 'Velvetfin navigation' },
        head, primary, libsHeading, libsList, footer);

    return { nav, toggle, libsHeading, libsList };
};

const syncToggleState = (toggle: HTMLButtonElement): void => {
    const collapsed = storageGet(COLLAPSED_KEY) === '1';
    document.documentElement.classList.toggle('mq-sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const text = collapsed ? 'Expand navigation sidebar' : 'Collapse navigation sidebar';
    toggle.setAttribute('aria-label', text);
    toggle.setAttribute('title', text);
    toggle.replaceChildren(icon(collapsed ? 'right' : 'left'));
};

const syncActiveLinks = (nav: HTMLElement): void => {
    const active = activeRouteKey();
    nav.querySelectorAll<HTMLAnchorElement>('a.mq-sidebar-item').forEach(link => {
        if (link.dataset.route === active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
};

const renderLibraries = (libsHeading: HTMLHeadingElement, libsList: HTMLDivElement, views: SidebarViewItem[], hidden: string[]): void => {
    const hiddenSet = new Set(hidden.map(norm));
    const visible = views.filter((view): view is SidebarViewItem & { Id: string } => typeof view.Id === 'string' && view.Id !== '' && !hiddenSet.has(norm(view.Id)));
    libsHeading.hidden = !visible.length;
    libsList.replaceChildren(...visible.map(view =>
        navLink(libraryHref(view), 'lib:' + norm(view.Id), 'stack', view.Name || 'Library')));
};

const actorKey = (actor: ActorScope, hidden: string[]): string =>
    JSON.stringify([actor.uid, actor.server, hidden]);

/**
 * Create the collapsible desktop left sidebar UI controller.
 * @param deps Shared preference, visibility, session, customize, and actor dependencies.
 * @returns The `sync` and `unmount` methods for the desktop sidebar.
 */
export function createSidebarController(deps: SidebarRuntimeDependencies) {
    const dom = buildSidebarDom(() => deps.customize.show());
    let loadedKey = '';
    let activeView: ReturnType<typeof createViewLifetime> | null = null;

    dom.toggle.addEventListener('click', () => {
        const next = storageGet(COLLAPSED_KEY) !== '1';
        storageSet(COLLAPSED_KEY, next ? '1' : '0');
        syncToggleState(dom.toggle);
    });

    const loadLibraries = (actor: ActorScope, hidden: string[], key: string): void => {
        loadedKey = key;
        activeView?.abort();
        const view = createViewLifetime(deps.sessionLifetime.adopt(actor).signal);
        activeView = view;
        void deps.visibility.getViews().then(views => {
            if (view.signal.aborted || !deps.sessionLifetime.isActive(actor) || !dom.nav.isConnected) return;
            renderLibraries(dom.libsHeading, dom.libsList, views, hidden);
            syncActiveLinks(dom.nav);
        }).catch((err: unknown) => {
            if (loadedKey === key) loadedKey = '';
            console.debug('[Velvetfin] sidebar libraries unavailable', err);
        });
    };

    const sync = (): void => {
        const root = document.documentElement;
        root.classList.add('mq-sidebar-on');
        if (!dom.nav.isConnected) document.body.append(dom.nav);
        syncToggleState(dom.toggle);
        const actor = deps.data.scope();
        const hidden = deps.visibility.hidden();
        const key = actorKey(actor, hidden);
        if (key !== loadedKey) loadLibraries(actor, hidden, key);
        syncActiveLinks(dom.nav);
    };

    const unmount = (): void => {
        activeView?.abort();
        activeView = null;
        loadedKey = '';
        dom.nav.remove();
        document.documentElement.classList.remove('mq-sidebar-on', 'mq-sidebar-collapsed');
    };

    return { sync, unmount };
}
