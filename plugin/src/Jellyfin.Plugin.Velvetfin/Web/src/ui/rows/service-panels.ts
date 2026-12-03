import { el } from '../../core/dom';
import { bindDragScroll } from '../../core/drag-scroll';
import { icon } from '../../icons/icons';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import { watchPanelRoute, type createPanelHistory } from '../customize/history';
import { loadServiceLogos, peekServiceLogos, renderServiceBrand, serviceBrandRgb, serviceLogoRevision } from './service-branding';
import { createPanelCollapse, createPanelRevealer } from './service-panel-motion';

interface ServiceGroup<Item> {
    key: string;
    name: string;
    description?: string | null;
    shows: Item[];
    count?: number;
}

interface ServiceTrack { track: HTMLElement; viewport: HTMLElement; queueSync(): void }
interface ServiceSection extends HTMLElement { _mqServiceDismiss?: () => void; _mqBarCleanup?: () => void }
type PanelHistory = Pick<ReturnType<typeof createPanelHistory>, 'pending' | 'enter' | 'wait'>;

interface Services<Item> {
    generation?: number;
    title: (group: ServiceGroup<Item>) => string;
    countLabel: (count: number | undefined) => string;
    showsTrack: (group: ServiceGroup<Item>) => ServiceTrack;
}

interface BrandSlot {
    key: string;
    slot: HTMLElement;
}

const applyBrandStyle = (control: HTMLElement, key: string): void => {
    const rgb = serviceBrandRgb(key);
    if (rgb) control.style.setProperty('--svc-rgb', rgb);
};

interface ServicePanelDependencies<Item> {
    data: { scope: () => ActorScope; sessionLifetime: SessionLifetime };
    history: () => PanelHistory;
    openBrowse: (key: string) => void;
    buildTrack: (title: string) => ServiceTrack;
    cardsFor: (items: Item[], kind: string) => HTMLElement[];
    moreCard: (key: string, title: string, count: string) => HTMLElement;
    releaseTracks: (root: HTMLElement) => void;
    homePoster: (kind: string) => boolean;
    posterUrl: (item: Item, width: number) => string | null;
    img: (src: string | null, className: string, alt: string, loading?: boolean | AbortSignal) => HTMLImageElement | null;
    motionOn: () => boolean;
}

type ShowGroup<Item> = (group: ServiceGroup<Item>, button: HTMLButtonElement, keepOpen?: boolean, reveal?: boolean) => void;

/**
 * Build the bar's tab controls and keep native keyboard navigation in the row's direction.
 * @param groups The service groups with their bounded previews.
 * @param panel The shared service panel.
 * @param show The action that opens the selected group.
 * @param cachedLogos Synchronously cached logo URLs when available.
 * @returns The tablist, its initial activation, and brand mark slots.
 */
function buildServiceBar<Item>(groups: ServiceGroup<Item>[], panel: HTMLElement, show: ShowGroup<Item>, cachedLogos: Map<string, string> | null) {
    const bar = el('div', { class: 'mqh-svc-bar', role: 'tablist', 'aria-label': 'Streaming services' });
    const drag = bindDragScroll(bar);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
        if (!bar.isConnected) { observer?.disconnect(); return; }
        drag.sync();
    }) : null;
    observer?.observe(bar);
    const onMediaLoad = (event: Event): void => {
        if ((event.target as Element | null)?.tagName === 'IMG') drag.sync();
    };
    bar.addEventListener('load', onMediaLoad, true);
    bar.addEventListener('error', onMediaLoad, true);
    const cleanupBar = (): void => {
        observer?.disconnect();
        bar.removeEventListener('load', onMediaLoad, true);
        bar.removeEventListener('error', onMediaLoad, true);
        drag.cleanup();
    };
    panel.setAttribute('role', 'tabpanel');
    panel.tabIndex = 0;
    const tabs: HTMLButtonElement[] = [];
    const slots: BrandSlot[] = [];
    let initial: (() => void) | undefined;
    groups.forEach((group, index) => {
        const mark = el('span', { class: 'mqh-svc-mark', 'aria-hidden': 'true' });
        renderServiceBrand(mark, group.key, cachedLogos?.get(group.key) ?? null);
        const chip = el('button', { type: 'button', id: panel.id + '-tab-' + index, class: 'mqh-chip', role: 'tab', 'aria-expanded': 'false', 'aria-selected': 'false', 'aria-controls': panel.id, title: group.description },
            group.name, el('span', { class: 'mqh-chip-count', text: String(group.count) }), mark);
        applyBrandStyle(chip, group.key);
        slots.push({ key: group.key, slot: mark });
        chip.tabIndex = -1;
        chip.onclick = () => { show(group, chip, true, true); };
        chip.onkeydown = event => {
            const rtl = getComputedStyle(bar).direction === 'rtl';
            let next;
            if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = tabs.length - 1;
            else if (event.key === 'ArrowRight') next = (index + (rtl ? -1 : 1) + tabs.length) % tabs.length;
            else if (event.key === 'ArrowLeft') next = (index + (rtl ? 1 : -1) + tabs.length) % tabs.length;
            else return;
            event.preventDefault();
            // The index wraps within the tabs already mounted by this loop.
            // eslint-disable-next-line security/detect-object-injection
            const selected = tabs[next];
            selected.click();
            selected.focus();
        };
        bar.append(chip);
        tabs.push(chip);
        if (index === 0) initial = () => { show(group, chip, true, false); };
    });
    drag.sync();
    return { bar, initial, slots, syncBar: () => drag.sync(), cleanupBar };
}

