import { el } from '../../core/dom';
import { icon } from '../../icons/icons';
import type { SessionLifetime } from '../../session/lifetime';
import type { ActorScope } from '../../storage/scope';
import type { BrowseDefinition } from './definitions';
import { buildFilterBar, canToggleOrder, defaultOrderFor, readFilterFacets, type FacetVisibility } from './filters';
import type { BrowsePagingOwner, FeedNode, FeedPager, FeedState, FeedUI } from './types';

type FeedOption = readonly [string, string];
type SelectOption = (value: string) => void;

interface PresentationOwner extends Pick<BrowsePagingOwner, 'node' | 'state' | 'key' | 'routeUrl' | 'last' | 'owner' | 'context' | 'load' | 'lifetime'> {
    def: BrowseDefinition | null;
    close(): void;
    openClassic(): void;
    change(patch: Partial<Pick<FeedState, 'sort' | 'order' | 'type' | 'filters' | 'page'>>, reconcile?: boolean): void;
    goToPage(page: number): void;
    hasLibraryUpdate(): boolean;
    countLabel(count: number): string;
    segmented(label: string, options: readonly FeedOption[], value: string | null, select: SelectOption): HTMLElement;
}

interface BrowsePresentationDependencies {
    data: { scope(): ActorScope };
    sessionLifetime: SessionLifetime;
    visibility: FacetVisibility;
    infiniteScrollOn(): boolean;
    services: { countLabel(count: number): string };
}

/**
 * Create a single-selection group using the feed's existing option order.
 * @param label The accessible group name.
 * @param options The persisted values and their visible labels.
 * @param value The currently selected value.
 * @param select The callback for a new selection.
 * @returns The native button group.
 */
function buildSegmented(label: string, options: readonly FeedOption[], value: string | null, select: SelectOption): HTMLElement {
    const group = el('div', { class: 'mqh-seg', role: 'radiogroup', 'aria-label': label });
    options.forEach(([id, text]) => {
        const button = el('button', { type: 'button', role: 'radio', 'aria-checked': String(id === value), text });
        button.addEventListener('click', () => {
            if (button.getAttribute('aria-checked') === 'true') return;
            group.querySelectorAll('button').forEach(option => option.setAttribute('aria-checked', String(option === button)));
            select(id);
        });
        group.append(button);
    });
    return group;
}

const sortLabelFor = (id: string, baseLabel: string, active: boolean, order: FeedState['order']): string =>
    id === 'name' && active && order === 'desc' ? 'Z\u2013A' : baseLabel;

const buildSortControl = (owner: PresentationOwner, def: BrowseDefinition, initial: FeedState) => {
    const group = el('div', { class: 'mqh-seg', role: 'radiogroup', 'aria-label': 'Sort' });
    const entries = def.sorts.map(([id, baseLabel]) => {
        const label = el('span', { class: 'mqh-sort-label', text: baseLabel });
        const dir = el('span', { class: 'mqh-sort-dir', 'aria-hidden': 'true' });
        const button = el('button', { type: 'button', role: 'radio', 'aria-checked': 'false', 'data-sort': id }, label, dir);
        button.addEventListener('click', () => {
            const current = owner.state;
            if (!current) return;
            if (current.sort === id) {
                if (!canToggleOrder(id)) return;
                owner.change({ order: current.order === 'asc' ? 'desc' : 'asc' });
                return;
            }
            owner.change({ sort: id, order: defaultOrderFor(id) });
        });
        group.append(button);
        return { id, baseLabel, label, dir, button };
    });
    const sync = (current: FeedState): void => {
        for (const entry of entries) {
            const active = entry.id === current.sort;
            const visibleLabel = sortLabelFor(entry.id, entry.baseLabel, active, current.order);
            entry.label.textContent = visibleLabel;
            entry.button.setAttribute('aria-checked', String(active));
            if (active && canToggleOrder(entry.id)) {
                entry.button.dataset.order = current.order;
                entry.dir.textContent = current.order === 'asc' ? '↑' : '↓';
                entry.dir.hidden = false;
                entry.button.setAttribute('aria-label', `${visibleLabel}, ${current.order === 'asc' ? 'ascending' : 'descending'}. Select to reverse order`);
            } else {
                delete entry.button.dataset.order;
                entry.dir.textContent = '';
                entry.dir.hidden = true;
                entry.button.setAttribute('aria-label', visibleLabel);
            }
        }
    };
    sync(initial);
    return { group, sync };
};

