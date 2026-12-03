import { createServiceInventory, type ServiceInventoryOwner } from '../../data/service-inventory';
import type { HashRouteOwner } from '../../router/hash';
import { createServicePanels } from './service-panels';
import { createServiceRows } from './service-rows';

type Inventory = Parameters<typeof createServiceInventory>[0];
type Title = Parameters<ReturnType<typeof createServiceInventory>['titleRecord']>[0];
type Panel = Parameters<typeof createServicePanels<Title>>[0];
type Rows = Parameters<typeof createServiceRows<Title>>[0];
type ServiceGroup = Parameters<ReturnType<typeof createServicePanels<Title>>['showsTrack']>[1];
type RowOwner = ReturnType<Rows['services']>;

export interface ServicesChunkDependencies extends Omit<Inventory, 'normalizeName' | 'home' | 'browse' | 'data' | 'visibility' | 'prefs' | 'userState'>,
    Omit<Panel, 'data' | 'openBrowse' | 'motionOn'>,
    Pick<Rows, 'lazy' | 'buildRow'> {
    data: Inventory['data'] & Panel['data'] & Rows['data'];
    prefs: Inventory['prefs'] & { motionOn(): boolean; values: (NonNullable<Inventory['prefs']['values']> & { homeWatched?: string | null }) | null };
    userState: () => ReturnType<Inventory['userState']> & { read(item: Title): { Played?: unknown } };
    visibility: Inventory['visibility'] & Rows['visibility'];
    home: () => ReturnType<Inventory['home']> & ReturnType<Rows['home']>;
    browse: () => ReturnType<Inventory['browse']> & ReturnType<Rows['browse']> & HashRouteOwner & { open(key: string): void };
    owner?: ServicesOwner;
}

const homePaths = new Set(['#/', '#/home', '#/home/', '#/home.html', '#/home.html/']);

/**
 * Assemble the deferred Services inventory, lazy rows, and bar/tiles panel controller.
 * @param deps Live runtime collaborators plus built-in service definitions and optional existing shell owner.
 * @returns The mounted Services owner shared by Home, Browse, Data, and Customize.
 */
export function createServicesChunk(deps: ServicesChunkDependencies) {
    const { data, prefs, visibility, sessionLifetime, services: builtinServices, networks, recordMarker, home, browse,
        userState, history, serviceCustomOrder, stateRequest, stampState, retryVisibility, VisibilityChangedError,
        buildTrack, cardsFor, moreCard, releaseTracks, homePoster, posterUrl, img, lazy, buildRow, owner } = deps;
    const panels = createServicePanels({
        data, history, openBrowse: key => { browse().open(key); },
        buildTrack, cardsFor, moreCard, releaseTracks, homePoster, posterUrl, img,
        motionOn: () => prefs.motionOn()
    });
    const inventory = createServiceInventory({
        data, prefs, visibility, sessionLifetime, services: builtinServices, networks, recordMarker, home, browse, userState,
        normalizeName: (name): string => services.normalizeName(name),
        serviceCustomOrder, stateRequest, stampState, retryVisibility, VisibilityChangedError
    });
    const rows = createServiceRows({
        data, visibility, lazy, VisibilityChangedError, releaseTracks, buildRow, moreCard, cardsFor,
        home, browse, services: (): RowOwner => services,
        renderPanel: (placeholder, groups, style) => { panels.render(services, placeholder, groups, style); }
    });
    const base = owner ?? ({} as ServicesOwner);
    const services = Object.assign(base, {
        ...inventory,
        homeGroups<G extends { shows: Title[] }>(this: ServicesOwner, groups: G[]): G[] {
            if (prefs.values?.homeWatched === 'on') return groups;
            const state = userState();
            const filtered = groups.map(group => ({ ...group, shows: group.shows.filter(item => !state.read(item).Played) }))
                .filter(group => group.shows.length > 0);
            if (this.catalogCache?.groups?.has(groups as never)) this.catalogCache.groups.add(filtered as never);
            return filtered;
        },
        countLabel(n: number | undefined): string { return n + (n === 1 ? ' title' : ' titles'); },
        title(group: ServiceGroup): string { return group.key === networks.key ? group.name : 'On ' + group.name; },
        homeRoute(): string | null {
            // Strip only the feed key. A deferred row belongs to the exact native Home URL.
            const parts = browse().hashParts();
            if (!parts || !homePaths.has(parts.path) ||
                (parts.params.has('tab') && parts.params.get('tab') !== '0')) return null;
            parts.params.delete('mq');
            return location.origin + location.pathname + location.search + parts.path + '?' + parts.params.toString();
        },
        ...rows,
        showsTrack(group: ServiceGroup) { return panels.showsTrack(services, group); }
    });
    return services;
}

export type ServicesOwner = ReturnType<typeof createServiceInventory> &
    Pick<ServiceInventoryOwner, 'catalogCache' | 'catalogPending' | 'catalogExpiry' | 'cache'> & {
    homeGroups<G extends { shows: Title[] }>(groups: G[]): G[];
    countLabel(n: number | undefined): string;
    title(group: ServiceGroup): string;
    homeRoute(): string | null;
    showsTrack(group: ServiceGroup): ReturnType<ReturnType<typeof createServicePanels<Title>>['showsTrack']>;
} & ReturnType<typeof createServiceRows<Title>>;