/**
 * Build the horizontally scrollable tiles and their deferred panel actions.
 * @param groups The service groups with their bounded previews.
 * @param panel The shared service panel.
 * @param show The action that opens the selected group.
 * @param services The live Services owner.
 * @param deps The runtime's existing presentation collaborators.
 * @param cachedLogos Synchronously cached logo URLs when available.
 * @returns The rendered tiles viewport and brand slots.
 */
function buildServiceTiles<Item>(groups: ServiceGroup<Item>[], panel: HTMLElement, show: ShowGroup<Item>, services: Services<Item>, deps: ServicePanelDependencies<Item>, cachedLogos: Map<string, string> | null) {
    const tiles = deps.buildTrack('streaming services');
    tiles.track.classList.add('mqh-svc-tiles');
    const slots: BrandSlot[] = [];
    groups.forEach(group => {
        const brand = el('span', { class: 'mqh-svc-mark', 'aria-hidden': 'true' });
        renderServiceBrand(brand, group.key, cachedLogos?.get(group.key) ?? null);
        const collage = el('div', { class: 'mqh-svc-collage', 'aria-hidden': 'true' },
            group.shows.slice(0, 3).map(item => deps.img(deps.posterUrl(item, 220), 'mqh-img', '', true)));
        const tile = el('button', { type: 'button', class: 'mqh-svc-tile', 'aria-expanded': 'false', 'aria-controls': panel.id, title: group.description },
            collage,
            brand,
            el('span', { class: 'mqh-svc-name', text: group.name }),
            el('span', { class: 'mqh-svc-count', text: services.countLabel(group.count) }));
        applyBrandStyle(tile, group.key);
        slots.push({ key: group.key, slot: brand });
        tile.onclick = () => { show(group, tile, false, true); };
        tiles.track.append(el('div', { class: 'mqh-card mqh-card--service', role: 'listitem' }, tile));
    });
    tiles.queueSync();
    return { viewport: tiles.viewport, slots };
}

/**
 * Build the panel's title, count, and native focusable actions.
 * @param group The selected service group.
 * @param services The live Services owner.
 * @param seeAll The action that opens the service feed.
 * @param close The optional tiles close action.
 * @returns The current panel header.
 */
function servicePanelHeading<Item>(group: ServiceGroup<Item>, services: Services<Item>, seeAll: () => void, close: (() => void) | null): HTMLElement {
    return el('div', { class: 'mqh-svc-panel-head' },
        el('strong', { text: group.name, title: group.description }),
        el('span', { text: services.countLabel(group.count) }),
        el('button', { type: 'button', class: 'mqh-svc-all', 'aria-label': 'See all: ' + services.title(group), onclick: seeAll }, 'See all', icon('right')),
        close ? el('button', { type: 'button', class: 'mqh-svc-close', 'aria-label': 'Close ' + group.name, onclick: close }, icon('close')) : null);
}