const browseTools = (owner: PresentationOwner, def: BrowseDefinition, state: FeedState) => {
    if (!def.sorts.length && !def.types) return { node: null, sync: null };
    const sortControl = def.sorts.length ? buildSortControl(owner, def, state) : null;
    const typeGroup = def.types ? owner.segmented('Show', def.types, state.type, type => owner.change({ type })) : null;
    const sync = (): void => {
        const current = owner.state!;
        sortControl?.sync(current);
        if (typeGroup) {
            typeGroup.querySelectorAll('button').forEach((button, index) => {
                const option = Reflect.get<NonNullable<BrowseDefinition['types']>, number>(def.types!, index);
                button.setAttribute('aria-checked', String(option?.[0] === current.type));
            });
        }
    };
    return { node: el('div', { class: 'mqh-browse-tools' }, sortControl?.group, typeGroup), sync };
};

const PAGE_SIZE = 48;

const buildPager = (owner: PresentationOwner): FeedPager => {
    const prev = el('button', {
        type: 'button', class: 'mqh-pager-btn', text: 'Previous',
        onclick: () => { if (owner.state && owner.state.page > 1) owner.goToPage(owner.state.page - 1); }
    });
    const status = el('span', { class: 'mqh-pager-status' });
    const next = el('button', {
        type: 'button', class: 'mqh-pager-btn', text: 'Next',
        onclick: () => { if (owner.state && !owner.state.done) owner.goToPage(owner.state.page + 1); }
    });
    const node = el('nav', { class: 'mqh-browse-pager', 'aria-label': 'Pagination', hidden: true }, prev, status, next);
    return { node, prev, next, status };
};

const paintPager = (ui: FeedUI, state: FeedState, paged: boolean, count: number): void => {
    const { node, prev, next, status } = ui.pager;
    const hidePager = !paged || state.error || (!count && state.page <= 1);
    node.hidden = hidePager;
    if (hidePager) return;
    const totalPages = typeof state.total === 'number' && state.total > 0 ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : null;
    status.textContent = totalPages ? 'Page ' + state.page + ' of ' + totalPages : 'Page ' + state.page;
    prev.disabled = state.loading || state.page <= 1;
    next.disabled = state.loading || state.done;
};

const browseBackButton = (owner: PresentationOwner, def: BrowseDefinition): HTMLButtonElement => def.library
    ? el('button', {
        type: 'button', class: 'mqh-browse-classic', 'aria-label': 'Switch to classic Jellyfin library view',
        onclick: () => { owner.openClassic(); }
    }, icon('tune'), el('span', { text: 'Classic view' }))
    : el('button', {
        type: 'button', class: 'mqh-browse-back', 'aria-label': 'Back to home', onclick: () => { owner.close(); }
    }, icon('left'), el('span', { text: 'Home' }));

/**
 * Build the feed shell and wire its controls to the existing controller.
 * @param deps Presentation dependencies including actor and session checks.
 * @param owner The live Browse controller.
 * @param key The feed key.
 * @param def The active feed definition.
 * @param state The state associated with the new shell.
 * @returns The view and its retained DOM references.
 */
function buildBrowse(deps: BrowsePresentationDependencies, owner: PresentationOwner, key: string, def: BrowseDefinition, state: FeedState): FeedNode {
    const name = state.title || def.title;
    const title = el('h1', { class: 'mqh-browse-title', tabindex: '-1', text: name });
    const sub = el('span', { class: 'mqh-browse-sub', text: 'Loading…' });
    const back = browseBackButton(owner, def);
    const tools = browseTools(owner, def, state);
    const uiLifetime = new AbortController();
    const { signal } = uiLifetime;
    const filtersBar = def.filterable === false ? null : buildFilterBar({
        fixed: def.fixedFilters,
        signal,
        getFilters: () => owner.state!.filters,
        onChange: patch => owner.change({
            filters: { ...owner.state!.filters, ...patch }
        })
    });
    if (filtersBar && 'query' in def.source) {
        void readFilterFacets(deps.data.scope(), def.source.query, deps.visibility, deps.sessionLifetime, signal).then(facets => {
            if (!signal.aborted && owner.node === section) filtersBar.setFacets(facets);
        });
    }
    const gridClass = 'mqh-grid' + (def.kind === 'continue' ? '' : ' mqh-grid--poster');
    const grid = el('div', { class: gridClass, role: 'list' });
    const skel = el('div', { class: gridClass + ' mqh-skel', 'aria-hidden': 'true' });
    for (let i = 0; i < 12; i++) {
        skel.append(el('div', { class: 'mqh-card mqh-card--' + def.kind }, el('div', { class: 'mqh-art' })));
    }
    const sentinel = el('div', { class: 'mqh-browse-sentinel', 'aria-hidden': 'true' });
    const pager = buildPager(owner);
    const end = el('p', { class: 'mqh-browse-end', hidden: true });
    const section = el('section', { class: 'mqh-browse', 'data-browse': key, 'aria-label': name }) as FeedNode;
    const update = el('div', { class: 'mqh-browse-update', role: 'status', hidden: true },
        el('button', {
            type: 'button', class: 'mqh-refresh-action', text: 'Library updated · Refresh',
            'aria-label': 'Refresh this list with the latest library changes', onclick: () => {
                if (owner.node !== section || owner.state !== state || !owner.hasLibraryUpdate()) return;
                owner.change({}, true);
                owner.node._ui.title.focus({ preventScroll: true });
            }
        }));
    section.append(el('header', { class: 'mqh-browse-head' }, back, el('div', { class: 'mqh-browse-titles' }, title, sub), tools.node, filtersBar?.node),
        grid, update, el('div', { class: 'mqh-browse-foot' }, skel, sentinel, pager.node, end));
    const ui: FeedUI = {
        title, sub, grid, skel, sentinel, pager, end, update,
        filtersBar: filtersBar?.node || null,
        syncControls: () => { tools.sync?.(); filtersBar?.sync(); },
        setFacets: filtersBar ? facets => filtersBar.setFacets(facets) : undefined,
        cleanup: () => { uiLifetime.abort(); }
    };
    section._ui = ui;
    return section;
}

