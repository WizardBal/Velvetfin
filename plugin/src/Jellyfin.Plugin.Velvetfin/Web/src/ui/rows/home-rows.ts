import type { el } from '../../core/dom';
import type { createHomeRowStaging } from './home-staging';
import type { LazyNode } from './lazy';

type RowLoad = () => Promise<void> | void;
type HomeStaging = Pick<ReturnType<typeof createHomeRowStaging>, 'stageRow' | 'watchRow' | 'readyRow' | 'failedRow'>;

interface Skeleton extends HTMLElement {
    _load?: RowLoad | null;
    _track: HTMLElement;
}

interface RowDefinition<Item> {
    kind: string;
    load: (signal?: AbortSignal) => Promise<RowResult<Item>>;
    minimum?: number;
    fresh?: boolean;
}

type RowResult<Item> = Item[] | { items?: Item[] } | null;
type RowItems = { length: number };

interface HomeRows<Item, Group extends { shows: RowItems }> {
    parent: HTMLElement;
    staging: HomeStaging;
    current: () => boolean;
    cached: <Result>(key: string, load: (signal?: AbortSignal) => Promise<Result>, fresh?: boolean) => Promise<Result>;
    skeleton: (key: string, kind: string) => Skeleton;
    observe: (node: LazyNode) => void;
    releaseTracks: (node: Element) => void;
    failGenre: (placeholder: LazyNode, error: unknown, retry?: RowLoad | null) => void;
    fill: (placeholder: Skeleton, key: string, def: RowDefinition<Item>, result: RowResult<Item>) => void;
    fillLandscape: (placeholder: Skeleton, key: string, title: string, items: Item[]) => void;
    definition: (key: string) => RowDefinition<Item> | undefined;
    decades: readonly (readonly [number, string])[];
    minGenreTitles: number;
    data: {
        genreList: (signal?: AbortSignal) => Promise<readonly string[]>;
        genreTooSmall?: (name: string) => boolean;
        genre: (name: string, signal?: AbortSignal, unwatched?: boolean) => Promise<Item[]>;
        decade: (year: number, signal?: AbortSignal, unwatched?: boolean) => Promise<Item[]>;
    };
    hideWatched: () => boolean;
    serviceStyle: () => string;
    services: {
        groups: (signal?: AbortSignal) => Promise<Group[]>;
        homeGroups: <G extends Group>(groups: G[]) => G[];
        render: (placeholder: Skeleton, groups: Group[], style: string) => void;
    };
    el: typeof el;
}

/**
 * Publish the band's independent genre skeletons after the list settles.
 * @param deps The current render and its native row collaborators.
 * @param slot The genre band's container.
 * @param band The temporary discovery placeholder.
 * @param names Genres whose content still needs to be read.
 */
function fillGenreBand<Item, Group extends { shows: RowItems }>(deps: HomeRows<Item, Group>, slot: HTMLElement, band: Skeleton, names: string[]): void {
    slot.classList.remove('mqh-genre-pending');
    deps.releaseTracks(band);
    band.remove();
    if (slot.classList.contains('mqh-load-error')) {
        slot.textContent = '';
        slot.classList.remove('mqh-load-error');
    }
    // Once the band is ready, each genre can load independently in the viewport.
    names.forEach(name => {
        const key = 'genre:' + name;
        const placeholder = deps.skeleton(key, 'landscape');
        placeholder._load = () => {
            if (!deps.current()) return;
            return deps.cached(key, signal => deps.data.genre(name, signal, deps.hideWatched()))
                .then(items => { if (deps.current()) deps.fillLandscape(placeholder, key, name, items); })
                .catch((error: unknown) => { if (deps.current()) deps.failGenre(placeholder, error, placeholder._load); });
        };
        slot.append(placeholder);
        deps.observe(placeholder);
    });
    if (!names.length) slot.remove();
}

/**
 * Stage the list of genres before constructing individual rows.
 * @param deps The current render and its native row collaborators.
 */
function registerGenres<Item, Group extends { shows: RowItems }>(deps: HomeRows<Item, Group>): void {
    const { staging } = deps;
    const slot = deps.el('div', { class: 'mqh-slot mqh-genre-pending' });
    const stage = staging.stageRow();
    const band = deps.skeleton('genres', 'landscape');
    deps.parent.append(slot);
    slot.append(band);
    band._load = function load() {
        if (!deps.current()) return;
        return deps.cached('genreList', signal => deps.data.genreList(signal)).then(names => {
            if (!deps.current()) return;
            const visibleNames = Array.from(names).filter(name => {
                try { return typeof deps.data.genreTooSmall !== 'function' || deps.data.genreTooSmall(name) !== true; }
                catch { return true; }
            });
            staging.readyRow(stage, () => fillGenreBand(deps, slot, band, visibleNames), visibleNames.length > 0);
        }).catch((error: unknown) => {
            staging.readyRow(stage, () => {
                slot.classList.remove('mqh-genre-pending');
                deps.failGenre(slot, error, load);
            }, true);
        });
    };
    staging.watchRow(band, stage);
}