/**
 * Release the tab and tile handlers when their Services section is retired.
 * @param section The retired Services section.
 */
function releaseServiceControls(section: ServiceSection): void {
    section._mqBarCleanup?.();
    delete section._mqBarCleanup;
    section.querySelectorAll<HTMLButtonElement>('.mqh-chip, .mqh-svc-tile').forEach(control => {
        control.onclick = null;
        control.onkeydown = null;
    });
    delete section._mqServiceDismiss;
}

/**
 * Retain only the latest service action while a native Back is settling.
 * @param section The service row that owns the action.
 * @param deps The runtime's history and account owners.
 * @returns A pending action that can be cleared when the row retires.
 */
function createServiceHistoryAction(section: ServiceSection, deps: Pick<ServicePanelDependencies<unknown>, 'data' | 'history'>) {
    let pending: (() => void) | null = null;
    let route: ReturnType<typeof watchPanelRoute> | null = null;
    const clear = () => {
        const previous = route;
        pending = null;
        route = null;
        previous?.close();
    };
    return {
        clear,
        queue(action: () => void, actor = deps.data.scope(), url = location.href) {
            const resume = () => {
                if (section.isConnected && deps.data.sessionLifetime.isActive(actor) && location.href === url) action();
            };
            const history = deps.history();
            if (!history.pending) { resume(); return; }
            pending = resume;
            if (route) return;
            const waiting = route = watchPanelRoute(clear);
            history.wait(waiting.signal).then(() => {
                if (route !== waiting) return;
                const next = pending;
                clear();
                next?.();
            });
        }
    };
}

/**
 * Sync ARIA selected/tabindex state for bar-style service tabs when active selection changes.
 * @param section The mounted Services section.
 * @param panel The shared service panel.
 * @param button The selected tab button.
 */