const labelCount = (services: BrowsePresentationDependencies['services'], def: BrowseDefinition, state: FeedState, count: number): string => {
    let type = state.type || def.only || '';
    const pool = state.view || (state.done ? state.items : null);
    if (!type && pool?.length && pool.every(item => item.Type === pool[0].Type)) type = pool[0].Type || '';
    if (type === 'Series') return services.countLabel(count);
    const noun = type === 'Movie' ? 'movie' : 'title';
    return count + ' ' + noun + (count === 1 ? '' : 's');
};

const visibleCount = (owner: PresentationOwner, state: FeedState, count: number): string => {
    if (state.error) return count ? 'Showing ' + count : '';
    if (state.done) return count ? owner.countLabel(count) : '';
    if (typeof state.total === 'number') return owner.countLabel(state.total);
    return count ? 'Showing ' + count : 'Loading…';
};

const retryButton = (sessionLifetime: SessionLifetime, owner: PresentationOwner, node: FeedNode, state: FeedState) => {
    const actor: ActorScope | null = owner.owner(), key = owner.key, context = owner.last && owner.last.ctx, url = owner.routeUrl;
    return el('button', { type: 'button', text: 'Retry', onclick: () => {
        if (owner.node !== node || owner.state !== state || !node.isConnected || !actor || !sessionLifetime.isActive(actor) ||
            context !== owner.context(key) || owner.routeUrl !== url || url !== location.href) return;
        if (state._restartPaging) {
            owner.change({}, true);
            return;
        }
        state.error = false;
        void owner.load();
    } });
};

/**
 * Update the count, loading state, refresh action and end-of-feed message.
 * @param deps Presentation dependencies including active session and scroll mode checks.
 * @param owner The live Browse controller.
 */
function paintBrowse(deps: BrowsePresentationDependencies, owner: PresentationOwner): void {
    const state = owner.state, def = owner.def!, node = owner.node;
    const ui = node?._ui;
    if (!state || !ui) return;
    const count = state.items.length, paged = !deps.infiniteScrollOn();
    const label = visibleCount(owner, state, count);
    ui.sub.textContent = [def.sub, label].filter(Boolean).join(' · ');
    ui.update.hidden = !state._libraryInvalid;
    if (state._libraryInvalid) ui.sub.textContent = [def.sub, count ? 'Showing ' + count : ''].filter(Boolean).join(' · ');
    ui.skel.hidden = !state.loading;
    paintPager(ui, state, paged, count);
    ui.end.hidden = !state.error && (!state.done || (paged && count > 0));
    if (state.error) {
        ui.end.textContent = 'Couldn’t load this list. ';
        ui.end.append(retryButton(deps.sessionLifetime, owner, node, state));
    } else if (state.done && (!paged || !count)) ui.end.textContent = count ? 'That’s everything.' : 'Nothing here yet.';
}

/**
 * Create the rendering methods used by the existing Browse controller.
 * @param deps Runtime ownership and the shared show count labels.
 * @returns The methods for building and updating a feed.
 */
export function createBrowsePresentation(deps: BrowsePresentationDependencies) {
    return {
        build(this: PresentationOwner, key: string, def: BrowseDefinition, state: FeedState) {
            return buildBrowse(deps, this, key, def, state);
        },
        segmented: buildSegmented,
        setTitle(this: PresentationOwner, text: string) {
            if (!this.node) return;
            this.node._ui.title.textContent = text;
            this.node.setAttribute('aria-label', text);
        },
        countLabel(this: PresentationOwner, count: number) { return labelCount(deps.services, this.def!, this.state!, count); },
        paint(this: PresentationOwner) { paintBrowse(deps, this); }
    };
}