/**
 * Stage each decade in the configured order with its existing content minimum.
 * @param deps The current render and its native row collaborators.
 */
function registerDecades<Item, Group extends { shows: RowItems }>(deps: HomeRows<Item, Group>): void {
    const { staging } = deps;
    deps.decades.forEach(([year, title]) => {
        const key = 'decade:' + year;
        const placeholder = deps.skeleton(key, 'landscape');
        const stage = staging.stageRow();
        placeholder._load = function load() {
            if (!deps.current()) return;
            return deps.cached(key, signal => deps.data.decade(year, signal, deps.hideWatched()))
                .then(items => { staging.readyRow(stage, () => deps.fillLandscape(placeholder, key, title, items), items.length >= deps.minGenreTitles); })
                .catch((error: unknown) => { staging.failedRow(stage, placeholder, error, load); });
        };
        deps.parent.append(placeholder);
        staging.watchRow(placeholder, stage);
    });
}

/**
 * Stage the service catalog with the viewer's current layout choice.
 * @param deps The current render and its native row collaborators.
 */
function registerServices<Item, Group extends { shows: RowItems }>(deps: HomeRows<Item, Group>): void {
    const style = deps.serviceStyle();
    if (style === 'off') return;
    const { staging } = deps;
    const placeholder = deps.skeleton('services', 'landscape');
    if (style === 'bar') {
        const hiddenStyle = { visibility: 'hidden' };
        placeholder._track.parentElement!.before(deps.el('div', { class: 'mqh-services--bar', 'aria-hidden': 'true', style: hiddenStyle },
            deps.el('div', { class: 'mqh-svc-bar' }, deps.el('span', { class: 'mqh-chip' }, '\u00a0')),
            deps.el('div', { class: 'mqh-svc-panel' }, deps.el('div', { class: 'mqh-svc-panel-head' }))));
    }
    const stage = staging.stageRow(true);
    placeholder._load = function load() {
        if (!deps.current()) return;
        return deps.cached('services', signal => deps.services.groups(signal))
            .then(groups => {
                const visible = deps.services.homeGroups(groups);
                staging.readyRow(stage, () => deps.services.render(placeholder, visible, style), visible.length > 0);
            })
            .catch((error: unknown) => { staging.failedRow(stage, placeholder, error, load); });
    };
    deps.parent.append(placeholder);
    staging.watchRow(placeholder, stage);
}

/**
 * Stage a standard Home feed with its existing loader and fill policy.
 * @param deps The current render and its native row collaborators.
 * @param key The configured feed key.
 */
function registerStandard<Item, Group extends { shows: RowItems }>(deps: HomeRows<Item, Group>, key: string): void {
    const def = deps.definition(key);
    if (!def) return;
    const { staging } = deps;
    const placeholder = deps.skeleton(key, def.kind === 'continue' ? 'landscape' : def.kind);
    const stage = staging.stageRow();
    placeholder._load = function load() {
        if (!deps.current()) return;
        return deps.cached(key, def.load, def.fresh)
            .then(result => {
                const items = key === 'because' ? (result as { items?: Item[] } | null)?.items : result as Item[] | null;
                staging.readyRow(stage, () => deps.fill(placeholder, key, def, result), !!items && items.length >= (def.minimum || 1));
            })
            .catch((error: unknown) => { staging.failedRow(stage, placeholder, error, load); });
    };
    deps.parent.append(placeholder);
    staging.watchRow(placeholder, stage);
}

/**
 * Register one Home render's row placeholders in the viewer's chosen order.
 * @param rows The active row families in their configured order.
 * @param deps The current render and its native row collaborators.
 */
export function registerHomeRows<Item, Group extends { shows: RowItems }>(rows: readonly string[], deps: HomeRows<Item, Group>): void {
    for (const key of rows) {
        if (key === 'genres') registerGenres(deps);
        else if (key === 'decades') registerDecades(deps);
        else if (key === 'services') registerServices(deps);
        else registerStandard(deps, key);
    }
}