function syncServiceTabSelection(section: ServiceSection, panel: HTMLElement, button: HTMLButtonElement): void {
    section.querySelectorAll<HTMLElement>('[role="tab"]').forEach(tab => {
        const selected = tab === button;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', button.id);
}

/**
 * Retain the bar or tile panel's current selection, history entry, and opener.
 * @param section The mounted Services section.
 * @param panel The shared service panel.
 * @param style The active service style.
 * @param services The live Services owner.
 * @param deps The runtime's existing presentation collaborators.
 * @returns The action used by the service controls.
 */
function bindServicePanel<Item>(section: ServiceSection, panel: HTMLElement, style: string, services: Services<Item>, deps: ServicePanelDependencies<Item>): ShowGroup<Item> {
    let open: string | null = null, releaseHistory: (() => void) | null = null;
    const afterHistory = createServiceHistoryAction(section, deps);
    const revealer = createPanelRevealer(panel, deps.motionOn);
    const collapse = createPanelCollapse(panel);
    let tileOpener: HTMLButtonElement | null = null, tileActor: ActorScope | null = null, tileUrl: string | null = null;
    const resetExpanded = () => { section.querySelectorAll('[aria-expanded]').forEach(button => { button.setAttribute('aria-expanded', 'false'); }); };
    const dismiss = (restore?: boolean) => {
        const animate = restore !== false && style === 'tiles' && !panel.hidden && deps.motionOn();
        afterHistory.clear();
        revealer.cancel();
        const returnFocus = restore !== false && style === 'tiles' && panel.contains(document.activeElement);
        deps.releaseTracks(panel);
        resetExpanded();
        open = null;
        if (releaseHistory) { releaseHistory(); releaseHistory = null; }
        if (returnFocus && tileOpener && tileOpener.isConnected && deps.data.sessionLifetime.isActive(tileActor) && location.href === tileUrl) tileOpener.focus();
        tileOpener = null;
        tileActor = null;
        tileUrl = null;
        collapse.collapse(animate);
    };
    section._mqServiceDismiss = () => { dismiss(false); releaseServiceControls(section); };

    const seeAll = (group: ServiceGroup<Item>) => {
        if (style !== 'tiles') { deps.openBrowse('service:' + group.key); return; }
        const actor = deps.data.scope(), url = location.href;
        dismiss(false);
        afterHistory.queue(() => { deps.openBrowse('service:' + group.key); }, actor, url);
    };
    const show: ShowGroup<Item> = (group, button, keepOpen, reveal) => {
        if (style === 'tiles' && deps.history().pending) {
            afterHistory.queue(() => { show(group, button, keepOpen, reveal); });
            return;
        }
        deps.releaseTracks(panel);
        const same = open === group.key;
        resetExpanded();
        if (same && !keepOpen) { dismiss(); return; }
        if (style === 'tiles' && !open) releaseHistory = deps.history().enter(dismiss);
        open = group.key;
        if (style === 'tiles') { tileOpener = button; tileActor = deps.data.scope(); tileUrl = location.href; }
        button.setAttribute('aria-expanded', 'true');
        if (style === 'bar') syncServiceTabSelection(section, panel, button);
        collapse.cancel();
        panel.textContent = '';
        const titles = services.showsTrack(group);
        panel.append(servicePanelHeading(group, services, () => { seeAll(group); }, style === 'tiles' ? () => { show(group, button); } : null), titles.viewport);
        panel.hidden = false;
        panel.classList.remove('is-entering');
        // Read layout to restart the existing entrance animation.
        // eslint-disable-next-line sonarjs/void-use
        void panel.offsetWidth;
        if (reveal) revealer.queue();
        else revealer.cancel();
        if (deps.motionOn()) panel.classList.add('is-entering');
    };
    return show;
}

/**
 * Bind the existing Services bar, tiles, and selected-title track to the runtime.
 * @param deps The runtime's existing presentation collaborators.
 * @returns The two methods used by the Services facade.
 */
export function createServicePanels<Item>(deps: ServicePanelDependencies<Item>) {
    return {
        showsTrack(services: Services<Item>, group: ServiceGroup<Item>) {
            const layout = deps.buildTrack(group.name);
            layout.track.append(...deps.cardsFor(group.shows.slice(0, 250), 'landscape'));
            layout.track.append(deps.moreCard('service:' + group.key, services.title(group), services.countLabel(group.count === undefined ? group.shows.length : group.count)));
            layout.queueSync();
            return layout;
        },
        render(services: Services<Item>, placeholder: HTMLElement, groups: ServiceGroup<Item>[], style: string) {
            const section = el('section', { class: 'mqh-row mqh-services mqh-services--' + style, 'data-row': 'services', 'aria-label': 'Streaming services' },
                el('header', { class: 'mqh-row-head' }, el('h2', { class: 'mqh-row-title', text: 'Streaming Services' }), el('span', { class: 'mqh-row-sub', text: 'Movies and shows' }))) as ServiceSection;
            // This identifier only links controls to their panel in the current DOM.
            // eslint-disable-next-line sonarjs/pseudo-random
            const panel = el('div', { class: 'mqh-svc-panel' + (deps.homePoster('landscape') ? ' mqh-row--poster' : ''), id: 'mqh-svc-panel-' + Math.random().toString(36).slice(2), hidden: true });
            const show = bindServicePanel(section, panel, style, services, deps);
            const actor = deps.data.scope(), revision = serviceLogoRevision(actor, services.generation ?? 0), cached = peekServiceLogos(actor, revision);
            let initial: (() => void) | undefined;
            let syncBar: (() => void) | undefined;
            let slots: BrandSlot[];
            if (style === 'bar') {
                const controls = buildServiceBar(groups, panel, show, cached);
                initial = controls.initial;
                syncBar = controls.syncBar;
                section._mqBarCleanup = controls.cleanupBar;
                slots = controls.slots;
                section.append(controls.bar, panel);
            } else {
                const tiles = buildServiceTiles(groups, panel, show, services, deps, cached);
                slots = tiles.slots;
                section.append(tiles.viewport, panel);
            }
            placeholder.replaceWith(section);
            syncBar?.();
            if (!cached) {
                void loadServiceLogos(actor, revision).then(logos => {
                    if (!logos.size || !section.isConnected || !deps.data.sessionLifetime.isActive(actor)) return;
                    slots.forEach(({ key, slot }) => {
                        const url = logos.get(key);
                        if (url) renderServiceBrand(slot, key, url);
                    });
                    syncBar?.();
                });
            }
            if (initial) initial();
        }
    };
}
